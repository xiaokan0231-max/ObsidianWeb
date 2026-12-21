import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { locatableHeadings, readingPages } from "../lib/onboarding-pages.ts";
import { loadAppModule } from "./helpers/render-tsx.mjs";

// 虚构的分册。真实的报社、产品名只在 vault 里。
const WORDS = `---
title: テスト组版
---
# テスト组版

## 五分钟速读

- テスト组版把稿件拼成一页テスト新聞。[^a]
- 推断：越接近截稿，咨询越急。[^b]

<!-- viz:words cover -->
| 词 | 读法 | 中文意思 |
|---|---|---|
| 割付 | わりつけ | 定位置 |

## 先分清几个词

先说顺序。[^c]

### 割付

**割付**（わりつけ）是定位置。[^b]

### 大組

一整面。

### 小組

其中一小块。

| 报社 | 地区 | 刊行 | 产品 | 证据档 | 电子版 |
|---|---|---|---|---|---|
| **テスト新聞**（てすとしんぶん） | 東京 | 日刊[^c] | — | ③ | 有 |

推断：这样分是为了方便改版。

## 出问题时

### 接到消息时先问四件事

1. 哪份报纸。

## 产品对照

<!-- viz:matrix join=next -->
| 产品 | 语言 |
|---|---|
| テスト组版 | 标 |

| 产品 | 云 |
|---|---|
| テスト组版 | 实 |

## 公开信息里没有的

- 值班表。

[^a]: テスト新聞・会社案内
[^b]: 株式会社テスト・製品ページ
[^c]: テスト新聞・会社概要
`;

// 封面图放在后面一页：封面要另画「一图看懂」。
const FLOW = `# テスト配信

## 五分钟速读

- 稿件拆成一篇篇。

## 输入从哪来

<!-- viz:io cover -->
| 方向 | 对方 | 传什么 |
|---|---|---|
| 进 | テスト组版 | 版面 |
`;

const GROUP_A = "产品";
const GROUP_B = "词库";
const chapter = (id, title, group, number, minutes) => ({ id, path: `入职/${id}.md`, title, group, summary: [], minutes, number, short: title, subtitle: `${title}的副题` });
const CH_WORDS = chapter("入职分册_02_テスト组版", "テスト组版", GROUP_A, 2, 17);
const CH_FLOW = chapter("入职分册_03_テスト配信", "テスト配信", GROUP_A, 3, 15);
const CH_NEXT = chapter("入职分册_11_テスト词", "テスト词", GROUP_B, 11, 15);
const VIEW = {
  chapterGroups: [{ name: GROUP_A, chapters: [CH_WORDS, CH_FLOW] }, { name: GROUP_B, chapters: [CH_NEXT] }],
  asksByChapter: { [CH_WORDS.id]: [{ id: "Q02" }, { id: "Q11" }] },
  milestones: [],
};
const note = (item, content) => ({ path: item.path, stat: { ctime: 0, mtime: 0, size: content.length }, tags: [], frontmatter: {}, content });
const CACHE = new Map([[CH_WORDS.path, note(CH_WORDS, WORDS)], [CH_FLOW.path, note(CH_FLOW, FLOW)], [CH_NEXT.path, note(CH_NEXT, "# テスト词\n\n## 五分钟速读\n\n- 词。\n")]]);

const PAGES = readingPages(WORDS);
const HEADINGS = locatableHeadings(WORDS);

// 可视化按类型画在别的包里；这里只看阅读器交给它什么。
function StubViz({ source, mode, renderDefault }) {
  return React.createElement("div", { "data-stub-viz": source.marker.type, "data-mode": mode }, renderDefault ? renderDefault() : null);
}
const stubCtx = ({ today, view, open, t }) => ({ today, milestones: [], chapters: view.chapterGroups.flatMap((group) => group.chapters), open, t });

