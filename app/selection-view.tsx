"use client";

import { useId, useMemo, useState } from "react";
import { isJapaneseName, splitCompanyName } from "@/lib/company-hero";
import { calendarRoundBadge, interviewRoundLabelJa } from "@/lib/interview-round";
import type { Note } from "@/lib/notes";
import { buildSelectionProgress, SELECTION_PROGRESS_QUIET_DAYS, type SelectionProgressItem } from "@/lib/selection-progress";
import { useUiLocale } from "./ui-locale";

const stages = ["contact", "conversation", "screening", "interview", "offer"] as const;
type Stage = typeof stages[number];
type Meeting = NonNullable<SelectionProgressItem["meeting"]>;

const copyByLocale = {
  "zh-CN": {
    back: "返回日历", title: "选考进展", intro: "从 Obsidian 读取每家公司的当前进展",
    search: "搜索公司或岗位", flow: "选考流程", all: "全部阶段", stale: "显示长期未更新", staleMark: "长期未更新",
    staleHint: (days: number) => days + " 天以上没有新的进展记录",
    details: "查看记录", source: "来源", updated: "进展日期", next: "下一步",
    loading: "正在读取选考进展", error: "选考记录读取失败。", retry: "重试",
    empty: "暂时没有符合条件的选考记录。", laneEmpty: "暂无案件", clear: "清除筛选", allDay: "全天",
    confirmed: "已确定", tentative: "待确认", candidates: "已回复的候选起始时间",
    stages: { offer: "内定", interview: "正式面试", screening: "书类筛选", conversation: "面谈交流", contact: "前期联络" },
    reasons: {
      offer: "已获内定",
      "interview-scheduled": "面试已确定",
      "interview-candidates": "候选已回复",
      "interview-result": "等待面试结果",
      "interview-in-progress": "面试阶段",
      screening: "书类审核中",
      "screening-passed": "书类通过",
      "conversation-scheduled": "面谈已确定",
      "conversation-completed": "面谈已完成",
      "application-under-review": "企业审核申请",
      "application-for-conversation": "已申请・待约交流",
      "application-requested": "按邀请提交申请",
      "employer-questions": "已答复企业问题",
    },
    waiting: { self: "本人处理", company: "等企业", agent: "等中介", platform: "等平台" },
  },
  ja: {
    back: "カレンダーに戻る", title: "選考の進捗", intro: "Obsidian の選考記録を反映",
    search: "企業名・職種を検索", flow: "選考フロー", all: "すべての段階", stale: "更新のない案件を表示", staleMark: "更新なし",
    staleHint: (days: number) => days + "日以上、選考記録の更新がありません",
    details: "記録を開く", source: "出典", updated: "記録日", next: "次の対応",
    loading: "選考状況を読み込み中", error: "選考記録の読み込みに失敗しました。", retry: "再試行",
    empty: "条件に一致する選考記録はありません。", laneEmpty: "該当なし", clear: "絞り込みをクリア", allDay: "終日",
    confirmed: "確定", tentative: "確定待ち", candidates: "回答した候補枠の開始時刻",
    stages: { offer: "内定", interview: "面接", screening: "書類選考", conversation: "面談", contact: "初期連絡" },
    reasons: {
      offer: "内定あり",
      "interview-scheduled": "面接日時確定",
      "interview-candidates": "候補日時を回答済み",
      "interview-result": "面接結果待ち",
      "interview-in-progress": "面接段階",
      screening: "書類選考中",
      "screening-passed": "書類通過",
      "conversation-scheduled": "面談日時確定",
      "conversation-completed": "面談実施済み",
      "application-under-review": "応募内容の確認中",
      "application-for-conversation": "応募済み・面談調整待ち",
      "application-requested": "案内に沿って応募済み",
      "employer-questions": "企業からの質問に回答済み",
    },
    waiting: { self: "本人の対応", company: "企業の返答待ち", agent: "エージェントの返答待ち", platform: "媒体の返答待ち" },
  },
} as const;

type Locale = keyof typeof copyByLocale;
type Copy = typeof copyByLocale[Locale];

