"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import { formatOnboardingLocation, type OnboardingLocation } from "@/lib/onboarding-location";
import type { Translate } from "./onboarding-copy";

/*
 * 入职准备的阅读进度：只存本机 localStorage，不写 vault。
 * 它只回答「读到哪了」，不评价学得怎样：不出「掌握」「完成率」这类字样，换台电脑从零开始也不算丢了什么。
 * 一份入职准备一把键（按主笔记路径）：换一家公司时各记各的，分册 id 在两家之间可能重名。
 */

export type ChapterProgress = {
  /** 已读的页键（readingPages 的 key）；分册改过节名后，旧键在下次打开时剪掉。 */
  read: string[];
  /** 记录时这一册有几页；总览不读分册正文，靠它算「读到 k/n」。 */
  pages: number;
  /** 这一册最后停在哪一页（页键，空串是封面）。 */
  last: string;
  /** 最后一次在这一册活动的时刻（毫秒）。「继续读」取最近的那一册。 */
  at: number;
};
export type OnboardingProgressData = {
  chapters: Readonly<Record<string, ChapterProgress>>;
  /** 最近的位置，formatOnboardingLocation 的写法。 */
  last: string;
};
export type ChapterReadState = {
  status: "unread" | "partial" | "done";
  read: number;
  /** 0 表示还不知道有几页（没打开过）。 */
  total: number;
  /** 打开过（停留过某一页），哪怕一页都还没读完。 */
  opened: boolean;
};
export type LatestChapter = { chapterId: string; pageKey: string; at: number; location: OnboardingLocation };

const KEY_PREFIX = "onboarding-progress:v1:";
export const onboardingProgressKey = (docPath: string) => `${KEY_PREFIX}${docPath}`;

const EMPTY: OnboardingProgressData = Object.freeze({ chapters: Object.freeze({}), last: "" });

type Snapshot = { data: OnboardingProgressData; persistent: boolean };
const SERVER_SNAPSHOT: Snapshot = Object.freeze({ data: EMPTY, persistent: true });
const serverSnapshot = () => SERVER_SNAPSHOT;

// ── 解析 ─────────────────────────────────────────────────────────────────

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** 本机存的东西可能是旧版、手改过或写了一半：认不出的字段丢掉，整份认不出就当没读过。 */
export function parseOnboardingProgress(raw: string | null | undefined): OnboardingProgressData {
  if (!raw) return EMPTY;
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return EMPTY; }
  if (!isRecord(value)) return EMPTY;
  const chapters: Record<string, ChapterProgress> = {};
  if (isRecord(value.chapters)) {
    for (const [id, entry] of Object.entries(value.chapters)) {
      // 手改出来的 "__proto__" 键赋值时会改掉对象原型，分册 id 不会叫这个名字，直接跳过。
      if (!isRecord(entry) || id === "__proto__") continue;
      const read = Array.isArray(entry.read) ? [...new Set(entry.read.filter((key): key is string => typeof key === "string"))] : [];
      const pages = typeof entry.pages === "number" && Number.isInteger(entry.pages) && entry.pages > 0 ? entry.pages : 0;
      chapters[id] = {
        read, pages,
        last: typeof entry.last === "string" ? entry.last : "",
        at: typeof entry.at === "number" && Number.isFinite(entry.at) ? entry.at : 0,
      };
    }
  }
  return { chapters, last: typeof value.last === "string" ? value.last : "" };
}

// ── 存储 ─────────────────────────────────────────────────────────────────

type Store = { key: string; snapshot: Snapshot; loaded: boolean; listeners: Set<() => void> };
const stores = new Map<string, Store>();

/** 无痕模式、存储被禁用时取 localStorage 本身就会抛错。 */
function localStore(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage ?? null;
  } catch {
    return null;
  }
}

function storeFor(docPath: string): Store {
  const key = onboardingProgressKey(docPath);
  let store = stores.get(key);
  if (!store) stores.set(key, store = { key, snapshot: { data: EMPTY, persistent: true }, loaded: false, listeners: new Set() });
  if (!store.loaded) {
    store.loaded = true;
    try {
      const storage = localStore();
      if (!storage) throw new Error("localStorage 不可用");
      store.snapshot = { data: parseOnboardingProgress(storage.getItem(key)), persistent: true };
    } catch {
      // 读不出来就从空记录开始，本次打开里照样记，只是关掉页面后不保留。
      store.snapshot = { data: EMPTY, persistent: false };
    }
  }
  return store;
}

