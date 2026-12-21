import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseInterviewPrepDoc } from "../lib/interview-prep-doc.ts";
import { prepOnboardingView } from "../lib/interview-prep-onboarding.ts";
import { loadAppModule } from "./helpers/render-tsx.mjs";

/*
 * 入职准备的外壳：地址 → 页面、一行页头、吸顶标签栏、总览。
 * 阅读器、主题页、待问页各有自己的包，这里换成桩，只看外壳把什么交给了它们。
 * 公司、分册、报纸都是虚构名，真实名称只在 vault 里。
 */

const BODY = `# 株式会社テスト 入社準備

## 纵览与建议

先读全体像。

### 时间节点

| 日期 | 事项 | 说明 |
|---|---|---|
| 2026-12-01 | 已过的节点 | 说明一 |
| 2026-12-20 | 答复内定 | 条件见 [[テスト_内定\\|内定答复]] |
| 2027-01-05 | 最早开始 | 以邮件为准 |

### 现在办

1. **答复内定**，期限 12 月 20 日：[[テスト_内定|内定答复]]。
2. 装好 PHP，跑通空项目。

### 现在读

1. [[入职分册_02_技術|技术证据]]：先知道用什么写的。
2. [[入职分册_01_全体像|全体像]]：有一张全图。

## 分册目录

| 分组 | 分册 | 一句话 | 分钟 |
|---|---|---|---|
| 业务 | [[20_求職/Test/入职准备/入职分册_01_全体像\\|全体像：テスト新聞的一天]] | 知道流程 | 10 |
| 业务 | [[20_求職/Test/入职准备/入职分册_03_同业\\|同业]] | 认识同行 | 8 |
| 技术 | [[20_求職/Test/入职准备/入职分册_02_技術\\|技术证据]] | 知道技术 | 12 |

## 待问清单

| 编号 | 场合 | 日语问法 | 想知道什么 | 已有线索 | 回答 |
|---|---|---|---|---|---|
| Q01 | 1on1 | 評価（ひょうか）の時期はいつですか。 | 评价时点 | 见 [[入职分册_02_技術\\|第 2 册]] | |
| Q02 | 初日 | 席はどちらですか。 | 座位 | | 窗边 |
| Q03 | 入社前 | 持ち物はありますか。 | 要带什么 | | |

## 一页纸

### 产品

- 制作到配信。

## 研究资料

- [公司官网](https://example.com/)
`;

const note = (content = BODY) => ({
  path: "20_求職/Test/入職準備.md", tags: [], stat: { ctime: 1, mtime: 1, size: 1 }, content,
  frontmatter: { type: "interview-prep", prep_version: 2, prep_kind: "onboarding", prep_contract: "onboarding-2026-12", company: "株式会社テスト",
    round: "入社準備", session_id: "test-s04", session_order: 4, session_status: "preparing", case: "[[Test_case]]", publish: false },
});
const DOC = parseInterviewPrepDoc(note(), []);
const VIEW = prepOnboardingView(DOC);

// 桩只把收到的位置写成属性：外壳交给阅读器、主题页、待问页的东西一眼看得出来。
const seen = { chapterHooks: 0 };
const stubs = {
  "./onboarding-reader": { default: (props) => createElement("div", { "data-stub": "reader", "data-chapter": props.chapter.id, "data-section": String(props.location.section) }) },
  "./onboarding-hub": { default: (props) => createElement("div", { "data-stub": "hub", "data-group": props.group }) },
  "./onboarding-asks": { default: (props) => createElement("div", { "data-stub": "asks", "data-initial": String(props.initialChapter), "data-asks": props.view.asks.length }) },
  // 总览不能读分册正文：谁调用了读取分册的 hook，这里就记一笔。
  "./onboarding-chapters": {
    useChapterNotes: () => { seen.chapterHooks += 1; return []; },
    useChapterNote: () => { seen.chapterHooks += 1; return { path: "", note: null, error: false, loading: true, retry() {} }; },
  },
};

