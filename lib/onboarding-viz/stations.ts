import { isBlankCell, matchColumns, splitTopLevel, VIZ_TYPES, vizCell, vizSourceFailure, type VizBuild, type VizCell, type VizTable } from "../onboarding-viz-spec.ts";

/*
 * 七站图：一条稿件按站往下走，每站下面是对应的产品；附表 stations-extra 补上不走主路的近路和分出去的去向。
 * 这里只把表格读成图的模型（纯函数），怎么画在 app/onboarding-viz/Stations.tsx。
 */

/** 「**取材**（しゅざい）＝采访」拆成的一个词。读音没写时为空串。 */
export type StationWord = { term: string; reading: string; meaning: string };
/** 产品 chip：label 是双链的显示名，chapterId 是要打开的分册。 */
export type StationProduct = { label: string; chapterId: string };
/** 表里没有固定角色的列（「其余列」），展开时照列名列出。 */
export type StationField = { label: string; text: string };

export type Station = {
  no: number;
  name: string;
  who: string;
  output: string;
  products: StationProduct[];
  /** 「对应产品」格的全文：双链之外的说明（例如「组版与某某的交界」）只在这里，展开时要能看到。 */
  productText: string;
  detail: StationField[];
  words: StationWord[];
  /** 这一站所在的行（readingDocumentLines 的行号）。 */
  line: number;
};

/** 产品带上的一段：同一册在相邻几站连续出现就合成一段。start／end 是站在图上的位置（从 0 数），lane 是第几条带。 */
export type StationSegment = { label: string; chapterId: string; start: number; end: number; lane: number };

/**
 * 附表的一条路线。from／to 是站号（表里写的数字）；to 是文字时是分出去的去向（校对、印刷这类不在七站里的地方）。
 * start／end 是图上的位置；lane 是弧或分支各自的第几层，叠在一起时往外错开。
 */
export type StationExtra = {
  name: string;
  reading: string;
  from: number;
  to: number | string;
  note: string;
  start: number;
  end: number;
  lane: number;
  line: number;
};

export type StationsModel = {
  stations: Station[];
  segments: StationSegment[];
  extras: StationExtra[];
  /** 列名原文（去掉加粗、脚注号）：展开面板照笔记的叫法写，例如「可能听到的词（推断）」。 */
  labels: { who: string; output: string; products: string; words: string };
};

const KANA_READING = /^(.+?)\s*（([ぁ-んァ-ヶーゝゞ・\s]+)）$/;

/** 全角数字也认：笔记里偶尔会混进「３」。 */
const halfDigits = (text: string) => text.trim().replace(/[０-９]/g, (digit) => String.fromCharCode(digit.charCodeAt(0) - 0xfee0));

function stationNumber(text: string): number | null {
  const value = halfDigits(text);
  return /^\d+$/.test(value) ? Number(value) : null;
}

/** 「3 組版」→ 站号和站名。只有数字没有名字的不算一站。 */
function parseStationCell(text: string): { no: number; name: string } | null {
  const match = halfDigits(text).match(/^(\d+)\s*[.．、:：]?\s*(.+)$/);
  return match && match[2].trim() ? { no: Number(match[1]), name: match[2].trim() } : null;
}

/** 词名带读音括注时拆开：「即時配信（そくじはいしん）」→ 名字和读音。 */
function splitReading(text: string): { base: string; reading: string } {
  const match = text.trim().match(KANA_READING);
  return match ? { base: match[1].trim(), reading: match[2].trim() } : { base: text.trim(), reading: "" };
}

/**
 * 「可能听到的词」按标记契约切：先按顶层的「、」切，没有「＝」的片段是上一项意思里的顿号，并回去；
 * 每项在第一个「＝」处分成词和意思，词末的假名括注是读音。
 */
