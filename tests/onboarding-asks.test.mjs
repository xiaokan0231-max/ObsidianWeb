import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseInterviewPrepDoc } from "../lib/interview-prep-doc.ts";
import { prepOnboardingView } from "../lib/interview-prep-onboarding.ts";
import { loadAppModule } from "./helpers/render-tsx.mjs";

/*
 * 待问页：按场合分组、阶段条、相关分册筛选、只看还没问、从阅读器带来的预选分册。
 * 公司、分册、问题全是虚构的；真实名称只在 vault 里。
 */

const BODY = `# 株式会社テスト 入社準備

## 纵览与建议

先读全体像。

### 时间节点

| 日期 | 事项 | 说明 |
|---|---|---|
| 2027-01-05 | 初日 | 说明 |

### 现在办

- 办一件事。

### 现在读

1. [[入职分册_01_テスト全体像|全体像]]：先有一张全图。

## 分册目录

| 分组 | 分册 | 一句话 | 分钟 |
|---|---|---|---|
| 业务 | [[20_求職/Test/入职准备/入职分册_01_テスト全体像\\|テスト全体像：稿件怎么走]] | 知道流程 | 10 |
| 客户 | [[20_求職/Test/入职准备/入职分册_09_テスト客户\\|テスト客户：谁在用]] | 知道客户 | 12 |
| 公司 | [[20_求職/Test/入职准备/入职分册_14_テスト组织\\|テスト组织：部门]] | 知道部门 | 8 |

## 待问清单

不用一次问完，先问 Q02。

| 编号 | 场合 | 日语问法 | 想知道什么 | 已有线索 | 回答 |
|---|---|---|---|---|---|
| Q01 | 初日 | 個人ノートに書いてよい範囲はありますか。 | 笔记能记到什么程度 | 官网没写 | |
| Q02 | 入社前 | 初日はどちらに伺えばよろしいでしょうか。 | 第一天去哪里 | 地址见[[入职分册_14_テスト组织\\|第 14 册]] | |
| Q03 | 初週 | お客様と製品の対応表はありますか。 | 客户和产品对照 | [[入职分册_09_テスト客户\\|第 9 册]]和[[入职分册_01_テスト全体像\\|第 1 册]]各有一半 | |
| Q04 | 1on1 | 評価（ひょうか）の時期はいつですか。 | 评价时点 | | 四月和十月<br>各一次 |
| Q05 | 初週 | 電話の受け方を教えてください。 | 电话怎么接 | [[入职分册_09_テスト客户\\|第 9 册]]的推断 | 先报社名 |
| Q06 | 初日 | 席はどちらですか。 | 座位 | | |

## 一页纸

### 产品

- 制作到配信。

## 研究资料

- [公司官网](https://example.com/)
`;

const NOTE = {
  path: "20_求職/Test/入職準備.md", tags: [], stat: { ctime: 1, mtime: 1, size: 1 }, content: BODY,
  frontmatter: { type: "interview-prep", prep_version: 2, prep_kind: "onboarding", prep_contract: "onboarding-2026-12", company: "株式会社テスト",
    round: "入社準備", session_id: "test-s04", session_order: 4, session_status: "preparing", case: "[[Test_case]]", publish: false },
};
const VIEW = prepOnboardingView(parseInterviewPrepDoc(NOTE, []));
const CH01 = "入职分册_01_テスト全体像";
const CH09 = "入职分册_09_テスト客户";
const CH14 = "入职分册_14_テスト组织";

async function load(stubs) {
  const asks = await loadAppModule("app/onboarding-asks.tsx", stubs ? { stubs } : undefined);
  const { makeCopy } = await loadAppModule("app/onboarding-copy.ts");
  return { asks, makeCopy };
}

function props(makeCopy, extra = {}) {
  const opened = [];
  const wiki = [];
  return {
    opened, wiki,
    props: {
      view: VIEW, initialChapter: null, t: makeCopy("zh-CN"),
      refs: { onOpenWiki: (target, section) => wiki.push([target, section]) },
      open: (location) => opened.push(location),
      ...extra,
    },
  };
}

const NO_FILTER = { chapter: null, when: null, openOnly: false };
const ids = (group) => group.asks.map((ask) => ask.id);