function commit(store: Store, data: OnboardingProgressData) {
  let persistent = true;
  try {
    const storage = localStore();
    if (!storage) throw new Error("localStorage 不可用");
    if (Object.keys(data.chapters).length || data.last) storage.setItem(store.key, JSON.stringify(data));
    else storage.removeItem(store.key);
  } catch {
    // 写不进去（无痕模式、配额满）：留在内存里，本次打开照常显示，不打断阅读。
    persistent = false;
  }
  store.snapshot = { data, persistent };
  for (const listener of store.listeners) listener();
}

// 别的标签页改了同一份记录时跟着变；本页自己写入不会收到 storage 事件。
let listening = false;
function onStorage(event: StorageEvent) {
  if (!event.key?.startsWith(KEY_PREFIX)) return;
  const store = stores.get(event.key);
  if (!store) return;
  store.snapshot = { data: parseOnboardingProgress(event.newValue), persistent: store.snapshot.persistent };
  for (const listener of store.listeners) listener();
}

export function subscribeOnboardingProgress(docPath: string, listener: () => void) {
  const store = storeFor(docPath);
  store.listeners.add(listener);
  if (!listening && typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("storage", onStorage);
    listening = true;
  }
  return () => { store.listeners.delete(listener); };
}

export function readOnboardingProgress(docPath: string): OnboardingProgressData {
  return storeFor(docPath).snapshot.data;
}

/** 本机能不能长期保存；false 时页面可以说明「关掉页面后不保留」。 */
export function onboardingProgressPersistent(docPath: string): boolean {
  return storeFor(docPath).snapshot.persistent;
}

// ── 写入 ─────────────────────────────────────────────────────────────────

const sameList = (left: readonly string[], right: readonly string[]) => left.length === right.length && left.every((item, index) => item === right[index]);

function updateChapter(docPath: string, chapterId: string, change: (entry: ChapterProgress) => ChapterProgress, last?: string) {
  const store = storeFor(docPath);
  const data = store.snapshot.data;
  const known = Object.hasOwn(data.chapters, chapterId);
  const before = known ? data.chapters[chapterId] : { read: [], pages: 0, last: "", at: 0 };
  const after = change(before);
  const nextLast = last ?? data.last;
  // 什么都没变就不写：滚动、反复点同一节时不必每次都写本机存储、通知全部订阅者。
  if (known && sameList(before.read, after.read) && before.pages === after.pages && before.last === after.last && nextLast === data.last) return;
  commit(store, { chapters: { ...data.chapters, [chapterId]: { ...after, at: Date.now() } }, last: nextLast });
}

/** 按当前的页键剪掉改名或删掉的节，免得「读到 10/9」。没给页键时不剪。 */
function pruned(read: readonly string[], pageKeys: readonly string[] | undefined) {
  if (!pageKeys) return [...read];
  const valid = new Set(pageKeys);
  return read.filter((key) => valid.has(key));
}

/**
 * 记下读完了哪几页。pageKeys 是这一册当前全部页键：同时更新页数、剪掉已不存在的旧键。
 * 全文模式读到底时可以一次传入全部页键。
 */
export function markOnboardingRead(docPath: string, chapterId: string, keys: string | readonly string[], pageKeys: readonly string[]) {
  const added = typeof keys === "string" ? [keys] : keys;
  updateChapter(docPath, chapterId, (entry) => ({
    ...entry,
    read: pruned([...new Set([...entry.read, ...added])], pageKeys),
    pages: pageKeys.length,
  }));
}

/** 记下停在哪一页（null 是封面）。给了 pageKeys 时顺手更新页数。 */
export function setOnboardingLast(docPath: string, chapterId: string, pageKey: string | null, pageKeys?: readonly string[]) {
  updateChapter(docPath, chapterId, (entry) => ({
    ...entry,
    read: pruned(entry.read, pageKeys),
    pages: pageKeys ? pageKeys.length : entry.pages,
    last: pageKey ?? "",
  }), formatOnboardingLocation({ kind: "chapter", id: chapterId, section: pageKey || null }));
}

