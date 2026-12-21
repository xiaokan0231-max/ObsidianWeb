"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Note } from "@/lib/notes";

/*
 * 分册正文按需读取。不带资料版本号：分册之间没有需要对齐的引用，直接取当前正文就不会因为
 * 刚改过笔记、索引还在重建而报版本冲突。读过的先显示旧稿，同时在后台换成最新的。
 * 缓存由外壳持有：换册、换组时页面组件会整个重建，缓存不能跟着丢。
 * source 是主笔记：重新读取资料后它换成新对象，分册跟着重取。
 */

export type ChapterCache = Map<string, Note>;

export type ChapterRead = {
  path: string;
  /** 正在显示的正文：可能是缓存里的旧稿，后台换新期间 loading 仍为 true。 */
  note: Note | null;
  /** 读取失败且没有旧稿可显示。有旧稿时静默沿用旧稿，与原来的单册读取一致。 */
  error: boolean;
  /**
   * 按当前主笔记、当前重试次数还没有读取结果。离开又回来的册在后台重读时算已有结果：
   * 显示上次读到的正文，不闪回「读取中」。
   */
  loading: boolean;
  /** 只重读这一册；其他册不受影响。 */
  retry: () => void;
};

const TIMEOUT_MS = 25_000;

/** 读一册正文；内容不是字符串也算失败，页面上不能出现一册「空白但没报错」。 */
export async function fetchChapterNote(path: string, signal: AbortSignal): Promise<Note> {
  const response = await fetch(`/api/note?${new URLSearchParams({ path })}`, { signal, cache: "no-store" });
  const payload = await response.json() as { note?: Note };
  if (!response.ok || typeof payload.note?.content !== "string") throw new Error("分册正文无效");
  return payload.note;
}

/** 一轮读取的结果记下是按哪一版主笔记、第几次重试读的，换了才重读。 */
type Entry = { note: Note | null; error: boolean; source: Note | null; attempt: number };
type Request = { controller: AbortController; source: Note; attempt: number };

const pathList = (key: string) => key ? key.split("\n") : [];

/**
 * 并行读取几册（主题页一次读本组几册）。各册各自成败：一册失败只让那一册显示重试，
 * 重试也只重读那一册，已经读到的不会跟着再请求一遍。
 */
export function useChapterNotes(paths: readonly string[], cache: ChapterCache, source: Note): ChapterRead[] {
  // 调用方常常每次渲染都新建数组；按内容比较，路径没变就不重新发请求。
  const key = paths.join("\n");
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [attempts, setAttempts] = useState<Record<string, number>>({});
  const requests = useRef(new Map<string, Request>());
  // 上一轮在列表里的路径。离开又回来的册要重读一次：回到主题页时应当看到最新正文，和每次打开单册一样。
  const listed = useRef(new Set<string>());

  useEffect(() => {
    const list = pathList(key);
    const wanted = new Set(list);
    const inflight = requests.current;
    for (const [path, request] of inflight) {
      if (wanted.has(path) && request.source === source && request.attempt === (attempts[path] ?? 0)) continue;
      request.controller.abort();
      inflight.delete(path);
    }
    for (const path of list) {
      const attempt = attempts[path] ?? 0;
      const entry = entries[path];
      const fresh = entry && entry.source === source && entry.attempt === attempt && listed.current.has(path);
      if (inflight.has(path) || fresh) continue;
      const controller = new AbortController();
      inflight.set(path, { controller, source, attempt });
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(TIMEOUT_MS)]);
      const settle = (note: Note | null, error: boolean) => {
        if (controller.signal.aborted) return;
        inflight.delete(path);
        setEntries((current) => ({ ...current, [path]: { note, error, source, attempt } }));
      };
      fetchChapterNote(path, signal).then((note) => {
        // 读到了就进缓存，哪怕这一轮已经不要了：下次打开这一册能先显示它。
        cache.set(path, note);
        settle(note, false);
      }, () => settle(cache.get(path) ?? null, !cache.has(path)));
    }
    listed.current = wanted;
  }, [key, attempts, entries, cache, source]);

  // 只在卸载时取消：上面那个 effect 每读完一册都会重跑，在那里取消会把其余几册一起打断。
  useEffect(() => {
    const inflight = requests.current;
    return () => {
      for (const request of inflight.values()) request.controller.abort();
      inflight.clear();
      listed.current = new Set();
    };
  }, []);

  const retry = useCallback((path: string) => {
    setEntries((current) => ({ ...current, [path]: { note: null, error: false, source: null, attempt: -1 } }));
    setAttempts((current) => ({ ...current, [path]: (current[path] ?? 0) + 1 }));
  }, []);

  return useMemo(() => pathList(key).map((path): ChapterRead => {
    const entry: Entry | undefined = entries[path];
    const settled = entry !== undefined && entry.source === source && entry.attempt === (attempts[path] ?? 0);
    return {
      path,
      // 还没读过的先显示缓存里的旧稿；点了重试的回到「读取中」，失败时 entry 里已经放着能显示的旧稿。
      note: entry ? entry.note : cache.get(path) ?? null,
      error: settled && entry.error,
      loading: !settled,
      retry: () => retry(path),
    };
  }), [key, entries, attempts, source, cache, retry]);
}

/** 读一册（阅读器）。和并行读取是同一套逻辑，只是列表里只有一册。 */
export function useChapterNote(path: string, cache: ChapterCache, source: Note): ChapterRead {
  const paths = useMemo(() => [path], [path]);
  return useChapterNotes(paths, cache, source)[0];
}