const location = { search: "", pathname: "/onboarding" };
const shell = loadAppModule("app/onboarding-session.tsx", { stubs, globals: { window: { location } } });

async function render(search, props = {}) {
  const { default: OnboardingSession } = await shell;
  location.search = search;
  return renderToStaticMarkup(createElement(OnboardingSession, { doc: DOC, today: "2026-12-10", onOpen() {}, onOpenWiki() {}, contextPicker: null, companyAction: null, ...props }));
}

const currentOf = (html, label) => html.match(new RegExp(`<button type="button" class="onboarding-tab"(?: aria-current="(page|true)")?[^>]*><span[^>]*>${label}<`))?.[1] ?? null;

test("地址 → 页面：旧值照常打开，认不出的回总览，节名按第一个 / 切", async () => {
  const home = await render("");
  assert.match(home, /class="ob-home"/);
  assert.equal(currentOf(home, "总览"), "page");
  assert.match(await render("?onboarding=home"), /class="ob-home"/);
  assert.match(await render("?onboarding=gone"), /class="ob-home"/);
  assert.match(await render(`?onboarding=${encodeURIComponent("group/不存在")}`), /class="ob-home"/);

  const group = await render(`?onboarding=${encodeURIComponent("group/技术")}`);
  assert.match(group, /data-stub="hub" data-group="技术"/);
  assert.equal(currentOf(group, "技术"), "page");
  assert.equal(currentOf(group, "总览"), null);

  // 旧地址只有分册 id：打开封面；所在的组标签淡一档（aria-current="true"）。
  const cover = await render(`?onboarding=${encodeURIComponent("入职分册_02_技術")}`);
  assert.match(cover, /data-stub="reader" data-chapter="入职分册_02_技術" data-section="null"/);
  assert.equal(currentOf(cover, "技术"), "true");
  assert.equal(currentOf(cover, "业务"), null);
  assert.match(await render(`?onboarding=${encodeURIComponent("入职分册_02_技術/功能/细节")}`), /data-section="功能\/细节"/);

  const asks = await render("?onboarding=asks");
  assert.match(asks, /data-stub="asks" data-initial="null" data-asks="3"/);
  assert.equal(currentOf(asks, "待问"), "page");
  assert.match(await render("?onboarding=sheet"), /打印这一页/);
  assert.match(await render("?onboarding=sources"), /<h2 tabindex="-1" data-page-title="true">资料与口径<\/h2>/);
});

test("一行页头和标签栏：下一个节点倒计时、组按目录顺序、待问写还没问的条数、原笔记和案件记录在最右", async () => {
  const html = await render("");
  assert.match(html, /class="v2-header onboarding-head"/);
  assert.match(html, /class="v2-countdown later"><span><span>答复内定<\/span> · 还有 10 天<\/span>/);
  assert.match(html, /<h1>株式会社テスト<\/h1>/);
  const tabs = html.match(/<nav class="onboarding-tabs" aria-label="入职准备">[^]*?<\/nav>/)?.[0] ?? "";
  assert.deepEqual([...tabs.matchAll(/class="onboarding-tab"[^>]*><span[^>]*>([^<]+)</g)].map((match) => match[1]), ["总览", "业务", "技术", "待问", "一页纸", "资料与口径"]);
  assert.match(tabs, /<span class="sr-only">还没问 <\/span>2<\/small>/);
  assert.match(tabs, /class="onboarding-tabs-aside"[^]*资料与口径[^]*原笔记[^]*案件记录/);
  // 没有案件链接时不放「案件记录」。
  const loose = parseInterviewPrepDoc({ ...note(), frontmatter: { ...note().frontmatter, case: undefined } }, []);
  assert.doesNotMatch(await render("", { doc: loose }), /案件记录/);
  // 明天的节点用最醒目的那一档。
  assert.match(await render("", { today: "2026-12-19" }), /class="v2-countdown hot"><span><span>答复内定<\/span> · 还有 1 天/);
});

