"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { validEvent, type ApplicationChange, type ApplicationLog } from "../lib/housing-application";

const endpoint = "/api/housing/favorites";

type Change = { url: string; starred: boolean } | ApplicationChange;
async function requestMarks(change?: Change) {
  const response = await fetch(endpoint, {
    cache: "no-store",
    signal: AbortSignal.timeout(25_000),
    ...change && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change) },
  });
  if (!response.ok) throw new Error("房源标记同步失败");
  const { stars, applications } = await response.json() as { stars?: unknown; applications?: unknown };
  if (!Array.isArray(stars) || !stars.every(url => typeof url === "string") || !applications || typeof applications !== "object"
    || Array.isArray(applications) || !Object.values(applications).every(events => Array.isArray(events) && events.every(validEvent))) {
    throw new Error("房源标记格式有误");
  }
  return { stars: stars as string[], applications: applications as ApplicationLog };
}
type Marks = Awaited<ReturnType<typeof requestMarks>>;
// 只点星标时申请记录没变，沿用原来那份，列表就不用把每套房源重算、重画一遍。
const settle = (old: Marks | null, next: Marks): Marks =>
  old && JSON.stringify(old.applications) === JSON.stringify(next.applications) ? { ...next, applications: old.applications } : next;

export function useHousingFavorites() {
  const [marks, setMarks] = useState<Marks | null>(null);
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
      const next = await requestMarks();
      // 点击星标或记录申请前发出的查询可能比写入回执更晚到达。
      if (ticket !== version.current) return;
      setMarks(old => JSON.stringify(old) === JSON.stringify(next) ? old : settle(old, next));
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

  async function save(change: Change) {
    if (!marks || writing.current || readFailed) return false;
    writing.current = true;
    version.current++;
    setSaving(true);
    setWriteFailed(false);
    try {
      const next = await requestMarks(change);
      setMarks(old => settle(old, next));
      return true;
    } catch {
      setWriteFailed(true);
      return false;
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }
  const urls = marks?.stars ?? null;
  const toggleStar = (url: string) => save({ url, starred: !urls?.includes(url) });
  return { urls, applications: marks?.applications, recordApplication: save, toggleStar, saving, readFailed, writeFailed,
    retry: () => { setWriteFailed(false); void refresh(); } };
}
