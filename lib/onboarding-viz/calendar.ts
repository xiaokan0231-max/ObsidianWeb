import { isBlankCell, matchColumns, vizCell, vizSourceFailure, VIZ_TYPES, type VizBuild } from "../onboarding-viz-spec.ts";

/*
 * 日历：列是 from..to 的每一天，行是窗口里有安排的报纸，安排画成单日 chip 或跨天的条。
 *
 * 日期全程当字符串和「从 1970-01-01 起第几天」的整数处理，星期也用纯算术算：
 * new Date("2027-01-05") 是 UTC 零点，到了本机时区为负的电脑上会变成前一天，列就整体错一格。
 */

// ── 日期算术（公历，与时区无关）──────────────────────────────────────────

/** 年月日 → 从 1970-01-01 起第几天（Howard Hinnant 的 days_from_civil）。 */
function civilDays(year: number, month: number, day: number): number {
  const y = year - (month <= 2 ? 1 : 0);
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

/** 第几天 → 年月日（civil_from_days）。 */
function civilDate(days: number): { year: number; month: number; day: number } {
  const z = days + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  return { year: yoe + era * 400 + (month <= 2 ? 1 : 0), month, day };
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** 「YYYY-MM-DD」→ 第几天；格式不对或不存在的日子（2 月 30 日）返回 null。 */
export function calendarDayNumber(text: string): number | null {
  const match = text.trim().match(ISO_DATE);
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  if (month < 1 || month > 12 || day < 1) return null;
  const days = civilDays(year, month, day);
  const back = civilDate(days);
  return back.year === year && back.month === month && back.day === day ? days : null;
}

export function calendarDateText(days: number): string {
  const { year, month, day } = civilDate(days);
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** 星期：0 是周日。1970-01-01 是周四。 */
export function calendarWeekday(days: number): number {
  return (((days + 4) % 7) + 7) % 7;
}

/** 「A」「A～B」用「、」连起来的日期格 → 若干个闭区间（第几天）。有一段认不出就整格作废，返回 null。 */
export function parseCalendarDates(text: string): { start: number; end: number }[] | null {
  const parts = text.split(/[、，,]/).map((part) => part.trim()).filter(Boolean);
  if (!parts.length) return null;
  const spans: { start: number; end: number }[] = [];
  for (const part of parts) {
    const pieces = part.split(/\s*[～~〜–—]\s*/);
    if (pieces.length > 2) return null;
    const start = calendarDayNumber(pieces[0]);
    const end = pieces.length === 2 ? calendarDayNumber(pieces[1]) : start;
    if (start === null || end === null || end < start) return null;
    spans.push({ start, end });
  }
  return spans;
}

// ── 模型 ────────────────────────────────────────────────────────────────

export type CalendarDay = {
  date: string; year: number; month: number; day: number;
  /** 0 是周日。 */
  weekday: number;
  weekend: boolean;
  today: boolean;
  /** 主笔记「时间节点」里落在这一天的事项。 */
  milestones: string[];
};

export type CalendarExtra = { label: string; value: string };

export type CalendarEvent = {
  /** 类型在 kinds 里的下标，也是分类色槽位。 */
  kind: number;
  /** 窗口里的第几列（从 0 起，闭区间）。 */
  start: number;
  end: number;
  /** 原本从窗口之前开始／到窗口之后才结束，被窗口截掉了。 */
  clipStart: boolean;
  clipEnd: boolean;
  /** 原表写的起止日（截断之前），悬停里照实写。 */
  startDate: string;
  endDate: string;
  note: string;
  extras: CalendarExtra[];
  line: number;
  /** 同一家报纸的安排在日子上重叠时，错开放在第几行。 */
  lane: number;
};

export type CalendarRow = { paper: string; first: number; lanes: number; events: CalendarEvent[] };
/**
 * short：单日格子放不下全名时写的字（两字以内，彼此不撞）。
 * count：窗口里画出了几个这种 chip。一行表格用「、」写了几个日子就画几个 chip，图例按 chip 数，读者数图上的块就能对上。
 */
export type CalendarKind = { name: string; short: string; count: number };
/** 列头上方的标签：今天和主笔记的时间节点。lane 是第几行，align=end 时从这一列往左写（靠窗口右端放不下）。 */
export type CalendarLabel = { index: number; kind: "today" | "milestone"; text: string; lane: number; align: "start" | "end" };

export type CalendarModel = {
  from: string;
  to: string;
  days: CalendarDay[];
  rows: CalendarRow[];
  kinds: CalendarKind[];
  /** 今天在第几列；不在窗口里时为 -1。 */
  today: number;
  labels: CalendarLabel[];
  labelRows: number;
  /** 整条都在窗口之外、没画出来的行数。 */
  outside: number;
};

// ── 构建 ────────────────────────────────────────────────────────────────

/** 单日格子里写的类型字：两字以内写全名，长的取前两字；取了撞名的退回全名（宁可挤，也不能两类同字）。 */
function shortKinds(names: readonly string[]): string[] {
  const cut = names.map((name) => Array.from(name).slice(0, 2).join(""));
  return cut.map((short, index) => cut.indexOf(short) === cut.lastIndexOf(short) ? short : names[index]);
}

/**
 * 标签按估计宽度错行：列宽在 20–32px 之间，按 24px、每字 12px 估算占几列；
 * 和同一行前一个标签挤在一起就放到下一行。靠右端放不下的从这一列往左写。
 */
function placeLabels(items: Omit<CalendarLabel, "lane" | "align">[], dayCount: number): { labels: CalendarLabel[]; rows: number } {
  const ends: number[] = [];
  const labels = items.map((item): CalendarLabel => {
    const width = Math.ceil((Array.from(item.text).length * 12 + 16) / 24);
    const align = item.index + width > dayCount ? "end" : "start";
    const [from, to] = align === "start" ? [item.index, item.index + width] : [item.index - width + 1, item.index + 1];
    let lane = ends.findIndex((end) => end <= from);
    if (lane < 0) lane = ends.push(to) - 1;
    else ends[lane] = to;
    return { ...item, lane, align };
  });
  return { labels, rows: ends.length };
}

/**
 * 同一家报纸日子重叠的安排错开放：按开始日排好的安排，贪心地放进第一条放得下的行。
 * 页面关掉某些类型后用同一个函数重排，剩下的不会留出空行。
 */
export function calendarLanes(events: readonly Pick<CalendarEvent, "start" | "end">[]): { lanes: number[]; count: number } {
  const ends: number[] = [];
  const lanes = events.map((event) => {
    let lane = ends.findIndex((end) => end < event.start);
    if (lane < 0) lane = ends.push(event.end) - 1;
    else ends[lane] = event.end;
    return lane;
  });
  return { lanes, count: Math.max(1, ends.length) };
}

export const build: VizBuild<CalendarModel> = (source, ctx) => {
  const failed = vizSourceFailure(source);
  if (failed) return failed;
  const { from, to } = source.marker.params;
  const origin = calendarDayNumber(from ?? "");
  const last = calendarDayNumber(to ?? "");
  if (origin === null || last === null || last < origin) return { ok: false, reason: "from=、to= 要写成真实存在的 YYYY-MM-DD，且 from 不晚于 to" };
  const dayCount = last - origin + 1;
  if (dayCount > 120) return { ok: false, reason: `窗口有 ${dayCount} 天，太长了画不下（最多 120 天）` };

  const todayNumber = calendarDayNumber(ctx.today);
  const milestonesByDay = new Map<number, string[]>();
  for (const milestone of ctx.milestones) {
    const day = calendarDayNumber(milestone.date);
    if (day === null || day < origin || day > last || !milestone.title.trim()) continue;
    milestonesByDay.set(day, [...(milestonesByDay.get(day) ?? []), milestone.title.trim()]);
  }
  const days: CalendarDay[] = Array.from({ length: dayCount }, (_, index) => {
    const number = origin + index;
    const { year, month, day } = civilDate(number);
    const weekday = calendarWeekday(number);
    return { date: calendarDateText(number), year, month, day, weekday, weekend: weekday === 0 || weekday === 6, today: number === todayNumber, milestones: milestonesByDay.get(number) ?? [] };
  });

  const table = source.tables[0];
  const { at, rest } = matchColumns(table.head, VIZ_TYPES.calendar.columns);
  const kindNames: string[] = [];
  const kindCounts: number[] = [];
  const rows: CalendarRow[] = [];
  const order: string[] = [];
  const skipped: string[] = [];
  let usable = 0;
  let outside = 0;
  table.rows.forEach((row, index) => {
    const paper = row[at.paper]?.text.trim() ?? "";
    const kindName = row[at.kind]?.text.trim() ?? "";
    const spans = parseCalendarDates(row[at.date]?.text ?? "");
    if (!paper || !kindName || !spans) { skipped.push(row[at.date]?.text.trim() || `第 ${index + 1} 行`); return; }
    usable += 1;
    // 类型和报纸都按整张表的首次出现排：窗口外的行也占色位，换窗口时颜色不跟着变。
    let kind = kindNames.indexOf(kindName);
    if (kind < 0) { kind = kindNames.push(kindName) - 1; kindCounts.push(0); }
    if (!order.includes(paper)) order.push(paper);
    const visible = spans.filter((span) => span.end >= origin && span.start <= last);
    if (!visible.length) { outside += 1; return; }
    // 按画出来的 chip 数：「12-30、01-02」这样一行两天就是两块，图例写 2，和图上数得出来的一致。
    kindCounts[kind] += visible.length;
    let target = rows.find((item) => item.paper === paper);
    if (!target) rows.push(target = { paper, first: Infinity, lanes: 1, events: [] });
    const noteCell = at.note >= 0 ? row[at.note] : undefined;
    const note = noteCell && !isBlankCell(noteCell) ? noteCell.text : "";
    const extras = rest.flatMap((position) => {
      const cell = row[position];
      return cell && !isBlankCell(cell) ? [{ label: vizCell(table.headRaw[position] ?? "").text, value: cell.text }] : [];
    });
    for (const span of visible) {
      const start = Math.max(span.start, origin) - origin;
      const end = Math.min(span.end, last) - origin;
      target.first = Math.min(target.first, start);
      target.events.push({
        kind, start, end, clipStart: span.start < origin, clipEnd: span.end > last,
        startDate: calendarDateText(span.start), endDate: calendarDateText(span.end), note, extras, line: table.rowLines[index], lane: 0,
      });
    }
  });

  if (usable * 2 < table.rows.length || usable === 0) return { ok: false, reason: `能读出日期的行不到一半（${usable}/${table.rows.length}）` };
  if (!rows.length) return { ok: false, reason: `${from}～${to} 之间没有安排` };
  const warnings = skipped.length ? [`有 ${skipped.length} 行的日期读不出，图里没画：${skipped.join("、")}`] : [];

  // 行按最早一件安排排，同一天的按表里先出现的排；同一家重叠的安排错开放。
  rows.sort((left, right) => left.first - right.first || order.indexOf(left.paper) - order.indexOf(right.paper));
  for (const row of rows) {
    row.events.sort((left, right) => left.start - right.start || left.end - right.end);
    const packed = calendarLanes(row.events);
    row.events.forEach((event, index) => { event.lane = packed.lanes[index]; });
    row.lanes = packed.count;
  }

  const shorts = shortKinds(kindNames);
  const kinds = kindNames.map((name, index) => ({ name, short: shorts[index], count: kindCounts[index] }));
  const today = todayNumber !== null && todayNumber >= origin && todayNumber <= last ? todayNumber - origin : -1;
  const { labels, rows: labelRows } = placeLabels([
    ...days.flatMap((day, index) => [
      ...(day.today ? [{ index, kind: "today" as const, text: "今天" }] : []),
      ...day.milestones.map((text) => ({ index, kind: "milestone" as const, text })),
    ]),
  ], dayCount);

  // 总数和图例同一口径（画出来的 chip 数），读屏听到的总数等于各类型相加。
  const events = rows.reduce((sum, row) => sum + row.events.length, 0);
  const summary = [
    `日历 ${from}～${to}，共 ${dayCount} 天：${rows.length} 家报纸、${events} 条安排`,
    kinds.filter((kind) => kind.count).map((kind) => `${kind.name} ${kind.count}`).join("、"),
    ...(today >= 0 ? [`今天是 ${days[today].date}`] : []),
    ...days.flatMap((day) => day.milestones.map((title) => `${day.date} ${title}`)),
    ...(outside ? [`另有 ${outside} 条在窗口之外`] : []),
  ].join("；") + "。";

  return { ok: true, model: { from: from!, to: to!, days, rows, kinds, today, labels, labelRows, outside }, summary, warnings };
};
