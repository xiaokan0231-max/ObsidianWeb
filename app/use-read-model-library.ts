"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { BacklinksPage, LibraryPage, LibraryQuery, SearchPage } from "@/lib/read-model";
import { createReadModelResource } from "./read-model-resource";

function useCollection<T extends { revision: string; items: unknown[]; nextCursor?: string | null }>(url: string, enabled: boolean, revision?: string | number, waiting = false) {
  const [resource] = useState(() => createReadModelResource<T>());
  const snapshot = useSyncExternalStore(resource.subscribe, resource.getState, resource.getServerState);
  const active = enabled && !waiting;
  const state = active && resource.matches(url) ? snapshot : resource.getServerState();
  useEffect(() => {
    if (active) void resource.query(url, true);
    else resource.dispose();
  }, [resource, url, active, revision]);
  useEffect(() => () => resource.dispose(), [resource]);
  return { ...state, loading: enabled && (state.loading || !state.page && !state.error), more: resource.more, retry: resource.retry };
}

export function libraryReadModelUrl(query: LibraryQuery) {
  const params = new URLSearchParams({ q: query.query ?? "", group: query.group ?? "all", scope: query.scope ?? "all", sort: query.sort ?? "auto", limit: "24" });
  (query.tags ?? []).forEach((tag) => params.append("tags", tag));
  return `/api/read-model/library?${params}`;
}

// 等待输入停止时隐藏上一关键词的结果，避免用回车打开已失效的命中。
function useQueryPending(text: string, enabled: boolean, debounceMs: number) {
  const [settledText, setSettledText] = useState(text);
  const waiting = enabled && debounceMs > 0 && text !== settledText;
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => setSettledText(text), debounceMs);
    return () => window.clearTimeout(timer);
  }, [waiting, text, debounceMs]);
  return waiting;
}

export function useReadModelLibrary(query: LibraryQuery, enabled: boolean, revision?: string | number, debounceMs = 0) {
  const waiting = useQueryPending(query.query ?? "", enabled, debounceMs);
  return useCollection<LibraryPage>(libraryReadModelUrl(query), enabled, revision, waiting);
}

export function useReadModelSearch(query: string, recent: readonly string[], enabled: boolean, revision?: string | number) {
  const waiting = useQueryPending(query, enabled, 200);
  const params = new URLSearchParams({ q: query, limit: "8" });
  if (!query.trim()) recent.slice(0, 8).forEach((path) => params.append("recent", path));
  return useCollection<SearchPage>(`/api/read-model/search?${params}`, enabled, revision, waiting);
}

export function useReadModelBacklinks(path: string, enabled: boolean, revision?: string) {
  const params = new URLSearchParams({ path });
  if (revision) params.set("revision", revision);
  return useCollection<BacklinksPage>(`/api/read-model/backlinks?${params}`, enabled, revision);
}

export type IndexedNoteLinks = ReturnType<typeof useReadModelBacklinks>;
