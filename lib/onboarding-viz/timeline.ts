import {
  defaultVizTitle, firstChapterLink, isBlankCell, matchColumns, statedCount, VIZ_TYPES, vizSourceFailure,
  type VizBuild, type VizCell, type VizLink, type VizSource, type VizTable,
} from "../onboarding-viz-spec.ts";

/*
 * 年表：横轴是年份，每张来源表一条泳道，点按「类型」分色。
 * 这里只把表格读成点和泳道；位置换算成像素、撞点往上叠这类依赖画布宽度的事在组件里做。
 * 泳道名、条数、类型的计数都从表格算出来：标题里手写的条数只拿来比对，对不上就提示，不再相信它。
 */

/** at 是小数年份：1975.02 → 1975 + 1.5/12（取月中），只有年份的取年中，排点和换算横坐标都用它。 */
export type TimelineDate = { year: number; month: number | null; day: number | null; at: number };

export type TimelinePoint = {
  /** 表头行:数据行，整张图里唯一。 */
  id: string;
  lane: number;
  /** 数据行的行号（readingDocumentLines 的行号），点了翻到表所在的页时用。 */
  line: number;
  /** 时间格的原文（纯文字），说明框里照原样写。 */
  time: string;
  /** null 的点进轴下的托盘。 */
  date: TimelineDate | null;
  event: string;
  /** 类型在 model.kinds 里的位置；没有类型列或格子空着时为 -1。 */
  kind: number;
  note: string;
  noteLabel: string;
  /** 「接着读」格的文字（「同上」已换成上一行的）。 */
  next: string;
  nextLabel: string;
  /** 点了进哪一册：先看「接着读」，没有就看同一行其余格子里的第一个分册双链。 */
  link: VizLink | null;
  /** 备注或事件里写了「两说」「另一说」：年月本身有争议，画成空心点加虚线圈。 */
  uncertain: boolean;
  /** 没认到角色的列，悬停里列出来。 */
  extra: { label: string; text: string }[];
};

export type TimelineLane = {
  /** 所在 H2 去掉末尾「的 N 条」；H2 没有时用 H3。 */
  name: string;
  /** 标题原文（比对条数、报提示时引用）。 */
  heading: string;
  tableLine: number;
  rows: number;
  /** 每个类型在这条泳道里有几条，下标同 model.kinds。 */
  tally: number[];
};

export type TimelineModel = {
  lanes: TimelineLane[];
  /** 有年份的点，按时间排好（同一时间按表内顺序）。 */
  points: TimelinePoint[];
  /** 「年份没写」和读不出时间的行。 */
  tray: TimelinePoint[];
  /** 类型按首次出现的顺序；颜色槽位就是这个下标（vizCat）。 */
  kinds: { name: string; count: number }[];
  /** 轴的首尾年份：画到 to 年年底为止。 */
  from: number;
  to: number;
  /** 每 5 年一个刻度，首尾年份另外标出；离首尾不到 3 年的 5 年刻度省掉，免得字叠在一起。 */
  ticks: number[];
};

// ── 日期 ────────────────────────────────────────────────────────────────

const DOTTED = /^(\d{4})(?:[.\-/](\d{1,2})(?:[.\-/](\d{1,2}))?)?$/;
const WRITTEN = /^(\d{4})\s*年(?:\s*(\d{1,2})\s*月(?:\s*(\d{1,2})\s*日)?)?$/;
const NO_YEAR = /年份没写/;

/** 只认标记契约列出的写法：YYYY、YYYY.MM、YYYY.MM.DD、YYYY-MM-DD、「YYYY 年 M 月」「YYYY 年」。其余返回 null。 */
export function parseTimelineDate(text: string): TimelineDate | null {
  const value = text.normalize("NFKC").trim();
  const match = value.match(DOTTED) ?? value.match(WRITTEN);
  if (!match) return null;
  const year = Number(match[1]);
  const month = match[2] ? Number(match[2]) : null;
  const day = match[3] ? Number(match[3]) : null;
  if (month !== null && (month < 1 || month > 12)) return null;
  if (day !== null) {
    // 2 月 30 日这类日期会被 Date 顺延，按回读的月份比对才认得出来。
    const date = new Date(Date.UTC(year, month! - 1, day));
    if (date.getUTCMonth() !== month! - 1) return null;
  }
  const days = month ? new Date(Date.UTC(year, month, 0)).getUTCDate() : 0;
  const within = month === null ? 0.5 : (month - 1 + (day === null ? 0.5 : (day - 0.5) / days)) / 12;
  return { year, month, day, at: year + within };
}