function dayLabel(date: string) {
  return Number(date.slice(5, 7)) + "/" + Number(date.slice(8, 10));
}

function timeLabel(meeting: Pick<Meeting, "time"> & { endTime?: string }, copy: Copy) {
  if (!meeting.time) return copy.allDay;
  return meeting.endTime ? meeting.time + "–" + meeting.endTime : meeting.time;
}

function appointmentLabel(item: SelectionProgressItem, locale: Locale, copy: Copy) {
  const label = item.meeting?.label ?? "";
  if (item.stage === "offer" && label === "面谈") {
    return locale === "ja" ? "面談" : label;
  }
  if (locale === "ja") return interviewRoundLabelJa(label) || copy.reasons[item.reason];
  return calendarRoundBadge(label)?.label || label || copy.reasons[item.reason];
}

function SelectionTicket({ item, copy, locale, open }: {
  item: SelectionProgressItem; copy: Copy; locale: Locale; open: (path: string) => void;
}) {
  const company = splitCompanyName(item.company).core;
  const owner = item.waitingFor && copy.waiting[item.waitingFor as keyof Copy["waiting"]];
  const appointment = item.meeting && item.meeting.kind !== "completed" ? item.meeting : null;
  const tentative = appointment?.kind === "tentative";
  const scheduled = appointment?.kind === "confirmed";
  return <details className="selection-ticket" data-stale={item.stale} data-tentative={tentative} data-confirmed={scheduled}>
    <summary className="selection-ticket-summary">
      <span className="selection-ticket-meta">
        <span>{copy.reasons[item.reason]}</span>
        {item.stale && <span title={copy.staleHint(SELECTION_PROGRESS_QUIET_DAYS)}>{copy.staleMark}</span>}
      </span>
      <strong className="selection-company" lang={isJapaneseName(company) ? "ja" : undefined} title={item.company}>{company}</strong>
      {appointment ? <span className="selection-appointment">
        <span className="selection-appointment-mark" aria-hidden="true" />
        {tentative ? <>
          <small>{copy.tentative}</small>
          {item.candidates.map(candidate => <span className="selection-candidate-start" key={candidate.date + candidate.time}>
            <time dateTime={candidate.date}>{dayLabel(candidate.date)}</time> {timeLabel(candidate, copy)}
          </span>)}
        </> : <>
          <time dateTime={appointment.date}>{dayLabel(appointment.date)}</time>
          <span>{timeLabel(appointment, copy)}</span>
          <small>{appointmentLabel(item, locale, copy)}</small>
        </>}
      </span> : <span className="selection-ticket-foot">
        {owner && <span>{owner}</span>}
        {item.latestDate && <time dateTime={item.latestDate} title={copy.updated}>{dayLabel(item.latestDate)}</time>}
      </span>}
      <i className="selection-arrow selection-ticket-toggle" aria-hidden="true" />
    </summary>
    <div className="selection-ticket-content">
      {item.position && <p className="selection-position" lang="und">{item.position}</p>}
      {item.statusDetail && <p className="selection-record-status" lang="und">{item.statusDetail}</p>}
      {appointment && <p className="selection-detail-time">
        {tentative ? copy.candidates : copy.confirmed} · JST
      </p>}
      {tentative && <ul className="selection-candidates" aria-label={copy.candidates}>
        {item.candidates.map(candidate => <li key={candidate.date + candidate.time}>
          <time dateTime={candidate.date}>{dayLabel(candidate.date)}</time> {timeLabel(candidate, copy)}
        </li>)}
      </ul>}
      {item.nextAction && <div className="selection-next">
        <small>{owner || copy.next}</small><p lang="und">{item.nextAction}</p>
      </div>}
      <div className="selection-card-links">
        <button type="button" aria-label={copy.details + " · " + item.company} onClick={() => open(item.notePath)}>
          {copy.details}<i className="selection-arrow" aria-hidden="true" />
        </button>
        {item.source && <a href={item.source} target="_blank" rel="noreferrer" aria-label={copy.source + " · " + item.company}>
          {copy.source}<i className="selection-arrow selection-external" aria-hidden="true" />
        </a>}
      </div>
    </div>
  </details>;
}