/** 清除这一份入职准备的本机阅读记录。 */
export function clearOnboardingProgress(docPath: string) {
  // 不看内存里是不是已经空了：本机存的可能是读不出的旧格式，清除就要真的删掉。
  commit(storeFor(docPath), EMPTY);
}

// ── 读出 ─────────────────────────────────────────────────────────────────

/** ○ 未读；◐ 读到 k/n；● 读完。 */
export function onboardingChapterState(data: OnboardingProgressData, chapterId: string): ChapterReadState {
  const entry = Object.hasOwn(data.chapters, chapterId) ? data.chapters[chapterId] : undefined;
  if (!entry) return { status: "unread", read: 0, total: 0, opened: false };
  const total = entry.pages;
  const read = total ? Math.min(entry.read.length, total) : entry.read.length;
  if (!read) return { status: "unread", read: 0, total, opened: true };
  return { status: total > 0 && read >= total ? "done" : "partial", read, total, opened: true };
}

/** 最近活动的一册（只在给定的几册里找）；「继续读」从它最后停的那一页接着。 */
export function latestOnboardingChapter(data: OnboardingProgressData, chapterIds?: readonly string[]): LatestChapter | null {
  const allowed = chapterIds ? new Set(chapterIds) : null;
  let best: LatestChapter | null = null;
  for (const [chapterId, entry] of Object.entries(data.chapters)) {
    if (allowed && !allowed.has(chapterId)) continue;
    if (best && entry.at <= best.at) continue;
    best = { chapterId, pageKey: entry.last, at: entry.at, location: { kind: "chapter", id: chapterId, section: entry.last || null } };
  }
  return best;
}

export function progressGlyph(state: Pick<ChapterReadState, "status">): string {
  return state.status === "done" ? "●" : state.status === "partial" ? "◐" : "○";
}

/** 状态的文字（读屏和悬停用）；t 是入职页的翻译函数。 */
export function progressText(state: ChapterReadState, t: Translate): string {
  if (state.status === "done") return t("读完");
  if (state.status === "partial") return t("读到 {k}/{n} 节", { k: state.read, n: state.total || "?" });
  return t("未读");
}

// ── 页面用的 hook ────────────────────────────────────────────────────────

export type OnboardingProgress = {
  data: OnboardingProgressData;
  /** false：本机存不下，记录只留到关掉页面。 */
  persistent: boolean;
  chapterState: (chapterId: string) => ChapterReadState;
  markRead: (chapterId: string, keys: string | readonly string[], pageKeys: readonly string[]) => void;
  setLast: (chapterId: string, pageKey: string | null, pageKeys?: readonly string[]) => void;
  clear: () => void;
  latest: (chapterIds?: readonly string[]) => LatestChapter | null;
};

/**
 * 订阅一份入职准备的阅读进度。服务端和水合首帧是空记录，挂载后换成本机记录：
 * 进度只是提示，首帧显示「未读」不会误导，也不会因为两边不一致报水合错误。
 */
export function useOnboardingProgress(docPath: string): OnboardingProgress {
  // subscribe 换了对象 React 就会退订再订一遍，所以按路径固定下来。
  const subscribe = useCallback((listener: () => void) => subscribeOnboardingProgress(docPath, listener), [docPath]);
  const snapshot = useSyncExternalStore(subscribe, () => storeFor(docPath).snapshot, serverSnapshot);
  return useMemo(() => ({
    data: snapshot.data,
    persistent: snapshot.persistent,
    chapterState: (chapterId) => onboardingChapterState(snapshot.data, chapterId),
    markRead: (chapterId, keys, pageKeys) => markOnboardingRead(docPath, chapterId, keys, pageKeys),
    setLast: (chapterId, pageKey, pageKeys) => setOnboardingLast(docPath, chapterId, pageKey, pageKeys),
    clear: () => clearOnboardingProgress(docPath),
    latest: (chapterIds) => latestOnboardingChapter(snapshot.data, chapterIds),
  }), [docPath, snapshot]);
}
