import assert from "node:assert/strict";
import test from "node:test";
import { buildViz } from "../lib/onboarding-viz/index.ts";
import {
  chapterIdOfTarget, defaultVizTitle, firstChapterLink, isBlankCell, joinTables, matchColumns, normalizeHeader, onboardingVizIssues, parseVizMarker,
  prefixTier, scanVizSources, splitTopLevel, splitTrailingNote, statedCount, tableFits, vizCell, vizInlinePlan, vizPlacements, VIZ_TYPES,
} from "../lib/onboarding-viz-spec.ts";
import { readingDocumentLines } from "../lib/reading-document.ts";

// 虚构的客户分册：图例写在主表前面，第一张表带标记，后面同类的表靠 scope 吸收。
const CUSTOMERS = `---
title: テスト客户
chapter_group: 客户
---
# テスト客户：官网点名的报社

## 五分钟速读

- 一共 4 家。

## 三档证据

<!-- viz:waffle-legend -->

| 档 | 依据 | 家数 | 能说到哪一步 |
|---|---|---|---|
| ① | 写明在用 | 1 | 可以说在用 |
| ② | 有痕迹 | 2 | 推断在用 |
| ③ | 只有名字 | 1 | 只能说在名单上 |

## 地方紙 2 家

<!-- viz:waffle cover hub scope=chapter -->
| 报社 | 刊行频率 | 证据档 |
|---|---|---|
| **テスト新聞**（てすとしんぶん） | 日刊[^a] | ① |
| テスト日報 | 周刊 | ② |

## 専門紙・業界紙 2 家

### 建设：1 家

| 报社[^a] | 刊行频率 | 证据档 |
|---|---|---|
| テスト建設新聞 | 日刊 | ② |

### 医疗：1 家

| 报社 | 证据档 |
|---|---|
| テスト医療新聞 | ③ |

## 不是客户表

| 听到 | 可能是 |
|---|---|
| 某社 | テスト新聞 |

[^a]: 出处
`;

const lines = (content) => readingDocumentLines(content);

test("标记行号与 readingDocumentLines 对齐，表头行就是渲染器的表格起点", () => {
  const sources = scanVizSources(CUSTOMERS);
  const visible = lines(CUSTOMERS);
  const raw = CUSTOMERS.replace(/^---\n[\s\S]*?\n---\n/, "").split("\n");
  assert.equal(sources.length, 1);
  const [waffle] = sources;
  assert.equal(raw[waffle.marker.line], "<!-- viz:waffle cover hub scope=chapter -->");
  assert.equal(visible[waffle.marker.line], "", "标记行渲染时是空行");
  assert.equal(waffle.marker.tableLine, waffle.marker.line + 1);
  assert.match(visible[waffle.marker.tableLine], /^\| 报社 \| 刊行频率 \| 证据档 \|$/);
  const legend = waffle.companions[0];
  assert.equal(legend.marker.type, "waffle-legend");
  assert.equal(legend.table.line, legend.marker.line + 2, "标记和表头之间可以隔一个空行");
  // 每行的格子：纯文字去掉加粗、脚注号；补齐到表头列数。
  assert.deepEqual(waffle.tables[0].rows[0].map((cell) => cell.text), ["テスト新聞（てすとしんぶん）", "日刊", "①"]);
  assert.equal(waffle.tables[0].rowLines[0], waffle.marker.tableLine + 2);
  assert.deepEqual([waffle.tables[0].h2, waffle.tables[0].h3], ["地方紙 2 家", null]);
  assert.deepEqual([waffle.tables[1].h2, waffle.tables[1].h3], ["専門紙・業界紙 2 家", "建设：1 家"]);
  assert.deepEqual(onboardingVizIssues(CUSTOMERS), []);
});

