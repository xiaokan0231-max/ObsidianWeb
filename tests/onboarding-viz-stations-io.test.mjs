import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { scanVizSources } from "../lib/onboarding-viz-spec.ts";
import { build as buildStations, parseStationWords } from "../lib/onboarding-viz/stations.ts";
import { build as buildIo } from "../lib/onboarding-viz/io.ts";
import { loadAppModule } from "./helpers/render-tsx.mjs";

// 全部是虚构的报社和分册：真实的公司、产品、报社名只在 vault 里。
const STATIONS_CHAPTER = `# テスト新聞の一天

## 五分钟速读

- 稿件过七站。

## 一条稿件要过 7 站

<!-- viz:stations cover hub -->
| 站 | 谁在操作 | 产出什么 | 对应产品 | 可能听到的词（推断） |
|---|---|---|---|---|
| 1 采访 | 记者[^a] | 原稿 | [[入职分册_06_テスト入稿\\|テスト入稿]]；登数据的报社还用 [[入职分册_07_テスト数据\\|テスト数据]] | **取材**（しゅざい）＝采访、出稿＝交稿 |
| 2 审稿 | デスク | 批准的稿件 | [[入职分册_06_テスト入稿\\|テスト入稿]] | デスク＝审稿的编辑 |
| 3 組版 | 整理記者 | 一整面 | [[入职分册_02_テスト組版\\|テスト組版]] | **割付**（わりつけ）＝定位置、大小、**降版**（こうはん）＝定稿送印 |
| 4 拆篇 | — | 一篇篇记事 | 組版与[[入职分册_03_テスト配信\\|テスト配信]]的交界 | — |
| 5 配信 | 编辑 | 改好的记事 | [[入职分册_03_テスト配信\\|テスト配信]] | |
| 6 电子版 | 报社 | 页面 | [[入职分册_04_テスト電子版\\|テスト電子版]] | |
| 7 读者 | 订户 | 看到的版面 | 同上 | |

<!-- viz:stations-extra -->
| 路线 | 从 | 到 | 说明 |
|---|---|---|---|
| **即時配信**（そくじはいしん） | 2 | 6 | 不等纸面 |
| 紙面出力 | 3 | 校閲、印刷所 | 送去校对和印刷 |
| 写错的路线 | 9 | 1 | |

[^a]: テスト新聞の採用ページ。
`;

const IO_CHAPTER = `# テスト組版

## 五分钟速读

- 进来四样，出去三样。

## 输入从哪来，输出到哪去

<!-- viz:io cover -->
| 方向 | 对方 | 传什么 | 接着看 |
|---|---|---|---|
| 进 | [[入职分册_06_テスト入稿\\|テスト入稿]] | 批准过的记事[^a] | |
| 进 | 文本文件、Word | 复制粘贴的稿件 | |
| 进 | 广告入稿 | 广告数据 | |
| 进 | ① 数据库 | 下载的数据 | [[入职分册_07_テスト数据\\|第 7 册]] |
| 出 | 读者 | 版面画面 | |
| 出 | 读者 | 打印和下载的文件 | |
| 出 | 读者的邮箱 | 同上。只写了通知 | |

[^a]: テスト新聞の製品ページ。
`;

const OUT_ONLY_CHAPTER = `# テスト入稿

## 稿子往两边走

<!-- viz:io cover -->
| 方向 | 对方 | 什么时候 |
|---|---|---|
| 出 | [[入职分册_02_テスト組版\\|テスト組版]] | デスク批准之后 |
| 出 | [[入职分册_04_テスト電子版\\|テスト電子版]] | 不等纸面 |
`;

const CTX = { chapterId: "入职分册_01_テスト業務", today: "2026-12-21", milestones: [] };
const sourceOf = (content, type) => scanVizSources(content).find((source) => source.marker.type === type);
const stationsModel = () => buildStations(sourceOf(STATIONS_CHAPTER, "stations"), CTX);

/** 只改一张表的一节：测试里拼出各种写坏的表。 */
function ioChapter(rows, head = "| 方向 | 对方 | 传什么 |\n|---|---|---|") {
  return `# テスト\n\n## 进出\n\n<!-- viz:io -->\n${head}\n${rows.join("\n")}\n`;
}

