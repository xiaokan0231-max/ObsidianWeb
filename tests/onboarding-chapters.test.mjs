import assert from "node:assert/strict";
import test from "node:test";
import { loadAppModule } from "./helpers/render-tsx.mjs";

/*
 * 分册读取要看的是「发了几次请求、哪一册被重读」，服务端渲染不跑 effect，所以这里用一个最小的 hook 运行器：
 * 按调用顺序存 state、ref、memo，依赖变了才跑 effect，setState 之后由测试手动重渲染。
 */
function hookRuntime() {
  const slots = [];
  const cleanups = new Map();
  let cursor = 0;
  let pending = [];
  const state = { dirty: false };
  const same = (left, right) => left.length === right.length && left.every((item, index) => Object.is(item, right[index]));
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === "function" ? initial() : initial;
      return [slots[index], (next) => { slots[index] = typeof next === "function" ? next(slots[index]) : next; state.dirty = true; }];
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
    useCallback(callback, deps) { return react.useMemo(() => callback, deps); },
    useEffect(effect, deps) {
      const index = cursor++;
      if (slots[index] && same(slots[index].deps, deps)) return;
      slots[index] = { deps };
      pending.push([index, effect]);
    },
  };
  return {
    react, state,
    render(hook) {
      cursor = 0;
      pending = [];
      const result = hook();
      for (const [index, effect] of pending) {
        cleanups.get(index)?.();
        const cleanup = effect();
        cleanups.set(index, typeof cleanup === "function" ? cleanup : undefined);
      }
      return result;
    },
    unmount() { for (const cleanup of cleanups.values()) cleanup?.(); },
  };
}

/** 假的 /api/note：每个请求挂起，由测试决定成功还是失败；取消时按 fetch 的约定抛错。 */
function fakeApi() {
  const calls = [];
  const fetch = (url, { signal }) => new Promise((resolve, reject) => {
    const path = new URL(url, "http://localhost").searchParams.get("path");
    const call = {
      path, aborted: false, settled: false,
      ok: (content) => { call.settled = true; resolve({ ok: true, json: async () => ({ note: { path, content } }) }); },
      fail: () => { call.settled = true; resolve({ ok: false, json: async () => ({ error: "boom" }) }); },
    };
    signal.addEventListener("abort", () => { call.aborted = true; reject(new DOMException("aborted", "AbortError")); });
    calls.push(call);
  });
  return { calls, fetch, pending: () => calls.filter((call) => !call.aborted && !call.settled) };
}

async function setup() {
  const runtime = hookRuntime();
  const api = fakeApi();
  const chapters = await loadAppModule("app/onboarding-chapters.ts", { stubs: { react: runtime.react }, globals: { fetch: api.fetch } });
  const harness = { paths: [], cache: new Map(), source: { path: "main.md" }, current: null };
  const draw = () => { harness.current = runtime.render(() => chapters.useChapterNotes(harness.paths, harness.cache, harness.source)); return harness.current; };
  harness.draw = draw;
  harness.settle = async () => {
    for (let round = 0; round < 10; round += 1) {
      await new Promise((resolve) => setImmediate(resolve));
      if (!runtime.state.dirty) return harness.current;
      runtime.state.dirty = false;
      draw();
    }
    throw new Error("渲染没有停下来");
  };
  return { chapters, runtime, api, harness };
}

const byPath = (reads) => Object.fromEntries(reads.map((read) => [read.path, { note: read.note?.content ?? null, error: read.error, loading: read.loading }]));

test("几册并行读取：先显示缓存旧稿，各自到了各自换", async () => {
  const { api, harness } = await setup();
  harness.paths = ["a.md", "b.md"];
  harness.cache.set("a.md", { path: "a.md", content: "旧稿" });
  assert.deepEqual(byPath(harness.draw()), { "a.md": { note: "旧稿", error: false, loading: true }, "b.md": { note: null, error: false, loading: true } });
  assert.deepEqual(api.calls.map((call) => call.path), ["a.md", "b.md"]);

  api.calls[0].ok("新稿");
  assert.deepEqual(byPath(await harness.settle()), { "a.md": { note: "新稿", error: false, loading: false }, "b.md": { note: null, error: false, loading: true } });
  // 一册到了不会打断、重发另一册。
  assert.equal(api.calls.length, 2);
  assert.equal(api.calls[1].aborted, false);
  assert.equal(harness.cache.get("a.md").content, "新稿");
});

test("一册失败只这一册显示重试，重试也只重读它", async () => {
  const { api, harness } = await setup();
  harness.paths = ["a.md", "b.md"];
  harness.draw();
  api.calls[0].ok("A");
  api.calls[1].fail();
  assert.deepEqual(byPath(await harness.settle()), { "a.md": { note: "A", error: false, loading: false }, "b.md": { note: null, error: true, loading: false } });

  harness.current[1].retry();
  assert.deepEqual(byPath(await harness.settle()), { "a.md": { note: "A", error: false, loading: false }, "b.md": { note: null, error: false, loading: true } });
  assert.deepEqual(api.calls.map((call) => call.path), ["a.md", "b.md", "b.md"]);
  api.calls[2].ok("B");
  assert.deepEqual(byPath(await harness.settle())["b.md"], { note: "B", error: false, loading: false });

  // 有旧稿时失败不报错，静默沿用旧稿（与单册读取一致）。
  harness.cache.set("c.md", { path: "c.md", content: "C 旧稿" });
  harness.paths = ["c.md"];
  harness.draw();
  api.pending().at(-1).fail();
  assert.deepEqual(byPath(await harness.settle()), { "c.md": { note: "C 旧稿", error: false, loading: false } });
});

test("离开又回来的册、主笔记换新时重读；卸载时取消还在路上的请求", async () => {
  const { api, runtime, harness } = await setup();
  harness.paths = ["a.md", "b.md"];
  harness.draw();
  api.calls[0].ok("A");
  api.calls[1].ok("B");
  await harness.settle();

  harness.paths = ["a.md"];
  harness.draw();
  await harness.settle();
  assert.equal(api.calls.length, 2, "还在列表里的册不重读");
  harness.paths = ["a.md", "b.md"];
  harness.draw();
  assert.deepEqual(api.calls.slice(2).map((call) => call.path), ["b.md"]);
  assert.equal(byPath(harness.current)["b.md"].note, "B", "重读期间先显示上次读到的");

  harness.source = { path: "main.md" };
  harness.draw();
  assert.equal(api.calls[2].aborted, true, "旧一轮的请求作废");
  assert.deepEqual(api.calls.slice(3).map((call) => call.path), ["a.md", "b.md"]);

  runtime.unmount();
  assert.deepEqual(api.pending(), []);
  assert.deepEqual(api.calls.slice(3).map((call) => call.aborted), [true, true]);
});

test("单册读取沿用同一套逻辑", async () => {
  const runtime = hookRuntime();
  const api = fakeApi();
  const chapters = await loadAppModule("app/onboarding-chapters.ts", { stubs: { react: runtime.react }, globals: { fetch: api.fetch } });
  const cache = new Map();
  const source = { path: "main.md" };
  const read = runtime.render(() => chapters.useChapterNote("a.md", cache, source));
  assert.equal(read.path, "a.md");
  assert.equal(read.loading, true);
  assert.equal(typeof read.retry, "function");
  assert.deepEqual(api.calls.map((call) => call.path), ["a.md"]);
});
