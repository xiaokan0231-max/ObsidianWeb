import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadAppModule } from "./helpers/render-tsx.mjs";

/*
 * 分组主题页：取哪几册、主图副图怎么排、读取失败时那张卡怎么显示。
 * 分册全是虚构的：真实的报社、产品、公司名只在 vault 里。
 */

const IO = (name) => `# ${name}：テスト副題

## 五分钟速读

- 稿件从哪来、到哪去。

## 进出

<!-- viz:io cover -->
| 方向 | 对方 | 传什么 |
|---|---|---|
| 进 | テスト記者 | 稿件 |
| 出 | テスト読者 | 版面 |
`;

const STATIONS = `# テスト新聞の一日：稿件怎么走

## 五分钟速读

- 稿件过几站才印出来。

## 一条稿件怎么走

<!-- viz:stations cover hub -->
| 站 | 对应产品 | 谁在操作 |
|---|---|---|
| 1 采访 | [[入职分册_02_テスト組版\\|テスト組版]] | 记者 |
| 2 编辑 | [[入职分册_02_テスト組版\\|テスト組版]] | 编辑部 |
`;

const DAY = `# 一天：我那几小时

## 五分钟速读

- 早报晚报各忙什么。

## 一天的时段

<!-- viz:day cover hub=side me="我" -->
| 对象 | 阶段 | 开始 | 结束 |
|---|---|---|---|
| 早报 | 采访 | 9:00 | 18:00 |
| 我 | 上班 | 13:45 | 17:45 |
`;

const PLAIN = `# 同业：没有图

## 五分钟速读

- 只有文字。
`;

const WORDS = (preset, hub) => `# 词：テスト

## 五分钟速读

- 先记这些词。

## 稿件到版面

<!-- viz:words cover${hub ? " hub" : ""} scope=chapter preset="${preset}" -->
| 語句 | 読み | 中文意思 |
|---|---|---|
| 降版 | こうはん | 版面确定 |
`;

const chapter = (number, short, group, minutes, summary = `${short}的一句话`) => {
  const id = `入职分册_${String(number).padStart(2, "0")}_${short}`;
  return { id, path: `入职/${id}.md`, title: `${short}：副题`, group, summary: [{ kind: "text", text: summary }], minutes, number, short, subtitle: "副题" };
};

/** scope=chapter 吸收了另一节的表：一张图来自两节。 */
const HISTORY = `# テスト沿革：两家怎么合起来

## 五分钟速读

- 两家前身。

## テスト甲的 2 条

<!-- viz:timeline cover hub scope=chapter title="两家的沿革" -->
| 年月 | 事件 | 类型 |
|---|---|---|
| 1975.02 | 设立 | 法人 |
| 1991.10 | 开始做报社系统 | 新闻 |

## テスト乙的 1 条

| 年月 | 事件 | 类型 |
|---|---|---|
| 1982.02 | 设立 | 法人 |
`;

/** 图名（title=）和所在一节的标题不同：出处写到那一节。 */
const MATRIX = `# テスト证据：用了什么技术

## 五分钟速读

- 写明的和推断的分开。

## 逐个产品看

<!-- viz:matrix hub title="产品和技术的对照表" -->
| 产品 | テスト言語 | テストDB |
|---|---|---|
| テスト製品甲 | 标 | 推 |
| テスト製品乙 | — | 标 |
`;