export function parseStationWords(text: string): StationWord[] {
  if (isBlankCell(text)) return [];
  const items: string[] = [];
  for (const part of splitTopLevel(text, "、")) {
    if (!part.includes("＝") && items.length) items[items.length - 1] += `、${part}`;
    else items.push(part);
  }
  return items.flatMap((item) => {
    const at = item.indexOf("＝");
    const { base, reading } = splitReading(at < 0 ? item : item.slice(0, at));
    return base ? [{ term: base, reading, meaning: at < 0 ? "" : item.slice(at + 1).trim() }] : [];
  });
}

/** 没写显示名的双链，label 就是文件名；去掉「入职分册_NN_」前缀，图上不出现文件名。 */
function productLabel(label: string, chapterId: string) {
  const text = label.trim();
  return text && text !== chapterId ? text : chapterId.replace(/^入职分册_\d*_?/, "");
}

/** 同一张表里一行的产品：只认指向分册的双链（「同上」「—」这类文字不是链接，不画 chip）。同一册写两次只算一次。 */
function stationProducts(cell: VizCell | undefined): StationProduct[] {
  const seen = new Set<string>();
  return (cell?.links ?? []).flatMap((link) => {
    if (!link.chapterId || seen.has(link.chapterId)) return [];
    seen.add(link.chapterId);
    return [{ label: productLabel(link.label, link.chapterId), chapterId: link.chapterId }];
  });
}

/** 相邻两站有同一册就接成一段；隔了一站再出现是新的一段。 */
function productSegments(stations: readonly Station[]): StationSegment[] {
  const segments: StationSegment[] = [];
  let open = new Map<string, StationSegment>();
  stations.forEach((station, index) => {
    const next = new Map<string, StationSegment>();
    for (const product of station.products) {
      const running = open.get(product.chapterId);
      const segment = running && running.end === index - 1 ? running : { label: product.label, chapterId: product.chapterId, start: index, end: index, lane: 0 };
      segment.end = index;
      if (segment !== running) segments.push(segment);
      next.set(product.chapterId, segment);
    }
    open = next;
  });
  // 一条带上放得下就不另起一条：按出现顺序，放进第一条在它开始前已经结束的带。
  const laneEnds: number[] = [];
  for (const segment of segments) {
    const lane = laneEnds.findIndex((end) => end < segment.start);
    segment.lane = lane < 0 ? laneEnds.length : lane;
    laneEnds[segment.lane] = segment.end;
  }
  return segments;
}

/** 弧（站到站）互相不能在同一层重叠；分支的去向标签比一栏宽，同一层里至少隔两栏。 */
function stackExtras(extras: StationExtra[]) {
  const arcEnds: number[] = [];
  const branchEnds: number[] = [];
  for (const extra of [...extras].sort((left, right) => left.start - right.start || left.end - right.end)) {
    const branch = typeof extra.to === "string";
    const ends = branch ? branchEnds : arcEnds;
    const lane = ends.findIndex((end) => (branch ? end + 2 : end) < extra.start);
    extra.lane = lane < 0 ? ends.length : lane;
    ends[extra.lane] = extra.end;
  }
}

const tooFew = (parsed: number, total: number) => parsed * 2 < total;

function readExtras(table: VizTable, positions: Map<number, number>, warnings: string[]): StationExtra[] {
  const columns = matchColumns(table.head, VIZ_TYPES["stations-extra"].columns).at;
  return table.rows.flatMap((row, index): StationExtra[] => {
    const where = `近路表第 ${index + 1} 行`;
    const { base: name, reading } = splitReading(row[columns.route]?.text ?? "");
    const from = stationNumber(row[columns.from]?.text ?? "");
    const toText = (row[columns.to]?.text ?? "").trim();
    const note = columns.note >= 0 ? row[columns.note]?.text ?? "" : "";
    const line = table.rowLines[index];
    if (!name) { warnings.push(`${where}没写路线名，没画`); return []; }
    if (from === null || !positions.has(from)) { warnings.push(`${where}「从」写的是「${row[columns.from]?.text ?? ""}」，七站里没有这个站号，没画`); return []; }
    if (isBlankCell(toText)) { warnings.push(`${where}没写「到」哪里，没画`); return []; }
    const toNumber = stationNumber(toText);
    if (toNumber === null) return [{ name, reading, from, to: toText, note, start: positions.get(from)!, end: positions.get(from)!, lane: 0, line }];
    if (!positions.has(toNumber) || toNumber === from) { warnings.push(`${where}「到」写的是站号 ${toNumber}，${toNumber === from ? "和「从」是同一站" : "七站里没有这个站号"}，没画`); return []; }
    const [start, end] = [positions.get(from)!, positions.get(toNumber)!].sort((left, right) => left - right);
    return [{ name, reading, from, to: toNumber, note, start, end, lane: 0, line }];
  });
}

