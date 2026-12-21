import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadAppModule } from "./helpers/render-tsx.mjs";

// 阅读进度只存本机：这里用假的 localStorage 和时钟，不碰真实存储，也不依赖执行时刻。
const DOC = "20_求職/Test/入職準備.md";
const KEY = `onboarding-progress:v1:${DOC}`;
const PAGES = ["五分钟速读", "第一节", "第二节"];

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return { data, getItem: (key) => data.has(key) ? data.get(key) : null, setItem: (key, value) => { data.set(key, String(value)); }, removeItem: (key) => { data.delete(key); } };
}

function brokenStorage() {
  const fail = () => { throw new Error("SecurityError"); };
  return { getItem: fail, setItem: fail, removeItem: fail };
}

/** 每次都是新的模块实例：进度的内存缓存按模块隔离，测试之间互不影响。 */
async function load(localStorage, { throwOnAccess = false } = {}) {
  let clock = 1_000;
  const window = { addEventListener() {}, removeEventListener() {} };
  Object.defineProperty(window, "localStorage", { get() { if (throwOnAccess) throw new Error("SecurityError"); return localStorage; } });
  return loadAppModule("app/onboarding-progress.ts", { globals: { window, Date: { now: () => (clock += 1) } } });
}

test("写入后读得回来，本机存的是约定的键和结构", async () => {
  const storage = memoryStorage();
  const progress = await load(storage);
  progress.markOnboardingRead(DOC, "入职分册_01_テスト", "五分钟速读", PAGES);
  progress.setOnboardingLast(DOC, "入职分册_01_テスト", "第一节", PAGES);

  const data = progress.readOnboardingProgress(DOC);
  assert.deepEqual(data.chapters["入职分册_01_テスト"].read, ["五分钟速读"]);
  assert.equal(data.chapters["入职分册_01_テスト"].pages, 3);
  assert.equal(data.chapters["入职分册_01_テスト"].last, "第一节");
  assert.equal(data.last, "入职分册_01_テスト/第一节");
  assert.deepEqual(JSON.parse(storage.data.get(KEY)), data);
  assert.equal(progress.onboardingProgressPersistent(DOC), true);

  assert.deepEqual(progress.onboardingChapterState(data, "入职分册_01_テスト"), { status: "partial", read: 1, total: 3, opened: true });
  assert.deepEqual(progress.onboardingChapterState(data, "入职分册_02_テスト"), { status: "unread", read: 0, total: 0, opened: false });
  progress.markOnboardingRead(DOC, "入职分册_01_テスト", ["第一节", "第二节"], PAGES);
  assert.equal(progress.onboardingChapterState(progress.readOnboardingProgress(DOC), "入职分册_01_テスト").status, "done");

  // 封面写成不带节名的地址，和外壳的地址写法一致。
  progress.setOnboardingLast(DOC, "入职分册_02_テスト", null);
  assert.equal(progress.readOnboardingProgress(DOC).last, "入职分册_02_テスト");
});

test("另一个模块实例从本机存储读回；坏掉的记录当作没读过", async () => {
  const saved = { chapters: { "入职分册_01_テスト": { read: ["第一节", 3, "第一节"], pages: 3, last: "第一节", at: 5, extra: true }, broken: "x" }, last: "入职分册_01_テスト/第一节" };
  const progress = await load(memoryStorage({ [KEY]: JSON.stringify(saved) }));
  const data = progress.readOnboardingProgress(DOC);
  assert.deepEqual(data.chapters, { "入职分册_01_テスト": { read: ["第一节"], pages: 3, last: "第一节", at: 5 } });
  assert.equal(data.last, "入职分册_01_テスト/第一节");

  for (const raw of ["{", "[]", "null", JSON.stringify({ chapters: [] })]) {
    const other = await load(memoryStorage({ [KEY]: raw }));
    assert.deepEqual(other.readOnboardingProgress(DOC), { chapters: {}, last: "" }, raw);
  }
});

test("清除后本机记录删掉，各册回到未读", async () => {
  const storage = memoryStorage();
  const progress = await load(storage);
  progress.markOnboardingRead(DOC, "入职分册_01_テスト", "第一节", PAGES);
  assert.ok(storage.data.has(KEY));
  progress.clearOnboardingProgress(DOC);
  assert.equal(storage.data.has(KEY), false);
  assert.equal(progress.onboardingChapterState(progress.readOnboardingProgress(DOC), "入职分册_01_テスト").status, "unread");

  // 内存里本来就是空的，也要删掉本机里读不出的旧记录。
  const stale = memoryStorage({ [KEY]: "{旧格式" });
  const fresh = await load(stale);
  fresh.clearOnboardingProgress(DOC);
  assert.equal(stale.data.has(KEY), false);
});

