import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { scanVizSources, vizInlinePlan, vizPlacements, vizSingleTable } from "../lib/onboarding-viz-spec.ts";
import * as timeline from "../lib/onboarding-viz/timeline.ts";
import * as words from "../lib/onboarding-viz/words.ts";
import { loadAppModule } from "./helpers/render-tsx.mjs";

// 全部是虚构的公司、报纸和分册：真实名称只在 vault 里。

// ── timeline ─────────────────────────────────────────────────────────────

const HISTORY = `# テスト社的沿革

## 五分钟速读

- 两家前身合成一家。

## 株式会社テスト的 4 条

<!-- viz:timeline cover hub scope=chapter title="两家的沿革" -->
| 年月 | 事件 | 类型 | 备注 |
|---|---|---|---|
| 1975.02 | 在テスト町设立 | 法人 | 与旧站一致 |
| 1975.09 | 迁到隔壁町 | 拠点 | 见[[入职分册_14_テスト组织\\|第 14 册]] |
| 1991.10 | 开始做报社系统 | 新闻 | 两说：旧站写 1992 年 |
| 年份没写 | 曾有一个营业所 | 拠点 | 旧站提过 |

## テスト工房的 2 条

| 年月 | 事件 | 类型 | 备注 |
|---|---|---|---|
| 1982.02 | 设立 | 法人 | — |
| 2020.11 | 本社迁址 | 拠点 | 另一说是 2020 年 12 月 |

## 合流之后的 1 条

| 年月 | 事件 | 类型 | 备注 |
|---|---|---|---|
| 2026.10.01 | 株式会社テスト发足 | 法人 | — |

## 只看新闻业务

<!-- viz:timeline -->
| 时间 | 事情 | 记在哪里 | 接着读 |
|---|---|---|---|
| 1991.10 | 开始承接报社的 SI | 官网 | [[入职分册_02_テスト组版\\|第 2 册]] |
| 1992.03 | 交付第一套 | 官网 | 同上 |
| 2001 | 列进别家的方案 | 旧站 | 无 |
`;

const CTX = { chapterId: "入职分册_12_テスト沿革", today: "2026-12-21", milestones: [] };
const [SCOPED, MILESTONES] = scanVizSources(HISTORY);

test("年表的日期：只认契约列出的写法，按月中、年中放点", () => {
  const at = (text) => timeline.parseTimelineDate(text);
  assert.deepEqual(at("1975.02") && { ...at("1975.02"), at: undefined }, { year: 1975, month: 2, day: null, at: undefined });
  assert.equal(at("2023").at, 2023.5);
  assert.equal(at("2026.10.01").day, 1);
  assert.equal(at("2024-08-02").month, 8);
  assert.equal(at("2025 年 5 月").month, 5);
  assert.equal(at("2025 年").year, 2025);
  for (const bad of ["2025.13", "2025.02.30", "年份没写", "", "大约 2000 年"]) assert.equal(at(bad), null, bad);
  assert.ok(at("1975.02").at < at("1975.09").at && at("1975.09").at < at("1976").at);
  assert.equal(timeline.formatTimelineDate(at("2026.10.01"), ""), "2026.10.01");
  assert.equal(timeline.formatTimelineDate(null, "年份没写"), "年份没写");
});

test("scope 合成图：每张表一条泳道，泳道名去掉「的 N 条」，类型按首次出现取色并逐道计数", () => {
  assert.deepEqual(SCOPED.roles, ["marked", "absorbed", "absorbed"]);
  const result = timeline.build(SCOPED, CTX);
  assert.equal(result.ok, true);
  const { model, summary, warnings } = result;
  assert.deepEqual(model.lanes.map((lane) => [lane.name, lane.rows]), [["株式会社テスト", 4], ["テスト工房", 2], ["合流之后", 1]]);
  assert.deepEqual(model.kinds, [{ name: "法人", count: 3 }, { name: "拠点", count: 3 }, { name: "新闻", count: 1 }]);
  assert.deepEqual(model.lanes.map((lane) => lane.tally), [[1, 2, 1], [1, 1, 0], [1, 0, 0]]);
  assert.equal(model.from, 1975);
  assert.equal(model.to, 2026);
  assert.deepEqual(model.ticks, [1975, 1980, 1985, 1990, 1995, 2000, 2005, 2010, 2015, 2020, 2026]);
  // 「两说」「另一说」画成空心点；「年份没写」进托盘，不算读不出。
  assert.deepEqual(model.points.filter((point) => point.uncertain).map((point) => point.time), ["1991.10", "2020.11"]);
  assert.deepEqual(model.tray.map((point) => point.event), ["曾有一个营业所"]);
  assert.deepEqual(warnings, []);
  // 没有「接着读」列时，同一行别的格子里的分册双链也能点。
  assert.equal(model.points.find((point) => point.time === "1975.09").link.chapterId, "入职分册_14_テスト组织");
  assert.match(summary, /^两家的沿革：3 条泳道（株式会社テスト 4 条、テスト工房 2 条、合流之后 1 条），1975–2026 年，共 7 条；类型 法人 3、拠点 3、新闻 1；2 条有两说；1 条没有年份。$/);
});