async function setup({ drawn = false, full = false, globals = {}, react = {} } = {}) {
  const stubs = {
    "./onboarding-viz/index": { VizBlock: StubViz, vizRenderContext: stubCtx },
    "@/lib/onboarding-viz/index": { buildViz: () => drawn ? { ok: true } : { ok: false, reason: "未实现" } },
  };
  // 服务端渲染只读 getServerSnapshot（恒为分页）；全文模式改用客户端读到的值。
  const overrides = full ? { useSyncExternalStore: (_subscribe, get) => get(), ...react } : react;
  if (Object.keys(overrides).length) stubs.react = { ...React, ...overrides };
  const reader = await loadAppModule("app/onboarding-reader.tsx", { stubs, globals });
  const { makeCopy } = await loadAppModule("app/onboarding-copy.ts");
  const progressModule = await loadAppModule("app/onboarding-progress.ts");
  if (full) reader.writeReadingMode("full");
  const render = ({ chapter: item = CH_WORDS, section = null, read = {}, locale = "zh-CN", opened = [], cache = CACHE } = {}) => {
    const data = { chapters: read, last: "" };
    const progress = {
      data, persistent: true,
      chapterState: (id) => progressModule.onboardingChapterState(data, id),
      markRead() {}, setLast() {}, clear() {}, latest: () => null,
    };
    return renderToStaticMarkup(React.createElement(reader.default, {
      chapter: item, view: VIEW, location: { kind: "chapter", id: item.id, section }, cache, source: note(CH_WORDS, ""),
      progress, today: "2026-12-21", open: (location) => opened.push(location), onWikiLink() {}, t: makeCopy(locale),
    }));
  };
  return { reader, render };
}

const loaded = await setup();
const { resolveReaderSection, nextReaderNav, readerPageIndex, INITIAL_READER_NAV, arrowKeysOwnedBy, inferParagraphKind } = loaded.reader;
const at = (section) => ({ kind: "chapter", id: CH_WORDS.id, section });

test("页键、H2–H4 标题、找不到三种情况分开换算", () => {
  assert.deepEqual(PAGES.map((page) => page.key), ["五分钟速读", "先分清几个词", "出问题时", "产品对照", "公开信息里没有的"]);
  assert.deepEqual(resolveReaderSection(PAGES, HEADINGS, null), { index: 0, headingId: null, missing: null });
  assert.deepEqual(resolveReaderSection(PAGES, HEADINGS, "出问题时"), { index: 2, headingId: null, missing: null });
  const h3 = HEADINGS.find((heading) => heading.text === "接到消息时先问四件事");
  assert.deepEqual(resolveReaderSection(PAGES, HEADINGS, "接到消息时先问四件事"), { index: 2, headingId: h3.id, missing: null });
  assert.deepEqual(resolveReaderSection(PAGES, HEADINGS, "不存在的节"), { index: -1, headingId: null, missing: "不存在的节" });
});

test("跨册来的 H3：翻到所在的 H2 页，地址改成那一页，改回来的地址不算新跳转", () => {
  const first = nextReaderNav(INITIAL_READER_NAV, at("接到消息时先问四件事"), PAGES, HEADINGS);
  assert.equal(first.index, 2);
  assert.match(first.headingId, /^doc-h-\d+$/);
  assert.equal(first.redirect, "出问题时");
  assert.equal(first.seq, 1);
  const back = nextReaderNav(first, at("出问题时"), PAGES, HEADINGS);
  assert.equal(back.seq, 1, "地址修正回来不再定位，已经跳到的 H3 不会被拉回页首");
  assert.equal(back.headingId, first.headingId);
  assert.equal(back.redirect, undefined);
  // 同一个对象不重算；同一个小节的新对象（再点一次）重新定位。
  assert.equal(nextReaderNav(back, back.location, PAGES, HEADINGS), back);
  const again = nextReaderNav(back, at("出问题时"), PAGES, HEADINGS);
  assert.equal(again.seq, 2);
  assert.equal(again.headingId, null);
});

test("找不到的节：刚进这一册回封面并提示；在本册里点到的失效链接原地提示", () => {
  const arrive = nextReaderNav(INITIAL_READER_NAV, at("旧的节名"), PAGES, HEADINGS);
  assert.deepEqual([arrive.index, arrive.notice], [0, { section: "旧的节名", here: false }]);
  assert.equal(arrive.redirect, null, "地址改回封面");
  const settled = nextReaderNav(arrive, at(null), PAGES, HEADINGS);
  assert.deepEqual(settled.notice, { section: "旧的节名", here: false }, "回到封面后提示还在");
  const reading = nextReaderNav(settled, at("先分清几个词"), PAGES, HEADINGS);
  const broken = nextReaderNav(reading, at("没有这一节"), PAGES, HEADINGS);
  assert.equal(broken.index, 1);
  assert.deepEqual(broken.notice, { section: "没有这一节", here: true });
  assert.equal(broken.redirect, "先分清几个词", "地址改回当前这一页");
  const kept = nextReaderNav(broken, at("先分清几个词"), PAGES, HEADINGS);
  assert.deepEqual([kept.index, kept.seq, kept.notice], [1, broken.seq, { section: "没有这一节", here: true }]);
});