export const build: VizBuild<StationsModel> = (source) => {
  const failed = vizSourceFailure(source);
  if (failed) return failed;
  const table = source.tables[0];
  if (!table?.rows.length) return { ok: false, reason: "表里没有行" };
  const { at, rest } = matchColumns(table.head, VIZ_TYPES.stations.columns);
  const header = (index: number) => index >= 0 ? vizCell(table.headRaw[index] ?? "").text : "";
  const warnings: string[] = [];
  const stations: Station[] = [];
  const positions = new Map<number, number>();
  table.rows.forEach((row, index) => {
    const parsed = parseStationCell(row[at.station]?.text ?? "");
    if (!parsed) { warnings.push(`第 ${index + 1} 行的「站」写的是「${row[at.station]?.text ?? ""}」，要写成「数字 站名」，没画`); return; }
    if (positions.has(parsed.no)) { warnings.push(`站号 ${parsed.no} 写了两次，第 ${index + 1} 行没画`); return; }
    const productCell = row[at.products];
    const products = stationProducts(productCell);
    // 「同上」读起来像是指上一站，但图只认写出来的双链：照字面猜会把错的产品画上去，所以提示作者写全。
    if (!products.length && /^同上/.test(productCell?.text ?? "")) warnings.push(`第 ${parsed.no} 站的「对应产品」写的是「同上」，图上不画产品；要画就写出分册双链`);
    positions.set(parsed.no, stations.length);
    stations.push({
      no: parsed.no,
      name: parsed.name,
      who: at.who >= 0 ? row[at.who]?.text ?? "" : "",
      output: at.output >= 0 ? row[at.output]?.text ?? "" : "",
      products,
      productText: isBlankCell(productCell) ? "" : productCell?.text ?? "",
      detail: rest.flatMap((column) => isBlankCell(row[column]) ? [] : [{ label: header(column), text: row[column].text }]),
      words: at.words >= 0 ? parseStationWords(row[at.words]?.text ?? "") : [],
      line: table.rowLines[index],
    });
  });
  if (tooFew(stations.length, table.rows.length)) return { ok: false, reason: `能读出站号的行不到一半（${stations.length}/${table.rows.length}）` };

  const extras: StationExtra[] = [];
  for (const companion of source.companions) {
    if (companion.marker.type !== "stations-extra") continue;
    // 附表坏了不连累主图：七站照画，近路不画，并写明原因。
    if (companion.error) { warnings.push(`近路表读不出：${companion.error}`); continue; }
    extras.push(...readExtras(companion.table, positions, warnings));
  }
  stackExtras(extras);
  const segments = productSegments(stations);

  const sentences = [`${stations.length} 站依次是：${stations.map((station) => `${station.no} ${station.name}`).join(" → ")}`];
  if (segments.length) sentences.push(`对应产品：${segments.map((segment) => `${segment.label}（第 ${stations[segment.start].no}${segment.end > segment.start ? `–${stations[segment.end].no}` : ""} 站）`).join("、")}`);
  for (const extra of extras) {
    sentences.push(typeof extra.to === "number" ? `${extra.name}从第 ${extra.from} 站直接到第 ${extra.to} 站` : `${extra.name}从第 ${extra.from} 站分出，去往${extra.to}`);
  }
  return {
    ok: true,
    model: { stations, segments, extras, labels: { who: header(at.who), output: header(at.output), products: header(at.products), words: header(at.words) } },
    summary: `${sentences.join("；")}。`,
    warnings,
  };
};