test("「接着读」的分册双链可点，「同上」跟着上一行；「无」不是链接", () => {
  const { model } = timeline.build(MILESTONES, CTX);
  const [first, second, third] = model.points;
  assert.equal(first.link.chapterId, "入职分册_02_テスト组版");
  assert.equal(second.link.chapterId, "入职分册_02_テスト组版");
  assert.equal(second.next, "第 2 册");
  assert.equal(third.link, null);
  assert.equal(third.date.month, null);
  assert.equal(model.lanes[0].name, "只看新闻业务");
  assert.deepEqual(model.kinds, []);
});

test("标题写的条数对不上时提示；读不出的行不到一半时整张图退回原表", () => {
  const wrong = HISTORY.replace("## テスト工房的 2 条", "## テスト工房的 3 条");
  const result = timeline.build(scanVizSources(wrong)[0], CTX);
  assert.deepEqual(result.warnings, ["标题「テスト工房的 3 条」写的是 3 条，表格里有 2 行"]);
  const broken = `## 表\n\n<!-- viz:timeline -->\n| 年月 | 事件 |\n|---|---|\n| 很久以前 | 甲 |\n| 后来 | 乙 |\n| 1999 | 丙 |\n`;
  const failed = timeline.build(scanVizSources(broken)[0], CTX);
  assert.equal(failed.ok, false);
  assert.match(failed.reason, /不到一半（1\/3）/);
  const partly = broken.replace("后来", "2001.04");
  const warned = timeline.build(scanVizSources(partly)[0], CTX);
  assert.equal(warned.ok, true);
  assert.equal(warned.model.tray.length, 1);
  assert.match(warned.warnings[0], /1 行的时间或事件读不出（很久以前），放在轴下的托盘里/);
});

test("原位逐张画：scope 的单张图标题取泳道名，不用标记里的 title（D6）", () => {
  const lines = SCOPED.tables.map((table) => table.line);
  assert.deepEqual(lines.map((line) => timeline.timelineInlineTitle(vizInlinePlan(scanVizSources(HISTORY), line).source)), ["株式会社テスト", "テスト工房", "合流之后"]);
  // 封面、主题页的合成图照旧用 title=；没有 scope 的表照旧取节标题。
  assert.equal(timeline.timelineInlineTitle(SCOPED), "两家的沿革");
  assert.equal(timeline.timelineInlineTitle(MILESTONES), "只看新闻业务");
  assert.equal(timeline.build(vizSingleTable(SCOPED, 1), CTX).model.lanes.length, 1);
});

async function timelineView(locale = "zh-CN") {
  const viz = await loadAppModule("app/onboarding-viz/index.tsx");
  const { makeCopy } = await loadAppModule("app/onboarding-copy.ts");
  const ctx = { today: "2026-12-21", milestones: [], chapters: [], open: () => {}, t: makeCopy(locale) };
  return (props) => renderToStaticMarkup(createElement(viz.VizBlock, { chapterId: CTX.chapterId, content: HISTORY, ctx, ...props }));
}

test("年表画出来：三条泳道带名字和逐道计数，空心点、可点的点和托盘都在，按钮名里有说明", async () => {
  const render = await timelineView();
  const html = render({ source: vizPlacements(scanVizSources(HISTORY)).cover, mode: "cover" });
  assert.match(html, /data-viz="timeline" data-mode="cover"/);
  for (const name of ["株式会社テスト", "テスト工房", "合流之后"]) assert.match(html, new RegExp(`class="ob-tl-lane-name">${name}<`));
  assert.equal(html.match(/class="ob-tl-dot"/g).length, 6);
  assert.equal(html.match(/data-shape="hollow"/g).length, 3); // 两个空心点，加图例里的一个记号
  assert.match(html, /aria-label="1991\.10，新闻：开始做报社系统。备注：两说：旧站写 1992 年。两说"/);
  assert.match(html, /aria-label="1975\.09，拠点：迁到隔壁町。备注：见第 14 册。点了打开第 14 册"/);
  assert.match(html, /class="ob-tl-tray-label">年份没写</);
  // 图例的类型可以开关，并写出条数；色块换成和图上的点同色同形的记号。
  assert.match(html, /<button type="button" class="ob-viz-key" aria-pressed="true"><span class="ob-viz-key-name"><i class="ob-tl-glyph" data-cat="1" data-mark="circle" aria-hidden="true"><\/i>法人<\/span><b>3<\/b><\/button>/);
  assert.match(html, /class="ob-tl-axis"[^>]*><span style="--x:0" data-edge="start">1975<\/span>/);
});

test("只有一条泳道时不画泳道头，条数写进图例；点很少时直接标年月；日文界面", async () => {
  const render = await timelineView("ja");
  const single = vizInlinePlan(scanVizSources(HISTORY), SCOPED.tables[2].line).source;
  const html = render({ source: single, mode: "inline", title: timeline.timelineInlineTitle(single) });
  assert.doesNotMatch(html, /ob-tl-lane-head/);
  assert.match(html, /全 1 件/);
  assert.match(html, /class="ob-tl-dot-label"[^>]*>2026\.10\.01</);
  assert.match(html, /class="ob-viz-title" lang="zh-CN">合流之后</);
  // 正文里没有链接的点可以点一下把说明钉住。
  assert.match(html, /class="ob-tl-dot"[^>]*aria-pressed="false"/);
});