test("先显示缓存旧稿、后台换成新稿：地址没变时按页键重新找页，不显示成别的节，也不算新跳转", () => {
  const OLD = "# テスト\n\n## 五分钟速读\n\n- a\n\n## 甲\n\n一\n\n## 乙\n\n二\n";
  const NEW = "# テスト\n\n## 五分钟速读\n\n- a\n\n## 新加的一节\n\n零\n\n## 甲\n\n一\n\n## 乙\n\n二\n";
  const GONE = "# テスト\n\n## 五分钟速读\n\n- a\n\n## 甲\n\n一\n";
  const [oldPages, newPages, gonePages] = [OLD, NEW, GONE].map(readingPages);
  const location = at("乙");
  const cached = nextReaderNav(INITIAL_READER_NAV, location, oldPages, locatableHeadings(OLD));
  assert.deepEqual([cached.index, cached.key], [2, "乙"]);
  // 同一个 location 对象、正文换了版：中间插进一节后，「乙」挪到第 4 页。
  const fresh = nextReaderNav(cached, location, newPages, locatableHeadings(NEW));
  assert.equal(newPages[fresh.index].key, "乙", "显示的还是地址里的那一节");
  assert.equal(readerPageIndex(fresh, newPages), fresh.index);
  assert.equal(fresh.seq, cached.seq, "不是新跳转：不再滚动、抢焦点");
  assert.equal(nextReaderNav(fresh, location, newPages, locatableHeadings(NEW)), fresh, "同一版正文不再重算");
  // 地址修正回来的那一次也按新稿找页。
  const viaRedirect = nextReaderNav({ ...cached, redirect: "乙" }, at("乙"), newPages, locatableHeadings(NEW));
  assert.equal(newPages[viaRedirect.index].key, "乙");
  // 这一节在新稿里没了：沿用原页号，不越界。
  assert.equal(readerPageIndex(cached, gonePages), gonePages.length - 1);
  // 封面不管正文怎么变都是第一页。
  assert.equal(readerPageIndex(nextReaderNav(INITIAL_READER_NAV, at(null), oldPages, []), newPages), 0);
  // 本册里点到失效链接：留在的「当前这一页」也按页键认，地址改回它。
  const broken = nextReaderNav(cached, at("没有这一节"), newPages, locatableHeadings(NEW));
  assert.equal(newPages[broken.index].key, "乙");
  assert.equal(broken.redirect, "乙");
});

test("方向键：输入框、能横向滚动的表格区、带方向键的控件里不翻页", () => {
  const inside = (selector, found = {}) => ({ tagName: "DIV", closest: (query) => query.split(", ").includes(selector) ? found : null });
  assert.equal(arrowKeysOwnedBy({ tagName: "INPUT" }), true);
  assert.equal(arrowKeysOwnedBy({ tagName: "TEXTAREA" }), true);
  assert.equal(arrowKeysOwnedBy(inside("[role=region]", { scrollWidth: 1200, clientWidth: 804 })), true, "宽表能横向滚动，方向键留给表");
  assert.equal(arrowKeysOwnedBy(inside("[role=slider]")), true);
  assert.equal(arrowKeysOwnedBy({ tagName: "BUTTON", closest: () => null }), false);
  assert.equal(arrowKeysOwnedBy(null), false);
});

test("方向键：点过不能横向滚动的表格后照样翻页", () => {
  // 正文每张表都是 tabIndex=0 的 role=region，点一下单元格焦点就落在表上；≤6 列的表不会横向溢出。
  const region = { scrollWidth: 804, clientWidth: 804 };
  const cell = { tagName: "TD", closest: (query) => query.split(", ").includes("[role=region]") ? region : null };
  assert.equal(arrowKeysOwnedBy(cell), false);
});

/** 服务端渲染一次，再手动跑收集到的 effect，取出阅读器挂在 window 上的 keydown 处理函数。 */
async function keyboardOf({ full, section = null }) {
  const effects = [];
  const listeners = new Map();
  const window = { addEventListener: (type, listener) => listeners.set(type, listener), removeEventListener() {} };
  const { render } = await setup({ full, globals: { window, document: { querySelector: () => null } }, react: { useEffect: (effect) => { effects.push(effect); } } });
  const opened = [];
  render({ section, opened });
  for (const effect of effects) effect();
  const press = (key) => {
    let prevented = false;
    listeners.get("keydown")?.({ key, target: { tagName: "BODY", closest: () => null }, isComposing: false, keyCode: 0, preventDefault() { prevented = true; } });
    return prevented;
  };
  return { listening: listeners.has("keydown"), press, opened };
}