// ── stations：build ─────────────────────────────────────────────────────

test("七站：站号和站名分开，其余格取纯文字", () => {
  const result = stationsModel();
  assert.equal(result.ok, true);
  const { stations, labels } = result.model;
  assert.deepEqual(stations.map((station) => [station.no, station.name]), [[1, "采访"], [2, "审稿"], [3, "組版"], [4, "拆篇"], [5, "配信"], [6, "电子版"], [7, "读者"]]);
  assert.equal(stations[0].who, "记者", "脚注号不进文字");
  assert.deepEqual(labels, { who: "谁在操作", output: "产出什么", products: "对应产品", words: "可能听到的词（推断）" });
  // 双链之外的说明留在全文里，展开时能看到。
  assert.equal(stations[3].productText, "組版与テスト配信的交界");
  assert.match(result.summary, /^7 站依次是：1 采访 → 2 审稿/);
});

test("产品段：相邻同一册合成一段，放不下的另起一条带", () => {
  const { segments } = stationsModel().model;
  assert.deepEqual(segments.map(({ label, start, end, lane }) => [label, start, end, lane]), [
    ["テスト入稿", 0, 1, 0],
    ["テスト数据", 0, 0, 1],
    ["テスト組版", 2, 2, 0],
    // 第 4 站的格里只有「テスト配信」一个双链，所以和第 5 站接成一段。
    ["テスト配信", 3, 4, 0],
    ["テスト電子版", 5, 5, 0],
  ]);
  assert.equal(segments.find((segment) => segment.label === "テスト入稿").chapterId, "入职分册_06_テスト入稿");
});

test("「同上」不当作链接：不画产品，也不照上一站猜，只提示作者写全", () => {
  const result = stationsModel();
  const reader = result.model.stations[6];
  assert.deepEqual(reader.products, []);
  assert.equal(reader.productText, "同上");
  assert.ok(result.model.segments.every((segment) => segment.end < 6 && segment.label !== "同上"));
  assert.ok(result.warnings.some((warning) => /第 7 站的「对应产品」写的是「同上」/.test(warning)));
});

test("隔了一站再出现的同一册是新的一段", () => {
  const content = `# テスト\n\n## 三站\n\n<!-- viz:stations -->\n| 站 | 对应产品 |\n|---|---|\n| 1 甲 | [[入职分册_02_テスト\\|テスト]] |\n| 2 乙 | — |\n| 3 丙 | [[入职分册_02_テスト\\|テスト]] |\n`;
  const result = buildStations(sourceOf(content, "stations"), CTX);
  assert.deepEqual(result.model.segments.map(({ start, end, lane }) => [start, end, lane]), [[0, 0, 0], [2, 2, 0]]);
  assert.deepEqual(result.model.stations[1].words, [], "没有词这一列时为空");
});

test("近路表：「到」是数字画弧，是文字画向下的分支；读不出的行跳过并提示", () => {
  const result = stationsModel();
  const [arc, branch] = result.model.extras;
  assert.deepEqual({ ...arc }, { name: "即時配信", reading: "そくじはいしん", from: 2, to: 6, note: "不等纸面", start: 1, end: 5, lane: 0, line: arc.line });
  assert.deepEqual({ ...branch }, { name: "紙面出力", reading: "", from: 3, to: "校閲、印刷所", note: "送去校对和印刷", start: 2, end: 2, lane: 0, line: branch.line });
  assert.equal(result.model.extras.length, 2);
  assert.ok(result.warnings.some((warning) => /近路表第 3 行「从」写的是「9」/.test(warning)));
  assert.match(result.summary, /即時配信从第 2 站直接到第 6 站；紙面出力从第 3 站分出，去往校閲、印刷所。$/);
});