test("表头规范化：去脚注号、加粗、读音括注和末尾的全角括注", () => {
  assert.equal(normalizeHeader("可能听到的词（推断）"), "可能听到的词");
  assert.equal(normalizeHeader("时刻（示意）"), "时刻");
  assert.equal(normalizeHeader("图上列的内容[^org]"), "图上列的内容");
  assert.equal(normalizeHeader("**虎ノ門**（とらのもん）"), "虎ノ門");
  assert.equal(normalizeHeader(" `详见`（最该先记的 10 个词） "), "详见");
  const { at, missing, rest } = matchColumns(["站", "谁在操作", "产出什么", "对应产品", "可能听到的词（推断）", "备注"], VIZ_TYPES.stations.columns);
  assert.deepEqual(at, { station: 0, products: 3, who: 1, output: 2, words: 4 });
  assert.deepEqual(missing, []);
  assert.deepEqual(rest, [5]);
  // 一个角色有几个可用名时取表头里最靠左的那列。
  assert.equal(matchColumns(["方向", "对方", "什么时候", "传什么"], VIZ_TYPES.io.columns).at.label, 2);
  assert.deepEqual(matchColumns(["方向", "传什么"], VIZ_TYPES.io.columns).missing, ["对方"]);
  assert.ok(tableFits({ head: ["语句以外", "x"] }, "matrix"));
  assert.ok(!tableFits({ head: ["只有一列"] }, "matrix"));
});

test("scope=chapter 吸收后面同类的表，不吸收自带标记的、列不合的表", () => {
  const [waffle] = scanVizSources(CUSTOMERS);
  assert.deepEqual(waffle.roles, ["marked", "absorbed", "absorbed"]);
  assert.deepEqual(waffle.tables.map((table) => table.rows.length), [2, 1, 1]);
  const withOwnMarker = CUSTOMERS.replace("### 医疗：1 家\n\n", "### 医疗：1 家\n\n<!-- viz:waffle title=\"医疗单独一张\" -->\n");
  const sources = scanVizSources(withOwnMarker);
  assert.equal(sources.length, 2);
  assert.deepEqual(sources[0].roles, ["marked", "absorbed"], "自带标记的那张归它自己的标记");
  assert.equal(sources[1].tables.length, 1);
  assert.equal(defaultVizTitle(sources[1]), "医疗单独一张");
  assert.equal(defaultVizTitle(sources[0]), "地方紙 2 家", "没写 title 时取最近的 H3，没有 H3 取 H2");
  // 吸收只往后：标记前面的同类表不算。
  const before = CUSTOMERS.replace("## 三档证据", "## 先看一张\n\n| 报社 | 证据档 |\n|---|---|\n| テスト前日報 | ③ |\n\n## 三档证据");
  assert.equal(scanVizSources(before)[0].tables.length, 3);
});

// 虚构的沿革分册：一个吸收标记，后面两张同类表各占一个 H2，最后是一张不相干的表。
const HISTORY = `# テスト沿革

## 五分钟速读

- 两家前身。

## テスト甲社的 2 条

<!-- viz:timeline cover hub scope=chapter title="两家前身" -->

| 年月 | 事件 | 类型 | 备注 |
|---|---|---|---|
| 1975.04 | 成立 | 法人 | — |
| 1990 | 搬家 | 拠点 | — |

## テスト乙社的 1 条

| 年月 | 事件 | 类型 | 备注 |
|---|---|---|---|
| 1980 | 成立 | 法人 | — |

## 合流之后的 1 条

| 年月 | 事件 | 类型 | 备注 |
|---|---|---|---|
| 2025.04 | 合并 | 法人 | — |

## 现任

| 公司 | 代表者 | 类型 |
|---|---|---|
| 株式会社テスト | テスト太郎 | 现任 |
`;