test("没有筛选时：六条全部按 入社前→初日→初週→1on1 分组，阶段条按场合计数", async () => {
  assert.equal(VIEW.asks.length, 6);
  const { asks } = await load();
  const model = asks.asksPageModel(VIEW, NO_FILTER);
  assert.deepEqual(model.groups.map((group) => [group.when, ids(group)]), [
    ["入社前", ["Q02"]], ["初日", ["Q01", "Q06"]], ["初週", ["Q03", "Q05"]], ["1on1", ["Q04"]],
  ]);
  assert.deepEqual(model.stages, [
    { when: "入社前", total: 1, answered: 0 }, { when: "初日", total: 2, answered: 0 },
    { when: "初週", total: 2, answered: 1 }, { when: "1on1", total: 1, answered: 1 },
  ]);
  assert.equal(model.total, 6);
  assert.equal(model.answered, 2);
  assert.equal(model.shown, 6);
  // 相关分册：多的在前，一样多按分册目录的顺序。
  assert.deepEqual(model.tally, [{ chapterId: CH09, count: 2 }, { chapterId: CH01, count: 1 }, { chapterId: CH14, count: 1 }]);
});

test("选一册：只剩线索里链到它的待问，阶段条跟着变成这一册在各场合的分布", async () => {
  const { asks } = await load();
  const model = asks.asksPageModel(VIEW, { ...NO_FILTER, chapter: CH09 });
  assert.deepEqual(model.groups.map((group) => [group.when, ids(group)]), [["初週", ["Q03", "Q05"]]]);
  assert.deepEqual(model.stages.map((stage) => stage.total), [0, 0, 2, 0]);
  // 「已答 x/n」始终是全部待问，不跟着筛选缩。
  assert.equal(model.answered, 2);
  assert.equal(model.total, 6);
});

test("只看还没问：藏掉已答的卡，段上的条数不变，组里写着藏了几条", async () => {
  const { asks } = await load();
  const model = asks.asksPageModel(VIEW, { ...NO_FILTER, openOnly: true });
  assert.deepEqual(model.groups.map((group) => [group.when, ids(group), group.hidden]), [
    ["入社前", ["Q02"], 0], ["初日", ["Q01", "Q06"], 0], ["初週", ["Q03"], 1], ["1on1", [], 1],
  ]);
  assert.deepEqual(model.stages.map((stage) => stage.total), [1, 2, 2, 1]);
  assert.equal(model.shown, 4);
});

test("选一个场合只留那一组；表里写了别的场合时排在最后单独成组，不会消失", async () => {
  const { asks } = await load();
  assert.deepEqual(asks.asksPageModel(VIEW, { ...NO_FILTER, when: "初日" }).groups.map((group) => group.when), ["初日"]);
  const odd = { ...VIEW, asks: [...VIEW.asks, { ...VIEW.asks[0], id: "Q99", when: "翌月" }] };
  const model = asks.asksPageModel(odd, NO_FILTER);
  assert.deepEqual(model.groups.map((group) => group.when), ["入社前", "初日", "初週", "1on1", "翌月"]);
  assert.equal(model.stages.at(-1).when, "翌月");
});