test("词按「、」切，没有「＝」的片段并回上一项；读音从假名括注里拆出来", () => {
  const { stations } = stationsModel().model;
  assert.deepEqual(stations[0].words, [{ term: "取材", reading: "しゅざい", meaning: "采访" }, { term: "出稿", reading: "", meaning: "交稿" }]);
  assert.deepEqual(stations[2].words, [{ term: "割付", reading: "わりつけ", meaning: "定位置、大小" }, { term: "降版", reading: "こうはん", meaning: "定稿送印" }]);
  assert.deepEqual(parseStationWords("「ログインできない」＝登录不了、バックナンバー＝过刊"), [
    { term: "「ログインできない」", reading: "", meaning: "登录不了" },
    { term: "バックナンバー", reading: "", meaning: "过刊" },
  ]);
  // 「—」是没有词，不是一个叫「—」的词。
  assert.deepEqual(parseStationWords("—"), []);
  assert.deepEqual(stations[3].words, []);
});

test("能读出站号的行少于一半：整张图失败，退回原表", () => {
  const content = `# テスト\n\n## 三站\n\n<!-- viz:stations -->\n| 站 | 对应产品 |\n|---|---|\n| 采访 | — |\n| 第二站 | — |\n| 3 丙 | — |\n`;
  const result = buildStations(sourceOf(content, "stations"), CTX);
  assert.equal(result.ok, false);
  assert.match(result.reason, /不到一半（1\/3）/);
  // 正好一半能读出不算「少于一半」：照画，读不出的行写进提示。
  const half = content.replace("| 3 丙 | — |", "| 3 丙 | — |\n| 4 丁 | — |");
  const drawn = buildStations(sourceOf(half, "stations"), CTX);
  assert.equal(drawn.ok, true);
  assert.equal(drawn.warnings.length, 2);
});

test("结构有问题的来源（缺列）按原因失败；附表坏了只提示，七站照画", () => {
  const missing = `# テスト\n\n## 缺列\n\n<!-- viz:stations -->\n| 站 | 谁在操作 |\n|---|---|\n| 1 甲 | 记者 |\n`;
  assert.deepEqual(buildStations(sourceOf(missing, "stations"), CTX), { ok: false, reason: "缺「对应产品」列" });
  const brokenExtra = STATIONS_CHAPTER.replace("| 路线 | 从 | 到 | 说明 |", "| 路线 | 从 | 去 | 说明 |");
  const result = buildStations(sourceOf(brokenExtra, "stations"), CTX);
  assert.equal(result.ok, true);
  assert.deepEqual(result.model.extras, []);
  assert.ok(result.warnings.some((warning) => /^近路表读不出：.*缺「到」列/.test(warning)));
});

// ── io：build ───────────────────────────────────────────────────────────

test("进出：左进右出，中间是本册短名；节点链接先看「对方」格，再看同一行其他格", () => {
  const result = buildIo(sourceOf(IO_CHAPTER, "io"), { ...CTX, chapterId: "入职分册_02_テスト組版", chapterShort: "テスト組版" });
  assert.equal(result.ok, true);
  const { center, ins, outs, labelName } = result.model;
  assert.equal(outs.length, 2, "两行「读者」合成一个");
  assert.equal(center, "テスト組版");
  assert.equal(labelName, "传什么");
  assert.deepEqual(ins.map((node) => [node.name, node.chapterId, node.label]), [
    ["テスト入稿", "入职分册_06_テスト入稿", "批准过的记事"],
    ["文本文件、Word", null, "复制粘贴的稿件"],
    ["广告入稿", null, "广告数据"],
    ["① 数据库", "入职分册_07_テスト数据", "下载的数据"],
  ]);
  assert.deepEqual(ins[3].details, [{ label: "接着看", text: "第 7 册" }]);
  assert.match(result.summary, /^テスト組版：进来 4 个：「テスト入稿」「文本文件、Word」/);
});

test("同一侧同名的对方合成一个节点，线上文字合在一起（两行「读者」）", () => {
  const { outs } = buildIo(sourceOf(IO_CHAPTER, "io"), CTX).model;
  assert.deepEqual(outs.map((node) => node.name), ["读者", "读者的邮箱"]);
  assert.equal(outs[0].label, "版面画面；打印和下载的文件");
  assert.equal(outs[0].lines.length, 2);
});