test("类型除了颜色还有形状：点、图例、泳道头、托盘里同一类型同一个形状，六类各不相同", async () => {
  const { timelineMark } = await loadAppModule("app/onboarding-viz/Timeline.tsx");
  const marks = [0, 1, 2, 3, 4, 5].map(timelineMark);
  assert.equal(new Set(marks).size, 6);
  // 第 7 类起颜色归成灰色的「其他」，形状也归成一种；没写类型的点仍是圆点。
  assert.equal(timelineMark(6), "dot");
  assert.equal(timelineMark(11), "dot");
  assert.equal(timelineMark(-1), "circle");

  const render = await timelineView();
  const html = render({ source: vizPlacements(scanVizSources(HISTORY)).cover, mode: "cover" });
  // 每个点都带形状；凡是带类型色的记号，同一个色号只对应一个形状。
  assert.equal(html.match(/class="ob-tl-dot"[^>]*data-mark="\w+"/g).length, 6);
  const shapes = new Map();
  for (const [, cat, mark] of html.matchAll(/class="(?:ob-tl-dot|ob-tl-glyph|ob-tl-tray-item)"[^>]*?data-cat="(\w+)" data-mark="(\w+)"/g)) {
    shapes.set(cat, [...new Set([...(shapes.get(cat) ?? []), mark])]);
  }
  assert.deepEqual(Object.fromEntries(shapes), { 1: ["circle"], 2: ["square"], 3: ["diamond"] });
  // 泳道头的计数和托盘里的项也用同形的记号。
  assert.match(html, /class="ob-tl-tally"><span><i class="ob-tl-glyph" data-cat="1" data-mark="circle" aria-hidden="true"><\/i>法人 <b>1<\/b>/);
  assert.match(html, /class="ob-tl-tray-item"[^>]*><i class="ob-tl-glyph" data-cat="2" data-mark="square" aria-hidden="true"><\/i>/);

  // 样式：除默认的圆以外每种形状一条规则，彼此不同；不用 clip-path／mask（会把能点的外环和两说的虚线圈一起裁掉）。
  const css = readFileSync(new URL("../app/styles/onboarding-viz-timeline.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...marks.slice(1), "dot"].map((mark) => css.match(new RegExp(`:is\\(\\.ob-tl-dot, \\.ob-tl-glyph\\)\\[data-mark="${mark}"\\] \\{([^}]*)\\}`))?.[1].trim());
  assert.ok(rules.every(Boolean), "每种形状都要有样式");
  assert.equal(new Set(rules).size, rules.length);
  assert.doesNotMatch(css, /clip-path|mask/);
  // 放大和旋转分开写：菱形悬停时不会被 transform: scale() 顶掉旋转。
  assert.match(css, /\.ob-tl-dot:hover[^{]*\{[^}]*scale: 1\.4;/);
  assert.doesNotMatch(css, /transform: scale/);
});

test("撞点：6px 以内往上叠一层，远一点的回到底线", async () => {
  const { stackLevels } = await loadAppModule("app/onboarding-viz/Timeline.tsx");
  // 都是最小的形状（第 7 类起的 6px 小圆点）：中心距不到 6px 一定撞，外缘之间不到 2px（中心距 8px）也算撞。
  const point = (id, at, lane = 0) => ({ id, lane, kind: 6, uncertain: false, link: null, date: { at } });
  // 宽 120：去掉两边各 10px，100px 对应 10 年，每年 10px。
  // b 离 a 3px，叠上一层；c 离 a 5px、离 b 2px，两层都占着，再上一层；d 离 a 10px、离 c 5px，底线那层空着，回到底线；别的泳道不算。
  const levels = stackLevels([point("a", 2000), point("b", 2000.3), point("c", 2000.5), point("d", 2001), point("e", 2000.2, 1)], 120, 2000, 10);
  assert.deepEqual(Object.fromEntries(levels), { a: 0, b: 1, c: 2, d: 0, e: 0 });
  const crowded = stackLevels(Array.from({ length: 7 }, (_, index) => point(`p${index}`, 2000)), 120, 2000, 10);
  assert.deepEqual([...crowded.values()], [0, 1, 2, 3, 4, 4, 4]);
});

test("撞点按画出来的外缘算：带外环、虚线圈或较宽的形状隔着六七像素也叠开，所有泳道一样", async () => {
  const { stackLevels, timelineMarkExtent } = await loadAppModule("app/onboarding-viz/Timeline.tsx");
  const LINK = { chapterId: "入职分册_14_テスト组织", section: null, label: "第 14 册" };
  const point = (id, at, { lane = 0, kind = 0, uncertain = false, link = null } = {}) => ({ id, lane, kind, uncertain, link, date: { at } });
  const place = (list) => Object.fromEntries(stackLevels(list, 120, 2000, 10));
  // 外缘：圆点 9px，方块 8px，菱形转 45° 后外接 11.3px，外环每边多 3px，虚线圈 16px。
  assert.deepEqual(timelineMarkExtent(point("o", 2000)), { halfWidth: 4.5, halfHeight: 4.5 });
  assert.equal(timelineMarkExtent(point("l", 2000, { link: LINK })).halfWidth, 7.5);
  assert.equal(timelineMarkExtent(point("h", 2000, { kind: 3, uncertain: true })).halfHeight, 8);
  assert.ok(Math.abs(timelineMarkExtent(point("d", 2000, { kind: 2 })).halfWidth - 5.657) < 0.01);

  // 圆点和方块中心隔 8px（旧规则不算撞）：外缘已经贴上，叠开；隔 10px 外缘只差 1.5px，也叠开；隔 12px 留出 3.5px，回到底线。
  assert.deepEqual(place([point("a", 2000), point("b", 2000.8, { kind: 1 })]), { a: 0, b: 1 });
  assert.deepEqual(place([point("a", 2000), point("b", 2001, { kind: 1 })]), { a: 0, b: 1 });
  assert.deepEqual(place([point("a", 2000), point("b", 2001.2, { kind: 1 })]), { a: 0, b: 0 });
  // 能点的点外环 15px、两说的虚线圈 16px：隔 13px 的邻点照样算撞上，而且一层 8px 盖不住，跳到第 2 层，不钻进圈里。
  assert.deepEqual(place([point("a", 2000, { link: LINK }), point("b", 2001.3)]), { a: 0, b: 2 });
  assert.deepEqual(place([point("a", 2000, { uncertain: true }), point("b", 2001.4)]), { a: 0, b: 2 });
  // 竖条 11px 高：同一位置的三根每根隔两层，不会叠成一根长条。
  assert.deepEqual(Object.values(place([0, 1, 2].map((index) => point(`v${index}`, 2000, { kind: 3 })))), [0, 2, 4]);
  // 换一条泳道，同样的两个点得到同样的层，和别的泳道互不影响。
  const lanes = place([point("a", 2000), point("b", 2000.8, { kind: 1 }), point("c", 2000, { lane: 1 }), point("d", 2000.8, { lane: 1, kind: 1 })]);
  assert.deepEqual(lanes, { a: 0, b: 1, c: 0, d: 1 });
});

test("撞点用的形状尺寸和样式表一致：改了样式里的宽高、外环或虚线圈，这里就要跟着改", async () => {
  const { TIMELINE_MARK_BOX, TIMELINE_LINK_RING, TIMELINE_HALO } = await loadAppModule("app/onboarding-viz/Timeline.tsx");
  const css = readFileSync(new URL("../app/styles/onboarding-viz-timeline.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const base = css.match(/\.ob-tl-dot \{[^}]*--ob-tl-w: (\d+)px; --ob-tl-h: (\d+)px;/);
  assert.deepEqual([Number(base[1]), Number(base[2]), 0], [...TIMELINE_MARK_BOX.circle]);
  for (const [mark, [width, height, rotate]] of Object.entries(TIMELINE_MARK_BOX)) {
    if (mark === "circle") continue;
    const rule = css.match(new RegExp(`:is\\(\\.ob-tl-dot, \\.ob-tl-glyph\\)\\[data-mark="${mark}"\\] \\{([^}]*)\\}`))?.[1] ?? "";
    assert.match(rule, new RegExp(`--ob-tl-w: ${width}px; --ob-tl-h: ${height}px;`), mark);
    if (rotate) assert.match(rule, new RegExp(`rotate: ${rotate}deg`), mark);
    else assert.doesNotMatch(rule, /rotate:/, mark);
  }
  assert.match(css, new RegExp(`\\.ob-tl-dot\\[data-link\\] \\{ box-shadow: 0 0 0 1\\.5px var\\(--ob-tl-hole\\), 0 0 0 ${TIMELINE_LINK_RING}px `));
  const halo = css.match(/\.ob-tl-dot\[data-shape="hollow"\]::after \{([^}]*)\}/)[1];
  assert.match(halo, new RegExp(`width: ${TIMELINE_HALO}px; height: ${TIMELINE_HALO}px;`));
  assert.match(halo, /box-sizing: border-box;/);
  // 虚线圈比点大，不能挡住邻点的悬停和点击。
  assert.match(halo, /pointer-events: none;/);
});

// ── words ────────────────────────────────────────────────────────────────

const FIRST = `# テスト首周词

## 五分钟速读

- 先记几个词。

## 最先会听到的词

<!-- viz:words cover scope=chapter preset="首周先记" -->
| 語句 | 読み | 中文意思 | 同事可能这样说 | 在哪一环 |
|---|---|---|---|---|
| 降版 | こうはん | 版面确定，送往印刷 | 今日の降版は何時ですか。 | 3 組版 |
| デスク | — | 审稿的编辑 | デスクの確認待ちです。 | 2 デスク |
| 溢れ | あふれ | 推断：正文放不下 | 本文が溢れています。 | 3 組版、5 配信 |

## 容易误解的词

| 词 | 容易想成 | 在报社里是 | 怎么分辨 |
|---|---|---|---|
| 降版 | 版本回退 | 版面确定，送往印刷 | 问「紙面の降版ですね」 |

## 旧资料里的词

| 词 | 読み | 意思 | 出处 |
|---|---|---|---|
| 残稿 | ざんこう | 当天没用上的稿件 | 旧产品页[^old] |
| 日替わり | ひがわり | 换到下一个发行日 | 同上[^old] |
| 空行 | — | — | — |

[^old]: 旧产品页
`;

const FULL = `# テスト全量词库

## 五分钟速读

- 拿来查的。

### 最该先记的词

<!-- viz:words cover hub scope=chapter preset="首周先记" -->
| 語句 | 読み | 中文意思 | 详见 |
|---|---|---|---|
| 降版 | こうはん | 版面确定，送往印刷 | [[入职分册_11_テスト首周\\|第 11 册]] |
| 障害 | しょうがい | 系统故障 | 官网[^site]；[[入职分册_14_テスト组织\\|第 14 册]] |

## 稿件到版面

| 語句 | 読み | 中文意思 | 同事可能这样说（自拟） | 详见 |
|---|---|---|---|---|
| 降版 | こうはん | 版面确定送印 | 3面はもう降版しました。 | [[入职分册_11_テスト首周\\|第 11 册]] |
| 組版 | くみはん | 把素材拼成版面 | 組版の画面です。 | [[入职分册_11_テスト首周\\|第 11 册]] |

## 社名的读音

| 名称 | 読み | 是谁 | 详见 |
|---|---|---|---|
| テスト新聞社 | テストしんぶんしゃ | 虚构的客户 | [[入职分册_09_テスト客户\\|第 9 册]] |

[^site]: 官网
`;

const ID11 = "入职分册_11_テスト首周";
const ID17 = "入职分册_17_テスト词库";
const entriesOf = (content, chapterId) => scanVizSources(content).flatMap((source) => {
  const result = words.build(source, { chapterId, today: "2026-12-21", milestones: [] });
  return result.ok ? result.model.entries : [];
});

test("词表读成词条：读音、例句、在哪一环、误会、出处，preset 只给标记那张表", () => {
  const entries = entriesOf(FIRST, ID11);
  assert.deepEqual(entries.map((entry) => entry.term), ["降版", "デスク", "溢れ", "降版", "残稿", "日替わり"]);
  const [kouhan, desk, afure, misread, zankou, higawari] = entries;
  assert.equal(desk.reading, "");
  assert.deepEqual(afure.stage, ["3 組版", "5 配信"]);
  assert.equal(afure.infer, true);
  assert.deepEqual(kouhan.example, { label: "同事可能这样说", text: "今日の降版は何時ですか。" });
  assert.equal(misread.misread, "版本回退");
  assert.deepEqual(misread.tell, { label: "怎么分辨", text: "问「紙面の降版ですね」" });
  assert.deepEqual(entries.map((entry) => entry.preset), ["首周先记", "首周先记", "首周先记", null, null, null]);
  assert.deepEqual(zankou.refs, { label: "出处", text: "旧产品页" });
  // 「同上」不照抄上一行的整句，写明是同哪个词。
  assert.deepEqual(higawari.refs, { label: "出处", text: "同「残稿」" });
  const result = words.build(scanVizSources(FIRST)[0], { chapterId: ID11 });
  assert.deepEqual(result.warnings, ["1 行没有写词或意思，没有画成卡片"]);
  assert.match(result.summary, /^最先会听到的词：6 个词，例如降版、デスク、溢れ、残稿、日替わり等；其中 1 个写了容易想成什么。$/);
});

test("「详见」里的分册双链变成可点的目标，剩下的字（官网）单独留着", () => {
  const entries = entriesOf(FULL, ID17);
  const shougai = entries.find((entry) => entry.term === "障害");
  assert.deepEqual(shougai.refs, { label: "详见", text: "官网" });
  assert.deepEqual(shougai.links.map((link) => link.chapterId), ["入职分册_14_テスト组织"]);
  const kouhan = entries.find((entry) => entry.term === "降版");
  assert.equal(kouhan.refs, null);
});

test("两册合并：按词去重，字段取第一个非空值，来源册全保留；首周先记的数由去重算出（D2）", () => {
  const cards = words.mergeWords([...entriesOf(FIRST, ID11), ...entriesOf(FULL, ID17)]);
  const kouhan = cards.find((card) => card.term === "降版");
  assert.equal(kouhan.meaning, "版面确定，送往印刷");
  assert.equal(kouhan.misread, "版本回退");
  assert.deepEqual(kouhan.sources.map((source) => source.chapterId), [ID11, ID17]);
  assert.deepEqual(kouhan.links.map((link) => link.chapterId), [ID11]);
  assert.equal(kouhan.categories.length, 4);
  // 第 11 册 3 个、第 17 册 2 个，重叠 1 个（降版）：去重后是 4 个，不是 5 个。
  assert.equal(cards.filter((card) => card.presets.includes("首周先记")).length, 4);
  assert.equal(new Set(cards.map((card) => card.key)).size, cards.length);
  assert.equal(words.wordsKey("**降版**（こうはん）".replace(/\*\*/g, "")), words.wordsKey("降版"));
});

test("检索：日语、平假名读音、片假名读音、中文都能找到，精确命中排最前", () => {
  const cards = words.mergeWords([...entriesOf(FIRST, ID11), ...entriesOf(FULL, ID17)]);
  const terms = (query) => words.searchWords(cards, query).map((card) => card.term);
  assert.deepEqual(terms("こうはん"), ["降版"]);
  assert.deepEqual(terms("コウハン"), ["降版"]);
  assert.deepEqual(terms("降版"), ["降版"]);
  assert.deepEqual(terms("送往印刷"), ["降版"]);
  assert.deepEqual(terms("テストしんぶん"), ["テスト新聞社"]);
  assert.deepEqual(terms("  "), cards.map((card) => card.term));
  assert.deepEqual(terms("组"), []);
  // 读音里含有的排在只在意思里出现的前面。
  const ranked = words.searchWords([
    { term: "甲", search: { term: "甲", readings: [], rest: "甲 说到了はん" } },
    { term: "版", search: { term: "版", readings: ["はん"], rest: "版はん" } },
  ], "はん");
  assert.deepEqual(ranked.map((card) => card.term), ["版", "甲"]);
});

test("筛选项：preset、主册的各个 H2（封面页上的表不单列）、其余各册整册一项", () => {
  const cards = words.mergeWords([...entriesOf(FIRST, ID11), ...entriesOf(FULL, ID17)]);
  const facets = words.wordsFacets(cards, { chapterId: ID17, content: FULL });
  assert.deepEqual(facets.presets, ["首周先记"]);
  assert.deepEqual(facets.sections.map((section) => section.label), ["稿件到版面", "社名的读音"]);
  assert.deepEqual(facets.chapters, [ID11]);
  const count = (filter) => cards.filter((card) => words.matchesWordsFilter(card, filter)).length;
  assert.equal(count({ kind: "all" }), cards.length);
  assert.equal(count({ kind: "preset", name: "首周先记" }), 4);
  assert.equal(count({ kind: "section", ...facets.sections[0] }), 2);
  assert.equal(count({ kind: "chapter", chapterId: ID11 }), 5);
  assert.equal(words.wordsFilterKey({ kind: "section", chapterId: ID17, h2Line: 3 }), `section:${ID17}:3`);
});

test("词和意思都写了的行不到一半时退回原表", () => {
  const thin = `## 表\n\n<!-- viz:words -->\n| 词 | 意思 |\n|---|---|\n| 甲 | — |\n| — | 乙 |\n| 丙 | 丁 |\n`;
  const result = words.build(scanVizSources(thin)[0], { chapterId: ID11 });
  assert.equal(result.ok, false);
  assert.match(result.reason, /不到一半（1\/3）/);
});

async function wordsView(locale = "zh-CN", stubs = {}) {
  const viz = await loadAppModule("app/onboarding-viz/index.tsx", { stubs });
  const { makeCopy } = await loadAppModule("app/onboarding-copy.ts");
  const chapters = [
    { id: ID11, path: ID11, title: "テスト首周：词", group: "词库", summary: [], minutes: 15, number: 11, short: "テスト首周", subtitle: "词" },
    { id: ID17, path: ID17, title: "テスト词库", group: "词库", summary: [], minutes: 15, number: 17, short: "テスト词库", subtitle: "" },
  ];
  const ctx = { today: "2026-12-21", milestones: [], chapters, open: () => {}, t: makeCopy(locale) };
  return (props) => renderToStaticMarkup(createElement(viz.VizBlock, { ctx, ...props }));
}

test("原位卡片墙：误会卡划掉想错的意思并用箭头引出；本册不出 chip，别册的双链出 chip", async () => {
  const render = await wordsView();
  const sources = scanVizSources(FIRST);
  const misreadTable = sources[0].tables[1].line;
  const html = render({ source: vizInlinePlan(sources, misreadTable).source, mode: "inline", chapterId: ID11, content: FIRST });
  assert.match(html, /<ul class="ob-words-wall" data-mode="inline">/);
  assert.match(html, /<li class="ob-word" data-misread="">/);
  assert.match(html, /<span class="ob-word-tag">容易想成<\/span> <del>版本回退<\/del>/);
  assert.match(html, /class="ob-word-arrow" aria-hidden="true">→<\/span><span class="sr-only">在报社里是：<\/span>版面确定，送往印刷/);
  assert.match(html, /<span class="ob-word-tag">怎么分辨<\/span> 问「紙面の降版ですね」/);
  // 原位画的就是这一张表：读屏说明照用 build 的摘要。
  assert.match(html, /<figcaption id="[^"]+" class="sr-only" lang="zh-CN">容易误解的词：1 个词，例如降版；其中 1 个写了容易想成什么。<\/figcaption>/);

  const own = render({ source: vizInlinePlan(scanVizSources(FULL), scanVizSources(FULL)[0].tables[0].line).source, mode: "inline", chapterId: ID17, content: FULL });
  assert.match(own, /aria-label="打开第 14 册"[^>]*>第 14 册 <span aria-hidden="true">↗<\/span>/);
  assert.match(own, /aria-label="打开第 11 册"/);
  const first = render({ source: vizInlinePlan(sources, sources[0].tables[0].line).source, mode: "inline", chapterId: ID11, content: FIRST });
  assert.doesNotMatch(first, /ob-word-chips/);
  assert.match(first, /<p class="ob-word-meaning" lang="zh-CN" data-kind="infer">推断：正文放不下<\/p>/);
  assert.match(first, /<span class="ob-word-tag">在哪一环<\/span> 3 組版、5 配信/);
  assert.match(first, /<summary title="今日の降版は何時ですか。"><span class="sr-only">同事可能这样说：<\/span><span lang="ja">今日の降版は何時ですか。<\/span><\/summary>/);
});

test("封面紧凑卡：只画 preset 的词（词加读音），底下一个按钮去那一节", async () => {
  const render = await wordsView();
  const html = render({ source: vizPlacements(scanVizSources(FIRST)).cover, mode: "cover", chapterId: ID11, content: FIRST });
  assert.match(html, /<ul class="ob-words-compact" aria-label="首周先记" lang="ja">/);
  assert.equal(html.match(/<li title=/g).length, 3);
  assert.match(html, /<strong>降版<\/strong><span>こうはん<\/span>/);
  assert.match(html, /看这 3 个词的意思和例句/);
  // 读屏说明数的是眼前这 3 张卡：build 的摘要数的是这一册全部 6 条、还说有误会卡，封面上一张都没有，不能挂上去。
  assert.match(html, /<p class="sr-only">首周先记：3 个词。<\/p>/);
  assert.doesNotMatch(html, /<figcaption|aria-describedby|6 个词|容易想成什么/);
});

test("封面紧凑卡超过 24 张：只摆前 24 张，读屏说明和「还有 n 个」说的是同一件事", async () => {
  const rows = Array.from({ length: 26 }, (_, index) => `| テスト語${index + 1} | 意思 ${index + 1} |`).join("\n");
  const many = `# テスト词\n\n## 先记\n\n<!-- viz:words cover preset="首周先记" -->\n| 語句 | 中文意思 |\n|---|---|\n${rows}\n`;
  const html = (await wordsView())({ source: vizPlacements(scanVizSources(many)).cover, mode: "cover", chapterId: ID11, content: many });
  assert.equal(html.match(/<li title=/g).length, 24);
  assert.match(html, /<p class="sr-only">首周先记：26 个词，这里列出前 24 个。<\/p>/);
  assert.match(html, /<span>还有 2 个<\/span>/);
  const ja = (await wordsView("ja"))({ source: vizPlacements(scanVizSources(many)).cover, mode: "cover", chapterId: ID11, content: many });
  assert.match(ja, /<p class="sr-only">首周先记：26 語。ここでは最初の 24 語を表示しています。<\/p>/);
});

test("词库检索工具：合并本组两册，筛选项带算出来的数，搜索框和读屏播报区都在", async () => {
  const render = await wordsView();
  const group = [[ID11, FIRST], [ID17, FULL]].map(([chapterId, content]) => ({ chapterId, content, sources: scanVizSources(content) }));
  const html = render({ source: vizPlacements(scanVizSources(FULL)).hub, mode: "hub", chapterId: ID17, content: FULL, group, title: "词库" });
  assert.match(html, /data-mode="hub"/);
  assert.match(html, /placeholder="搜日语、读音或中文" aria-label="搜索词库"/);
  // 没点过筛选时先摆首周先记，全部词留给「全部」和搜索。
  assert.match(html, /class="ob-words-count" aria-hidden="true">4 个词</);
  assert.match(html, /aria-live="polite"/);
  // 读屏说明：合并后的总数和眼前的卡数，不是主图那一册 build 的摘要（图名还是「词库」，摘要会说成那一册的词数）。
  assert.match(html, /<p class="sr-only">共 8 个词；现在显示「首周先记」的 4 个。<\/p>/);
  assert.doesNotMatch(html, /<figcaption|aria-describedby/);
  assert.match(html, /aria-pressed="true" data-group="preset" lang="zh-CN">首周先记 <b>4<\/b>/);
  assert.match(html, /aria-pressed="false" data-group="preset">全部 <b>8<\/b>/);
  assert.match(html, /data-divider=""><button[^>]*>稿件到版面 <b>2<\/b>/);
  // 别册整册一项按来源册命名：册的短名可能带数（「首周 20 词」），这一项收的却是那一册全部词表的词，名字和数会对不上。
  assert.match(html, /data-group="category" title="テスト首周：词">第 11 册全部 <b>5<\/b>/);
  assert.doesNotMatch(html, /テスト首周（第 11 册）/);
  assert.equal(html.match(/<li class="ob-word"/g).length, 4);
  // 来源册全部保留：降版同时来自第 11、17 册。
  assert.match(html, /aria-label="打开第 11 册里这张表所在的一节"[^>]*>第 11 册[^]*?aria-label="打开第 17 册里这张表所在的一节"/);
  const ja = (await wordsView("ja"))({ source: vizPlacements(scanVizSources(FULL)).hub, mode: "hub", chapterId: ID17, content: FULL, group });
  assert.match(ja, /placeholder="日本語・読み・中国語で検索"/);
  assert.match(ja, /すべて <b>8<\/b>/);
  assert.match(ja, /title="テスト首周：词">第11分冊すべて <b>5<\/b>/);
  assert.match(ja, /<p class="sr-only">全 8 語。いまは「首周先记」の 4 語を表示しています。<\/p>/);
});

test("词库检索的读屏说明：筛选、搜索之后，数和说法跟着眼前这一屏变", async () => {
  const { wordsHubSummary } = await loadAppModule("app/onboarding-viz/Words.tsx");
  const { makeCopy } = await loadAppModule("app/onboarding-copy.ts");
  const zh = makeCopy("zh-CN");
  assert.equal(wordsHubSummary(zh, { total: 252, shown: 23, scope: "首周先记", query: "" }), "共 252 个词；现在显示「首周先记」的 23 个。");
  assert.equal(wordsHubSummary(zh, { total: 252, shown: 252, scope: null, query: "  " }), "共 252 个词，现在全部显示。");
  // 没点过筛选就开始搜：在全部词里找（scope 为 null）；点过筛选再搜：说明在哪一类里找。
  assert.equal(wordsHubSummary(zh, { total: 252, shown: 1, scope: null, query: " こうはん " }), "共 252 个词；搜「こうはん」找到 1 个。");
  assert.equal(wordsHubSummary(zh, { total: 252, shown: 0, scope: "稿件到版面", query: "台紙" }), "共 252 个词；在「稿件到版面」里搜「台紙」，找到 0 个。");
  const ja = makeCopy("ja");
  assert.equal(wordsHubSummary(ja, { total: 8, shown: 8, scope: null, query: "" }), "全 8 語をすべて表示しています。");
  assert.equal(wordsHubSummary(ja, { total: 8, shown: 1, scope: null, query: "降版" }), "全 8 語。「降版」で 1 件見つかりました。");
});

test("主题页的词库合并哪几册：本组各册的词表，按目录顺序；没有词表的册不算，别的场合只画这一份", async () => {
  const { wordsDrawnSources } = await loadAppModule("app/onboarding-viz/Words.tsx");
  const group = [[CTX.chapterId, HISTORY], [ID11, FIRST], [ID17, FULL]].map(([chapterId, content]) => ({ chapterId, content, sources: scanVizSources(content) }));
  const drawn = wordsDrawnSources("hub", group);
  assert.deepEqual(drawn.map((chapter) => chapter.chapterId), [ID11, ID17]);
  assert.ok(drawn.every((chapter) => chapter.sources.length === 1 && chapter.sources[0].marker.type === "words"));
  assert.equal(drawn[0].content, FIRST);
  assert.equal(wordsDrawnSources("cover", group), null);
  assert.equal(wordsDrawnSources("inline", group), null);
  assert.equal(wordsDrawnSources("hub", group.slice(0, 1)), null);
  assert.equal(wordsDrawnSources("hub", []), null);
});

test("主题页的词库切到「表」（或画不出）：按册列出图里合并的全部词表，别册独有的词也找得到；封面只列本册", async () => {
  // 默认显示图、静态渲染点不了「表」：让 build 失败，退回的原表和「表」视图是同一份。
  const render = await wordsView("zh-CN", { "@/lib/onboarding-viz/index": { buildViz: () => ({ ok: false, reason: "未实现" }) } });
  const group = [[ID11, FIRST], [ID17, FULL]].map(([chapterId, content]) => ({ chapterId, content, sources: scanVizSources(content) }));
  const placed = vizPlacements(scanVizSources(FULL));
  const html = render({ source: placed.hub, mode: "hub", chapterId: ID17, content: FULL, group, title: "本组全部词" });
  assert.match(html, /这张图读不出：未实现/);
  const heads = [...html.matchAll(/<div class="ob-viz-title"><span lang="zh-CN">([^<]+)<\/span>([^<]*)<\/div>/g)].map((match) => match[1] + match[2]);
  assert.deepEqual(heads, ["テスト首周（第 11 册）", "テスト词库（第 17 册）"]);
  // 每张表的读屏名带册名和它自己的小节，几张表不再都叫「本组全部词」。
  const regions = [...html.matchAll(/role="region" tabindex="0" aria-label="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(regions, [
    "テスト首周（第 11 册） · 最先会听到的词", "テスト首周（第 11 册） · 容易误解的词", "テスト首周（第 11 册） · 旧资料里的词",
    "テスト词库（第 17 册） · 最该先记的词", "テスト词库（第 17 册） · 稿件到版面", "テスト词库（第 17 册） · 社名的读音",
  ]);
  // 只在第 11 册出现的词。
  for (const term of ["デスク", "残稿", "日替わり"]) assert.match(html, new RegExp(`<td>${term}</td>`));
  assert.match((await wordsView("ja", { "@/lib/onboarding-viz/index": { buildViz: () => ({ ok: false, reason: "x" }) } }))({ source: placed.hub, mode: "hub", chapterId: ID17, content: FULL, group }),
    /<div class="ob-viz-title"><span lang="zh-CN">テスト首周<\/span>（第11分冊）<\/div>/);

  // 封面只画本册 preset 的词，原表也只列本册，不分组。
  const cover = render({ source: placed.cover, mode: "cover", chapterId: ID17, content: FULL, group });
  assert.equal(cover.match(/role="region"/g).length, 3);
  assert.doesNotMatch(cover, /class="ob-viz-title"|残稿/);
});
