"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { buildJobSyncRuns, type JobSyncItem, type JobSyncKind } from "@/lib/job-sync-runs";
import { type Note } from "@/lib/notes";
import { useUiLocale } from "./ui-locale";
import { URL_CHANGE_EVENT, useInitialUrlSearch } from "./use-url-state";
import "./styles/job-sync-view.css";

const kinds = ["opportunity", "reply", "application", "update", "action"] as const;
const copyZh = {
  title: "同步更新", choose: "同步批次", completed: "已同步", partial: "部分渠道待核",
  details: "完整同步记录", coverage: "待核渠道", all: "全部", sources: "查看依据",
  focus: "优先看这里", changes: "已处理与企业动态", empty: "这批没有记录到此类更新。",
  noFocus: "这批没有新增推荐或需要你处理的事项。", noChanges: "这批没有新增回复、提交或企业进度变化。",
  waiting: "正在读取同步记录…", unavailable: "同步记录读取失败。请重新读取资料。",
  stale: "暂时显示上次读取的同步记录。", noRun: "暂无按批次记录的同步更新。",
  kinds: { opportunity: "值得推进", reply: "已回复", application: "已申请", update: "企业动态", action: "需要你" },
};
const copyJa: typeof copyZh = {
  title: "同期の更新", choose: "同期日時", completed: "同期済み", partial: "一部未確認",
  details: "同期の詳細記録", coverage: "未確認の媒体", all: "すべて", sources: "根拠を開く",
  focus: "優先して確認", changes: "対応済み・企業の動き", empty: "この回に該当する更新はありません。",
  noFocus: "新たなおすすめや本人対応はありません。", noChanges: "新たな返信、応募、企業の進捗はありません。",
  waiting: "同期記録を読み込み中…", unavailable: "同期記録を読み込めませんでした。再読み込みしてください。",
  stale: "前回取得した同期記録を表示しています。", noRun: "日時ごとの同期記録はまだありません。",
  kinds: { opportunity: "おすすめ", reply: "返信済み", application: "応募済み", update: "企業の動き", action: "本人対応" },
};

function showsProgressHistory(search: string) {
  const params = new URLSearchParams(search);
  return ["update", "activityKind", "activityRange", "activityView", "activityOpen", "activityChart"].some(key => params.has(key));
}

export function JobSyncHistory({ children }: { children: ReactNode }) {
  const { locale } = useUiLocale();
  const initialSearch = useInitialUrlSearch();
  const disclosure = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const openLinkedHistory = () => {
      if (disclosure.current && showsProgressHistory(window.location.search)) disclosure.current.open = true;
    };
    window.addEventListener("popstate", openLinkedHistory);
    window.addEventListener(URL_CHANGE_EVENT, openLinkedHistory);
    return () => {
      window.removeEventListener("popstate", openLinkedHistory);
      window.removeEventListener(URL_CHANGE_EVENT, openLinkedHistory);
    };
  }, []);
  return <details className="progress-history" ref={disclosure} open={showsProgressHistory(initialSearch)}>
    <summary>{locale === "ja" ? "選考履歴・集計" : "选考历史与统计"}</summary>
    {children}
  </details>;
}

const iconPaths: Record<JobSyncKind | "external", string> = {
  opportunity: "M3 8h10m-4-4 4 4-4 4",
  reply: "M3 8h10v5H3zM3 8l5 3 5-3M8 3v3m-2-1 2 2 2-2",
  application: "M4 2.5h6l2 2v9H4zM6 9l1.5 1.5L10 8",
  update: "M2.5 8h3l2-4 2 8 2-4h2",
  action: "M8 3v6m0 3h.01",
  external: "M6 4H4v8h8v-2m-5-1 5-5M8 4h4v4",
};