test("「同上」只是线上文字：不当作链接，不从上一行借分册", () => {
  const { outs } = buildIo(sourceOf(IO_CHAPTER, "io"), CTX).model;
  assert.equal(outs[1].label, "同上。只写了通知");
  assert.equal(outs[1].chapterId, null);
});

test("只有「出」时只有一侧；目录里没有短名时中间块用文件名去掉前缀", () => {
  const result = buildIo(sourceOf(OUT_ONLY_CHAPTER, "io"), { ...CTX, chapterId: "入职分册_06_テスト入稿" });
  assert.equal(result.ok, true);
  assert.deepEqual(result.model.ins, []);
  assert.equal(result.model.outs.length, 2);
  assert.equal(result.model.center, "テスト入稿");
  assert.equal(result.summary, "テスト入稿：送出 2 个：「テスト組版」「テスト電子版」。");
});

test("方向不是「进」「出」的行不画并提示；少于一半能读时整张失败", () => {
  const partly = buildIo(sourceOf(ioChapter(["| 进 | 甲 | 数据 |", "| 入 | 乙 | 数据 |", "| 出 | 丙 | 数据 |"]), "io"), CTX);
  assert.equal(partly.ok, true);
  assert.deepEqual(partly.model.ins.map((node) => node.name), ["甲"]);
  assert.deepEqual(partly.warnings, ["第 2 行的「方向」写的是「入」，只能写「进」或「出」，没画"]);
  const failed = buildIo(sourceOf(ioChapter(["| 进来 | 甲 | 数据 |", "| 出去 | 乙 | 数据 |", "| 出 | 丙 | 数据 |"]), "io"), CTX);
  assert.equal(failed.ok, false);
  assert.match(failed.reason, /不到一半（1\/3）/);
  const blankPeer = buildIo(sourceOf(ioChapter(["| 进 | — | 数据 |", "| 出 | 丙 | 数据 |"]), "io"), CTX);
  assert.deepEqual(blankPeer.warnings, ["第 1 行没写「对方」，没画"]);
});

// ── 画法 ────────────────────────────────────────────────────────────────

async function setup(locale = "zh-CN") {
  const viz = await loadAppModule("app/onboarding-viz/index.tsx");
  const stations = await loadAppModule("app/onboarding-viz/Stations.tsx");
  const io = await loadAppModule("app/onboarding-viz/Io.tsx");
  const { makeCopy } = await loadAppModule("app/onboarding-copy.ts");
  const chapters = [
    { id: "入职分册_01_テスト業務", number: 1, short: "テスト業務" },
    { id: "入职分册_02_テスト組版", number: 2, short: "テスト組版" },
    { id: "入职分册_06_テスト入稿", number: 6, short: "テスト入稿" },
  ];
  const ctx = { today: "2026-12-21", milestones: [], chapters, open() {}, t: makeCopy(locale) };
  const render = (content, type, props = {}) => renderToStaticMarkup(createElement(viz.VizBlock, { source: sourceOf(content, type), mode: "inline", ctx, content, ...props }));
  return { viz, stations, io, makeCopy, ctx, render };
}

test("七站图：站盒是按钮，弧、分支、产品段按站占栏，不画「同上」", async () => {
  const { render } = await setup();
  const html = render(STATIONS_CHAPTER, "stations", { chapterId: "入职分册_01_テスト業務" });
  assert.match(html, /<figure class="ob-viz" data-viz="stations" data-mode="inline"/);
  assert.equal((html.match(/class="ob-st-box" aria-expanded="false"/g) ?? []).length, 7);
  assert.match(html, /aria-label="第 3 站：組版"/);
  // 弧从第 2 站跨到第 6 站（第 2–6 栏），两脚各缩进半栏。
  assert.match(html, /class="ob-st-arc" data-dir="forward" style="grid-column:2 \/ 7;grid-row:1 \/ 2;--span:5"/);
  assert.match(html, /<b lang="zh-CN">即時配信<\/b><small>2→6<\/small>/);
  assert.match(html, /class="ob-st-branch" style="grid-column:3;grid-row:3 \/ 4"/);
  assert.match(html, /<small lang="zh-CN">紙面出力<\/small><span lang="zh-CN">校閲、印刷所<\/span>/);
  assert.match(html, /class="ob-st-seg" style="grid-column:1 \/ 3;grid-row:4"[^>]*aria-label="打开分册：テスト入稿（第 1–2 站）"/);
  assert.match(html, /class="ob-st-seg" style="grid-column:1 \/ 2;grid-row:5"[^>]*aria-label="打开分册：テスト数据（第 1 站）"/);
  assert.doesNotMatch(html, /打开分册：同上/);
  // 最后一站后面没有「→」。
  assert.equal((html.match(/class="ob-st-cell" data-next=""/g) ?? []).length, 6);
  assert.match(html, /class="sr-only" lang="zh-CN">7 站依次是/);
});

