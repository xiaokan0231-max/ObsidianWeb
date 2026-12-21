import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { loadAppModule } from "./helpers/render-tsx.mjs";

/*
 * 两个标签页同时开着同一份入职准备的分册阅读器。
 * 每个标签页各有一份模块实例（各自的内存快照），共用一份 localStorage；浏览器只把 storage 事件
 * 异步派给「别的」标签页，值没变时不派。
 *
 * 为什么不走服务端渲染：要复现「你写我、我写你」，effect 得按依赖比较决定重不重跑，memo 得跨渲染保持同一个对象。
 * 所以这里用一个极小的 hooks 运行时，直接调用阅读器组件函数，只看它的 effect 写了几次本机存储。
 */

const DOC = "入职/テスト入职准备.md";
const KEY = `onboarding-progress:v1:${DOC}`;

// 虚构的分册。真实的报社、产品名只在 vault 里。
const CONTENT = `# テスト组版

## 五分钟速读

- テスト组版把稿件拼成一页テスト新聞。

## 先分清几个词

先说顺序。

## 出问题时

先问是哪份报纸。
`;
const chapter = (id, title, number) => ({ id, path: `入职/${id}.md`, title, group: "产品", summary: [], minutes: 10, number, short: title, subtitle: "" });
const CH_A = chapter("入职分册_01_テスト组版", "テスト组版", 1);
const CH_B = chapter("入职分册_02_テスト配信", "テスト配信", 2);
const VIEW = { chapterGroups: [{ name: "产品", chapters: [CH_A, CH_B] }], asksByChapter: {}, milestones: [] };
const NOTES = new Map([CH_A, CH_B].map((item) => [item.path, { path: item.path, stat: { ctime: 0, mtime: 0, size: CONTENT.length }, tags: [], frontmatter: {}, content: CONTENT }]));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 一个组件一份的 hooks：按调用顺序占槽位，依赖用 Object.is 比较，effect 在渲染提交后按顺序跑。 */
function createRuntime() {
  const slots = [];
  let cursor = 0;
  let rendering = false;
  let again = false;
  let scheduled = false;
  let pending = [];
  let component = null;
  let closed = false;
  const changed = (prev, next) => !prev || !next || prev.length !== next.length || next.some((value, index) => !Object.is(value, prev[index]));
  const slot = (init) => {
    const index = cursor++;
    if (!(index in slots)) slots[index] = init();
    return slots[index];
  };
  const schedule = () => {
    if (closed) return;
    if (rendering) { again = true; return; }
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(run);
  };
  const hooks = {
    useState(initial) {
      const state = slot(() => {
        const box = { value: typeof initial === "function" ? initial() : initial };
        box.set = (next) => {
          const value = typeof next === "function" ? next(box.value) : next;
          if (Object.is(value, box.value)) return;
          box.value = value;
          schedule();
        };
        return box;
      });
      return [state.value, state.set];
    },
    useRef: (initial) => slot(() => ({ current: initial })),
    useMemo(factory, deps) {
      const memo = slot(() => ({ deps: null, value: undefined }));
      if (changed(memo.deps, deps)) { memo.value = factory(); memo.deps = deps; }
      return memo.value;
    },
    useCallback: (callback, deps) => hooks.useMemo(() => callback, deps),
    // 依赖只在 effect 真的跑了之后才记下：渲染中途 setState 重来的那一遍不算提交。
    useEffect(effect, deps) {
      const record = slot(() => ({ deps: null, cleanup: undefined }));
      if (!changed(record.deps, deps)) return;
      pending.push(() => { record.cleanup?.(); record.deps = deps; record.cleanup = effect(); });
    },
    useLayoutEffect: (effect, deps) => hooks.useEffect(effect, deps),
    useSyncExternalStore(subscribe, getSnapshot) {
      const store = slot(() => ({ subscribe: null, unsubscribe: null }));
      if (store.subscribe !== subscribe) {
        store.unsubscribe?.();
        store.subscribe = subscribe;
        store.unsubscribe = subscribe(schedule);
      }
      return getSnapshot();
    },
    useId: () => slot(() => ({ id: `id-${cursor}` })).id,
  };
  function run() {
    scheduled = false;
    if (closed) return;
    let rounds = 0;
    do {
      if (++rounds > 25) throw new Error("渲染中反复 setState，停不下来");
      again = false;
      rendering = true;
      cursor = 0;
      pending = [];
      try { component(); } finally { rendering = false; }
    } while (again);
    const effects = pending;
    pending = [];
    for (const effect of effects) effect();
  }
  return {
    react: { ...React, ...hooks },
    mount(render) { component = render; run(); },
    rerender: schedule,
    close() {
      closed = true;
      for (const record of slots) { record?.cleanup?.(); record?.unsubscribe?.(); }
    },
  };
}

