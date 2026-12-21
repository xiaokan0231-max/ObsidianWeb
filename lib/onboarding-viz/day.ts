import { isBlankCell, matchColumns, vizCell, vizSourceFailure, VIZ_TYPES, type VizBuild, type VizCell, type VizTable } from "../onboarding-viz-spec.ts";

/*
 * 一天的泳道图：横轴是 06:00 到次日 06:00，每个「对象」一条泳道，按「阶段」分色；
 * me= 指定的那一行（通常是「我」的上班时段）画成贯穿全部泳道的竖带；day-events 附表的时刻画成单独一条工序轨。
 *
 * 时刻一律当日本时间的字符串处理，只换算成「从 0:00 起的分钟」，不经过 Date：
 * 换成 Date 就会被本机时区再挪一次，电脑设成上海时整张图会错开一小时。
 */

/** 轴的起点 06:00 和终点次日 06:00，单位是分钟。 */
export const DAY_AXIS_START = 6 * 60;
export const DAY_AXIS_END = DAY_AXIS_START + 24 * 60;
const DAY_SPAN = 24 * 60;

/** 轴上的一段，start、end 都落在 [DAY_AXIS_START, DAY_AXIS_END] 里；跨过轴终点的时段拆成两段。 */
export type DayPiece = { start: number; end: number };
/** 「其余列」：没有角色的列进悬停，label 是表头原文（去掉脚注号）。 */
export type DayExtra = { label: string; value: string };

export type DaySegment = {
  /** 阶段在 phases 里的下标。 */
  phase: number;
  /** 换算后的分钟：start 在轴内，end 可能超过轴终点（跨过次日 06:00 的部分在 pieces 里折回轴首）。 */
  start: number;
  end: number;
  pieces: DayPiece[];
  /** 规整后的「H:MM」，悬停和读屏用。 */
  startText: string;
  endText: string;
  basis: string;
  extras: DayExtra[];
  /** 这一行在正文里的行号（readingDocumentLines）。 */
  line: number;
};

export type DayLane = { name: string; segments: DaySegment[] };
/** 按首次出现的顺序排，下标就是分类色的槽位（vizCat）；abbr 是放不下全名时写在色块里的一个字。 */
export type DayPhase = { name: string; abbr: string; count: number };
/** me 的那一行：画成竖带，不占泳道。 */
export type DayBand = { name: string; phase: string; start: number; end: number; pieces: DayPiece[]; startText: string; endText: string; basis: string; line: number };

/** 工序轨上的一个记号：点（start === end）或区间。 */
export type DayMark = { start: number; end: number };
export type DayEvent = {
  /** 在全部工序表里的序号，从 1 起；没有时刻的行也占号，读者对照原表时顺序不乱。 */
  number: number;
  time: string;
  what: string;
  extras: DayExtra[];
  /** 空数组表示这一行没有时刻，列在图下。 */
  marks: DayMark[];
  /** 工序轨里的第几行（从 0 起）：挨得太近的记号错开放，不叠在一起。 */
  row: number;
  line: number;
  /** 所在表上方的 H2，点了翻过去时告诉读者去哪。 */
  section: string | null;
};

export type DayModel = {
  lanes: DayLane[];
  phases: DayPhase[];
  /** me= 指定的行；没写 me= 时为空。 */
  bands: DayBand[];
  me: string | null;
  /** 工序轨的名字（附表的 title=，默认「工序」）；没有附表时为 null。 */
  track: string | null;
  events: DayEvent[];
  /** 工序轨分几行。 */
  eventRows: number;
  /** 每 2 小时一个刻度（分钟，含两端）。 */
  ticks: number[];
};

// ── 时刻 ────────────────────────────────────────────────────────────────

const CLOCK = /(\d{1,2})[:：](\d{2})/g;
/** 两个时刻之间只隔着这些字时，是一个区间：「17:00–21:00」「9:00～10:00」「8:00 到 9:00」。 */
const RANGE_JOINER = /^(?:[–—―\-−~～〜]|到|至)$/;

/** 「H:MM」→ 从 0:00 起的分钟。24:00–29:59 这类跨夜写法照收；认不出返回 null。 */
function clockMinutes(hours: string, minutes: string): number | null {
  const h = Number(hours);
  const m = Number(minutes);
  if (!Number.isInteger(h) || !Number.isInteger(m) || m > 59 || h > 29) return null;
  return h * 60 + m;
}