test("localStorage 抛错时退到内存：本次照常记，标明不会保留", async () => {
  for (const options of [[brokenStorage()], [memoryStorage(), { throwOnAccess: true }]]) {
    const progress = await load(...options);
    assert.deepEqual(progress.readOnboardingProgress(DOC), { chapters: {}, last: "" });
    progress.markOnboardingRead(DOC, "入职分册_01_テスト", "第一节", PAGES);
    progress.setOnboardingLast(DOC, "入职分册_01_テスト", "第一节", PAGES);
    const data = progress.readOnboardingProgress(DOC);
    assert.deepEqual(data.chapters["入职分册_01_テスト"].read, ["第一节"]);
    assert.equal(progress.onboardingProgressPersistent(DOC), false);
    assert.doesNotThrow(() => progress.clearOnboardingProgress(DOC));
    assert.deepEqual(progress.readOnboardingProgress(DOC), { chapters: {}, last: "" });
  }
});

test("节名改了：旧键剪掉，页数跟着换，不会出现「读到 4/3」", async () => {
  const progress = await load(memoryStorage());
  progress.markOnboardingRead(DOC, "入职分册_01_テスト", PAGES, PAGES);
  const renamed = ["五分钟速读", "改名后的第一节", "第二节", "新加的一节"];
  progress.setOnboardingLast(DOC, "入职分册_01_テスト", "改名后的第一节", renamed);
  const state = progress.onboardingChapterState(progress.readOnboardingProgress(DOC), "入职分册_01_テスト");
  assert.deepEqual(state, { status: "partial", read: 2, total: 4, opened: true });
});

test("没变化不写、不通知；继续读取最近活动的那一册", async () => {
  const progress = await load(memoryStorage());
  let notified = 0;
  const unsubscribe = progress.subscribeOnboardingProgress(DOC, () => { notified += 1; });
  progress.markOnboardingRead(DOC, "入职分册_01_テスト", "第一节", PAGES);
  progress.markOnboardingRead(DOC, "入职分册_01_テスト", "第一节", PAGES);
  progress.setOnboardingLast(DOC, "入职分册_01_テスト", "第一节", PAGES);
  progress.setOnboardingLast(DOC, "入职分册_01_テスト", "第一节", PAGES);
  assert.equal(notified, 2);
  unsubscribe();

  progress.setOnboardingLast(DOC, "入职分册_02_テスト", "第二节", PAGES);
  const data = progress.readOnboardingProgress(DOC);
  assert.equal(progress.latestOnboardingChapter(data)?.chapterId, "入职分册_02_テスト");
  assert.deepEqual(progress.latestOnboardingChapter(data, ["入职分册_01_テスト"])?.location, { kind: "chapter", id: "入职分册_01_テスト", section: "第一节" });
  assert.equal(progress.latestOnboardingChapter(data, ["入职分册_09_テスト"]), null);
});

test("状态的符号和文字：只说读到哪，不评价", async () => {
  const progress = await load(memoryStorage());
  const { makeCopy } = await loadAppModule("app/onboarding-copy.ts");
  const states = [
    { status: "unread", read: 0, total: 0, opened: false },
    { status: "partial", read: 2, total: 9, opened: true },
    { status: "done", read: 9, total: 9, opened: true },
  ];
  assert.deepEqual(states.map(progress.progressGlyph), ["○", "◐", "●"]);
  assert.deepEqual(states.map((state) => progress.progressText(state, makeCopy("zh-CN"))), ["未读", "读到 2/9 节", "读完"]);
  assert.deepEqual(states.map((state) => progress.progressText(state, makeCopy("ja"))), ["未読", "2/9 節まで", "読了"]);
});

test("服务端和水合首帧是空记录，不读本机存储", async () => {
  const storage = memoryStorage({ [KEY]: JSON.stringify({ chapters: { "入职分册_01_テスト": { read: ["第一节"], pages: 3, last: "", at: 1 } }, last: "" }) });
  const progress = await load(storage);
  function Probe() {
    const state = progress.useOnboardingProgress(DOC);
    return createElement("p", null, `${state.chapterState("入职分册_01_テスト").status}:${state.persistent}`);
  }
  assert.equal(renderToStaticMarkup(createElement(Probe)), "<p>unread:true</p>");
});