test("七站的展开面板：正文版有词 chip（悬停看读音），封面版不显示词", async () => {
  const { stations, ctx } = await setup();
  const model = stationsModel().model;
  const opened = [];
  const viewCtx = { ...ctx, openChapter: (id) => opened.push(id) };
  const panel = (mode, index = 2) => renderToStaticMarkup(createElement(stations.StationPanel, { id: "p", station: model.stations[index], model, mode, ctx: viewCtx, t: ctx.t, onClose() {} }));
  const inline = panel("inline");
  assert.match(inline, /<dt lang="zh-CN">可能听到的词（推断）<\/dt>/);
  assert.match(inline, /<li class="ob-viz-chip ob-st-word" title="わりつけ"><span class="ob-st-term" lang="ja">割付<\/span><span class="sr-only" lang="ja">（わりつけ）<\/span><span class="ob-st-meaning" lang="zh-CN">定位置、大小<\/span><\/li>/);
  assert.match(inline, /紙面出力：从第 3 站分出，去往校閲、印刷所/);
  assert.match(inline, /<button type="button" class="ob-viz-chip" aria-label="打开分册：テスト組版">テスト組版<\/button>/);
  assert.doesNotMatch(panel("cover"), /ob-st-word/);
  // 双链之外写了说明时，全文也列出来；只有产品名就不重复。
  assert.match(panel("inline", 3), /class="ob-st-remark" lang="zh-CN">組版与テスト配信的交界/);
  assert.doesNotMatch(panel("inline", 4), /ob-st-remark/);
});

test("七站画法拿到不像七站的模型时返回 null，外框退回原表", async () => {
  const { stations, io } = await setup();
  assert.equal(stations.default({ model: {}, mode: "inline", ctx: {} }), null);
  assert.equal(io.default({ model: { center: "x", ins: [], outs: [] }, mode: "inline", ctx: {} }), null);
});

test("进出图：两侧节点和箭头，有分册的节点是按钮，线上文字超过 18 字截断、悬停看全文", async () => {
  const { render } = await setup();
  const long = IO_CHAPTER.replace("| 广告数据 |", "| 一二三四五六七八九十一二三四五六七八九十 |");
  const html = render(long, "io", { chapterId: "入职分册_02_テスト組版" });
  assert.match(html, /<figure class="ob-viz" data-viz="io" data-mode="inline"/);
  // 栏宽、行高交给样式变量（紧凑版按图框宽度换），组件只排「进／连线／本册／连线／出」和行数。
  assert.match(html, /grid-template-columns:var\(--ob-io-node\) var\(--ob-io-wire\) var\(--ob-io-center\) var\(--ob-io-wire\) var\(--ob-io-node\);grid-template-rows:24px repeat\(8, calc\(var\(--ob-io-row\) \/ 2\)\)/);
  assert.match(html, /data-side="in"[^>]*><b>进<\/b><span>4<\/span>/);
  assert.match(html, /data-side="out"[^>]*><b>出<\/b><span>2<\/span>/);
  assert.match(html, /<small>02<\/small><strong>テスト<wbr\/><span class="ob-io-word">組版<\/span><\/strong>/);
  assert.match(html, /<button type="button" class="ob-io-node" data-side="in"[^>]*aria-label="进：テスト入稿（打开分册）"/);
  assert.match(html, /<div class="ob-io-node" data-side="out" style="grid-column:5;grid-row:4 \/ span 2" title="读者\n传什么：版面画面；打印和下载的文件">/);
  assert.match(html, /title="一二三四五六七八九十一二三四五六七八九十"><span aria-hidden="true" lang="zh-CN">一二三四五六七八九十一二三四五六七八…<\/span>/);
  // 出只有 2 个：上下各让出一行居中，连线落在第 2、3 行的中线（8 个半行里的第 3、5 个，37.5%、62.5%），行高变了也对得上。
  assert.match(html, /<line x1="0" y1="37.5%" x2="100%" y2="37.5%"/);
  assert.match(html, /<line x1="0" y1="62.5%" x2="100%" y2="62.5%"/);
  assert.match(html, /<marker id="ob-io-arrow-[A-Za-z0-9_-]+"/);
});

