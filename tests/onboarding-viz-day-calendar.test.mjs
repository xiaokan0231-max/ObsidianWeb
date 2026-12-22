import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { scanVizSources } from "../lib/onboarding-viz-spec.ts";
import { build as buildDay, DAY_AXIS_END, DAY_AXIS_START, formatDayClock, parseDayClock, parseDayEventTimes, tokyoClockMinutes } from "../lib/onboarding-viz/day.ts";
import { build as buildCalendar, calendarDateText, calendarDayNumber, calendarLanes, calendarWeekday, parseCalendarDates } from "../lib/onboarding-viz/calendar.ts";
import { loadAppModule } from "./helpers/render-tsx.mjs";

// 虚构的报纸和日子：真实的报社、日期只在 vault 的分册里。
const DAY_CHAPTER = `# テスト新聞的一天

## 五分钟速读

- テスト新聞从早到晚的示意。

## 工序表

<!-- viz:day-events -->
| 时刻（示意） | 在做什么 | 谁在忙 |
|---|---|---|
| 9:00 前后起 | 采访[^a] | 记者 |
| 10:00、11:30 | 两次会议 | デスク |
| 18:00–22:00 | 拼版最忙 | 整理 |
| 深夜到 0:30 前后 | 降版 | 全员 |
| 收到数据后约 5 分钟 | 出版 | 印刷厂 |
| 4:30～7:00 | 跨过次日 6 点的配送 | 销售店 |

## 罩上去

<!-- viz:day cover hub=side infer me="我" -->
| 对象 | 阶段 | 开始 | 结束 | 依据 |
|---|---|---|---|---|
| 早刊 | 采访 | 9:00 | 15:00 | 示意[^a] |
| 早刊 | 拼版 | 15:00 | 1:00 | 示意 |
| 早刊 | 配送 | 4:00 | 7:00 | 跨过 6 点 |
| 晚刊 | 采访 | 8:00 | 11:00 | — |
| 晚刊 | 配送 | 14:00 | 16:00 | — |
| 我 | 上班 | 13:45 | 17:45 | — |

[^a]: 虚构的出处
`;

const CALENDAR_CHAPTER = `# テスト新聞的年末年初

## 五分钟速读

- 年末年初各家的安排。

## 各家的安排

<!-- viz:calendar cover hub=side from=2026-12-28 to=2027-01-10 -->
| 日期 | 报纸 | 类型 | 说明 | 出处（公告日） |
|---|---|---|---|---|
| 2026-12-29 | テスト新聞 | 休刊 |  | [^n]（2026-12-01） |
| 2026-12-30、2027-01-02 | テスト日報 | 休刊 | 两天都不出 |  |
| 2026-12-25～2027-01-03 | テスト経済 | 休業 | 提前放假 |  |
| 2027-01-01 | テスト経済 | 合併号 | 和休业重叠 |  |
| 2027-01-08～2027-01-20 | テスト新聞 | 恢复 | 到窗口之后 |  |
| 2026-12-01 | テスト週報 | 休刊 | 整条在窗口外 |  |

[^n]: 虚构的公告
`;

const CTX = { chapterId: "入职分册_08_テスト", today: "2026-12-29", milestones: [{ date: "2027-01-05", title: "テスト開始" }, { date: "2027-03-01", title: "窗口外的节点" }] };
const daySource = () => scanVizSources(DAY_CHAPTER).find((source) => source.marker.type === "day");
const calendarSource = () => scanVizSources(CALENDAR_CHAPTER).find((source) => source.marker.type === "calendar");