test("scope=chapter：表头差一个字没并进图里时报出来，不悄悄少一条泳道", () => {
  assert.deepEqual(onboardingVizIssues(HISTORY), []);
  assert.equal(scanVizSources(HISTORY)[0].tables.length, 3);
  // 「年月」写成「年份」：只认到「事件」，这张表掉出合成图，要报出是哪一节、哪张表、缺什么。
  const typo = HISTORY.replace("## テスト乙社的 1 条\n\n| 年月 |", "## テスト乙社的 1 条\n\n| 年份 |");
  const issues = onboardingVizIssues(typo);
  assert.equal(issues.length, 1, JSON.stringify(issues));
  assert.match(issues[0], /^可视化标记 `<!-- viz:timeline cover hub scope=chapter title="两家前身" -->`：/);
  assert.ok(issues[0].includes("「テスト乙社的 1 条」下那张表（年份｜事件｜类型｜备注）像是这张图的一部分，但缺「年月」列，没有并进图里"), issues[0]);
  // 只报不拦：合成图照常用其余的表画，不因为一张表写错整张失败。
  const [timeline] = scanVizSources(typo);
  assert.equal(timeline.error, null);
  assert.deepEqual(timeline.tables.map((table) => table.h2), ["テスト甲社的 2 条", "合流之后的 1 条"]);
  // 词表把「語句」写成简体「语句」也一样。
  const words = `# T\n\n## 五分钟速读\n\n- 一句。\n\n## 首周的词\n\n<!-- viz:words cover scope=chapter -->\n| 語句 | 読み | 中文意思 |\n|---|---|---|\n| 降版 | こうはん | 版面确定 |\n\n## 版面的部位\n\n| 语句 | 読み | 中文意思 |\n|---|---|---|\n| 面 | めん | 一页 |\n`;
  assert.deepEqual(onboardingVizIssues(words.replace("| 语句 |", "| 語句 |")), []);
  assert.deepEqual(onboardingVizIssues(words).map((issue) => issue.replace(/^[^：]*：/, "")), ["「版面的部位」下那张表（语句｜読み｜中文意思）像是这张图的一部分，但缺「語句」列，没有并进图里"]);
  // 一个必需列都没认到的是别的表：「现任」那张只撞上可选的「类型」列，不报；标记前面的表也不归吸收管。
  const before = HISTORY.replace("## テスト甲社的 2 条", "## 前史\n\n| 年份 | 事件 |\n|---|---|\n| 1960 | 创业 |\n\n## テスト甲社的 2 条");
  assert.deepEqual(onboardingVizIssues(before), []);
});

test("scope=chapter 的主表自己缺列时不吸收后面的表：列名写对的表照普通表显示，不挂别人的缺列原因", () => {
  const broken = HISTORY.replace("title=\"两家前身\" -->\n\n| 年月 | 事件 |", "title=\"两家前身\" -->\n\n| 年月 | 事件经过 |");
  assert.notEqual(broken, HISTORY);
  // 错只报在标记那张表上，一条。
  assert.deepEqual(onboardingVizIssues(broken), ["可视化标记 `<!-- viz:timeline cover hub scope=chapter title=\"两家前身\" -->`：缺「事件」列"]);
  const [timeline] = scanVizSources(broken);
  assert.deepEqual(timeline.roles, ["marked"]);
  assert.equal(timeline.error, "缺「事件」列");
  assert.equal(vizInlinePlan([timeline], timeline.tables[0].line).kind, "draw", "标记那张退回原表并写原因");
  const lines = readingDocumentLines(broken);
  const later = lines.flatMap((line, index) => line === "| 年月 | 事件 | 类型 | 备注 |" ? [index] : []);
  assert.equal(later.length, 2);
  for (const line of later) assert.equal(vizInlinePlan([timeline], line), null, "表头写对的表不显示「读不出：缺「事件」列」");
  // 标记本身的参数写错时仍照常吸收：那是这张图的问题，逐张画的表跟着报同一个原因没有指错地方。
  const badParam = HISTORY.replace("scope=chapter title=", "scope=chapter colour=red title=");
  const [withParam] = scanVizSources(badParam);
  assert.equal(withParam.tables.length, 3);
  assert.match(withParam.error, /不认识的参数「colour=」/);
});

const MATRIX = `# テスト技术

## 五分钟速读

- 两张表。

## 对照表

列分两组：语言、数据库是一组，云是运行环境。

<!-- viz:matrix cover hub join=next -->

| 案例或产品 | 语言 | 数据库 |
|---|---|---|
| [[入职分册_02_テスト製品\\|テスト製品]] | 标签 | 推断 |
| 案例：テスト新聞[^c] | 实测 | — |
| 只在左边 | — | — |

| 案例或产品 | 云 |
|---|---|
| 案例：テスト新聞[^c] | 标签（云）、推断（AWS） |
| [[入职分册_02_テスト製品\\|テスト製品]] | 推断 |
| 只在右边 | 标签 |

<!-- viz:matrix-legend -->

| 来源 | 指什么 |
|---|---|
| 标签 | 官网写的 |
| 推断 | 没人确认 |

[^c]: 出处
`;