/** 年表上写给读者看的时间：1975.02、2026.10.01、2023；读不出的照原文。 */
export function formatTimelineDate(date: TimelineDate | null, fallback: string): string {
  if (!date) return fallback;
  const pad = (value: number) => String(value).padStart(2, "0");
  return [String(date.year), date.month === null ? null : pad(date.month), date.day === null ? null : pad(date.day)].filter(Boolean).join(".");
}

/** 「東京テスト的 24 条」→「東京テスト」。数字由图来算，泳道上不再写手写的那个。 */
export function timelineLaneName(table: Pick<VizTable, "h2" | "h3">): string {
  return statedCount(table.h2 ?? table.h3 ?? "", "条").name;
}

/**
 * 原位逐张画的单张图用什么标题：用了 scope=chapter 时取这张表的泳道名（所在 H2 去掉「的 N 条」），
 * 标记里的 title= 是封面、主题页那张合成图的标题，三张表各画一张时都叫它会认不出是哪一张。
 * 其余情况和别的图一样（title=、H3、H2）。阅读器给 VizBlock 传 title 时用这个。
 */
export function timelineInlineTitle(source: Pick<VizSource, "marker" | "tables">): string {
  if (source.marker.params.scope === "chapter" && source.tables.length === 1) return timelineLaneName(source.tables[0]) || defaultVizTitle(source);
  return defaultVizTitle(source);
}

export function timelineTicks(from: number, to: number): number[] {
  const ticks = new Set<number>([from, to]);
  for (let year = Math.ceil(from / 5) * 5; year < to; year += 5) {
    if (year - from >= 3 && to - year >= 3) ticks.add(year);
  }
  return [...ticks].sort((left, right) => left - right);
}

// ── 构建 ────────────────────────────────────────────────────────────────

const UNCERTAIN = /两说|另一说/;
const SAME_AS_ABOVE = /^同上[。.]?$/;

const plainHead = (table: VizTable, index: number) => index >= 0 ? (table.headRaw[index] ?? "").replace(/\[\^[^\]\s]+\]/g, "").replace(/\*\*/g, "").trim() : "";
const cellText = (cell: VizCell | undefined) => cell && !isBlankCell(cell) ? cell.text : "";