test("分页模式：→ 翻到下一节", async () => {
  const { press, opened } = await keyboardOf({ full: false });
  assert.equal(press("ArrowRight"), true);
  assert.deepEqual(opened, [{ kind: "chapter", id: CH_WORDS.id, section: "先分清几个词" }]);
});

test("全文模式不接管 ←／→：滚动时地址里的小节不跟着变，按它算前后节会把读者拉回旧位置", async () => {
  for (const section of [null, "公开信息里没有的"]) {
    const { listening, press, opened } = await keyboardOf({ full: true, section });
    assert.equal(listening, false);
    assert.equal(press("ArrowRight"), false, "方向键交还给浏览器");
    assert.equal(press("ArrowLeft"), false);
    assert.deepEqual(opened, [], "停在最后一节时按 → 也不会离开本册");
  }
});

test("推断段落只认开头的「推断：」「推断（」", () => {
  assert.equal(inferParagraphKind("推断：越接近截稿越急。"), "infer");
  assert.equal(inferParagraphKind("推断（2026）：这样分。"), "infer");
  assert.equal(inferParagraphKind("这里写的不是推断：只是引用。"), undefined);
});

/** 按顶层逗号拆选择器：:not(a, b) 里的逗号不拆。 */
function topLevelSelectors(list) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < list.length; index++) {
    if (list[index] === "(") depth++;
    else if (list[index] === ")") depth--;
    else if (list[index] === "," && depth === 0) { parts.push(list.slice(start, index)); start = index + 1; }
  }
  parts.push(list.slice(start));
  return parts.map((part) => part.trim());
}