test("join=next 按第一列纯文字对齐横向拼接，对不上的行单独成行", () => {
  const [matrix] = scanVizSources(MATRIX);
  assert.deepEqual(matrix.roles, ["marked", "joined"]);
  assert.equal(matrix.companions[0].marker.type, "matrix-legend", "图例写在后面也能绑定");
  const { table, unmatched } = matrix.joined;
  assert.deepEqual(table.head, ["案例或产品", "语言", "数据库", "云"]);
  assert.deepEqual(table.rows.map((row) => row.map((cell) => cell.text)), [
    ["テスト製品", "标签", "推断", "推断"],
    ["案例：テスト新聞", "实测", "—", "标签（云）、推断（AWS）"],
    ["只在左边", "—", "—", ""],
    ["只在右边", "", "", "标签"],
  ]);
  assert.deepEqual(unmatched, ["只在左边", "只在右边"]);
  assert.equal(table.rows[0][0].links[0].chapterId, "入职分册_02_テスト製品");
  assert.deepEqual(onboardingVizIssues(MATRIX), []);
  // 拼进来的那张表在原位交给主表；主表画不出来时页面再把它照原表显示。
  assert.deepEqual(vizInlinePlan([matrix], matrix.tables[1].line), { kind: "joined", source: matrix });
  assert.equal(vizInlinePlan([matrix], matrix.tables[0].line).kind, "draw");
  assert.equal(vizInlinePlan([matrix], matrix.companions[0].table.line), null, "附表照原表");
  // 同一个 H2 里没有下一张表时报出来。
  const alone = MATRIX.replace("| 案例或产品 | 云 |", "## 另一节\n\n| 案例或产品 | 云 |");
  assert.ok(onboardingVizIssues(alone).some((issue) => issue.includes("join=next 在同一节里找不到下一张表")));
  // 右边有同名的两行时两行都留下。
  const twice = joinTables(matrix.tables[0], { ...matrix.tables[1], rows: [...matrix.tables[1].rows, [vizCell("只在右边"), vizCell("第二行")]], rowLines: [...matrix.tables[1].rowLines, 99] });
  assert.equal(twice.table.rows.filter((row) => row[0].text === "只在右边").length, 2);
});

test("join=next 的两张表之间只能是空行：夹着的小标题拼图后没处放，报错并两张都照原表", () => {
  const second = "| 案例或产品 | 云 |";
  for (const [label, between] of [["加粗的小标题", "**运行环境**"], ["H3", "### 运行环境"], ["一句说明", "右边这张是运行环境。"]]) {
    const content = MATRIX.replace(second, `${between}\n\n${second}`);
    const issues = onboardingVizIssues(content);
    assert.equal(issues.length, 1, `${label}：${JSON.stringify(issues)}`);
    assert.match(issues[0], /join=next 的两张表之间不能有正文（「[^」]*运行环境[^」]*」）/, label);
    const [matrix] = scanVizSources(content);
    assert.deepEqual(matrix.roles, ["marked"], `${label}：第二张不拼进来`);
    assert.equal(matrix.joined, null);
    assert.match(matrix.error, /两张表之间不能有正文/);
    // 第一张退回原表并写原因，第二张在自己原来的位置照原表，夹着的文字仍在两张表中间。
    assert.equal(vizInlinePlan([matrix], matrix.tables[0].line).kind, "draw");
    const secondLine = readingDocumentLines(content).findIndex((line) => line === second);
    assert.equal(vizInlinePlan([matrix], secondLine), null);
    assert.equal(buildViz(matrix, { chapterId: "入职分册_15_テスト技术", today: "2026-12-21", milestones: [] }).ok, false);
  }
  // 看不见的注释不算正文；两张表之间空几行都可以。
  for (const between of ["<!-- 这里以后补一列 -->", "", "\n"]) {
    const content = MATRIX.replace(second, `${between}\n\n${second}`);
    assert.deepEqual(onboardingVizIssues(content), [], JSON.stringify(between));
    assert.deepEqual(scanVizSources(content)[0].roles, ["marked", "joined"]);
  }
});