/** 共用的 localStorage：写入时只给别的标签页异步派 storage 事件，值没变不派（和浏览器一样）。 */
function sharedStorage() {
  const data = new Map();
  const tabs = [];
  let writes = 0;
  const fire = (from, key, oldValue, newValue) => {
    if (oldValue === newValue) return;
    for (const tab of tabs) {
      if (tab === from) continue;
      setTimeout(() => {
        if (tab.closed) return;
        for (const listener of [...(tab.listeners.get("storage") ?? [])]) listener({ key, oldValue, newValue });
      }, 0);
    }
  };
  return {
    data, tabs,
    writes: () => writes,
    forTab: (tab) => ({
      getItem: (key) => data.has(key) ? data.get(key) : null,
      setItem: (key, value) => { const old = data.get(key) ?? null; data.set(key, String(value)); writes++; fire(tab, key, old, String(value)); },
      removeItem: (key) => { const old = data.get(key) ?? null; data.delete(key); writes++; fire(tab, key, old, null); },
    }),
  };
}

/** 打开一个标签页：外壳那样用 useOnboardingProgress 拿 progress，再交给阅读器。 */
async function openTab(storage, item, section) {
  const tab = { listeners: new Map(), closed: false };
  storage.tabs.push(tab);
  const window = {
    localStorage: storage.forTab(tab),
    addEventListener(type, listener) {
      if (!tab.listeners.has(type)) tab.listeners.set(type, new Set());
      tab.listeners.get(type).add(listener);
    },
    removeEventListener(type, listener) { tab.listeners.get(type)?.delete(listener); },
  };
  const runtime = createRuntime();
  const globals = { window, document: { querySelector: () => null }, requestAnimationFrame: () => 0 };
  const reader = await loadAppModule("app/onboarding-reader.tsx", {
    globals,
    stubs: {
      react: runtime.react,
      "./onboarding-chapters": { useChapterNote: (path) => ({ note: NOTES.get(path) ?? null, error: null, retry() {} }) },
      "./onboarding-viz/index": { VizBlock: () => null, vizRenderContext: () => ({ milestones: [] }) },
      "@/lib/onboarding-viz/index": { buildViz: () => ({ ok: false, reason: "测试不画图" }) },
    },
  });
  const progressModule = await loadAppModule("app/onboarding-progress.ts", { globals: { window }, stubs: { react: runtime.react } });
  const { makeCopy } = await loadAppModule("app/onboarding-copy.ts");
  let location = { kind: "chapter", id: item.id, section };
  const props = {
    chapter: item, view: VIEW, cache: new Map(), source: NOTES.get(item.path), today: "2026-12-21",
    open: (next) => { location = next; runtime.rerender(); }, onWikiLink() {}, t: makeCopy("zh-CN"),
  };
  runtime.mount(() => {
    const progress = progressModule.useOnboardingProgress(DOC);
    tab.progress = progress;
    // 默认导出只是按分册 id 套一层 key，真正的阅读器是它返回的那个元素。
    const element = reader.default({ ...props, location, progress });
    return element.type(element.props);
  });
  tab.goTo = (next) => props.open({ kind: "chapter", id: item.id, section: next });
  tab.close = () => { tab.closed = true; runtime.close(); };
  return tab;
}

async function withTabs(run) {
  const storage = sharedStorage();
  try {
    await run(storage);
  } finally {
    for (const tab of storage.tabs) tab.close();
  }
}

for (const [label, second] of [["不同的分册", { item: CH_B, section: "出问题时" }], ["同一册的不同页", { item: CH_A, section: "出问题时" }]]) {
  test(`两个标签页停在${label}：另一页写入后，本页不跟着写回`, () => withTabs(async (storage) => {
    const a = await openTab(storage, CH_A, "先分清几个词");
    await sleep(20);
    assert.equal(storage.writes(), 1, "A 打开时记一次位置");
    await openTab(storage, second.item, second.section);
    await sleep(20);
    assert.equal(storage.writes(), 2, "B 打开时记一次位置；A 收到 B 的写入不再写回");
    const before = storage.writes();
    await sleep(100);
    assert.equal(storage.writes() - before, 0, "两边都安静下来，不再你写我、我写你");
    const stored = JSON.parse(storage.data.get(KEY));
    assert.equal(stored.last, `${second.item.id}/${second.section}`, "最近的位置是后打开的那一页");
    assert.equal(stored.chapters[CH_A.id].last, second.item === CH_A ? second.section : "先分清几个词");
    assert.equal(a.progress.data.last, stored.last, "A 的显示跟着别的标签页更新");
  }));
}

test("一个标签页换页：只有它自己写一次，另一页只更新显示", () => withTabs(async (storage) => {
  const a = await openTab(storage, CH_A, "先分清几个词");
  const b = await openTab(storage, CH_B, null);
  await sleep(20);
  const before = storage.writes();
  a.goTo("出问题时");
  await sleep(50);
  assert.equal(storage.writes() - before, 1);
  assert.equal(b.progress.data.chapters[CH_A.id].last, "出问题时");
  assert.equal(b.progress.data.last, `${CH_A.id}/出问题时`);
}));

test("在一个标签页清除本机阅读记录，另一页开着的阅读器不会立刻写回来", () => withTabs(async (storage) => {
  const a = await openTab(storage, CH_A, "先分清几个词");
  await openTab(storage, CH_B, "出问题时");
  await sleep(20);
  a.progress.clear();
  await sleep(50);
  assert.equal(storage.data.has(KEY), false);
}));