test("推断虚线只管正文段落：原位图里的「含推断」徽章、词卡也带 data-kind=infer，不能被它改样式", async () => {
  const css = (await readFile(new URL("../app/styles/onboarding-reader.css", import.meta.url), "utf8")).replace(/\/\*[\s\S]*?\*\//g, "");
  const selectors = [...css.matchAll(/([^{}]+)\{/g)].flatMap((match) => topLevelSelectors(match[1])).filter((selector) => selector.includes('[data-kind="infer"]'));
  assert.ok(selectors.length > 0);
  // 要么排除图里的元素，要么只认 markdown 正文的直接子块（图里的元素不会是它的直接子元素）。
  for (const selector of selectors) assert.ok(selector.includes(":not(.ob-viz *)") || selector.includes(".markdown-document > "), selector);
});

test("封面：册头、速读卡、各节 chip 与下一册；cover 表就在速读页时不另画一图看懂（D3）", () => {
  const html = loaded.render({ read: { [CH_WORDS.id]: { read: ["先分清几个词"] } } });
  assert.match(html, /data-page="cover"/);
  assert.match(html, /<h2 class="onboarding-book-title" tabindex="-1" data-page-title="true" lang="zh-CN">テスト组版<\/h2>/);
  assert.match(html, /class="onboarding-mode" role="group" aria-label="阅读方式"><button type="button" aria-pressed="true">分页/);
  assert.match(html, /class="reader-prose onboarding-prose onboarding-cover"/);
  assert.match(html, /data-kind="infer"/);
  assert.match(html, /<details class="md-footnotes-fold">/);
  assert.doesNotMatch(html, /onboarding-cover-viz/, "D3：速读页里已经原位画了这张 cover 表");
  assert.match(html, /data-stub-viz="words" data-mode="inline"/);
  assert.match(html, /本册 5 节/);
  assert.match(html, /aria-keyshortcuts="ArrowRight"[^>]*>.*?先分清几个词/);
  assert.match(html, /data-state="read"/);
  assert.match(html, /class="onboarding-sections-next"[^>]*>.*?下一册/);
  // 左栏：组、分册、本册各节、待问。
  assert.match(html, /<nav class="onboarding-rail" aria-label="产品 · 本组分册与小节">/);
  assert.match(html, /（已读）/);
  assert.match(html, /本册相关待问.*Q02 Q11/);
});

test("cover 表在后面的页里：封面用 cover 模式另画一张", () => {
  const html = loaded.render({ chapter: CH_FLOW });
  assert.match(html, /<section class="onboarding-cover-viz" aria-label="一图看懂">.*data-stub-viz="io" data-mode="cover"/);
});

test("cover 写在标记块的第二个标记上：原位按第一个标记画，封面照样另画「一图看懂」", () => {
  // 契约：块里第一个标记决定原位画法，其余标记只用于封面和主题页。
  const DOUBLE = `# テスト双标记

## 五分钟速读

- 一句话。

<!-- viz:words -->
<!-- viz:io cover -->
| 方向 | 对方 | 传什么 | 词 | 意思 |
|---|---|---|---|---|
| 进 | テスト配信 | 版面 | 割付 | 定位置 |

## 第二节

正文。
`;
  const item = chapter("入职分册_04_テスト双标记", "テスト双标记", GROUP_A, 4, 10);
  const html = loaded.render({ chapter: item, cache: new Map([[item.path, note(item, DOUBLE)]]) });
  assert.match(html, /<section class="onboarding-cover-viz" aria-label="一图看懂">.*?data-stub-viz="io" data-mode="cover"/);
  assert.match(html, /data-stub-viz="words" data-mode="inline"/);
});

test("小节页：自己的 H2 做焦点落点，正文从 H2 下一行起，H3 chip、表格读音在下、页末上一节／下一节", () => {
  const html = loaded.render({ section: "先分清几个词" });
  const page = PAGES[1];
  assert.match(html, new RegExp(`<h2 id="${page.headingId}" class="onboarding-section-title" tabindex="-1" data-page-title="true" lang="zh-CN">先分清几个词</h2>`));
  assert.equal(html.match(/>先分清几个词<\/h2>/g).length, 1, "正文不再重复这一页的 H2");
  assert.match(html, /第 2 \/ 5 节/);
  assert.match(html, /<nav class="onboarding-h3chips" aria-label="本节小标题">/);
  assert.match(html, /<span class="md-term" lang="ja"><b>テスト新聞<\/b><small>てすとしんぶん<\/small><\/span>/);
  assert.match(html, /<p [^>]*data-kind="infer">推断：这样分是为了方便改版。<\/p>/);
  assert.match(html, /aria-keyshortcuts="ArrowLeft"[^>]*>.*?上一节.*?五分钟速读/);
  assert.match(html, /aria-keyshortcuts="ArrowRight"[^>]*>.*?下一节.*?出问题时/);
  assert.doesNotMatch(html, /公开信息里没有的<\/h2>/, "别的页不渲染");
});

test("小节页的脚注编号沿用整册，和全文模式一致", async () => {
  const numbers = (html) => Object.fromEntries([...html.matchAll(/href="#fn-([^"]+)"[^>]*>(\d+)<\/a>/g)].map((match) => [decodeURIComponent(match[1]), match[2]]));
  const paged = numbers(loaded.render({ section: "先分清几个词" }));
  const full = numbers((await setup({ full: true })).render());
  assert.deepEqual(Object.keys(paged).sort(), ["b", "c"]);
  for (const [id, number] of Object.entries(paged)) assert.equal(number, full[id], `脚注 ${id}`);
});

test("跨册链到 H3：第一帧就显示它所在的 H2 页", () => {
  const html = loaded.render({ section: "接到消息时先问四件事" });
  assert.match(html, /data-page-title="true" lang="zh-CN">出问题时<\/h2>/);
  const h3 = HEADINGS.find((heading) => heading.text === "接到消息时先问四件事");
  assert.match(html, new RegExp(`<h3 [^>]*id="${h3.id}"`));
});

test("找不到的节回封面，并用 role=status 说明", () => {
  const html = loaded.render({ section: "旧的节名" });
  assert.match(html, /data-page="cover"/);
  assert.match(html, /<p class="onboarding-missing" role="status">没有找到「旧的节名」这一节，已回到本册开头。<\/p>/);
});

test("最后一页：右边是下一册大卡，跨组时写「进入：组名」", () => {
  const crossing = loaded.render({ chapter: CH_FLOW, section: "输入从哪来" });
  assert.match(crossing, /<button type="button" class="onboarding-pagecard onboarding-pagecard--book" aria-keyshortcuts="ArrowRight" data-cross="true">/);
  assert.match(crossing, /进入：词库.*テスト词/);
  assert.doesNotMatch(crossing, /下一节/);
  const sameGroup = loaded.render({ section: "公开信息里没有的" });
  assert.match(sameGroup, /onboarding-pagecard--book[^>]*><small>下一册.*テスト配信/);
});

test("join=next：主图画得出时第二张表不单独显示，「表」视图里两张都在", async () => {
  const { render } = await setup({ drawn: true });
  const html = render({ section: "产品对照" });
  assert.match(html, /data-stub-viz="matrix" data-mode="inline"/);
  // 「云」列只出现在第二张表里：主图的原表视图把两张都带上，正文里不再有第二张独立的表。
  assert.equal(html.match(/>云</g)?.length, 1);
  assert.ok(html.indexOf(">云<") > html.indexOf('data-stub-viz="matrix"'), "第二张表在主图的原表里");
});

test("join=next：主图画不出时两张表照常显示", async () => {
  const html = loaded.render({ section: "产品对照" });
  assert.equal(html.match(/>云</g)?.length, 1);
  assert.equal(html.match(/<table class="reader-markdown-table"/g)?.length, 2);
});

test("全文模式：整册一次渲染，脚注列表放在文末，页末只有下一册", async () => {
  const { render } = await setup({ full: true });
  const html = render({ section: "出问题时" });
  assert.match(html, /data-mode="full"/);
  assert.match(html, /data-page="full"/);
  for (const page of PAGES.slice(1)) assert.match(html, new RegExp(`>${page.title}</h2>`));
  assert.doesNotMatch(html, /md-footnotes-fold/);
  assert.match(html, /<section class="md-footnotes"/);
  assert.doesNotMatch(html, /上一节/);
  assert.match(html, /<button type="button" aria-pressed="true">全文<\/button>/);
});

test("阅读方式存在本机，刷新后沿用", async () => {
  const store = new Map();
  const localStorage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)) };
  const window = { localStorage, addEventListener() {} };
  const first = await setup({ globals: { window } });
  assert.equal(first.reader.readReadingMode(), "paged");
  first.reader.writeReadingMode("full");
  assert.equal(store.get("onboarding:reading-mode"), "full");
  // 重新加载模块＝刷新页面：从本机存储读回来。
  const reloaded = await setup({ globals: { window } });
  assert.equal(reloaded.reader.readReadingMode(), "full");
  reloaded.reader.writeReadingMode("paged");
  assert.equal(store.get("onboarding:reading-mode"), "paged");
});