test("总览：时间轴、现在办、先读路线、现在问、主题卡都只用主笔记，不读分册正文", async () => {
  seen.chapterHooks = 0;
  const html = await render("");
  assert.equal(seen.chapterHooks, 0);
  // A 时间轴：今天、已过收成一个数、段上的间隔天数、下一个节点的大号倒计时。
  assert.match(html, /<strong>今天<\/strong><time dateTime="2026-12-10">12-10<\/time>/);
  assert.match(html, /已过 1 项/);
  assert.match(html, /style="--ob-track-n:3"/);
  assert.deepEqual([...html.matchAll(/class="ob-track-gap"><span class="sr-only">距上一项 <\/span>(\d+ 天)/g)].map((match) => match[1]), ["10 天", "16 天"]);
  assert.match(html, /class="ob-track-count"><small>还有<\/small>10<small>天<\/small>/);
  // B1：每条一行动作短语，原句在展开里，双链照常可点。
  assert.deepEqual([...html.matchAll(/class="ob-todo-title" lang="zh-CN">([^<]+)</g)].map((match) => match[1]), ["答复内定", "装好 PHP"]);
  assert.match(html, /<details><summary>[^]*?答复内定[^]*?<\/summary><div class="ob-todo-body"[^]*?class="prep-doc-ref"[^>]*>内定答复/);
  // B2：按「现在读」的顺序，短名、分钟、理由；还没读过时是「开始读」。
  assert.deepEqual([...html.matchAll(/class="ob-route-name" lang="zh-CN">([^<]+)</g)].map((match) => match[1]), ["技术证据", "全体像"]);
  assert.match(html, /class="ob-route-reason" lang="zh-CN">先知道用什么写的。</);
  assert.match(html, /共 22 分钟/);
  assert.match(html, /开始读<span class="sr-only">：技术证据<\/span>/);
  // B3：按场合先后取第一个还有没问的场合。
  assert.match(html, /<h2 id="ob-home-asks">现在问<small>入社前 · 还没问 1<\/small><\/h2>/);
  assert.match(html, /<small>入社前 · Q03<\/small>/);
  assert.match(html, /待问清单 · 还没问 2/);
  // C：每组一张卡，分册 chip 带编号和状态点；状态点之外还有读屏文字。
  assert.match(html, /<h3 lang="zh-CN">业务<\/h3><small>2 册 · 18 分钟<\/small>/);
  assert.match(html, /<span class="ob-chip-num">01<\/span><span lang="zh-CN">全体像<\/span><span class="ob-state" aria-hidden="true">○<\/span><span class="sr-only">（未读）<\/span>/);
  assert.match(html, /3 册/);
  // D：默认收起；没有记录时清除按钮不可点。
  assert.match(html, /<details class="ob-home-howto"><summary>这一页怎么用<\/summary>/);
  assert.match(html, /<button type="button" disabled="">清除本机阅读记录<\/button>/);
  // 总览有一个看不见、能接住焦点的页标题，换页后焦点有落点。
  assert.match(html, /<h2 class="sr-only" tabindex="-1" data-page-title="true">总览<\/h2>/);
});