function matchesQuery(item: SelectionProgressItem, query: string, copy: Copy) {
  if (!query.trim()) return true;
  const searchable = [item.company, item.position, item.channel, copy.reasons[item.reason], item.nextAction]
    .join(" ").normalize("NFKC").toLocaleLowerCase();
  return query.normalize("NFKC").toLocaleLowerCase().trim().split(/\s+/u).every(term => searchable.includes(term));
}

export default function SelectionView({ notes, today, loading, error, onRetry, calendarHref, onOpen }: {
  notes: Note[]; today: string; loading: boolean; error?: boolean; onRetry?: () => void;
  calendarHref: string; onOpen: (note: Note) => void;
}) {
  const { locale } = useUiLocale();
  const copy = copyByLocale[locale];
  const searchId = useId();
  const [filter, setFilter] = useState<Stage | "all">("all");
  const [showStale, setShowStale] = useState(false);
  const [query, setQuery] = useState("");
  const items = useMemo(() => buildSelectionProgress(notes, today), [notes, today]);
  const notesByPath = useMemo(() => new Map(notes.map(note => [note.path, note])), [notes]);
  const staleCount = items.filter(item => item.stale).length;
  const results = items.filter(item => (showStale || !item.stale) && matchesQuery(item, query, copy));
  const open = (path: string) => {
    const note = notesByPath.get(path);
    if (note) onOpen(note);
  };
  const clear = () => {
    setFilter("all");
    setShowStale(false);
    setQuery("");
  };

  return <div className="selection-view">
    <header className="selection-header">
      <div>
        <a className="selection-back" href={calendarHref}><i className="selection-arrow" aria-hidden="true" />{copy.back}</a>
        <h1>{copy.title}</h1>
        <p>{copy.intro}</p>
      </div>
      <label className="selection-search" htmlFor={searchId}>
        <i aria-hidden="true" /><span className="selection-sr">{copy.search}</span>
        <input id={searchId} type="search" placeholder={copy.search} value={query} onChange={event => setQuery(event.target.value)} />
      </label>
    </header>

    {loading && items.length === 0 ? <div className="selection-state" role="status" aria-busy="true">{copy.loading}</div>
      : error && items.length === 0 ? <div className="selection-state" role="alert">
        {copy.error}{onRetry && <button type="button" className="selection-reset" onClick={onRetry}>{copy.retry}</button>}
      </div> : <section className="selection-process" aria-label={copy.flow}>
        <div className="selection-process-controls">
          <button type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>
            {copy.all}<strong>{results.length}</strong>
          </button>
          {staleCount > 0 && <button type="button" title={copy.staleHint(SELECTION_PROGRESS_QUIET_DAYS)}
            aria-pressed={showStale} onClick={() => setShowStale(current => !current)}>
            {copy.stale}<strong>{staleCount}</strong>
          </button>}
        </div>
        <div className="selection-flow-scroll">
          <div className="selection-flow" data-focused={filter !== "all"}>
            {stages.map(stage => {
              const group = results.filter(item => item.stage === stage);
              const focused = stage === filter;
              return <section className="selection-node" data-stage={stage} data-selected={focused}
                key={stage} aria-label={copy.stages[stage]}>
                <button type="button" className="selection-node-heading" aria-pressed={focused}
                  onClick={() => setFilter(current => current === stage ? "all" : stage)}>
                  <span className="selection-node-mark" aria-hidden="true" />
                  <span>{copy.stages[stage]}</span>
                  <strong>{group.length}</strong>
                </button>
                {(filter === "all" || focused) && <div className="selection-node-cases">
                  {group.length ? group.map(item => <SelectionTicket key={item.notePath} item={item} copy={copy} locale={locale} open={open} />)
                    : <p className="selection-lane-empty">{copy.laneEmpty}</p>}
                </div>}
              </section>;
            })}
          </div>
        </div>
        {results.length === 0 && <div className="selection-state selection-empty" role="status">
          {copy.empty}{(filter !== "all" || query || showStale) && <button type="button" className="selection-reset" onClick={clear}>{copy.clear}</button>}
        </div>}
      </section>}
  </div>;
}