const BUSINESS = [chapter(1, "全体像", "业务", 15), chapter(8, "一天", "业务", 15), chapter(18, "同业", "业务", 25)];
const PRODUCTS = [2, 3, 4, 5, 6, 7].map((number) => chapter(number, `テスト製品${number}`, "产品", 15));
const WORDBOOK = [chapter(11, "首周词", "词库", 15), chapter(17, "全量词", "词库", 15)];
const COMPANY = [chapter(12, "沿革", "公司", 15), chapter(13, "役员", "公司", 15), chapter(14, "组织", "公司", 22)];
const TECH = [chapter(15, "证据", "技术", 12), chapter(16, "速查", "技术", 30)];
const CONTENT = {
  [BUSINESS[0].id]: STATIONS, [BUSINESS[1].id]: DAY, [BUSINESS[2].id]: PLAIN,
  ...Object.fromEntries(PRODUCTS.map((item) => [item.id, IO(item.short)])),
  [WORDBOOK[0].id]: WORDS("首周先记", false), [WORDBOOK[1].id]: WORDS("首周先记", true),
  [COMPANY[0].id]: HISTORY, [COMPANY[1].id]: PLAIN, [COMPANY[2].id]: PLAIN,
  [TECH[0].id]: MATRIX, [TECH[1].id]: PLAIN,
};
const VIEW = {
  milestones: [],
  chapterGroups: [
    { name: "业务", chapters: BUSINESS }, { name: "产品", chapters: PRODUCTS }, { name: "词库", chapters: WORDBOOK },
    { name: "公司", chapters: COMPANY }, { name: "技术", chapters: TECH },
  ],
  asksByChapter: { [BUSINESS[0].id]: [{ id: "Q02" }, { id: "Q09" }] },
};
const SOURCE = { path: "入职/入职准备.md", content: "", frontmatter: {}, tags: [], stat: { ctime: 0, mtime: 0, size: 0 } };

const note = (item) => ({ ...SOURCE, path: item.path, content: CONTENT[item.id] });
const loaded = (item) => ({ path: item.path, note: note(item), error: false, loading: false, retry() {} });
const waiting = (item) => ({ path: item.path, note: null, error: false, loading: true, retry() {} });
const failed = (item) => ({ path: item.path, note: null, error: true, loading: false, retry() {} });

/** 假的本机进度：status 按分册 id 给，latest 取给定几册里 at 最大的。 */
function fakeProgress(entries = {}) {
  const chapters = Object.fromEntries(Object.entries(entries).map(([id, entry]) => [id, { read: [], pages: 3, last: entry.last ?? "", at: entry.at ?? 1 }]));
  return {
    data: { chapters, last: "" },
    persistent: true,
    chapterState: (id) => {
      const status = entries[id]?.status ?? "unread";
      return { status, read: status === "done" ? 3 : status === "partial" ? 1 : 0, total: entries[id] ? 3 : 0, opened: Boolean(entries[id]) };
    },
    latest: (ids) => {
      const candidates = Object.entries(chapters).filter(([id]) => !ids || ids.includes(id)).sort((left, right) => right[1].at - left[1].at);
      if (!candidates.length) return null;
      const [chapterId, entry] = candidates[0];
      return { chapterId, pageKey: entry.last, at: entry.at, location: { kind: "chapter", id: chapterId, section: entry.last || null } };
    },
  };
}

const hubModule = (stubs = {}) => loadAppModule("app/onboarding-hub.tsx", { stubs });

/** 图换成一个记下「谁、什么图、什么场合」的占位：这里只看主题页把图放在哪。 */
const VIZ_STUB = {
  VizBlock: ({ source, mode, chapterId, group, title }) => createElement("figure", {
    "data-stub": source.marker.type, "data-mode": mode, "data-chapter": chapterId, "data-group": group.map((item) => item.chapterId).join(","), "data-title": title,
  }),
  vizRenderContext: (input) => ({ ...input, chapters: [], milestones: [] }),
};

async function setup({ reads, viz = VIZ_STUB, stubs: extra = {} } = {}) {
  const requested = [];
  const stubs = {
    ...extra,
    "./onboarding-chapters": { useChapterNotes: (paths) => { requested.push([...paths]); return paths.map((path) => reads.get(path)); } },
  };
  if (viz) stubs["./onboarding-viz"] = viz;
  const hub = await hubModule(stubs);
  const { makeCopy } = await loadAppModule("app/onboarding-copy.ts");
  const render = (props) => renderToStaticMarkup(createElement(hub.default, {
    view: VIEW, cache: new Map(), source: SOURCE, progress: fakeProgress(), today: "2026-12-21", open() {}, t: makeCopy("zh-CN"), ...props,
  }));
  return { hub, render, requested, makeCopy };
}