test("结构问题各报一条，页面同时退回原表", () => {
  const base = `# テスト\n\n## 五分钟速读\n\n- 一句。\n\n## 七站\n\n<!-- viz:stations cover hub -->\n\n| 站 | 对应产品 | 谁在操作 |\n|---|---|---|\n| 1 采访 | [[入职分册_06_テスト入力\\|テスト入力]] | 记者 |\n| 2 编辑 | 同上 | 编辑 |\n\n## 另一张\n\n| 方向 | 对方 | 传什么 |\n|---|---|---|\n| 进 | 记者 | 稿件 |\n`;
  assert.deepEqual(onboardingVizIssues(base), []);
  const cases = [
    ["未知类型", base.replace("viz:stations cover hub", "viz:pie cover"), "不认识的图种「pie」"],
    ["标记后面不是表", base.replace("<!-- viz:stations cover hub -->\n", "<!-- viz:stations cover hub -->\n\n这一句挡在中间。\n"), "下面不是表格"],
    ["缺必需列", base.replace("| 站 | 对应产品 | 谁在操作 |", "| 站 | 产品 | 谁在操作 |"), "缺「对应产品」列"],
    ["重复 cover", base.replace("## 另一张\n\n", "## 另一张\n\n<!-- viz:io cover -->\n"), "一册只能有一张封面图"],
    ["参数非法", base.replace("viz:stations cover hub", "viz:stations cover hub=main"), "hub 只能单写"],
    ["参数名不认识", base.replace("viz:stations cover hub", "viz:stations cover colour=red"), "不认识的参数「colour=」"],
    ["写法不对", base.replace("<!-- viz:stations cover hub -->", "<!-- viz: stations cover -->"), "写法不对"],
    ["附表找不到主表", base.replace("## 另一张\n\n", "## 另一张\n\n<!-- viz:day-events -->\n").replace("| 方向 | 对方 | 传什么 |", "| 时刻 | 在做什么 |").replace("| 进 | 记者 | 稿件 |", "| 8:00 | 采访 |"), "找不到它的主表（day）"],
  ];
  for (const [label, content, expected] of cases) {
    const issues = onboardingVizIssues(content);
    assert.equal(issues.filter((issue) => issue.includes(expected)).length, 1, `${label}：${JSON.stringify(issues)}`);
  }
  // 结构有问题的来源照样交给页面，带着原因；build 直接按这个原因失败。
  const missing = scanVizSources(cases[2][1])[0];
  assert.equal(missing.error, "缺「对应产品」列");
  assert.deepEqual(vizInlinePlan([missing], missing.tables[0].line), { kind: "draw", source: missing });
  assert.deepEqual(buildViz(missing, { chapterId: "入职分册_01_テスト業務", today: "2026-12-21", milestones: [] }), { ok: false, reason: "缺「对应产品」列" });
  const twoCovers = scanVizSources(cases[3][1]);
  assert.equal(twoCovers[0].error, null, "第一张封面图照常画");
  assert.match(twoCovers[1].error, /一册只能有一张封面图/);
  const orphan = scanVizSources(cases[7][1]).find((source) => source.marker.type === "day-events");
  assert.match(orphan.error, /找不到它的主表/);
});

