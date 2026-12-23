"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const endpoint = "/api/housing/favorites";

async function requestStars(change?: { url: string; starred: boolean }) {
  const response = await fetch(endpoint, {
    cache: "no-store",
    signal: AbortSignal.timeout(25_000),
    ...change && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change) },
  });
  if (!response.ok) throw new Error("收藏同步失败");
  const { stars } = await response.json() as { stars?: unknown };
  if (!Array.isArray(stars) || !stars.every(url => typeof url === "string")) throw new Error("收藏格式有误");
  return stars as string[];
}

export function useHousingFavorites() {
  const [urls, setUrls] = useState<string[] | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const [writeFailed, setWriteFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const writing = useRef(false);
  const version = useRef(0);
  const reading = useRef(false);

  const refresh = useCallback(async () => {
    if (writing.current || reading.current) return;
    const ticket = version.current;
    reading.current = true;
    try {
      const next = await requestStars();
      // 点击星标前发出的查询可能比写入回执更晚到达。
      if (ticket !== version.current) return;
      setUrls(old => old && old.length === next.length && old.every((url, i) => url === next[i]) ? old : next);
      setReadFailed(false);
    } catch {
      if (ticket === version.current) setReadFailed(true);
    } finally {
      reading.current = false;
    }
  }, []);

  useEffect(() => {
    // Safari 与 Chrome 不共享 storage 事件。并排开着时也要看到另一边的改动。
    // Safari 可能将整个被遮挡的窗口标为不可见。后台降频，切回时立即补读。
    let ticks = 0;
    const timer = window.setInterval(() => {
      if (!document.hidden || ++ticks % 4 === 0) void refresh();
    }, 4000);
    const refreshVisible = () => { if (!document.hidden) void refresh(); };
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    document.addEventListener("visibilitychange", refreshVisible);
    const first = window.setTimeout(refresh, 0);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }, [refresh]);

  async function toggleStar(url: string) {
    if (!urls || writing.current || readFailed) return;
    writing.current = true;
    version.current++;
    setSaving(true);
    setWriteFailed(false);
    try {
      const next = await requestStars({ url, starred: !urls.includes(url) });
      setUrls(next);
    } catch {
      setWriteFailed(true);
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }
  return { urls, toggleStar, saving, readFailed, writeFailed, retry: () => { setWriteFailed(false); void refresh(); } };
}