const readsOf = (list) => new Map(list.map((read) => [read.path, read]));

// ── 纯函数 ───────────────────────────────────────────────────────────────

async function planOf(items, readFor, resolved = true) {
  const hub = await hubModule();
  const entries = items.map((item) => {
    const read = readFor(item);
    return { chapter: item, read, sources: read.note && !read.error ? hub.hubVizSources(read.note.content) : null };
  });
  return hub.planOnboardingHub(entries, resolved);
}

test("有主图：第一个 hub 是主图，hub=side 依次是副图", async () => {
  const plan = await planOf(BUSINESS, loaded);
  assert.equal(plan.layout, "main");
  assert.equal(plan.main.chapter.id, BUSINESS[0].id);
  assert.equal(plan.main.source.marker.type, "stations");
  assert.deepEqual(plan.side.map((figure) => [figure.chapter.id, figure.source.marker.type]), [[BUSINESS[1].id, "day"]]);
  // 有主图时卡片不嵌封面图。
  assert.equal(plan.covers.size, 0);
});

test("主图类型是 wide（词库检索）：主图占满 12 栏", async () => {
  const plan = await planOf(WORDBOOK, loaded);
  assert.equal(plan.layout, "wide");
  assert.equal(plan.main.chapter.id, WORDBOOK[1].id);
});

test("没有主图：各卡嵌本册封面图；还有册没读到时先出骨架，不急着断定", async () => {
  const done = await planOf(PRODUCTS, loaded);
  assert.equal(done.layout, "none");
  assert.deepEqual([...done.covers.keys()], PRODUCTS.map((item) => item.id));
  assert.ok([...done.covers.values()].every((figure) => figure.source.marker.type === "io"));

  // 册多的组骨架先排成网格（多半没有主图），已经到的册先出封面图。
  const early = await planOf(PRODUCTS, (item) => item === PRODUCTS[0] ? loaded(item) : waiting(item), false);
  assert.equal(early.layout, "pending-grid");
  assert.deepEqual([...early.covers.keys()], [PRODUCTS[0].id]);
  // 册少的组骨架按「有主图」排。
  const few = await planOf(BUSINESS, (item) => item === BUSINESS[2] ? loaded(item) : waiting(item), false);
  assert.equal(few.layout, "pending");
  assert.equal(few.covers.size, 0);
});

test("本组不到 3 册：主图占满 12 栏、卡在图下横排；骨架也先这样排，图到时不换版", async () => {
  const plan = await planOf(TECH, loaded);
  assert.equal(plan.layout, "wide");
  assert.equal(plan.main.source.marker.type, "matrix");
  const early = await planOf(TECH, (item) => item === TECH[1] ? loaded(item) : waiting(item), false);
  assert.equal(early.layout, "pending-wide");
  // 3 册的组仍是主图旁竖排。
  assert.equal((await planOf(COMPANY, loaded)).layout, "main");
});

test("图下出处：几张表都在同一页时写到那一节；scope 吸收了别的节时只写到分册", async () => {
  const hub = await hubModule();
  const { readingPages } = await import("../lib/onboarding-pages.ts");
  const one = hub.hubVizSources(MATRIX)[0];
  assert.equal(hub.figureOriginPage(readingPages(MATRIX), one)?.title, "逐个产品看");
  const spread = hub.hubVizSources(HISTORY)[0];
  assert.equal(spread.tables.length, 2);
  assert.equal(hub.figureOriginPage(readingPages(HISTORY), spread), null);
  // 表在封面（五分钟速读）上：也只写到分册，从封面开始读。
  assert.equal(hub.figureOriginPage(readingPages(WORDS("首周先记", true)), { tables: [{ line: 3 }] }), null);
});

