import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { scanVizSources } from "../lib/onboarding-viz-spec.ts";
import { loadAppModule } from "./helpers/render-tsx.mjs";

// 虚构的业务分册：一张七站表带标记，一张缺了必需列。真实的报社、产品名只在 vault 里。
const CHAPTER = `# テスト新聞の一日

## 五分钟速读

- 稿件过几站才印出来。

## 一条稿件怎么走

<!-- viz:stations cover hub infer -->
| 站 | 对应产品 | 谁在操作 |
|---|---|---|
| 1 采访 | [[入职分册_02_テスト\\|テスト组版]] | 记者 |
| 2 编辑 | [[入职分册_02_テスト\\|テスト组版]] | 编辑部 |

## 缺列的表

<!-- viz:stations -->
| 名称 | 对应产品 |
|---|---|
| テスト | — |
`;

const SOURCES = scanVizSources(CHAPTER);
const [STATIONS, BROKEN] = SOURCES;

async function setup(stubs = {}) {
  const viz = await loadAppModule("app/onboarding-viz/index.tsx", { stubs });
  const { makeCopy } = await loadAppModule("app/onboarding-copy.ts");
  const ctx = (locale = "zh-CN", open = () => {}) => ({ today: "2026-12-21", milestones: [], chapters: [], open, t: makeCopy(locale) });
  const render = (props) => renderToStaticMarkup(createElement(viz.VizBlock, { chapterId: "入职分册_01_テスト", mode: "inline", ctx: ctx(), ...props }));
  return { viz, ctx, render, makeCopy };
}

// 八种画法都已实现；要看「退回原表」这条路，就把画法换成一个还没实现的桩。
const UNBUILT = { "@/lib/onboarding-viz/index": { buildViz: () => ({ ok: false, reason: "未实现" }) } };

const ORIGINAL = () => createElement("table", { "data-original": "" }, createElement("tbody", null, createElement("tr", null, createElement("td", null, "原表还在"))));

test("画法还是桩时显示原表，上面一行说明读不出", async () => {
  assert.equal(STATIONS.error, null);
  const { render } = await setup(UNBUILT);
  const html = render({ source: STATIONS, renderDefault: ORIGINAL });
  assert.match(html, /class="ob-viz-unreadable">这张图读不出：未实现</);
  assert.match(html, /<table data-original="">.*原表还在/);
  assert.doesNotMatch(html, /<figure/);
});

test("结构有问题的表：原因照实写，原表照常显示", async () => {
  assert.match(BROKEN.error, /缺「站」列/);
  const { render } = await setup();
  const html = render({ source: BROKEN, renderDefault: ORIGINAL });
  assert.match(html, /这张图读不出：缺「站」列/);
  assert.match(html, /原表还在/);
});

test("封面、主题页不给原表时，按来源画一张纯文字表", async () => {
  const { render } = await setup(UNBUILT);
  const html = render({ source: STATIONS, mode: "cover" });
  assert.match(html, /data-mode="cover"/);
  assert.match(html, /<th scope="col">站<\/th>/);
  // 双链只留显示名，脚注号、加粗记号不进格子。
  assert.match(html, /<td>テスト组版<\/td>/);
  assert.match(html, /role="region" tabindex="0" aria-label="一条稿件怎么走"/);
});

// 带附表的分册：近路表和主表在同一节（第二张缺了「从」列，读不出），图例在自己的一节。
const WITH_COMPANIONS = `# テスト新聞の一日

## 一条稿件怎么走

<!-- viz:stations cover hub -->
| 站 | 对应产品 |
|---|---|
| 1 采访 | テスト组版 |
| 2 编辑 | テスト组版 |

<!-- viz:stations-extra -->
| 路线 | 从 | 到 | 说明 |
|---|---|---|---|
| 速报 | 1 | 2 | 不等版面 |

<!-- viz:stations-extra -->
| 路线 | 到 |
|---|---|
| 旧路 | 2 |

## 三档证据

<!-- viz:waffle-legend -->
| 档 | 依据 |
|---|---|
| 实测 | 打开网页看到的 |

## 客户

<!-- viz:waffle -->
| 报社 | 证据档 |
|---|---|
| テスト新聞 | 实测 |
`;