test("参数：引号里可以有空格；calendar 的窗口必填且有先后；附表不能上封面", () => {
  assert.deepEqual(parseVizMarker("<!-- viz:day cover hub=side infer me=\"我\" title=\"早报 和晚报\" -->"),
    { type: "day", flags: ["cover", "infer"], params: { hub: "side", me: "我", title: "早报 和晚报" }, problems: [] });
  assert.equal(parseVizMarker("<!-- 普通注释 -->"), null);
  const calendar = (params) => `# T\n\n## 五分钟速读\n\n- 一句。\n\n## 日历\n\n<!-- viz:calendar ${params} -->\n| 日期 | 报纸 | 类型 |\n|---|---|---|\n| 2026-12-31 | テスト新聞 | 休刊 |\n`;
  assert.deepEqual(onboardingVizIssues(calendar("cover from=2026-12-21 to=2027-01-17")), []);
  assert.ok(onboardingVizIssues(calendar("cover from=2026-12-21")).some((issue) => issue.includes("calendar 要写 to=")));
  assert.ok(onboardingVizIssues(calendar("from=2027-01-17 to=2026-12-21")).some((issue) => issue.includes("from= 不能晚于 to=")));
  assert.ok(onboardingVizIssues(calendar("from=2026-02-30 to=2027-01-17")).some((issue) => issue.includes("真实存在")));
  const legend = CUSTOMERS.replace("<!-- viz:waffle-legend -->", "<!-- viz:waffle-legend cover -->");
  assert.ok(onboardingVizIssues(legend).some((issue) => issue.includes("waffle-legend 是附表，不能写 cover")));
  const scopeOnIo = `# T\n\n## 五分钟速读\n\n- 一句。\n\n## 进出\n\n<!-- viz:io scope=chapter -->\n| 方向 | 对方 |\n|---|---|\n| 进 | 记者 |\n`;
  assert.ok(onboardingVizIssues(scopeOnIo).some((issue) => issue.includes("io 不能用 scope=chapter")));
});

test("me= 只能写表里已有的名字", () => {
  const day = (me) => `# T\n\n## 五分钟速读\n\n- 一句。\n\n## 一天\n\n<!-- viz:day cover me="${me}" -->\n| 对象 | 阶段 | 开始 | 结束 |\n|---|---|---|---|\n| 早报 | 采访 | 8:00 | 14:00 |\n| 我 | 上班 | 13:45 | 17:45 |\n`;
  assert.deepEqual(onboardingVizIssues(day("我")), []);
  assert.ok(onboardingVizIssues(day("别人")).some((issue) => issue.includes("me=「别人」在「对象」列里找不到")));
});

test("标题和图例里写的家数、条数与表格行数比对", () => {
  assert.ok(onboardingVizIssues(CUSTOMERS.replace("## 地方紙 2 家", "## 地方紙 3 家")).some((issue) => issue.includes("写的是 3 家，表格里有 2 行")));
  assert.ok(onboardingVizIssues(CUSTOMERS.replace("### 建设：1 家", "### 建设：2 家")).some((issue) => issue.includes("「建设：2 家」")));
  assert.ok(onboardingVizIssues(CUSTOMERS.replace("## 専門紙・業界紙 2 家", "## 専門紙・業界紙 5 家")).some((issue) => issue.includes("写的是 5 家，表格里有 2 行")), "H2 写的是下面几组的合计");
  const swapped = onboardingVizIssues(CUSTOMERS.replace("| テスト医療新聞 | ③ |", "| テスト医療新聞 | ① |"));
  assert.deepEqual(swapped, ["图例「①」写的是 1 家，表格里算出 2 家", "图例「③」写的是 1 家，表格里算出 0 家"]);
  const timeline = (count) => `# T\n\n## 五分钟速读\n\n- 一句。\n\n## テスト社的 ${count} 条\n\n<!-- viz:timeline cover scope=chapter -->\n| 年月 | 事件 |\n|---|---|\n| 1990.04 | 成立 |\n| 2001 | 改名 |\n`;
  assert.deepEqual(onboardingVizIssues(timeline(2)), []);
  assert.deepEqual(onboardingVizIssues(timeline(3)), ["标题「テスト社的 3 条」写的是 3 条，表格里有 2 行"]);
});

