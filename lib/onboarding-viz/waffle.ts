import {
  VIZ_TYPES,
  isBlankCell,
  matchColumns,
  prefixTier,
  statedCount,
  vizSourceFailure,
  type VizBuild,
  type VizCell,
  type VizSource,
} from "../onboarding-viz-spec.ts";

/*
 * 客户方阵（waffle）：一家一格，按分组成行，按证据档分深浅。
 * - 分组取表格上方最近的 H3，没有就取 H2；标题末尾手写的「N 家」只拿来比对，家数一律由表格算。
 *   H2 下面分了几个 H3 时，H2 是这几行的上一层（例如「専門紙」下按行业分的几组），也照样比对它写的合计。
 * - 档位顺序以图例（waffle-legend）的行序为准，「家数」列同样只拿来比对。
 * 对不上的数写进 warnings，由外框显示成黄色提示：图照画，但笔记要改。
 */

export type WaffleTier = {
  /** 图例「档」列的纯文字，例如「①」。 */
  name: string;
  /** 格内写的符号：档名的第一个字。 */
  mark: string;
  /** 表格里算出的家数。 */
  count: number;
  /** 图例「家数」列写的数；没写或没有图例时为 null。 */
  stated: number | null;
  basis: string;
  reach: string;
};

export type WaffleField = { label: string; text: string };

export type WaffleCell = {
  /** 数据行的行号（readingDocumentLines），同时是 React key 和「翻到该表所在的页」的依据。 */
  line: number;
  /** 去掉读音括注后的名字；reading 是那段假名。 */
  name: string;
  reading: string;
  /** 在 tiers 里的序号；-1 表示证据档没写或不在图例里。 */
  tier: number;
  /** 「证据档」格的原文。 */
  tierText: string;
  /** 其余列：「确认到的产品」「刊行频率」排在前面，其余按表头顺序；空格写成「—」。 */
  fields: WaffleField[];
};

export type WaffleGroup = {
  key: string;
  /** 去掉末尾家数后的组名；表格上方没有标题时为空串。 */
  name: string;
  /** 标题原文（含手写的家数），提示里引用。 */
  title: string;
  stated: number | null;
  line: number;
  cells: WaffleCell[];
};

export type WaffleSection = {
  key: string;
  /** H2 的名字（去掉家数）。nested 为 false 时这一层就是唯一的分组，不另外显示。 */
  name: string;
  title: string;
  stated: number | null;
  line: number;
  /** 这个 H2 下的表是否按 H3 分了组。 */
  nested: boolean;
  count: number;
  groups: WaffleGroup[];
};

export type WaffleModel = {
  tiers: WaffleTier[];
  sections: WaffleSection[];
  total: number;
  /** 证据档没写或不在图例里的家数。 */
  unknown: number;
  /** 档位是否来自图例。false 时档位是表里出现过的写法按档名排序，没有说明和可比对的家数。 */
  legend: boolean;
};

// 规格 §10.2：悬停先看确认到的产品和刊行频率，其余列跟在后面。这里只排顺序，不认这些列也照样能画。
const FIELD_FIRST = ["确认到的产品", "刊行频率"];
const KANA_READING = /（([ぁ-んァ-ヶーゝゞ・]+)）/;

/** 「**テスト新聞**（てすとしんぶん）」→ 名字和读音；「テスト新聞（…）社」这种读音夹在中间的，两段名字接回去。 */
export function splitReading(text: string): { name: string; reading: string } {
  const match = text.match(KANA_READING);
  if (!match || match.index === undefined) return { name: text.trim(), reading: "" };
  return { name: `${text.slice(0, match.index)}${text.slice(match.index + match[0].length)}`.trim(), reading: match[1] };
}

const firstChar = (text: string) => Array.from(text.trim())[0] ?? "";
const writtenNumber = (cell: VizCell | undefined) => {
  const digits = cell?.text.match(/\d+/)?.[0];
  return digits === undefined ? null : Number(digits);
};

/** 图例的档位。图例本身有结构问题时不用它，并说明原因。 */
function legendTiers(source: VizSource, warnings: string[]): WaffleTier[] | null {
  const legends = source.companions.filter((companion) => companion.marker.type === "waffle-legend");
  if (!legends.length) return null;
  if (legends.length > 1) warnings.push(`有 ${legends.length} 张图例，只用第一张`);
  const legend = legends[0];
  if (legend.error) {
    warnings.push(`图例读不出：${legend.error}`);
    return null;
  }
  const { at } = matchColumns(legend.table.head, VIZ_TYPES["waffle-legend"].columns);
  const text = (row: VizCell[], index: number) => index >= 0 ? row[index]?.text ?? "" : "";
  const tiers = legend.table.rows.filter((row) => !isBlankCell(row[at.tier])).map((row): WaffleTier => ({
    name: text(row, at.tier),
    mark: firstChar(text(row, at.tier)),
    count: 0,
    stated: at.count >= 0 ? writtenNumber(row[at.count]) : null,
    basis: text(row, at.basis),
    reach: text(row, at.reach),
  }));
  if (!tiers.length) {
    warnings.push("图例里没有写档位");
    return null;
  }
  return tiers;
}

type RawCell = Omit<WaffleCell, "tier">;