test("读取失败的册不出图；它的封面已在副图位时，卡里不重复", async () => {
  const plan = await planOf(BUSINESS, (item) => item === BUSINESS[0] ? failed(item) : loaded(item));
  assert.equal(plan.main, null);
  assert.equal(plan.layout, "none");
  assert.deepEqual(plan.side.map((figure) => figure.chapter.id), [BUSINESS[1].id]);
  // 第 8 册的 day 既是封面又是副图：只画在副图位。
  assert.equal(plan.covers.size, 0);
});

test("一组写了两个 hub：第二个挪到副图位，不悄悄消失", async () => {
  const twin = { ...BUSINESS[2], id: "入职分册_99_テスト" };
  CONTENT[twin.id] = STATIONS;
  const plan = await planOf([BUSINESS[0], twin], loaded);
  assert.equal(plan.main.chapter.id, BUSINESS[0].id);
  assert.deepEqual(plan.side.map((figure) => figure.chapter.id), [twin.id]);
});

test("同一份正文只扫一次：后台换新稿内容没变时拿回同一批来源", async () => {
  const hub = await hubModule();
  const text = IO("テスト");
  assert.equal(hub.hubVizSources(text), hub.hubVizSources(`${text}`));
});

test("卡片网格：按张数分列，最后一行不满时最后一张补满", async () => {
  const hub = await hubModule();
  const cases = [[1, 3], [2, 3], [3, 3], [4, 3], [5, 3], [6, 3], [7, 3], [1, 2], [2, 2], [3, 2]];
  assert.deepEqual(cases.map(([count, max]) => hub.balancedGrid(count, max)), [
    { columns: 1, lastSpan: 1 }, { columns: 2, lastSpan: 1 }, { columns: 3, lastSpan: 1 }, { columns: 2, lastSpan: 1 },
    { columns: 3, lastSpan: 2 }, { columns: 3, lastSpan: 1 }, { columns: 3, lastSpan: 3 },
    { columns: 1, lastSpan: 1 }, { columns: 2, lastSpan: 1 }, { columns: 2, lastSpan: 2 },
  ]);
});

test("继续读：本组最近停的那页；那一册读完了就接下一册没读完的；全读完不出按钮", async () => {
  const hub = await hubModule();
  const [first, second, third] = BUSINESS;
  assert.deepEqual(hub.hubContinueTarget(BUSINESS, fakeProgress()), { chapter: first, section: null, resume: false });
  // 没有停过的记录时也跳过已读完的册。
  const firstDone = { data: { chapters: {}, last: "" }, latest: () => null, chapterState: (id) => ({ status: id === first.id ? "done" : "unread" }) };
  assert.deepEqual(hub.hubContinueTarget(BUSINESS, firstDone), { chapter: second, section: null, resume: false });
  assert.deepEqual(hub.hubContinueTarget(BUSINESS, fakeProgress({ [second.id]: { status: "partial", last: "一天的时段", at: 5 }, [first.id]: { status: "partial", last: "x", at: 2 } })),
    { chapter: second, section: "一天的时段", resume: true });
  // 第 18 册读完了，下一册绕回组首；组首停过页，从那页接着。
  assert.deepEqual(hub.hubContinueTarget(BUSINESS, fakeProgress({ [third.id]: { status: "done", last: "末节", at: 9 }, [first.id]: { status: "partial", last: "一条稿件怎么走", at: 1 } })),
    { chapter: first, section: "一条稿件怎么走", resume: true });
  assert.equal(hub.hubContinueTarget(BUSINESS, fakeProgress(Object.fromEntries(BUSINESS.map((item) => [item.id, { status: "done" }])))), null);
  assert.deepEqual(hub.hubReadCount([{ status: "done" }, { status: "partial" }, { status: "unread" }]), { started: 2, done: 1 });
});