test("进出图紧凑版：每侧最多 4 格，多的写「+n」；线上文字窄框里收起，宽到放得下时才显示", async () => {
  const { render } = await setup();
  const rows = ["| 进 | 甲 | 一 |", "| 进 | 乙 | 二 |", "| 进 | 丙 | 三 |", "| 进 | 丁 | 四 |", "| 进 | 戊 | 五 |", "| 出 | 己 | 六 |"];
  const html = render(ioChapter(rows), "io", { chapterId: "入职分册_02_テスト組版", mode: "cover" });
  assert.match(html, /data-compact=""/);
  assert.equal((html.match(/class="ob-io-node" data-side="in"/g) ?? []).length, 4);
  assert.match(html, /data-more="" style="grid-column:1;grid-row:8 \/ span 2" title="丁；戊"><span aria-hidden="true">\+2<\/span><span class="sr-only">还有 2 个：丁；戊<\/span>/);
  assert.match(html, /<b>进<\/b><span>5<\/span>/, "表头写的是全部个数");
  // 线上文字照样写进页面（「+n」那格没有），收不收由样式按图框宽度决定。
  assert.equal((html.match(/class="ob-io-label"/g) ?? []).length, 4);
  assert.match(html, /<div class="ob-io-frame"><div class="ob-io" data-mode="cover" data-compact=""/);
  assert.doesNotMatch(html, /ob-io-go/);

  // 样式：卡片里（窄）收起线上文字；封面那种整栏宽的框里放出来，三栏照正文版的比例伸满，不再定死 600px 靠左。
  const css = readFileSync(new URL("../app/styles/onboarding-viz-io.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(css, /\.ob-io-frame \{[^}]*container: ob-io \/ inline-size;/);
  assert.match(css, /\n\.ob-io\[data-compact\] \.ob-io-label \{ display: none; \}/);
  const wide = css.match(/@container ob-io \(min-width: (\d+)px\) \{([\s\S]*?)\n\}/);
  assert.ok(wide && Number(wide[1]) >= 480, "只在放得下线上文字的宽框里显示");
  assert.match(wide[2], /\.ob-io\[data-compact\] \.ob-io-label \{ display: block; \}/);
  assert.match(wide[2], /--ob-io-wire: minmax\(64px, 1\.2fr\);/);
  assert.match(wide[2], /\.ob-io\[data-compact\] \.ob-io-name \{ display: -webkit-box; white-space: normal; \}/);
  // 选择器和紧凑版的规则一样具体，要排在它们后面才压得过（排前面时封面上的节点名照样只写一行）。
  for (const rule of [".ob-io[data-compact] .ob-io-node {", ".ob-io[data-compact] .ob-io-name {"]) assert.ok(css.indexOf(rule) < wide.index, `${rule} 要在容器查询前面`);
  assert.doesNotMatch(css, /max-width: 600px/);
});

test("进出图的节点名：卡片里只写一行、放不下整段省略，行高够的版本折两行等长；本册名在文字种类之间折", async () => {
  const { io, render } = await setup();
  // 4 字以内的汉字串当一个词：「試験札DB」只在汉字和字母之间折，不会折成「試験／札DB」。
  assert.deepEqual(io.centerNameParts("テスト組版システム"), [{ text: "テスト", word: false }, { text: "組版", word: true }, { text: "システム", word: false }]);
  assert.deepEqual(io.centerNameParts("試験札DB"), [{ text: "試験札", word: true }, { text: "DB", word: false }]);
  assert.deepEqual(io.centerNameParts("テスト-Digital"), [{ text: "テスト", word: false }, { text: "-Digital", word: false }]);
  // 长的汉字串（中文短语）照常可折。
  assert.deepEqual(io.centerNameParts("一二三四五六"), [{ text: "一二三四五六", word: false }]);
  const html = render(IO_CHAPTER, "io", { chapterId: "入职分册_02_テスト組版", mode: "cover" });
  assert.match(html, /<strong>テスト<wbr\/><span class="ob-io-word">組版<\/span><\/strong>/);

  const css = readFileSync(new URL("../app/styles/onboarding-viz-io.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  // 卡片里（窄的紧凑版）：一行、省略号；折两行再截断会出现「…原有…」，两行还挤在 30px 高的框里。
  const compactName = css.match(/\n\.ob-io\[data-compact\] \.ob-io-name \{([^}]*)\}/)[1];
  assert.match(compactName, /white-space: nowrap;/);
  assert.match(compactName, /text-overflow: ellipsis;/);
  // 行高 44 的版本：最多两行，两行等长，末字不单独掉行。
  const name = css.match(/\n\.ob-io-name \{([^}]*)\}/)[1];
  assert.match(name, /-webkit-line-clamp: 2;/);
  assert.match(name, /text-wrap: balance;/);
  assert.match(css, /\.ob-io-center strong \{[^}]*text-wrap: balance;/);
  assert.match(css, /\.ob-io-word \{ word-break: keep-all; \}/);
});

test("七站图的样式：站盒内容顶对齐，序号圈都在同一高度；站名折行两行等长；深色主题下框和箭头加亮", () => {
  const css = readFileSync(new URL("../app/styles/onboarding-viz-stations.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const block = (selector) => css.match(new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{([^}]*)\\}`))?.[1] ?? "";
  assert.match(block(".ob-st-box"), /justify-content: flex-start;/);
  assert.match(block(".ob-st-box"), /border: 1px solid var\(--ob-st-line\);/);
  assert.match(block(".ob-st-name"), /text-wrap: balance;/);
  // 深色主题：--line-cool 对卡面只有约 1.3:1，换成对深色面都 ≥3:1 的 --text-disabled。
  assert.match(block(':root:not([data-theme="light"]) .ob-st'), /--ob-st-line: var\(--text-disabled\);/);
  assert.match(block(".ob-st-cell[data-next]::after"), /border-left: 7px solid var\(--ob-st-arrow\);/);
});

test("只有「出」的进出图不留左边的空栏", async () => {
  const { render } = await setup();
  const html = render(OUT_ONLY_CHAPTER, "io", { chapterId: "入职分册_06_テスト入稿" });
  assert.match(html, /grid-template-columns:var\(--ob-io-center\) var\(--ob-io-wire\) var\(--ob-io-node\);/);
  assert.doesNotMatch(html, /data-side="in"/);
  assert.match(html, /class="ob-io-center" style="grid-column:1;grid-row:2 \/ 6"/);
});

test("日文界面：两侧表头、本册、站号说明换成日文；笔记里的文字照原样", async () => {
  const { render } = await setup("ja");
  const io = render(IO_CHAPTER, "io", { chapterId: "入职分册_02_テスト組版" });
  assert.match(io, /<b>入<\/b><span>4<\/span>/);
  assert.match(io, />この分冊</);
  assert.match(io, /aria-label="入：テスト入稿（分冊を開く）"/);
  const stations = render(STATIONS_CHAPTER, "stations", { chapterId: "入职分册_01_テスト業務" });
  assert.match(stations, /aria-label="工程3：組版"/);
  assert.match(stations, /aria-label="分冊を開く：テスト入稿（工程1–2）"/);
  assert.match(stations, /即時配信：工程2から工程6へ直行/);
});