test("页面：标题是焦点落点，卡片三段式，已答的卡带回答，线索收在 details 里", async () => {
  const { asks, makeCopy } = await load();
  const html = renderToStaticMarkup(React.createElement(asks.default, props(makeCopy).props));
  assert.match(html, /<h2 id="ob-asks-title" tabindex="-1" data-page-title="true">待问清单<\/h2>/);
  assert.match(html, /问到后在原笔记「回答」一列补上。/);
  assert.match(html, /不用一次问完，先问 Q02。/);
  // 四个组头，按场合的先后。
  const heads = [...html.matchAll(/<h3 id="ob-asks-group-\d" class="ob-asks-group-title"><span>([^<]+)<\/span><span aria-hidden="true">·<\/span><span class="ob-asks-group-count">(\d+)<\/span>/g)].map((match) => `${match[1]}·${match[2]}`);
  assert.deepEqual(heads, ["入社前·1", "初日·2", "初週·2", "1on1·1"]);
  assert.equal((html.match(/<li class="ob-ask"/g) ?? []).length, 6);
  // 阶段条：按条数分宽，没选时都不是按下状态。
  assert.match(html, /class="ob-asks-stage" style="--n:2;--done:0.5" aria-pressed="false" aria-label="初週：2 条，已答 1 条">/);
  assert.match(html, /<p class="ob-asks-total">已答 <b>2<\/b>\/6<\/p>/);
  assert.match(html, /<input type="checkbox"\/>只看还没问/);
  // 相关分册 chip：编号补到两位，悬停看全名。
  assert.match(html, /class="ob-asks-chip" aria-pressed="false" title="テスト客户：谁在用" aria-label="第 9 册 テスト客户：谁在用，2 条"><b>09<\/b><small>×2<\/small>/);
  // 一张还没问的卡：编号 · 场合 · 状态（符号加文字），想知道什么做标题，日语问法标 ja。
  const q02 = html.match(/<li class="ob-ask" data-state="open"><p class="ob-ask-head"><b class="ob-ask-id">Q02<\/b>.*?<\/li>/)[0];
  assert.match(q02, /<span>入社前<\/span><span class="ob-ask-state"><span aria-hidden="true">○<\/span> 还没问<\/span>/);
  assert.match(q02, /<h4 class="ob-ask-why" lang="zh-CN">.*第一天去哪里.*<\/h4>/);
  assert.match(q02, /<p class="ob-ask-question" lang="ja">.*初日はどちらに伺えばよろしいでしょうか。/);
  assert.match(q02, /<button type="button" class="ob-ask-link" title="テスト组织：部门" aria-label="打开第 14 册 テスト组织：部门">第 14 册<span aria-hidden="true"> ↗<\/span><\/button>/);
  assert.match(q02, /<details class="ob-ask-clue"><summary>已有线索<\/summary><p lang="zh-CN">.*地址见.*第 14 册/);
  // 已答的卡：状态 ✓ 已答，回答照原样分行。
  const q04 = html.match(/<li class="ob-ask" data-state="answered"><p class="ob-ask-head"><b class="ob-ask-id">Q04<\/b>.*?<\/li>/s)[0];
  assert.match(q04, /<span aria-hidden="true">✓<\/span> 已答/);
  assert.match(q04, /<div class="ob-ask-answer"><span>回答<\/span><p lang="zh-CN">.*四月和十月\n各一次/);
  assert.match(q04, /<ruby>.*評価.*<rt>ひょうか<\/rt><\/ruby>/);
  // 没有线索的卡不出空的 details。
  assert.doesNotMatch(q04, /<details/);
});

test("从阅读器带来一册：进来就只看这一册，阶段条、chip、吸顶条上的提示都对得上", async () => {
  const { asks, makeCopy } = await load();
  const html = renderToStaticMarkup(React.createElement(asks.default, props(makeCopy, { initialChapter: CH09 }).props));
  assert.equal((html.match(/<li class="ob-ask"/g) ?? []).length, 2);
  assert.match(html, /aria-pressed="true" title="テスト客户：谁在用" aria-label="第 9 册 テスト客户：谁在用，2 条"/);
  assert.match(html, /class="ob-asks-pill" title="テスト客户：谁在用" aria-label="取消分册筛选：第 9 册 テスト客户：谁在用"><span lang="zh-CN">09 テスト客户<\/span>/);
  assert.match(html, /已选：<b lang="zh-CN">第 9 册 テスト客户：谁在用<\/b> · 2 条/);
  // 这一册在入社前没有待问：那一段还在，但按不下去。
  assert.match(html, /style="--n:0;--done:0" aria-pressed="false" disabled="" aria-label="入社前：0 条，已答 0 条"/);
  // 改名后认不出的旧分册 id：当作没选，照常显示全部，不出一页空白。
  const stale = renderToStaticMarkup(React.createElement(asks.default, props(makeCopy, { initialChapter: "入职分册_99_不存在" }).props));
  assert.equal((stale.match(/<li class="ob-ask"/g) ?? []).length, 6);
  assert.doesNotMatch(stale, /ob-asks-pill/);
});