test("封面、主题页的原表连附表一起列：图里画了近路、图例，切到表也要找得到", async () => {
  const [withExtra, waffle] = scanVizSources(WITH_COMPANIONS);
  assert.deepEqual(withExtra.companions.map((companion) => companion.error), [null, "缺「从」列"]);
  const { render, ctx } = await setup(UNBUILT);
  const html = render({ source: withExtra, mode: "hub" });
  const regions = [...html.matchAll(/role="region" tabindex="0" aria-label="([^"]+)"/g)].map((match) => match[1]);
  // 主表在前，附表跟在后面；和图名同一节的附表只写「附表」。读不出的附表照样列：图上的「近路表读不出」说的就是它。
  assert.deepEqual(regions, ["一条稿件怎么走", "附表", "附表"]);
  assert.match(html, /<div class="ob-viz-title">附表<\/div><div class="ob-viz-table-scroll" role="region" tabindex="0" aria-label="附表" lang="zh-CN"><table class="ob-viz-table"><thead><tr><th scope="col">路线<\/th><th scope="col">从<\/th>/);
  assert.match(html, /<td>速报<\/td><td>1<\/td><td>2<\/td><td>不等版面<\/td>/);
  assert.match(html, /<td>旧路<\/td>/);

  // 图例写在自己的一节：小标题带上那一节的名字。
  const legend = render({ source: waffle, mode: "cover" });
  assert.match(legend, /<div class="ob-viz-title">图例：<span lang="zh-CN">三档证据<\/span><\/div>/);
  assert.match(legend, /aria-label="图例：三档证据"[^>]*><table class="ob-viz-table"><thead><tr><th scope="col">档<\/th>/);
  assert.ok(legend.indexOf("テスト新聞") < legend.indexOf("打开网页看到的"));
  assert.match(render({ source: waffle, mode: "cover", ctx: ctx("ja") }), /<div class="ob-viz-title">凡例：<span lang="zh-CN">三档证据<\/span><\/div>/);
});

test("日文界面：说明换成日文，原因里认得的词也换", async () => {
  const { viz, ctx } = await setup(UNBUILT);
  const html = renderToStaticMarkup(createElement(viz.VizBlock, { source: STATIONS, chapterId: "入职分册_01_テスト", mode: "inline", ctx: ctx("ja"), renderDefault: ORIGINAL }));
  assert.match(html, /この図は読み取れません：未実装/);
});

test("画得出来时：外框带标题、推断徽标、图｜表切换、读屏摘要和数不一致的提示", async () => {
  let built = null;
  const { render } = await setup({
    "@/lib/onboarding-viz/index": { buildViz: (source, context) => { built = context; return { ok: true, model: { stations: source.tables[0].rows.length }, summary: "两站的示意图", warnings: ["标题写的是 3 站，表格里有 2 行"] }; } },
    "./Stations": { default: ({ model, mode, ctx }) => createElement("div", { "data-drawn": model.stations, "data-mode": mode, "data-chapter": ctx.chapterId }) },
  });
  const html = render({ source: STATIONS, renderDefault: ORIGINAL, ctx: { today: "2026-12-21", milestones: [{ date: "2027-01-05", title: "初日" }], chapters: [{ id: "入职分册_01_テスト", short: "テスト新聞の一日" }], open() {}, t: (label) => label } });
  assert.deepEqual(built, { chapterId: "入职分册_01_テスト", chapterShort: "テスト新聞の一日", today: "2026-12-21", milestones: [{ date: "2027-01-05", title: "初日" }] });
  assert.match(html, /<figure class="ob-viz" data-viz="stations" data-mode="inline" data-shown="chart"/);
  assert.match(html, /class="ob-viz-title" lang="zh-CN">一条稿件怎么走</);
  assert.match(html, /class="ob-viz-badge" data-kind="infer">含推断</);
  assert.match(html, /<button type="button" aria-pressed="true">图<\/button><button type="button" aria-pressed="false">表<\/button>/);
  assert.match(html, /<div data-drawn="2" data-mode="inline" data-chapter="入职分册_01_テスト"><\/div>/);
  assert.match(html, /<figcaption id="[^"]+" class="sr-only" lang="zh-CN">两站的示意图<\/figcaption>/);
  assert.match(html, /<li>标题写的是 3 站，表格里有 2 行<\/li>/);
  // 默认显示图：原表要切到「表」才出现。
  assert.doesNotMatch(html, /原表还在/);
});