// ── 页面 ────────────────────────────────────────────────────────────────

test("只读本组几册：产品组正好 6 个路径", async () => {
  const { render, requested } = await setup({ reads: readsOf(PRODUCTS.map(waiting)) });
  render({ group: "产品" });
  assert.ok(requested.length >= 1);
  for (const paths of requested) assert.deepEqual(paths, PRODUCTS.map((item) => item.path));
});

test("骨架先出：正文还没到时卡片已经齐了，图位写明在读，没有图", async () => {
  const { render } = await setup({ reads: readsOf([...PRODUCTS, ...BUSINESS].map(waiting)) });
  const html = render({ group: "产品" });
  // 册多的组：卡片网格，每张卡写在读。
  assert.match(html, /data-layout="pending-grid"/);
  assert.match(html, /data-arrange="grid"/);
  assert.equal(html.match(/<p class="ob-hub-card-loading" role="status">正在读取…<\/p>/g)?.length, 6);
  assert.doesNotMatch(html, /ob-hub-skeleton/);
  for (const item of PRODUCTS) assert.match(html, new RegExp(`>${item.short}</strong>`));
  assert.doesNotMatch(html, /<figure/);
  // 册少的组：主图位写明在读，卡片竖排，卡上不再各写一遍。
  const few = render({ group: "业务" });
  assert.match(few, /data-layout="pending"/);
  assert.match(few, /class="ob-hub-main ob-hub-skeleton" role="status" aria-busy="true"><span>正在读取本组 3 册…<\/span>/);
  assert.match(few, /data-arrange="stack"/);
  assert.doesNotMatch(few, /ob-hub-card-loading|<figure/);
  // 页头：组名、册数、总分钟、读到几册，加从第一册开始读的按钮。
  assert.match(html, /<h2 id="ob-hub-title" tabindex="-1" data-page-title="true" lang="zh-CN">产品<\/h2>/);
  assert.match(html, /<span>6 册<\/span><span>约 90 分钟<\/span><span title="其中读完 0 册">读到 0\/6 册<\/span>/);
  assert.match(html, /<span>开始读：<\/span><span class="ob-hub-continue-target" lang="zh-CN">02 テスト製品2<\/span>/);
});

test("没有主图的组：卡片排成网格，每张卡嵌本册封面的紧凑版", async () => {
  const { render } = await setup({ reads: readsOf(PRODUCTS.map(loaded)) });
  const html = render({ group: "产品" });
  assert.match(html, /data-layout="none"/);
  assert.match(html, /data-arrange="grid"><h3 id="ob-hub-cards-title" class="ob-hub-cards-title">本组分册<\/h3><ol style="--ob-hub-columns:3">/);
  assert.equal(html.match(/<figure data-stub="io" data-mode="cover"/g)?.length, 6);
  assert.doesNotMatch(html, /ob-hub-main/);
  assert.doesNotMatch(html, /ob-hub-skeleton/);
});

test("某一册读取失败：那张卡带重试，来自它的图位不画，不留空框", async () => {
  const reads = readsOf(PRODUCTS.map((item, index) => index === 2 ? failed(item) : loaded(item)));
  const { render } = await setup({ reads });
  const html = render({ group: "产品" });
  const failedCard = html.match(/<li class="ob-hub-card" data-status="unread" data-error="true".*?<\/li>/)?.[0] ?? "";
  assert.match(failedCard, new RegExp(PRODUCTS[2].short));
  assert.match(failedCard, /role="alert"><span>读取失败<\/span><span aria-hidden="true"> · <\/span><button type="button">重试<\/button>/);
  assert.doesNotMatch(failedCard, /<figure|ob-hub-card-cover|ob-hub-card-loading/);
  assert.equal(html.match(/<figure data-stub="io"/g)?.length, 5);
  assert.doesNotMatch(html, new RegExp(`data-chapter="${PRODUCTS[2].id}"`));
  assert.doesNotMatch(html, /ob-hub-skeleton/);

  // 主图那一册失败：版式退成网格，副图照常，同一张图不在卡里再画一遍。
  const business = await setup({ reads: readsOf(BUSINESS.map((item, index) => index === 0 ? failed(item) : loaded(item))) });
  const fallback = business.render({ group: "业务" });
  assert.match(fallback, /data-layout="none"/);
  assert.equal(fallback.match(/<figure/g)?.length, 1);
  assert.match(fallback, /<section class="ob-hub-side" aria-label="本组副图" style="--ob-hub-columns:1"><div class="ob-hub-side-cell"><div class="ob-hub-figure"><figure data-stub="day" data-mode="hub"/);
});