/** 在几个本机时区下各跑一次，跑完还原。 */
function inZones(zones, run) {
  const original = process.env.TZ;
  try {
    return zones.map((zone) => {
      process.env.TZ = zone;
      return run(zone);
    });
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
}

// ── day ─────────────────────────────────────────────────────────────────

test("时刻换成轴上的分钟：06:00 之前算次日，结束早于开始算跨午夜", () => {
  assert.equal(parseDayClock("8:00"), 480);
  assert.equal(parseDayClock("08:00 前后"), 480);
  assert.equal(parseDayClock("1:00"), 25 * 60);
  assert.equal(parseDayClock("6:00"), DAY_AXIS_START);
  assert.equal(parseDayClock("25:30"), 25 * 60 + 30);
  assert.equal(parseDayClock("没有时刻"), null);
  assert.equal(parseDayClock("8:75"), null);
  assert.equal(formatDayClock(25 * 60), "1:00");
  assert.equal(formatDayClock(13 * 60 + 45), "13:45");
  assert.equal(formatDayClock(DAY_AXIS_END), "6:00");
});

test("工序格里的时刻：「、」是几个点，「–／～」是区间，跨过次日 06:00 的区间折回轴首", () => {
  assert.deepEqual(parseDayEventTimes("10:00、11:30"), [{ start: 600, end: 600 }, { start: 690, end: 690 }]);
  assert.deepEqual(parseDayEventTimes("17:00–21:00"), [{ start: 1020, end: 1260 }]);
  assert.deepEqual(parseDayEventTimes("深夜到 1:00 前后"), [{ start: 1500, end: 1500 }]);
  assert.deepEqual(parseDayEventTimes("4:30～7:00"), [{ start: 1710, end: DAY_AXIS_END }, { start: DAY_AXIS_START, end: 420 }]);
  assert.deepEqual(parseDayEventTimes("收到数据后约 3 分钟"), []);
});

test("day：对象按出现顺序成泳道，me 那一行变成竖带，阶段按首次出现取色", () => {
  const result = buildDay(daySource(), CTX);
  assert.equal(result.ok, true, result.reason);
  const { model } = result;
  assert.deepEqual(model.lanes.map((lane) => lane.name), ["早刊", "晚刊"]);
  assert.deepEqual(model.phases, [{ name: "采访", abbr: "采", count: 2 }, { name: "拼版", abbr: "拼", count: 1 }, { name: "配送", abbr: "配", count: 2 }]);
  assert.deepEqual(model.lanes[1].segments.map((segment) => segment.phase), [0, 2]);
  assert.equal(model.me, "我");
  assert.equal(model.bands.length, 1);
  assert.deepEqual([model.bands[0].start, model.bands[0].end, model.bands[0].startText, model.bands[0].endText], [825, 1065, "13:45", "17:45"]);
  // 15:00 到次日 1:00 是一整段；4:00 到 7:00 跨过轴终点，拆成两截画。
  const [, nightly, delivery] = model.lanes[0].segments;
  assert.deepEqual([nightly.start, nightly.end, nightly.pieces], [900, 1500, [{ start: 900, end: 1500 }]]);
  assert.deepEqual(delivery.pieces, [{ start: 1680, end: DAY_AXIS_END }, { start: DAY_AXIS_START, end: 420 }]);
  // 依据里的脚注号不进悬停文字。
  assert.equal(model.lanes[0].segments[0].basis, "示意");
  assert.equal(model.ticks.length, 13);
  assert.match(result.summary, /早刊 3 段、晚刊 2 段/);
  assert.match(result.summary, /我 13:45–17:45/);
  assert.deepEqual(result.warnings, []);
});

test("day-events：每行一个工序，序号与原表一致；没有时刻的留在图下，错开放的不叠在一起", () => {
  const { model } = buildDay(daySource(), CTX);
  assert.equal(model.track, "工序");
  assert.equal(model.events.length, 6);
  assert.deepEqual(model.events.map((event) => event.number), [1, 2, 3, 4, 5, 6]);
  const untimed = model.events.filter((event) => !event.marks.length);
  assert.deepEqual(untimed.map((event) => event.time), ["收到数据后约 5 分钟"]);
  assert.equal(model.events[0].what, "采访");
  assert.deepEqual(model.events[0].extras, [{ label: "谁在忙", value: "记者" }]);
  assert.equal(model.events[0].section, "工序表");
  // 行号是工序表的数据行，点了按它翻到工序表所在的页。
  const lines = scanVizSources(DAY_CHAPTER).find((source) => source.marker.type === "day").companions[0].table.rowLines;
  assert.deepEqual(model.events.map((event) => event.line), lines);
  assert.ok(model.eventRows >= 1);
  // 同一行里的记号彼此至少隔开 40 分钟。
  for (let row = 0; row < model.eventRows; row += 1) {
    const spans = model.events.filter((event) => event.marks.length && event.row === row)
      .map((event) => [Math.min(...event.marks.map((mark) => mark.start)), Math.max(...event.marks.map((mark) => mark.end))])
      .sort((left, right) => left[0] - right[0]);
    spans.slice(1).forEach((span, index) => assert.ok(span[0] - spans[index][1] >= 40, `第 ${row} 行有记号挤在一起`));
  }
  assert.match(buildDay(daySource(), CTX).summary, /工序 5 个时刻，1 个没有时刻/);
});

test("day：能读出时刻的行不到一半就退回原表，个别读不出的照画并提示", () => {
  const chapter = (rows) => `# テスト\n\n## 一天\n\n<!-- viz:day -->\n| 对象 | 阶段 | 开始 | 结束 |\n|---|---|---|---|\n${rows}\n`;
  const broken = buildDay(scanVizSources(chapter("| 甲 | 采访 | 早上 | 中午 |\n| 甲 | 拼版 | 9:00 | 9:00 |\n| 乙 | 采访 | 8:00 | 10:00 |"))[0], CTX);
  assert.equal(broken.ok, false);
  assert.match(broken.reason, /不到一半（1\/3）/);
  const partly = buildDay(scanVizSources(chapter("| 甲 | 采访 | 早上 | 中午 |\n| 甲 | 拼版 | 9:00 | 12:00 |\n| 乙 | 采访 | 8:00 | 10:00 |"))[0], CTX);
  assert.equal(partly.ok, true);
  assert.deepEqual(partly.warnings, ["有 1 行的时刻读不出，图里没画：甲"]);
  // 缺必需列这类结构问题原样交给页面。
  const missing = buildDay(scanVizSources(`# テスト\n\n## 一天\n\n<!-- viz:day -->\n| 对象 | 开始 | 结束 |\n|---|---|---|\n| 甲 | 8:00 | 9:00 |\n`)[0], CTX);
  assert.equal(missing.ok, false);
  assert.match(missing.reason, /缺「阶段」列/);
});

test("「现在」按东京时间算：本机时区换成上海、洛杉矶也是同一个分钟数", () => {
  const instant = new Date("2026-12-21T05:30:00Z");
  const results = inZones(["Asia/Shanghai", "America/Los_Angeles", "UTC", "Asia/Tokyo"], (zone) => {
    // 先确认时区真的换了：上海的本地钟比东京慢一小时。
    if (zone === "Asia/Shanghai") assert.equal(instant.getHours(), 13);
    return tokyoClockMinutes(instant);
  });
  assert.deepEqual(results, [870, 870, 870, 870]);
  assert.equal(tokyoClockMinutes(new Date("2026-12-21T16:10:00Z")), 70);
});

// ── calendar ────────────────────────────────────────────────────────────

test("日期按字符串算：不存在的日子认不出，星期用纯算术，跨年不错位", () => {
  assert.equal(calendarDayNumber("2026-02-30"), null);
  assert.equal(calendarDayNumber("2026/12/21"), null);
  assert.equal(calendarDateText(calendarDayNumber("2027-01-01")), "2027-01-01");
  assert.equal(calendarDayNumber("2027-01-01") - calendarDayNumber("2026-12-31"), 1);
  assert.equal(calendarWeekday(calendarDayNumber("2027-01-01")), 5);
  assert.equal(calendarWeekday(calendarDayNumber("2026-12-21")), 1);
  assert.equal(calendarWeekday(calendarDayNumber("2028-02-29")), 2);
  assert.deepEqual(parseCalendarDates("2026-12-30、2027-01-02").map((span) => span.end - span.start), [0, 0]);
  assert.equal(parseCalendarDates("2026-12-25～2027-01-03")[0].end - parseCalendarDates("2026-12-25～2027-01-03")[0].start, 9);
  assert.equal(parseCalendarDates("2026-12-10～2026-12-01"), null);
  assert.equal(parseCalendarDates("12 月 30 日"), null);
});

test("calendar：28 天的窗口一天一列，周末、今天和窗口里的时间节点都标出来", () => {
  const source = { ...calendarSource(), marker: { ...calendarSource().marker, params: { ...calendarSource().marker.params, from: "2026-12-21", to: "2027-01-17" } } };
  const result = buildCalendar(source, { ...CTX, today: "2026-12-21" });
  assert.equal(result.ok, true, result.reason);
  const { days, today } = result.model;
  assert.equal(days.length, 28);
  assert.deepEqual([days[0].date, days.at(-1).date, today], ["2026-12-21", "2027-01-17", 0]);
  assert.deepEqual(days.filter((day) => day.weekend).map((day) => day.date.slice(5)), ["12-26", "12-27", "01-02", "01-03", "01-09", "01-10", "01-16", "01-17"]);
  assert.deepEqual(days.filter((day) => day.milestones.length).map((day) => [day.date, day.milestones]), [["2027-01-05", ["テスト開始"]]]);
});

test("calendar：日期展开、截到窗口、按最早一件排行，重叠的错开放", () => {
  const result = buildCalendar(calendarSource(), CTX);
  assert.equal(result.ok, true, result.reason);
  const { model } = result;
  assert.equal(model.days.length, 14);
  assert.deepEqual(model.rows.map((row) => row.paper), ["テスト経済", "テスト新聞", "テスト日報"]);
  // 图例按画出来的 chip 数：テスト日報那一行写了「12-30、01-02」两天，就是两块，休刊一共 3 块（不是 2 行）。
  assert.deepEqual(model.kinds, [{ name: "休刊", short: "休刊", count: 3 }, { name: "休業", short: "休業", count: 1 }, { name: "合併号", short: "合併", count: 1 }, { name: "恢复", short: "恢复", count: 1 }]);
  const chips = (kind) => model.rows.reduce((sum, row) => sum + row.events.filter((event) => event.kind === kind).length, 0);
  assert.deepEqual(model.kinds.map((_, kind) => chips(kind)), model.kinds.map((kind) => kind.count));
  assert.equal(model.outside, 1);
  const [economy, paper, daily] = model.rows;
  // 休業从窗口之前开始：截到第 0 列，起止日照原表写。
  assert.deepEqual(economy.events.map((event) => [event.start, event.end, event.clipStart, event.clipEnd, event.lane]), [[0, 6, true, false, 0], [4, 4, false, false, 1]]);
  assert.equal(economy.lanes, 2);
  assert.deepEqual([economy.events[0].startDate, economy.events[0].endDate], ["2026-12-25", "2027-01-03"]);
  assert.deepEqual(paper.events.map((event) => [event.start, event.end, event.clipEnd]), [[1, 1, false], [11, 13, true]]);
  assert.deepEqual(paper.events[0].extras, [{ label: "出处（公告日）", value: "（2026-12-01）" }]);
  // 「、」隔开的两天是同一行表格的两个 chip，按同一行号翻页。
  assert.deepEqual(daily.events.map((event) => event.start), [2, 5]);
  assert.equal(daily.events[0].line, daily.events[1].line);
  assert.equal(model.today, 1);
  assert.deepEqual(model.labels.map((label) => [label.kind, label.index, label.text]), [["today", 1, "今天"], ["milestone", 8, "テスト開始"]]);
  // 读屏说明的总数和图例同一口径：各类型相加正好是总数。
  assert.match(result.summary, /共 14 天：3 家报纸、6 条安排；休刊 3、休業 1、合併号 1、恢复 1/);
  assert.match(result.summary, /另有 1 条在窗口之外/);
  assert.deepEqual(result.warnings, []);
});

test("calendar：错行和标签都按占位排，挤在一起的分到下一行，靠右端的往左写", () => {
  assert.deepEqual(calendarLanes([{ start: 0, end: 3 }, { start: 2, end: 2 }, { start: 4, end: 5 }, { start: 3, end: 3 }]), { lanes: [0, 1, 0, 1], count: 2 });
  const crowded = buildCalendar(calendarSource(), { ...CTX, milestones: [{ date: "2026-12-29", title: "同一天的节点" }, { date: "2027-01-10", title: "最后一天的节点" }] });
  const labels = crowded.model.labels;
  assert.deepEqual(labels.map((label) => [label.kind, label.lane]), [["today", 0], ["milestone", 1], ["milestone", 0]]);
  assert.equal(labels.at(-1).align, "end");
  assert.equal(crowded.model.labelRows, 2);
});

test("calendar：读不出日期的行不到一半就退回原表，窗口里没有安排也退回", () => {
  const chapter = (rows, window = "from=2026-12-28 to=2027-01-10") => `# テスト\n\n## 安排\n\n<!-- viz:calendar ${window} -->\n| 日期 | 报纸 | 类型 |\n|---|---|---|\n${rows}\n`;
  const broken = buildCalendar(scanVizSources(chapter("| 年末 | テスト新聞 | 休刊 |\n| 2026-02-30 | テスト日報 | 休刊 |\n| 2026-12-29 | テスト経済 | 休業 |"))[0], CTX);
  assert.equal(broken.ok, false);
  assert.match(broken.reason, /不到一半（1\/3）/);
  const partly = buildCalendar(scanVizSources(chapter("| 年末 | テスト新聞 | 休刊 |\n| 2026-12-30 | テスト日報 | 休刊 |\n| 2026-12-29 | テスト経済 | 休業 |"))[0], CTX);
  assert.equal(partly.ok, true);
  assert.deepEqual(partly.warnings, ["有 1 行的日期读不出，图里没画：年末"]);
  const empty = buildCalendar(scanVizSources(chapter("| 2026-11-01 | テスト新聞 | 休刊 |"))[0], CTX);
  assert.equal(empty.ok, false);
  assert.match(empty.reason, /之间没有安排/);
  // from、to 写错是结构问题，扫描时就记下了。
  const bad = buildCalendar(scanVizSources(chapter("| 2026-12-30 | テスト新聞 | 休刊 |", "from=2026-12-28"))[0], CTX);
  assert.equal(bad.ok, false);
  assert.match(bad.reason, /要写 to=/);
});

test("calendar：本机时区换成上海、洛杉矶、基里巴斯，列和事件的位置都不变", () => {
  const models = inZones(["Asia/Tokyo", "Asia/Shanghai", "America/Los_Angeles", "Pacific/Kiritimati"], () => buildCalendar(calendarSource(), CTX).model);
  for (const model of models.slice(1)) assert.deepEqual(model, models[0]);
  assert.deepEqual(models[0].days.slice(0, 2).map((day) => [day.date, day.weekday]), [["2026-12-28", 1], ["2026-12-29", 2]]);
});

// ── 页面 ─────────────────────────────────────────────────────────────────

async function setup() {
  const viz = await loadAppModule("app/onboarding-viz/index.tsx");
  const { makeCopy } = await loadAppModule("app/onboarding-copy.ts");
  const opened = [];
  const ctx = (locale = "zh-CN") => ({ today: CTX.today, milestones: CTX.milestones, chapters: [], open: (location) => opened.push(location), t: makeCopy(locale) });
  const render = (props, locale) => renderToStaticMarkup(createElement(viz.VizBlock, { chapterId: CTX.chapterId, mode: "inline", ctx: ctx(locale), ...props }));
  return { render, opened };
}

test("day 画出来：两条泳道、「我」的竖带、工序点和图下没有时刻的工序", async () => {
  const { render } = await setup();
  const html = render({ source: daySource(), content: DAY_CHAPTER, mode: "cover" });
  assert.match(html, /<figure class="ob-viz" data-viz="day" data-mode="cover"/);
  assert.equal(html.match(/class="ob-day-lane-name" style/g).length, 2);
  assert.match(html, /class="ob-day-lane-name" data-kind="events"[^>]*>工序</);
  assert.match(html, /class="ob-day-band-label">我 13:45–17:45</);
  // 跨过轴终点的配送画成两截，只有第一截进 Tab 顺序和读屏。
  assert.equal(html.match(/class="ob-day-seg"/g).length, 6);
  assert.equal(html.match(/role="img" tabindex="0" aria-label="早刊 · 配送 4:00–7:00/g).length, 1);
  assert.equal(html.match(/<button type="button" class="ob-day-event"/g).length, 5);
  assert.match(html, /aria-label="第 2 项：10:00、11:30 · 两次会议 · 点了翻到「工序表」"/);
  assert.match(html, /工序没有时刻：/);
  assert.match(html, /<b>收到数据后约 5 分钟<\/b> 出版/);
  // 服务端不画「现在」线：水合前后的分钟数可能不同。给它留的那一行照样在，水合后图不会长高。
  assert.doesNotMatch(html, /class="ob-day-now/);
  assert.match(html, /grid-template-rows:[^"]*var\(--ob-day-axis\) var\(--ob-day-nowrow\)"/);
  assert.match(html, /class="ob-viz-badge" data-kind="infer">含推断</);
});

test("「现在 HH:MM」放在轴下面自己的一行：不和刻度字同一行，就盖不住刻度", async () => {
  // 服务端不画「现在」：让 useSyncExternalStore 直接取客户端的值，模拟水合之后的画面。
  const React = createRequire(import.meta.url)("react");
  const viz = await loadAppModule("app/onboarding-viz/index.tsx", { stubs: { react: { ...React, useSyncExternalStore: (subscribe, getSnapshot) => getSnapshot() } } });
  const { makeCopy } = await loadAppModule("app/onboarding-copy.ts");
  const ctx = { today: CTX.today, milestones: CTX.milestones, chapters: [], open: () => {}, t: makeCopy("zh-CN") };
  const html = renderToStaticMarkup(createElement(viz.VizBlock, { chapterId: CTX.chapterId, mode: "inline", ctx, source: daySource(), content: DAY_CHAPTER }));
  // 行：表头 1、两条泳道 2–3、工序轨 4、轴 5、时刻牌 6。
  const rows = html.match(/grid-template-rows:([^"]+)"/)[1].split(/ (?=var|calc)/);
  assert.equal(rows.length, 6);
  assert.deepEqual(rows.slice(-2), ["var(--ob-day-axis)", "var(--ob-day-nowrow)"]);
  assert.match(html, /class="ob-day-plot ob-day-axis" aria-hidden="true" style="grid-row:5"/);
  // 「现在」线从第一条泳道画到时刻牌那一行（跨过轴），牌子在线的底端。
  // 这里取的是真实时刻，上午 10 点前小时只有一位。
  assert.match(html, /class="ob-day-plot ob-day-now-layer" aria-hidden="true" style="grid-row:2 \/ 7"><span class="ob-day-now"[^>]*><span class="ob-day-now-label">现在 \d{1,2}:\d{2}<\/span>/);

  // 样式：牌子贴着那一行的底，行高放得下牌子；刻度字垫底色叠在「现在」线上面，线从字后面穿过。
  const css = readFileSync(new URL("../app/styles/onboarding-viz-day.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const block = (selector) => css.match(new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{([^}]*)\\}`))[1];
  const label = block(".ob-day-now-label");
  assert.match(label, /bottom: 0;/);
  const labelHeight = Number(label.match(/line-height: (\d+)px/)[1]);
  const rowHeight = Number(block(".ob-day").match(/--ob-day-nowrow: (\d+)px/)[1]);
  assert.ok(rowHeight >= labelHeight, `时刻牌 ${labelHeight}px 放不进 ${rowHeight}px 的行`);
  const tick = block(".ob-day-tick");
  assert.match(tick, /z-index: 3;/);
  assert.match(tick, /background: var\(--ob-day-bg\);/);
  assert.match(block(".ob-day-now-layer"), /z-index: 2;/);
});

test("day 的日文界面：界面文字换成日文，笔记里的内容照原文", async () => {
  const { render } = await setup();
  const html = render({ source: daySource(), content: DAY_CHAPTER }, "ja");
  assert.match(html, /工序時刻の記載なし：/);
  assert.match(html, /aria-label="2番目：10:00、11:30 · 两次会议 · クリックで「工序表」へ移動"/);
});

test("calendar 画出来：一天一列，今天外框、节点标签、周末底色、类型图例可以开关", async () => {
  const { render } = await setup();
  const html = render({ source: calendarSource(), content: CALENDAR_CHAPTER });
  assert.match(html, /<figure class="ob-viz" data-viz="calendar"/);
  assert.equal(html.match(/class="ob-cal-day"/g).length, 14);
  assert.equal(html.match(/class="ob-cal-weekend"/g).length, 4);
  assert.equal(html.match(/class="ob-cal-today"/g).length, 1);
  assert.match(html, /data-kind="today"[^>]*>▼ 今天</);
  assert.match(html, /data-kind="milestone"[^>]*>◆ テスト開始</);
  // 窗口里只有四天的月份只写月；跨进新的一年时写上年份。
  assert.match(html, />12 月</);
  assert.match(html, />2027 年 1 月</);
  assert.equal(html.match(/<button type="button" class="ob-cal-event"/g).length, 6);
  assert.match(html, /aria-label="テスト経済 · 休業 · 12\/25（周五）～01\/03（周日） · 提前放假 · 从窗口之前开始 · 点了翻到「各家的安排」"/);
  assert.match(html, /data-clip-start="true"[^>]*>.*?◂/);
  // 单日格子写全名，另备一个字的代号（格子太窄时由样式换上，不截成「合併」）；跨天的条只写全名。
  assert.match(html, /data-span="single" data-len="3"[^>]*><span class="ob-cal-event-text" lang="zh-CN">合併号<\/span><span class="ob-cal-event-short" lang="zh-CN" aria-hidden="true">合<\/span>/);
  assert.match(html, /data-span="multi"[^>]*><span class="ob-cal-clip" aria-hidden="true">◂<\/span><span class="ob-cal-event-text" lang="zh-CN">休業<\/span><\/button>/);
  // 「休刊」的首字和跨天条上的「休業」撞了，代号取「刊」；不是首字的代号在图例里写在名字前面。图例数的是 chip：3。
  assert.match(html, /aria-label="テスト新聞 · 休刊 · 12\/29（周二） · 点了翻到「各家的安排」"><span class="ob-cal-event-text" lang="zh-CN">休刊<\/span><span class="ob-cal-event-short" lang="zh-CN" aria-hidden="true">刊<\/span>/);
  assert.match(html, /<button type="button" class="ob-viz-key" data-cat="1" aria-pressed="true"[^>]*><span class="ob-viz-key-name"><span class="ob-cal-key-letter" lang="zh-CN" aria-hidden="true">刊<\/span><span lang="zh-CN">休刊<\/span><\/span><b>3<\/b>/);
  assert.match(html, /<span class="ob-viz-key-name"><span lang="zh-CN">合併号<\/span><\/span><b>1<\/b>/);
  assert.equal((html.match(/<button type="button" class="ob-cal-event" data-cat="1"/g) ?? []).length, 3, "图例写 3，图上就是 3 块");
  assert.match(html, /另有 1 条在 2026-12-28～2027-01-10 之外/);
  assert.match(html, /role="region" tabindex="0" aria-label="日历"/);
});

test("calendar 的日文界面：星期、月份、今天换成日文", async () => {
  const { render } = await setup();
  const html = render({ source: calendarSource(), content: CALENDAR_CHAPTER }, "ja");
  assert.match(html, />12月</);
  assert.match(html, />2027年1月</);
  assert.match(html, />▼ 今日</);
  assert.match(html, /title="12\/28（月）"/);
});

// ── 色块里的字、chip 的代号 ────────────────────────────────────────────────

/** 去掉注释的样式表；block 取「选择器 {…}」这一段的声明。 */
function cssOf(file) {
  const css = readFileSync(new URL(`../app/styles/${file}`, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  return { css, block: (selector) => css.match(new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{([^}]*)\\}`))?.[1] ?? "" };
}

test("day 的阶段名另起一层叠在「现在」线上面：线从字底下穿过，放不下写省略号或不写，不换成一个字", async () => {
  const { render } = await setup();
  const html = render({ source: daySource(), content: DAY_CHAPTER });
  // 每一截色块（含折回轴首的那截）都有一块同位同宽的字，字层不接读屏、不进 Tab。
  assert.equal(html.match(/class="ob-day-seg"/g).length, 6);
  assert.equal(html.match(/<span class="ob-day-seg-text" data-cat="\d" aria-hidden="true" style="left:[\d.]+%;width:[\d.]+%"><span lang="zh-CN">[^<]+<\/span><\/span>/g).length, 6);
  assert.doesNotMatch(html, /ob-day-seg-abbr/);
  // 色块里不再写代号，图例只写全名。
  assert.match(html, /<span class="ob-viz-key-name"><span lang="zh-CN">采访<\/span><\/span><b>2<\/b>/);

  const { block } = cssOf("onboarding-viz-day.css");
  const z = (selector) => Number(block(selector).match(/z-index: (\d+);/)?.[1] ?? NaN);
  // 层级：色块（不设）＜「现在」线 2 ＜ 阶段名、工序记号 3 ＜「我」的竖带 4 ＜ 说明框 5。
  assert.doesNotMatch(block(".ob-day-seg"), /z-index|container-type/, "色块自己不能成层，否则字和线的先后由色块决定");
  assert.ok(z(".ob-day-seg-text") > z(".ob-day-now-layer"));
  assert.ok(z(".ob-day .ob-day-event") > z(".ob-day-now-layer"));
  assert.ok(z(".ob-day-band-layer, .ob-day-now-layer") > z(".ob-day-seg-text"), "竖带要盖在字底上面，字底才和色块染成同一种颜色");
  assert.ok(z(".ob-day > .ob-viz-tip") > z(".ob-day-band-layer, .ob-day-now-layer"));
  // 字垫色块同色的底，挡住从字后面穿过的线；放不下就省略号，再窄就不写。
  const text = block(".ob-day-seg-text > span");
  assert.match(text, /background: var\(--cat\);/);
  assert.match(text, /text-overflow: ellipsis;/);
  assert.match(text, /white-space: nowrap;/);
  assert.match(block(".ob-day-seg-text"), /container-type: inline-size;/);
});

test("calendar 单日 chip 的代号：一个字、首字撞了换字，跨天条上写着的类型名也算在内", async () => {
  const { calendarChipLetters } = await loadAppModule("app/onboarding-viz/Calendar.tsx");
  // 「休業」只画成跨天的条，但条上写着「休業」：单日「休刊」再写「休」就只能靠颜色分，所以取「刊」。
  assert.deepEqual(calendarChipLetters(["休刊", "休業", "合併号", "新年号", "恢复"], [true, false, true, true, true], [true, true, true, true, true]), ["刊", "", "合", "新", "恢"]);
  // 窗口里没出现的类型不占字。
  assert.deepEqual(calendarChipLetters(["休刊", "休業", "合併号"], [true, false, true], [true, false, true]), ["休", "", "合"]);
  // 两类都画成单日 chip、首字相同：各取自己名字里没被占的字。
  assert.deepEqual(calendarChipLetters(["休刊", "休業"], [true, true], [true, true]), ["刊", "業"]);
  assert.deepEqual(calendarChipLetters(["休", "休刊"], [true, true], [true, true]), ["休", "刊"]);
});

test("calendar 的样式：单日 chip 只排一行、放不下整个换代号；报纸名一行写不下就省略", () => {
  const { css, block } = cssOf("onboarding-viz-calendar.css");
  const single = block('.ob-cal-event[data-span="single"]');
  assert.match(single, /white-space: nowrap;/);
  assert.match(single, /container-type: inline-size;/);
  assert.doesNotMatch(css, /break-all/, "不在字中间折成两行");
  // 两个字的全名放不下（11px 一字）才换代号；三个字的同理。
  assert.match(css, /@container \(max-width: 21\.9px\) \{ \.ob-cal-event\[data-len="2"\] > \.ob-cal-event-text \{ display: none; \}/);
  assert.match(css, /@container \(max-width: 32\.9px\) \{ \.ob-cal-event\[data-len="3"\] > \.ob-cal-event-text \{ display: none; \}/);
  const paper = block(".ob-cal-paper > span");
  assert.match(paper, /white-space: nowrap;/);
  assert.match(paper, /text-overflow: ellipsis;/);
  assert.doesNotMatch(paper, /line-clamp/);
});