test("存不进本机时本次打开里照样切换", async () => {
  const window = { get localStorage() { throw new Error("denied"); }, addEventListener() {} };
  const { reader } = await setup({ globals: { window } });
  reader.writeReadingMode("full");
  assert.equal(reader.readReadingMode(), "full");
});

test("日文界面：阅读器自己的文案有日文", async () => {
  const html = loaded.render({ section: "先分清几个词", locale: "ja" });
  assert.match(html, /aria-label="表示方法"/);
  assert.match(html, /2 \/ 5 節/);
  assert.match(html, /前の節/);
});

test("图框标题和紧挨着的 H2–H4 同名时算重复；中间隔了正文、名字不同、没有标题都不算", () => {
  const { vizTitleRepeatsHeading } = loaded.reader;
  const lines = ["# テスト册", "", "## 一条稿件要过几站", "", "", "| 站 | 对应产品 |", "", "### **割付**的两种做法", "", "| 词 | 意思 |", "", "## 有正文的节", "", "先说一句。", "", "| 词 | 意思 |"];
  // 标记行在阅读行里已是空行，跳过空行找上一行。
  assert.equal(vizTitleRepeatsHeading(lines, 5, "一条稿件要过几站"), true);
  assert.equal(vizTitleRepeatsHeading(lines, 9, "割付的两种做法"), true, "标题里的粗体按纯文本比");
  assert.equal(vizTitleRepeatsHeading(lines, 5, "别的图名"), false);
  assert.equal(vizTitleRepeatsHeading(lines, 15, "有正文的节"), false, "中间隔着正文，读者不是刚读过这几个字");
  assert.equal(vizTitleRepeatsHeading(lines, 5, ""), false);
  assert.equal(vizTitleRepeatsHeading(["##### 一条稿件要过几站", "| 站 |"], 1, "一条稿件要过几站"), false, "H5 以下不在正文里当节标题");
});