test("有主图的组：主图 8 栏、卡片竖排；副图 1 张占满；卡上有进度和相关待问", async () => {
  const { render } = await setup({ reads: readsOf(BUSINESS.map(loaded)) });
  const progress = fakeProgress({ [BUSINESS[0].id]: { status: "done", last: "一条稿件怎么走", at: 3 }, [BUSINESS[1].id]: { status: "partial", last: "一天的时段", at: 2 } });
  const opened = [];
  const html = render({ group: "业务", progress, open: (location) => opened.push(location) });
  assert.match(html, /data-layout="main"/);
  assert.match(html, /<section class="ob-hub-main" aria-label="本组主图"><div class="ob-hub-figure"><figure data-stub="stations" data-mode="hub" data-chapter="入职分册_01_全体像"/);
  assert.match(html, /data-arrange="stack"/);
  assert.match(html, /<figure data-stub="day" data-mode="hub" data-chapter="入职分册_08_一天"/);
  // 图下写出处，翻到表所在的那一页；图名就是节名时不再重复一遍。
  assert.match(html, /<span>出自<\/span><span lang="zh-CN">01 全体像<\/span><span aria-hidden="true">→<\/span>/);
  // 状态点：符号给眼睛，文字给读屏。
  assert.match(html, /data-status="done".*?aria-hidden="true" title="读完">●<\/span><span class="sr-only">读完<\/span>/);
  assert.match(html, /data-status="partial".*?>◐<\/span><span class="sr-only">读到 1\/3 节<\/span>/);
  assert.match(html, /<span class="ob-hub-card-asks" title="Q02 Q09">相关待问 2<\/span>/);
  assert.match(html, /<span title="其中读完 1 册">读到 2\/3 册<\/span>/);
  // 最近停在第 1 册，但它已读完：接着第 8 册停的那页。
  assert.match(html, /<span>继续读：<\/span><span class="ob-hub-continue-target" lang="zh-CN">08 一天 › 一天的时段<\/span>/);
});

test("词库：检索工具占满 12 栏，拿到本组每一册的词表，卡片在下面", async () => {
  const { render } = await setup({ reads: readsOf(WORDBOOK.map(loaded)) });
  const html = render({ group: "词库" });
  assert.match(html, /data-layout="wide"/);
  // 拼起来的检索工具不借某一册的小标题当图名。
  assert.match(html, /<figure data-stub="words" data-mode="hub" data-chapter="入职分册_17_全量词" data-group="入职分册_11_首周词,入职分册_17_全量词" data-title="本组全部词">/);
  // 拼了几册的工具不属于某一册，不写出处；卡片在主图之后。
  assert.doesNotMatch(html, /出自/);
  assert.ok(html.indexOf("ob-hub-main") < html.indexOf("ob-hub-cards"));
  assert.match(html, /<ol style="--ob-hub-columns:2">/);
});