test("总览的状态点和「继续读」跟着本机阅读记录走", async () => {
  const { default: OnboardingHome, chapterResume, continueReading } = await loadAppModule("app/onboarding-home.tsx");
  const { makeCopy } = await loadAppModule("app/onboarding-copy.ts");
  const progressFrom = (chapters) => {
    const data = { chapters, last: "" };
    const chapterState = (id) => {
      const entry = chapters[id];
      if (!entry) return { status: "unread", read: 0, total: 0, opened: false };
      return { status: entry.read.length >= entry.pages ? "done" : entry.read.length ? "partial" : "unread", read: entry.read.length, total: entry.pages, opened: true };
    };
    const latest = (ids) => Object.entries(chapters).filter(([id]) => !ids || ids.includes(id)).sort((a, b) => b[1].at - a[1].at)
      .map(([id, entry]) => ({ chapterId: id, pageKey: entry.last, at: entry.at, location: { kind: "chapter", id, section: entry.last || null } }))[0] ?? null;
    return { data, persistent: true, chapterState, latest, markRead() {}, setLast() {}, clear() {} };
  };
  const empty = progressFrom({});
  assert.deepEqual(continueReading(VIEW, empty).location, { kind: "chapter", id: "入职分册_02_技術", section: null });
  assert.equal(continueReading(VIEW, empty).resumed, false);

  // 读到一半的册：继续读回到上次那一页；读完的册从封面开始。
  const partial = progressFrom({ "入职分册_01_全体像": { read: ["五分钟速读"], pages: 3, last: "功能", at: 5 }, "入职分册_02_技術": { read: ["a", "b"], pages: 2, last: "b", at: 9 } });
  assert.deepEqual(continueReading(VIEW, partial), { chapter: VIEW.chapterGroups[0].chapters[0], location: { kind: "chapter", id: "入职分册_01_全体像", section: "功能" }, resumed: true });
  assert.deepEqual(chapterResume(partial, "入职分册_02_技術"), { kind: "chapter", id: "入职分册_02_技術", section: null });
  assert.deepEqual(chapterResume(partial, "入职分册_01_全体像"), { kind: "chapter", id: "入职分册_01_全体像", section: "功能" });

  // 路线全读完：按目录往下找没读完的；全部读完时没有「继续读」。
  const routeDone = progressFrom({ "入职分册_01_全体像": { read: ["x"], pages: 1, last: "", at: 1 }, "入职分册_02_技術": { read: ["x"], pages: 1, last: "", at: 2 } });
  assert.equal(continueReading(VIEW, routeDone).chapter.id, "入职分册_03_同业");
  const allDone = progressFrom({ ...routeDone.data.chapters, "入职分册_03_同业": { read: ["x"], pages: 1, last: "", at: 3 } });
  assert.equal(continueReading(VIEW, allDone), null);

  const html = renderToStaticMarkup(createElement(OnboardingHome, { view: VIEW, today: "2026-12-10", progress: partial, open() {}, refs: { onOpenWiki() {} }, t: makeCopy("zh-CN") }));
  assert.match(html, /<span class="ob-route-name" lang="zh-CN">技术证据<\/span>/);
  assert.match(html, /<span class="ob-state" aria-hidden="true">●<\/span><span class="sr-only">（读完）<\/span><span class="ob-route-name" lang="zh-CN">技术证据/);
  assert.match(html, /<span class="ob-state" aria-hidden="true">◐<\/span><span class="sr-only">（读到 1\/3 节）<\/span><span class="ob-route-name" lang="zh-CN">全体像/);
  assert.match(html, /继续读<span class="sr-only">：全体像<\/span>/);
  assert.match(html, /<button type="button">清除本机阅读记录<\/button>/);
  const offline = renderToStaticMarkup(createElement(OnboardingHome, { view: VIEW, today: "2026-12-10", progress: { ...allDone, persistent: false }, open() {}, refs: { onOpenWiki() {} }, t: makeCopy("zh-CN") }));
  assert.match(offline, /全部读完/);
  assert.match(offline, /这台电脑存不下阅读记录，关掉页面后不保留。/);
  // 全部问完时「现在问」不再列问题，但入口还在。
  const answered = prepOnboardingView(parseInterviewPrepDoc(note(BODY.replace("| 要带什么 | | |", "| 要带什么 | | 带印章 |").replace("第 2 册]] | |", "第 2 册]] | 四月 |")), []));
  const done = renderToStaticMarkup(createElement(OnboardingHome, { view: answered, today: "2026-12-10", progress: empty, open() {}, refs: { onOpenWiki() {} }, t: makeCopy("zh-CN") }));
  assert.match(done, /问题都问过了。/);
  assert.match(done, /待问清单 · 还没问 0/);
});