function SyncIcon({ name }: { name: keyof typeof iconPaths }) {
  return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d={iconPaths[name]} stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

function SyncItems({ items, copy, empty }: { items: JobSyncItem[]; copy: typeof copyZh; empty: string }) {
  if (!items.length) return <p className="job-sync-empty">{empty}</p>;
  return <ul className="job-sync-items">
    {items.map(item => <li key={item.id} data-kind={item.kind}>
      <div className="job-sync-item-meta">
        <span className="job-sync-type"><SyncIcon name={item.kind} />{copy.kinds[item.kind]}</span>
        <a href={item.source} target="_blank" rel="noreferrer" aria-label={`${copy.sources} · ${item.company}`}>
          {copy.sources}<SyncIcon name="external" />
        </a>
      </div>
      <h3>{item.company}{item.position && <span>{item.position}</span>}</h3>
      <p>{item.summary}</p>
      {item.next && <p className="job-sync-next">{item.next}</p>}
    </li>)}
  </ul>;
}

type JobSyncViewProps = {
  notes: Note[];
  today: string;
  loading: boolean;
  error?: string | null;
  onOpen: (note: Note) => void;
};

export function JobSyncView({ notes, today, loading, error, onOpen }: JobSyncViewProps) {
  const { locale } = useUiLocale();
  const copy = locale === "ja" ? copyJa : copyZh;
  const runs = useMemo(() => buildJobSyncRuns(notes, today), [notes, today]);
  const [selectedId, setSelectedId] = useState("");
  const [filter, setFilter] = useState<JobSyncKind | "all">("all");
  const run = runs.find(item => item.id === selectedId) ?? runs[0];
  if (!run) return <section id="sync-updates" className="job-sync-view" aria-labelledby="job-sync-title">
    <h2 id="job-sync-title">{copy.title}</h2>
    <p className="job-sync-empty" role={error ? "alert" : "status"}>{error ? copy.unavailable : loading ? copy.waiting : copy.noRun}</p>
  </section>;

  const report = run.reportPath ? notes.find(note => note.path === run.reportPath) : undefined;
  const focus = run.items.filter(item => item.kind === "action" || item.kind === "opportunity");
  const changes = run.items.filter(item => item.kind !== "action" && item.kind !== "opportunity");

  return <section id="sync-updates" className="job-sync-view" aria-labelledby="job-sync-title">
    <header className="job-sync-toolbar">
      <h2 id="job-sync-title">{copy.title}</h2>
      <div className="job-sync-controls">
        {runs.length > 1 ? <select aria-label={copy.choose} value={run.id} onChange={event => {
          setSelectedId(event.target.value);
          setFilter("all");
        }}>{runs.map(item => <option key={item.id} value={item.id}>{item.day} {item.time} JST</option>)}</select>
          : <time dateTime={run.at}>{run.day} {run.time} JST</time>}
        <span className="job-sync-status" data-status={run.status}>{run.status === "partial" ? copy.partial : copy.completed}</span>
        {report && <button type="button" className="job-sync-report" onClick={() => onOpen(report)}>{copy.details}<SyncIcon name="external" /></button>}
      </div>
    </header>
    {error && <p className="job-sync-empty" role="status">{copy.stale}</p>}
    <div className="job-sync-filters" aria-label={copy.title} role="group">
      <button type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>{copy.all}</button>
      {kinds.map(kind => <button key={kind} type="button" data-kind={kind} aria-pressed={filter === kind} onClick={() => setFilter(kind)}>
        <SyncIcon name={kind} /><span>{copy.kinds[kind]}</span><strong>{run.items.filter(item => item.kind === kind).length}</strong>
      </button>)}
    </div>
    {filter === "all" ? <div className="job-sync-boards">
      <section aria-labelledby="job-sync-focus"><h3 id="job-sync-focus">{copy.focus}</h3><SyncItems items={focus} copy={copy} empty={copy.noFocus} /></section>
      <section aria-labelledby="job-sync-changes"><h3 id="job-sync-changes">{copy.changes}</h3><SyncItems items={changes} copy={copy} empty={copy.noChanges} /></section>
    </div> : <div className="job-sync-boards" data-filtered="true">
      <section aria-label={copy.kinds[filter]}><SyncItems items={run.items.filter(item => item.kind === filter)} copy={copy} empty={copy.empty} /></section>
    </div>}
    {run.coverage.length > 0 && <details className="job-sync-coverage">
      <summary>{copy.coverage}<span>{run.coverage.length}</span></summary>
      <ul>{run.coverage.map(item => <li key={item}>{item}</li>)}</ul>
    </details>}
  </section>;
}