export const build: VizBuild<TimelineModel> = (source) => {
  const failed = vizSourceFailure(source);
  if (failed) return failed;

  const kinds: { name: string; count: number }[] = [];
  const kindIndex = new Map<string, number>();
  const lanes: TimelineLane[] = [];
  const points: TimelinePoint[] = [];
  const tray: TimelinePoint[] = [];
  const unreadable: string[] = [];
  let rows = 0;
  let parsed = 0;

  source.tables.forEach((table, laneIndex) => {
    const { at } = matchColumns(table.head, VIZ_TYPES.timeline.columns);
    const known = new Set(Object.values(at).filter((index) => index >= 0));
    const extraColumns = table.head.flatMap((_, index) => known.has(index) ? [] : [index]);
    const lane: TimelineLane = { name: timelineLaneName(table), heading: table.h2 ?? table.h3 ?? "", tableLine: table.line, rows: table.rows.length, tally: [] };
    lanes.push(lane);
    let previousNext: { text: string; link: VizLink | null } = { text: "", link: null };
    table.rows.forEach((row, rowIndex) => {
      rows += 1;
      const time = cellText(row[at.time]);
      const event = cellText(row[at.event]);
      const kindName = cellText(row[at.kind]);
      const note = cellText(row[at.note]);
      // 「同上」是表里常见的省略写法：指的就是上一行的那一册，点它应该和上一行去同一个地方。
      // 说明框里只写那一册的名字，不照抄上一行的整句（那句话可能只说上一行的事）。
      let next = { text: cellText(row[at.next]), link: at.next >= 0 ? firstChapterLink([row[at.next]]) : null };
      if (SAME_AS_ABOVE.test(next.text) && !next.link && previousNext.link) next = { text: previousNext.link.label, link: previousNext.link };
      previousNext = next;
      const link = next.link ?? firstChapterLink(row.filter((_, index) => index !== at.next));

      let kind = -1;
      if (kindName) {
        if (!kindIndex.has(kindName)) { kindIndex.set(kindName, kinds.length); kinds.push({ name: kindName, count: 0 }); }
        kind = kindIndex.get(kindName)!;
        kinds[kind].count += 1;
        lane.tally[kind] = (lane.tally[kind] ?? 0) + 1;
      }

      const date = time ? parseTimelineDate(time) : null;
      const noYear = NO_YEAR.test(time);
      // 事件是这一条的全部意义：没写事件的行不算读出来了。「年份没写」是作者有意放进托盘的，也算读出来。
      if (event && (date || noYear)) parsed += 1;
      else unreadable.push(time || "（空）");

      const point: TimelinePoint = {
        id: `${table.line}:${table.rowLines[rowIndex]}`, lane: laneIndex, line: table.rowLines[rowIndex],
        time: time || "—", date, event, kind, note, noteLabel: plainHead(table, at.note),
        next: next.text, nextLabel: plainHead(table, at.next), link,
        uncertain: UNCERTAIN.test(note) || UNCERTAIN.test(event),
        extra: extraColumns.flatMap((index) => {
          const text = cellText(row[index]);
          return text ? [{ label: plainHead(table, index), text }] : [];
        }),
      };
      (date && event ? points : tray).push(point);
    });
  });

  if (!rows) return { ok: false, reason: "表里没有数据行" };
  if (parsed * 2 < rows) return { ok: false, reason: `能读出时间和事件的行不到一半（${parsed}/${rows}）` };
  for (const lane of lanes) lane.tally = kinds.map((_, index) => lane.tally[index] ?? 0);
  if (!points.length) return { ok: false, reason: "没有一行写了能读出的年份" };

  points.sort((left, right) => left.date!.at - right.date!.at || left.lane - right.lane || left.line - right.line);
  const from = Math.min(...points.map((point) => point.date!.year));
  const to = Math.max(...points.map((point) => point.date!.year));

  const warnings: string[] = [];
  // 同一个 H2 下有几张表时，标题里的条数是它们的合计。
  const byHeading = new Map<string, { heading: string; rows: number }>();
  for (const lane of lanes) {
    const entry = byHeading.get(lane.heading) ?? { heading: lane.heading, rows: 0 };
    entry.rows += lane.rows;
    byHeading.set(lane.heading, entry);
  }
  for (const { heading, rows: count } of byHeading.values()) {
    const stated = statedCount(heading, "条").count;
    if (stated !== null && stated !== count) warnings.push(`标题「${heading}」写的是 ${stated} 条，表格里有 ${count} 行`);
  }
  if (unreadable.length) warnings.push(`${unreadable.length} 行的时间或事件读不出（${unreadable.slice(0, 3).join("、")}${unreadable.length > 3 ? "…" : ""}），放在轴下的托盘里`);

  const title = defaultVizTitle(source);
  const kindText = kinds.length ? `；类型 ${kinds.map((kind) => `${kind.name} ${kind.count}`).join("、")}` : "";
  const uncertain = [...points, ...tray].filter((point) => point.uncertain).length;
  const summary = [
    `${title ? `${title}：` : ""}${lanes.length > 1 ? `${lanes.length} 条泳道（${lanes.map((lane) => `${lane.name} ${lane.rows} 条`).join("、")}），` : ""}`,
    `${from}–${to} 年，共 ${rows} 条${kindText}`,
    uncertain ? `；${uncertain} 条有两说` : "",
    tray.length ? `；${tray.length} 条没有年份` : "",
    "。",
  ].join("");
  return { ok: true, model: { lanes, points, tray, kinds, from, to, ticks: timelineTicks(from, to) }, summary, warnings };
};