test("日文界面：页面文言换成日文，笔记里的中文内容标 zh-CN", async () => {
  const { asks, makeCopy } = await load();
  const html = renderToStaticMarkup(React.createElement(asks.default, props(makeCopy, { t: makeCopy("ja") }).props));
  assert.match(html, /<section class="ob-asks" lang="ja"/);
  assert.match(html, />質問リスト<\/h2>/);
  assert.match(html, /未確認のみ/);
  assert.match(html, /回答済み <b>2<\/b>\/6/);
  assert.match(html, /<span>最初の週<\/span>/);
  assert.match(html, /aria-label="最初の週：2件、回答済み1件"/);
  assert.match(html, /<summary>手がかり<\/summary>/);
  assert.match(html, /<h4 class="ob-ask-why" lang="zh-CN">/);
});

test("没有待问时直说，不画空的阶段组", async () => {
  const { asks, makeCopy } = await load();
  const html = renderToStaticMarkup(React.createElement(asks.default, props(makeCopy, { view: { ...VIEW, asks: [], asksByChapter: {} } }).props));
  assert.match(html, /<p class="ob-asks-empty" role="status">还没有待问。<\/p>/);
  assert.doesNotMatch(html, /class="ob-asks-group"/);
  assert.doesNotMatch(html, /class="ob-asks-chapters"/);
});

/*
 * 点按钮之后的变化：服务端渲染不跑事件，这里用一个最小的 hook 运行器直接调用页面函数，
 * 在返回的元素树里找到按钮、调用它的 onClick，再重渲染一次看结果。子组件（卡片）没有 hook，按函数展开即可。
 */
function hookRuntime() {
  const slots = [];
  let cursor = 0;
  const same = (left, right) => left.length === right.length && left.every((item, index) => Object.is(item, right[index]));
  const react = {
    ...React,
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === "function" ? initial() : initial;
      return [slots[index], (next) => { slots[index] = typeof next === "function" ? next(slots[index]) : next; }];
    },
    useRef(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = { current: initial };
      return slots[index];
    },
    useMemo(compute, deps) {
      const index = cursor++;
      if (slots[index] && same(slots[index].deps, deps)) return slots[index].value;
      slots[index] = { deps, value: compute() };
      return slots[index].value;
    },
    // 滚动只在浏览器里有意义；这里只记下请求，组的节点从没挂上去，effect 自己会提前返回。
    useEffect(effect) { effect(); },
  };
  return { react, render(component, componentProps) { cursor = 0; return component(componentProps); } };
}

function findAll(node, match, found = []) {
  if (Array.isArray(node)) { for (const child of node) findAll(child, match, found); return found; }
  if (!node || typeof node !== "object" || !("props" in node)) return found;
  if (typeof node.type === "function") return findAll(node.type(node.props), match, found);
  if (match(node)) found.push(node);
  findAll(node.props.children, match, found);
  return found;
}
const byClass = (name) => (node) => typeof node.props.className === "string" && node.props.className.split(" ").includes(name);
const text = (node) => renderToStaticMarkup(node).replace(/<[^>]+>/g, "");

test("点阶段段：筛出那一组、按下状态；再点一次回到全部", async () => {
  const runtime = hookRuntime();
  const { asks, makeCopy } = await load({ react: runtime.react });
  const { props: base } = props(makeCopy);
  let tree = runtime.render(asks.default, base);
  const stage = (when) => findAll(tree, byClass("ob-asks-stage")).find((node) => node.props["aria-label"].startsWith(`${when}：`));
  stage("初日").props.onClick();
  tree = runtime.render(asks.default, base);
  assert.equal(stage("初日").props["aria-pressed"], true);
  assert.deepEqual(findAll(tree, byClass("ob-asks-group-title")).map(text), ["初日·2"]);
  stage("初日").props.onClick();
  tree = runtime.render(asks.default, base);
  assert.equal(stage("初日").props["aria-pressed"], false);
  assert.equal(findAll(tree, byClass("ob-asks-group-title")).length, 4);
});