test("两册的组：主图通栏、两张卡在图下排成两列，出处写到表所在的一节；读取中主图位写明在读", async () => {
  const { render } = await setup({ reads: readsOf(TECH.map(loaded)) });
  const html = render({ group: "技术" });
  assert.match(html, /data-layout="wide"/);
  assert.ok(html.indexOf("ob-hub-main") < html.indexOf("ob-hub-cards"));
  assert.match(html, /data-arrange="grid"><h3 id="ob-hub-cards-title" class="ob-hub-cards-title">本组分册<\/h3><ol style="--ob-hub-columns:2">/);
  // 通栏不等于拼了几册：单册的图照样写出处。
  assert.match(html, /<span>出自<\/span><span lang="zh-CN">15 证据 › 逐个产品看<\/span>/);

  const pending = (await setup({ reads: readsOf(TECH.map(waiting)) })).render({ group: "技术" });
  assert.match(pending, /data-layout="pending-wide"/);
  assert.match(pending, /class="ob-hub-main ob-hub-skeleton" role="status" aria-busy="true"><span>正在读取本组 2 册…<\/span>/);
  assert.match(pending, /data-arrange="grid"/);
  assert.doesNotMatch(pending, /ob-hub-card-loading/);
});

test("scope 吸收了几节的表：出处只写到分册，不指向第一张表的那一节", async () => {
  const { render } = await setup({ reads: readsOf(COMPANY.map(loaded)) });
  const html = render({ group: "公司" });
  assert.match(html, /data-layout="main"/);
  assert.match(html, /<span>出自<\/span><span lang="zh-CN">12 沿革<\/span><span aria-hidden="true">→<\/span>/);
  assert.doesNotMatch(html, /テスト甲的 2 条/);
});

test("日文界面：页面自己的文言换成日文，笔记里的名字不动", async () => {
  const { render, makeCopy } = await setup({ reads: readsOf(BUSINESS.map(loaded)) });
  const html = render({ group: "业务", t: makeCopy("ja") });
  assert.match(html, /<span>3冊<\/span><span>約55分<\/span><span title="うち読了 0 冊">0\/3 冊まで<\/span>/);
  assert.match(html, /読み始める：/);
  assert.match(html, /aria-label="このグループのメイン図"/);
  assert.match(html, /関連する質問 2/);
  assert.match(html, />全体像<\/strong>/);
});

test("不认识的组：只出标题和一句说明", async () => {
  const { render, requested } = await setup({ reads: new Map() });
  const html = render({ group: "没有这组" });
  assert.match(html, /这一组没有分册。/);
  assert.deepEqual(requested.at(-1), []);
});

test("接上真的图外框：词库的原表按册列出本组每一册的词表，不只主图那一册", async () => {
  // 静态渲染点不了「表」：让 build 失败，退回的原表和「表」视图是同一份。
  const { render } = await setup({ reads: readsOf(WORDBOOK.map(loaded)), viz: null, stubs: { "@/lib/onboarding-viz/index": { buildViz: () => ({ ok: false, reason: "未实现" }) } } });
  const html = render({ group: "词库" });
  const main = html.slice(html.indexOf('class="ob-hub-main"'), html.indexOf('class="ob-hub-cards"'));
  assert.match(main, /这张图读不出：未实现/);
  const heads = [...main.matchAll(/<div class="ob-viz-title"><span lang="zh-CN">([^<]+)<\/span>([^<]*)<\/div>/g)].map((match) => match[1] + match[2]);
  assert.deepEqual(heads, ["首周词（第 11 册）", "全量词（第 17 册）"]);
  assert.deepEqual([...main.matchAll(/role="region" tabindex="0" aria-label="([^"]+)"/g)].map((match) => match[1]), ["首周词（第 11 册） · 稿件到版面", "全量词（第 17 册） · 稿件到版面"]);
});

test("接上真的图外框：画不出时退回原表，页面照常", async () => {
  const { render } = await setup({ reads: readsOf(BUSINESS.map(loaded)), viz: null });
  const html = render({ group: "业务" });
  assert.match(html, /<section class="ob-hub-main" aria-label="本组主图"><div class="ob-hub-figure"><(figure class="ob-viz"|div class="ob-viz-fallback")[^>]*data-viz="stations"[^>]*data-mode="hub"/);
});