test("原位画法：waffle 照原表，words 每张表各画一张，没标记的表不管", () => {
  const [waffle] = scanVizSources(CUSTOMERS);
  for (const table of waffle.tables) assert.equal(vizInlinePlan([waffle], table.line), null);
  const words = `# T\n\n## 五分钟速读\n\n- 一句。\n\n## 首周的词\n\n<!-- viz:words cover scope=chapter preset="首周先记" -->\n| 語句 | 読み | 中文意思 |\n|---|---|---|\n| 降版 | こうはん | 版面确定 |\n\n### 容易误解的\n\n| 词 | 容易想成 | 在报社里是 |\n|---|---|---|\n| 整理 | 收拾 | 编辑版面 |\n\n| 方向 | 对方 |\n|---|---|\n| 进 | 记者 |\n`;
  const [source] = scanVizSources(words);
  assert.equal(source.tables.length, 2);
  const first = vizInlinePlan([source], source.tables[0].line);
  const second = vizInlinePlan([source], source.tables[1].line);
  assert.deepEqual([first.kind, first.source.tables.length, first.source.roles], ["draw", 1, ["marked"]]);
  assert.deepEqual([second.kind, second.source.tables[0].line, second.source.roles], ["draw", source.tables[1].line, ["absorbed"]]);
  assert.equal(second.source.marker.params.preset, "首周先记");
  const other = scanVizSources(words).length;
  assert.equal(other, 1);
  assert.equal(vizInlinePlan([source], 9999), null);
  assert.deepEqual(vizPlacements([source]), { cover: source, hub: null, side: [] });
  // 同一块里第二个标记只用于封面和主题页，原位按第一个画。
  const stacked = words.replace("<!-- viz:words cover scope=chapter preset=\"首周先记\" -->", "<!-- viz:words scope=chapter -->\n<!-- viz:words cover hub=side -->");
  const both = scanVizSources(stacked);
  assert.deepEqual(both.map((item) => item.marker.inline), [true, false]);
  assert.equal(vizPlacements(both).cover, both[1]);
  assert.deepEqual(vizPlacements(both).side, [both[1]]);
});

test("单元格工具：分册双链、空格子、按顶层切分、括注、档位前缀、标题里的数", () => {
  const cell = vizCell(" **新聞**（しんぶん）[^x]和 [[20_求職/テスト/入职准备/入职分册_04_テスト配信#读者这边\\|テスト配信]]、[[別のノート]] ");
  assert.equal(cell.text, "新聞（しんぶん）和 テスト配信、別のノート");
  assert.deepEqual(cell.links.map((link) => [link.chapterId, link.section, link.label]), [["入职分册_04_テスト配信", "读者这边", "テスト配信"], [null, null, "別のノート"]]);
  assert.equal(firstChapterLink([vizCell("同上"), cell]).chapterId, "入职分册_04_テスト配信");
  assert.equal(firstChapterLink([vizCell("同上")]), null);
  assert.equal(chapterIdOfTarget("入职分册_01_テスト業務.md"), "入职分册_01_テスト業務");
  assert.equal(chapterIdOfTarget(""), null);
  for (const blank of ["", " — ", "-", "－"]) assert.ok(isBlankCell(blank), blank);
  assert.ok(!isBlankCell(vizCell("推断")));
  assert.deepEqual(splitTopLevel("标签（AWS、GCP）、实测、「甲、乙」"), ["标签（AWS、GCP）", "实测", "「甲、乙」"]);
  assert.deepEqual(splitTrailingNote("推断（AWS）"), { main: "推断", note: "AWS" });
  assert.deepEqual(splitTrailingNote("（只有括注）"), { main: "（只有括注）", note: "" });
  assert.equal(prefixTier("标签外的线索", ["标签", "标签外"]), 1);
  assert.equal(prefixTier("实测", ["标签", "旧官网"]), -1);
  assert.deepEqual(statedCount("建设、住宅、不动产：7 家", "家"), { name: "建设、住宅、不动产", count: 7 });
  assert.deepEqual(statedCount("テスト社的 24 条", "条"), { name: "テスト社", count: 24 });
  assert.deepEqual(statedCount("地方紙", "家"), { name: "地方紙", count: null });
});

test("围栏里的标记是示例，不扫也不报", () => {
  const content = "# T\n\n## 五分钟速读\n\n- 一句。\n\n## 写法\n\n```md\n<!-- viz:pie -->\n| a | b |\n|---|---|\n```\n";
  assert.deepEqual(scanVizSources(content), []);
  assert.deepEqual(onboardingVizIssues(content), []);
});