/** 放到轴上：06:00 之前的是次日凌晨，加 24 小时。 */
export function dayAxisMinute(minutes: number): number {
  return minutes < DAY_AXIS_START ? minutes + DAY_SPAN : minutes;
}

/** 单元格里第一个时刻，已放到轴上。 */
export function parseDayClock(text: string): number | null {
  const match = [...text.matchAll(CLOCK)][0];
  if (!match) return null;
  const minutes = clockMinutes(match[1], match[2]);
  return minutes === null ? null : dayAxisMinute(minutes);
}

/** 分钟 → 「H:MM」。轴上的 24:00 以后折回 0:00 起。 */
export function formatDayClock(minutes: number): string {
  const value = ((Math.round(minutes) % DAY_SPAN) + DAY_SPAN) % DAY_SPAN;
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, "0")}`;
}

/** 一段时间放到轴上：跨过次日 06:00 的部分折回轴首，画成两截。 */
function axisPieces(start: number, end: number): DayPiece[] {
  if (end <= DAY_AXIS_END) return [{ start, end }];
  return [{ start, end: DAY_AXIS_END }, { start: DAY_AXIS_START, end: end - DAY_SPAN }];
}

/** 开始、结束 → 轴上的区间。结束早于开始表示跨午夜；整整 24 小时以上或零长度当作写错。 */
function daySpan(startText: string, endText: string): { start: number; end: number } | null {
  const start = parseDayClock(startText);
  let end = parseDayClock(endText);
  if (start === null || end === null) return null;
  if (end < start) end += DAY_SPAN;
  if (end === start || end - start >= DAY_SPAN) return null;
  return { start, end };
}

/**
 * 工序表「时刻」格里的全部时刻：用「–／～」连着的两个是区间，其余各是一个点。
 * 「深夜到 1:00 前后」只有一个时刻，就是一个点；一个时刻也没有返回空数组。
 */
export function parseDayEventTimes(text: string): DayMark[] {
  const matches = [...text.matchAll(CLOCK)];
  const marks: DayMark[] = [];
  for (let index = 0; index < matches.length; index += 1) {
    const current = matches[index];
    const value = clockMinutes(current[1], current[2]);
    if (value === null) continue;
    const start = dayAxisMinute(value);
    const next = matches[index + 1];
    const between = next ? text.slice(current.index! + current[0].length, next.index).trim() : "";
    const nextValue = next ? clockMinutes(next[1], next[2]) : null;
    if (next && nextValue !== null && RANGE_JOINER.test(between)) {
      let end = dayAxisMinute(nextValue);
      if (end < start) end += DAY_SPAN;
      if (end > start && end - start < DAY_SPAN) {
        for (const piece of axisPieces(start, end)) marks.push(piece);
        index += 1;
        continue;
      }
    }
    marks.push({ start, end: start });
  }
  return marks;
}

/**
 * 现在是日本时间的几点几分（从 0:00 起的分钟）。用 Intl 按 Asia/Tokyo 取，不读本机时区：
 * 电脑设成上海时 getHours() 会慢一小时。
 */
export function tokyoClockMinutes(date: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Tokyo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? NaN);
  return (read("hour") % 24) * 60 + read("minute");
}

// ── 构建 ────────────────────────────────────────────────────────────────

function extras(table: VizTable, row: VizCell[], rest: readonly number[]): DayExtra[] {
  return rest.flatMap((index) => {
    const value = row[index];
    if (!value || isBlankCell(value)) return [];
    return [{ label: vizCell(table.headRaw[index] ?? "").text, value: value.text }];
  });
}

/** 阶段写在色块里的那个字：取首字，撞了就改用序号，免得两类写成同一个字。 */
function phaseAbbreviations(names: readonly string[]): string[] {
  const firsts = names.map((name) => Array.from(name)[0] ?? "");
  return firsts.map((first, index) => first && firsts.indexOf(first) === firsts.lastIndexOf(first) ? first : String(index + 1));
}

/**
 * 工序记号的占位（分钟）：点画出来有十几像素宽，按约 800px 宽的轴折算，左右各留 20 分钟，
 * 相距不到 40 分钟的两个记号就分到不同的行，序号圈不会压在一起。
 */
const MARK_ROOM = 20;

function packRows(events: DayEvent[]): number {
  const rowEnds: number[] = [];
  for (const event of events) {
    if (!event.marks.length) continue;
    const from = Math.min(...event.marks.map((mark) => mark.start)) - MARK_ROOM;
    const to = Math.max(...event.marks.map((mark) => mark.end)) + MARK_ROOM;
    let row = rowEnds.findIndex((end) => end <= from);
    if (row < 0) row = rowEnds.push(to) - 1;
    else rowEnds[row] = to;
    event.row = row;
  }
  return rowEnds.length;
}

export const build: VizBuild<DayModel> = (source) => {
  const failed = vizSourceFailure(source);
  if (failed) return failed;
  const table = source.tables[0];
  const { at, rest } = matchColumns(table.head, VIZ_TYPES.day.columns);
  const me = source.marker.params.me?.trim() || null;
  const warnings: string[] = [];

  const lanes: DayLane[] = [];
  const phaseNames: string[] = [];
  const phaseCounts: number[] = [];
  const bands: DayBand[] = [];
  const skipped: string[] = [];
  let usable = 0;
  table.rows.forEach((row, index) => {
    const who = row[at.who]?.text.trim() ?? "";
    const phase = row[at.phase]?.text.trim() ?? "";
    const span = daySpan(row[at.start]?.text ?? "", row[at.end]?.text ?? "");
    if (!who || !span) { skipped.push(who || `第 ${index + 1} 行`); return; }
    usable += 1;
    const basisCell = at.basis >= 0 ? row[at.basis] : undefined;
    const basis = basisCell && !isBlankCell(basisCell) ? basisCell.text : "";
    const line = table.rowLines[index];
    const pieces = axisPieces(span.start, span.end);
    const startText = formatDayClock(span.start);
    const endText = formatDayClock(span.end);
    if (me && who === me) {
      bands.push({ name: who, phase, start: span.start, end: span.end, pieces, startText, endText, basis, line });
      return;
    }
    let lane = lanes.find((item) => item.name === who);
    if (!lane) lanes.push(lane = { name: who, segments: [] });
    let phaseIndex = phaseNames.indexOf(phase);
    if (phaseIndex < 0) { phaseIndex = phaseNames.push(phase) - 1; phaseCounts.push(0); }
    phaseCounts[phaseIndex] += 1;
    lane.segments.push({ phase: phaseIndex, start: span.start, end: span.end, pieces, startText, endText, basis, extras: extras(table, row, rest), line });
  });

  if (usable * 2 < table.rows.length || usable === 0) return { ok: false, reason: `能读出开始、结束时刻的行不到一半（${usable}/${table.rows.length}）` };
  if (!lanes.length) return { ok: false, reason: me ? `除了「${me}」没有别的对象` : "没有能画的行" };
  if (skipped.length) warnings.push(`有 ${skipped.length} 行的时刻读不出，图里没画：${skipped.join("、")}`);

  // 工序附表：同一册里的全部 day-events 表都并到这一条轨上，序号连着排。
  const events: DayEvent[] = [];
  let track: string | null = null;
  for (const companion of source.companions) {
    if (companion.marker.type !== "day-events") continue;
    if (companion.error) { warnings.push(`工序表读不出：${companion.error}`); continue; }
    track ??= companion.marker.params.title?.trim() || "工序";
    const own = matchColumns(companion.table.head, VIZ_TYPES["day-events"].columns);
    companion.table.rows.forEach((row, index) => {
      const time = row[own.at.time]?.text.trim() ?? "";
      const what = row[own.at.what]?.text.trim() ?? "";
      if (!time && !what) return;
      events.push({
        number: events.length + 1, time, what, extras: extras(companion.table, row, own.rest),
        marks: parseDayEventTimes(time), row: 0, line: companion.table.rowLines[index], section: companion.table.h2,
      });
    });
  }
  const eventRows = packRows(events);

  const ticks: number[] = [];
  for (let minute = DAY_AXIS_START; minute <= DAY_AXIS_END; minute += 120) ticks.push(minute);
  const abbreviations = phaseAbbreviations(phaseNames);
  const phases = phaseNames.map((name, index) => ({ name, abbr: abbreviations[index], count: phaseCounts[index] }));

  const timed = events.filter((event) => event.marks.length).length;
  const summary = [
    `一天的时间带（6:00 到次日 6:00）：${lanes.map((lane) => `${lane.name} ${lane.segments.length} 段`).join("、")}`,
    `阶段有${phases.map((phase) => phase.name).join("、")}`,
    ...bands.map((band) => `${band.name} ${band.startText}–${band.endText}`),
    ...(track ? [`${track} ${timed} 个时刻${events.length > timed ? `，${events.length - timed} 个没有时刻` : ""}`] : []),
  ].join("；") + "。";

  return { ok: true, model: { lanes, phases, bands, me, track, events, eventRows, ticks }, summary, warnings };
};