export const build: VizBuild<WaffleModel> = (source) => {
  const failed = vizSourceFailure(source);
  if (failed) return failed;
  const warnings: string[] = [];
  const sections = new Map<string, WaffleSection>();
  const groups = new Map<string, { group: WaffleGroup; raw: RawCell[] }>();
  let rows = 0;

  for (const table of source.tables) {
    const { at, rest } = matchColumns(table.head, VIZ_TYPES.waffle.columns);
    if (at.name < 0 || at.tier < 0) continue;
    // 悬停里的其余列：规格点名的两列在前，其余按表头顺序。
    const restOrder = [...rest].sort((left, right) => {
      const rank = (index: number) => { const found = FIELD_FIRST.indexOf(table.head[index]); return found < 0 ? FIELD_FIRST.length : found; };
      return rank(left) - rank(right) || left - right;
    });
    const h2 = statedCount(table.h2 ?? "", "家");
    const sectionKey = `h2:${table.h2Line}`;
    let section = sections.get(sectionKey);
    if (!section) {
      section = { key: sectionKey, name: h2.name, title: table.h2 ?? "", stated: h2.count, line: table.h2Line, nested: false, count: 0, groups: [] };
      sections.set(sectionKey, section);
    }
    const nested = table.h3 !== null;
    if (nested) section.nested = true;
    const groupKey = nested ? `h3:${table.h3Line}` : sectionKey;
    let entry = groups.get(groupKey);
    if (!entry) {
      const title = nested ? table.h3 ?? "" : table.h2 ?? "";
      const stated = statedCount(title, "家");
      entry = { group: { key: groupKey, name: stated.name, title, stated: stated.count, line: nested ? table.h3Line : table.h2Line, cells: [] }, raw: [] };
      groups.set(groupKey, entry);
      section.groups.push(entry.group);
    }
    table.rows.forEach((row, index) => {
      rows += 1;
      if (isBlankCell(row[at.name])) return;
      const { name, reading } = splitReading(row[at.name].text);
      entry.raw.push({
        line: table.rowLines[index],
        name, reading,
        tierText: row[at.tier]?.text ?? "",
        fields: restOrder.map((column) => ({ label: table.head[column], text: isBlankCell(row[column]) ? "—" : row[column].text })),
      });
    });
  }

  // 档位：有图例按图例的行序；没有就按档名排序（①②③ 这类带圈数字按码位就是从强到弱）。
  const fromLegend = legendTiers(source, warnings);
  const all = [...groups.values()].flatMap((entry) => entry.raw);
  const tiers = fromLegend ?? [...new Set(all.map((cell) => cell.tierText.trim()).filter((text) => !isBlankCell(text)))]
    .sort((left, right) => left < right ? -1 : left > right ? 1 : 0)
    .map((name): WaffleTier => ({ name, mark: firstChar(name), count: 0, stated: null, basis: "", reach: "" }));
  if (!fromLegend && tiers.length) warnings.push("没有图例（waffle-legend），档位按档名排序");
  const names = tiers.map((tier) => tier.name);
  const unknownNames: string[] = [];
  for (const entry of groups.values()) {
    entry.group.cells = entry.raw.map((cell) => {
      const tier = isBlankCell(cell.tierText) ? -1 : prefixTier(cell.tierText, names);
      if (tier >= 0) tiers[tier].count += 1;
      else unknownNames.push(cell.name);
      return { ...cell, tier };
    });
  }

  const total = all.length;
  const parsed = total - unknownNames.length;
  if (!total) return { ok: false, reason: "表格里没有能读出名字的行" };
  if (parsed * 2 < rows) return { ok: false, reason: `能读出名字和证据档的只有 ${parsed}/${rows} 行` };

  const sectionList = [...sections.values()].filter((section) => section.groups.some((group) => group.cells.length));
  for (const section of sectionList) {
    section.groups = section.groups.filter((group) => group.cells.length);
    section.count = section.groups.reduce((sum, group) => sum + group.cells.length, 0);
    for (const group of section.groups) {
      if (group.stated !== null && group.stated !== group.cells.length) warnings.push(`标题「${group.title}」写的是 ${group.stated} 家，表格里有 ${group.cells.length} 家`);
    }
    // 不分 H3 时 H2 就是分组本身，上面已经比过。
    if (section.nested && section.stated !== null && section.stated !== section.count) warnings.push(`标题「${section.title}」写的是 ${section.stated} 家，表格里有 ${section.count} 家`);
  }
  for (const tier of tiers) {
    if (tier.stated !== null && tier.stated !== tier.count) warnings.push(`图例「${tier.name}」写的是 ${tier.stated} 家，表格里算出 ${tier.count} 家`);
  }
  if (unknownNames.length) {
    const listed = unknownNames.slice(0, 5).join("、");
    warnings.push(`${unknownNames.length} 家的证据档没写或不在图例里：${listed}${unknownNames.length > 5 ? " 等" : ""}`);
  }

  const groupCount = sectionList.reduce((sum, section) => sum + section.groups.length, 0);
  const groupText = sectionList.flatMap((section) => section.groups).map((group) => `${group.name || "未分组"} ${group.cells.length}`).join("，");
  const tierText = tiers.map((tier) => `${tier.name} ${tier.count} 家`).join("，");
  const summary = `共 ${total} 家，分 ${groupCount} 组：${groupText}。证据档：${tierText}${unknownNames.length ? `，没写或不在图例里的 ${unknownNames.length} 家` : ""}。`;

  return {
    ok: true,
    model: { tiers, sections: sectionList, total, unknown: unknownNames.length, legend: Boolean(fromLegend) },
    summary,
    warnings,
  };
};