test("标题行：「图｜表」不换行；封面版和主题页的标题一行写不下就省略，悬停看全文", async () => {
  const stubs = {
    "@/lib/onboarding-viz/index": { buildViz: () => ({ ok: true, model: { stations: 1 }, summary: "", warnings: [] }) },
    "./Stations": { default: () => createElement("div", { "data-drawn": "" }) },
  };
  const { render } = await setup(stubs);
  const title = "一个很长很长、在三列卡片里一行放不下的图标题";
  // 正文里的图独占一行，标题可以折两行，不挂 title；封面版、主题页（产品组卡片里嵌的就是封面版）挂上全文。
  assert.match(render({ source: STATIONS, title, renderDefault: ORIGINAL }), /class="ob-viz-title" lang="zh-CN">一个很长/);
  for (const mode of ["cover", "hub"]) assert.match(render({ source: STATIONS, title, mode }), new RegExp(`class="ob-viz-title" lang="zh-CN" title="${title}">${title}<`));

  const css = readFileSync(new URL("../app/styles/onboarding-viz.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  // 切换掉到第二行时，同一排卡片里的图顶部对不齐。
  assert.match(css, /\n\.ob-viz-head \{[^}]*flex-wrap: nowrap;/);
  assert.match(css, /\n\.ob-viz-toggle \{[^}]*flex: none;/);
  assert.match(css, /\n\.ob-viz-head > \.ob-viz-title \{[^}]*min-width: 0;/);
  assert.match(css, /\.ob-viz:is\(\[data-mode="hub"\], \[data-mode="cover"\]\) > \.ob-viz-head > \.ob-viz-title \{[^}]*white-space: nowrap;[^}]*text-overflow: ellipsis;/);
});

test("画法返回 null：退回原表，说明还没有画法", async () => {
  const { render } = await setup({
    "@/lib/onboarding-viz/index": { buildViz: () => ({ ok: true, model: {}, summary: "", warnings: [] }) },
  });
  const html = render({ source: STATIONS, renderDefault: ORIGINAL });
  assert.match(html, /这张图读不出：这种图还没有画法/);
  assert.match(html, /原表还在/);
});

test("图里点一处：按正文拆页翻到表所在的那一页；没给正文时按 H2 找", async () => {
  let viewCtx = null;
  const opened = [];
  const stubs = {
    "@/lib/onboarding-viz/index": { buildViz: () => ({ ok: true, model: {}, summary: "", warnings: [] }) },
    "./Stations": { default: ({ ctx }) => { viewCtx = ctx; return createElement("i"); } },
  };
  const { render, ctx } = await setup(stubs);
  render({ source: STATIONS, content: CHAPTER, ctx: ctx("zh-CN", (location) => opened.push(location)) });
  viewCtx.openLine(STATIONS.tables[0].rowLines[1]);
  viewCtx.openLine(2);
  viewCtx.openChapter("入职分册_02_テスト");
  render({ source: STATIONS, ctx: ctx("zh-CN", (location) => opened.push(location)) });
  viewCtx.openLine(STATIONS.tables[0].line);
  assert.deepEqual(opened, [
    { kind: "chapter", id: "入职分册_01_テスト", section: "一条稿件怎么走" },
    { kind: "chapter", id: "入职分册_01_テスト", section: null },
    { kind: "chapter", id: "入职分册_02_テスト", section: null },
    { kind: "chapter", id: "入职分册_01_テスト", section: "一条稿件怎么走" },
  ]);
});

test("分类色按首次出现取 1..6，第 7 类起归灰，不循环", async () => {
  const { viz } = await setup();
  assert.deepEqual([0, 1, 5, 6, 12, -1].map(viz.vizCat), ["1", "2", "6", "other", "other", "other"]);
  const html = renderToStaticMarkup(createElement(viz.VizLegend, { label: "类型", items: [
    { key: "a", label: "休刊", cat: "1", count: 3 },
    { key: "b", label: "合并号", cat: "2", count: 1, pressed: false, onToggle() {} },
  ] }));
  assert.match(html, /<ul class="ob-viz-legend" aria-label="类型">/);
  assert.match(html, /<span class="ob-viz-key" data-cat="1"><span class="ob-viz-key-name">休刊<\/span><b>3<\/b><\/span>/);
  assert.match(html, /<button type="button" class="ob-viz-key" data-cat="2" aria-pressed="false">/);
});

test("页面环境：时间节点标题取纯文字，分册按目录顺序摊平", async () => {
  const { viz, makeCopy } = await setup();
  const view = {
    milestones: [{ date: "2027-01-05", title: [{ kind: "strong", children: [{ kind: "text", text: "初日" }] }], note: [] }],
    chapterGroups: [{ name: "业务", chapters: [{ id: "a" }] }, { name: "技术", chapters: [{ id: "b" }, { id: "c" }] }],
  };
  const open = () => {};
  const ctx = viz.vizRenderContext({ today: "2026-12-21", view, open, t: makeCopy("zh-CN") });
  assert.deepEqual(ctx.milestones, [{ date: "2027-01-05", title: "初日" }]);
  assert.deepEqual(ctx.chapters.map((chapter) => chapter.id), ["a", "b", "c"]);
  assert.equal(ctx.open, open);
});

test("文言：日文先查组件自己的表，再查共用表；同一张表拿到同一个函数", async () => {
  const { makeCopy, extendCopy, onboardingCopy } = await loadAppModule("app/onboarding-copy.ts");
  const ja = makeCopy("ja");
  assert.equal(onboardingCopy("ja"), ja);
  assert.equal(ja("约 {n} 分钟", { n: 12 }), "約12分");
  assert.equal(ja("没有对照的文言"), "没有对照的文言");
  assert.equal(ja("constructor"), "constructor");
  assert.equal(makeCopy("zh-CN")("约 {n} 分钟", { n: 12 }), "约 12 分钟");
  assert.equal(makeCopy("zh-CN")("{a} 和 {b}", { a: 1 }), "1 和 {b}");

  const PAGE_JA = { "本组分册": "このグループの分冊", "重试": "もう一度" };
  const page = extendCopy(ja, PAGE_JA);
  assert.equal(page("本组分册"), "このグループの分冊");
  assert.equal(page("重试"), "もう一度");
  assert.equal(page("总览"), "概要");
  assert.equal(extendCopy(ja, PAGE_JA), page);
  const deeper = extendCopy(page, { "主图": "メイン図" });
  assert.equal(deeper("主图"), "メイン図");
  assert.equal(deeper("本组分册"), "このグループの分冊");
  assert.equal(extendCopy(makeCopy("zh-CN"), PAGE_JA)("本组分册"), "本组分册");
  // 不是 makeCopy 造的函数认不出语言，原样用。
  const plain = (label) => `[${label}]`;
  assert.equal(extendCopy(plain, PAGE_JA), plain);
});