test("附表在原位隐去的条件：主图画得出、附表自己读得出、和主表同一个 H2", () => {
  const { inlineCompanionHosts } = loaded.reader;
  const main = { line: 10, h2Line: 5 };
  const near = { marker: { type: "stations-extra" }, table: { line: 20, h2Line: 5 }, error: null };
  const broken = { marker: { type: "stations-extra" }, table: { line: 24, h2Line: 5 }, error: "缺列" };
  const far = { marker: { type: "stations-extra" }, table: { line: 40, h2Line: 30 }, error: null };
  const source = { marker: { type: "stations" }, tables: [main], companions: [near, broken, far] };
  const plans = new Map([[10, { kind: "draw", source }]]);
  assert.deepEqual([...inlineCompanionHosts([source], plans, () => true)], [[20, 10]]);
  assert.equal(inlineCompanionHosts([source], plans, () => false).size, 0, "主图画不出时附表照常显示");
  assert.equal(inlineCompanionHosts([source], new Map(), () => true).size, 0, "主表不在原位画图");
  const other = { ...source, marker: { type: "stations" } };
  assert.equal(inlineCompanionHosts([source], new Map([[10, { kind: "draw", source: other }]]), () => true).size, 0, "原位画的是别的标记");
});

const STATIONS = `# テスト流程

## 五分钟速读

- 一句话。

## 一条稿件要过几站

<!-- viz:stations -->
| 站 | 对应产品 | 谁在操作 |
|---|---|---|
| 1 记者 | テスト组版 | 记者 |
| 2 デスク | テスト配信 | 编辑 |

<!-- viz:stations-extra -->
| 路线 | 从 | 到 | 说明 |
|---|---|---|---|
| 即时配信 | 1 | 2 | 抄近路的稿件 |

## 另一节

先说一句。

<!-- viz:stations-extra -->
| 路线 | 从 | 到 | 说明 |
|---|---|---|---|
| 退回 | 2 | 1 | 退回重写的稿件 |
`;
const CH_STATIONS = chapter("入职分册_05_テスト流程", "テスト流程", GROUP_A, 5, 10);
const STATIONS_CACHE = new Map([[CH_STATIONS.path, note(CH_STATIONS, STATIONS)]]);

test("同节附表：主图画得出时只在「表」视图里，接在主表后面并写「附表」；别的节的附表照常显示", async () => {
  const { render } = await setup({ drawn: true });
  const html = render({ chapter: CH_STATIONS, section: "一条稿件要过几站", cache: STATIONS_CACHE });
  assert.equal(html.match(/抄近路的稿件/g)?.length, 1);
  const viz = html.indexOf('data-stub-viz="stations"');
  assert.ok(viz >= 0 && html.indexOf("抄近路的稿件") > viz, "附表在主图的原表视图里");
  assert.match(html, /<div class="ob-viz-title onboarding-companion-title">附表<\/div><div[^>]*class="md-table"/);
  // 图名就是正上方的 H2：图框标题只留给读屏。
  assert.match(html, /<div class="onboarding-viz-untitled"><div data-stub-viz="stations"/);
  const other = render({ chapter: CH_STATIONS, section: "另一节", cache: STATIONS_CACHE });
  assert.match(other, /退回重写的稿件/);
  assert.doesNotMatch(other, /onboarding-companion-title/);
});

test("同节附表：主图画不出时附表在原位照常显示，不写「附表」", () => {
  const html = loaded.render({ chapter: CH_STATIONS, section: "一条稿件要过几站", cache: STATIONS_CACHE });
  assert.equal(html.match(/抄近路的稿件/g)?.length, 1);
  assert.doesNotMatch(html, /onboarding-companion-title/);
  assert.equal(html.match(/<table class="reader-markdown-table"/g)?.length, 2);
});

test("左栏待问：编号之间可换行，箭头用不换行空格粘在最后一个编号上", () => {
  const html = loaded.render();
  assert.match(html, /<span class="onboarding-rail-asks-ids">Q02 Q11<\/span><span class="onboarding-rail-asks-go" aria-hidden="true">\u00a0→<\/span>/);
});

test("正文表格：短列整列不折行，整格只有一个注音词的格标 data-term", () => {
  const html = loaded.render({ section: "先分清几个词" });
  assert.match(html, /<td data-nowrap="" data-term=""><span class="md-term" lang="ja"><b>テスト新聞<\/b>/);
  assert.equal(loaded.reader.TABLE_NOWRAP_WIDTH, 10);
});