test("点分册 chip 筛选、点「清除」取消；只看还没问的勾选生效", async () => {
  const runtime = hookRuntime();
  const { asks, makeCopy } = await load({ react: runtime.react });
  const { props: base, opened } = props(makeCopy);
  let tree = runtime.render(asks.default, base);
  findAll(tree, byClass("ob-asks-chip")).find((node) => node.props.title === "テスト客户：谁在用").props.onClick();
  tree = runtime.render(asks.default, base);
  assert.deepEqual(findAll(tree, byClass("ob-ask-id")).map(text), ["Q03", "Q05"]);
  findAll(tree, (node) => node.type === "input")[0].props.onChange({ target: { checked: true } });
  tree = runtime.render(asks.default, base);
  assert.deepEqual(findAll(tree, byClass("ob-ask-id")).map(text), ["Q03"]);
  assert.match(text(findAll(tree, byClass("ob-asks-group-title"))[0]), /另有已答 1 条/);
  findAll(tree, byClass("ob-asks-clear"))[0].props.onClick();
  tree = runtime.render(asks.default, base);
  // 分册清掉后只看还没问仍在：剩四条还没问的。
  assert.deepEqual(findAll(tree, byClass("ob-ask-id")).map(text), ["Q02", "Q01", "Q06", "Q03"]);
  // 卡片上的「第 N 册」进对应分册的封面。
  findAll(tree, byClass("ob-ask-link")).find((node) => node.props.title === "テスト组织：部门").props.onClick();
  assert.deepEqual(opened, [{ kind: "chapter", id: CH14, section: null }]);
});

test("筛到一条不剩时给出说明和「清除筛选」；某组全答完时写明问过了，不是整页空白", async () => {
  const runtime = hookRuntime();
  const { asks, makeCopy } = await load({ react: runtime.react });
  const { props: base } = props(makeCopy);
  let tree = runtime.render(asks.default, base);
  const stage = (when) => findAll(tree, byClass("ob-asks-stage")).find((node) => node.props["aria-label"].startsWith(`${when}：`));
  // 先选初日，再选只在入社前有待问的第 14 册：两个条件凑在一起一条不剩。
  stage("初日").props.onClick();
  tree = runtime.render(asks.default, base);
  findAll(tree, byClass("ob-asks-chip")).find((node) => node.props.title === "テスト组织：部门").props.onClick();
  tree = runtime.render(asks.default, base);
  assert.equal(findAll(tree, byClass("ob-ask")).length, 0);
  // 选中的段在这一册下是 0 条，也要还能点掉。
  assert.equal(stage("初日").props.disabled, false);
  assert.equal(stage("初週").props.disabled, true);
  const empty = findAll(tree, byClass("ob-asks-empty"))[0];
  assert.match(text(empty), /没有符合条件的待问。清除筛选/);
  findAll(empty, (node) => node.type === "button")[0].props.onClick();
  tree = runtime.render(asks.default, base);
  assert.equal(findAll(tree, byClass("ob-ask")).length, 6);
  // 1on1 只有一条且已答：只看还没问时这一组留一行说明。
  findAll(tree, (node) => node.type === "input")[0].props.onChange({ target: { checked: true } });
  tree = runtime.render(asks.default, base);
  assert.deepEqual(findAll(tree, byClass("ob-asks-group-done")).map(text), ["这个场合的问题都问过了。"]);
});

test("外壳换了预选分册：页内筛选按新的一册重来", async () => {
  const runtime = hookRuntime();
  const { asks, makeCopy } = await load({ react: runtime.react });
  const { props: base } = props(makeCopy, { initialChapter: CH09 });
  let tree = runtime.render(asks.default, base);
  findAll(tree, byClass("ob-asks-stage")).find((node) => node.props["aria-label"].startsWith("初週：")).props.onClick();
  tree = runtime.render(asks.default, base);
  assert.deepEqual(findAll(tree, byClass("ob-ask-id")).map(text), ["Q03", "Q05"]);
  tree = runtime.render(asks.default, { ...base, initialChapter: CH14 });
  assert.deepEqual(findAll(tree, byClass("ob-ask-id")).map(text), ["Q02"]);
  assert.equal(findAll(tree, byClass("ob-asks-stage")).every((node) => node.props["aria-pressed"] === false), true);
});