test("标签状态、双链落点：组在分册里淡一档；分册双链和 [[#节]] 留在入职页，其余交给外壳", async () => {
  const { onboardingTabState } = await loadAppModule("app/onboarding-tabs.tsx");
  const { onboardingWikiLocation } = await shell;
  const chapter = { kind: "chapter", id: "入职分册_02_技術", section: null };
  assert.equal(onboardingTabState({ kind: "group", group: "技术" }, chapter, "技术"), "ancestor");
  assert.equal(onboardingTabState({ kind: "group", group: "业务" }, chapter, "技术"), null);
  assert.equal(onboardingTabState({ kind: "group", group: "技术" }, { kind: "group", group: "技术" }, null), "page");
  assert.equal(onboardingTabState({ kind: "home" }, chapter, "技术"), null);
  assert.equal(onboardingTabState({ kind: "asks" }, { kind: "asks" }, null), "page");

  const known = { chapterIds: ["入职分册_01_全体像", "入职分册_02_技術"], here: "入职分册_01_全体像" };
  assert.deepEqual(onboardingWikiLocation("20_求職/Test/入职准备/入职分册_02_技術", "功能", known), { kind: "chapter", id: "入职分册_02_技術", section: "功能" });
  assert.deepEqual(onboardingWikiLocation("入职分册_02_技術.md", "", known), { kind: "chapter", id: "入职分册_02_技術", section: null });
  assert.deepEqual(onboardingWikiLocation("", "接到消息时先问四件事", known), { kind: "chapter", id: "入职分册_01_全体像", section: "接到消息时先问四件事" });
  assert.equal(onboardingWikiLocation("", "某节", { ...known, here: null }), null, "不在分册里时 [[#节]] 交给外壳");
  assert.equal(onboardingWikiLocation("テスト_内定", undefined, known), null);
});

test("标签栏和总览的日文", async () => {
  const { default: OnboardingTabs } = await loadAppModule("app/onboarding-tabs.tsx");
  const { default: OnboardingHome } = await loadAppModule("app/onboarding-home.tsx");
  const { makeCopy } = await loadAppModule("app/onboarding-copy.ts");
  const t = makeCopy("ja");
  const tabs = renderToStaticMarkup(createElement(OnboardingTabs, { groups: ["业务"], location: { kind: "home" }, chapterGroup: null, openAsks: 5, open() {}, onOpenNote() {}, onOpenCase() {}, t }));
  for (const label of ["入社準備", "概要", "質問", "一枚メモ", "資料と前提", "元のノート", "応募記録"]) assert.ok(tabs.includes(label), label);
  assert.match(tabs, /<span lang="zh-CN">业务<\/span>/, "组名是笔记原文，不翻译");
  const progress = { data: { chapters: {}, last: "" }, persistent: true, chapterState: () => ({ status: "unread", read: 0, total: 0, opened: false }), latest: () => null, clear() {} };
  const home = renderToStaticMarkup(createElement(OnboardingHome, { view: VIEW, today: "2026-12-10", progress, open() {}, refs: { onOpenWiki() {} }, t }));
  for (const label of ["今やること", "読む順番", "次に聞くこと", "テーマ", "このページの使い方", "合計22分", "読み始める"]) assert.ok(home.includes(label), label);
  assert.match(home, /class="ob-track-count"><small>あと<\/small>10<small>日<\/small>/);
});

test("现在办的一行提示：去掉加粗的动作短语，前后标点收干净；没有加粗时整句就是标题，不再重复", async () => {
  const { todoHint } = await loadAppModule("app/onboarding-home.tsx");
  const text = (value) => ({ kind: "text", text: value });
  const strong = (value) => ({ kind: "strong", children: [text(value)] });
  assert.equal(todoHint({ title: "答复テスト", inline: [strong("答复テスト"), text("，期限 12 月 23 日；同一封回信写上出勤日。")] }), "期限 12 月 23 日；同一封回信写上出勤日");
  assert.equal(todoHint({ title: "备齐材料", inline: [text("承诺之后"), strong("备齐材料"), text("，以公司通知为准。")] }), "承诺之后，以公司通知为准");
  assert.equal(todoHint({ title: "先问 Q01", inline: [text("第一天"), strong("先问 Q01")] }), "第一天");
  assert.equal(todoHint({ title: "", inline: [text("没有加粗的一句")] }), "");
});
