"use client";

import "./styles/selection-progress.css";
import { useId, useMemo, useRef, useState } from "react";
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
    back: "返回日历", title: "选考流程图",
    search: "搜索公司或岗位", flow: "选考流程", all: "全部状态", stale: "含长期未更新", staleMark: "长期未更新",
    close: "关闭公司详情", matchCount: (count: number) => `${count} 个案件`,
    staleHint: (days: number) => days + " 天以上没有新的进展记录",
    details: "查看记录", source: "来源", updated: "进展日期", next: "下一步",
    current: "当前", currentDetails: "当前状态详情", history: "进展时间线",
    noHistory: "这个案件暂时没有带日期的历史记录。", noOwner: "负责人未记录", interviewDone: "面试已完成",
    milestone: { contact: "初次联络", application: "正式申请", screening: "书类筛选进展", conversation: "面谈", interview: "正式面试", offer: "内定", update: "进展记录" },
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
    back: "カレンダーに戻る", title: "選考フローマップ",
    search: "企業名・職種を検索", flow: "選考フロー", all: "すべて", stale: "更新のない案件を含む", staleMark: "更新なし",
    close: "企業の詳細を閉じる", matchCount: (count: number) => `${count}件`,
    staleHint: (days: number) => days + "日以上、選考記録の更新がありません",
    details: "記録を開く", source: "出典", updated: "記録日", next: "次の対応",
    current: "現在", currentDetails: "現在の状況の詳細", history: "選考タイムライン",
    noHistory: "日付のある履歴がまだありません。", noOwner: "担当の記録なし", interviewDone: "面接実施済み",
    milestone: { contact: "初回連絡", application: "正式応募", screening: "書類選考の進捗", conversation: "面談", interview: "面接", offer: "内定", update: "進捗の記録" },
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

const filterModes = ["all", "self", "confirmed", "tentative"] as const;
type FilterMode = typeof filterModes[number];

const iconPaths = {
  contact: "M3 5h18v14H3z M3 6l9 7 9-7",
  conversation: "M4 18v-4H3V4h15v10h-9z M21 8v10h-3v3l-4-3h-3",
  screening: "M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6 M9 16h6",
  interview: "M3 6h13v12H3z M16 10l5-3v10l-5-3",
  offer: "M5 21V3 M5 4h14l-3 4 3 4H5",
  all: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  self: "M3 20v-2a4 4 0 014-4h4a4 4 0 014 4v2 M13 7a4 4 0 11-8 0 4 4 0 018 0 M19 7v6 M16 10h6",
  confirmed: "M4 5h16v15H4z M4 9h16 M8 3v4 M16 3v4 M9 14l2 2 4-4",
  tentative: "M12 8v4l3 2 M21 12a9 9 0 11-18 0 9 9 0 0118 0z",
  stale: "M4 6v5h5 M4 11a8 8 0 118 9 M12 8v4l3 2",
  back: "M14 6l-6 6 6 6",
  right: "M10 6l6 6-6 6",
  external: "M13 4h7v7 M20 4l-9 9 M20 14v6H4V4h6",
  close: "M6 6l12 12 M18 6L6 18",
  update: "M6 3h12v18H6z M9 8h6 M9 12h6 M9 16h4",
  search: "M16 10a6 6 0 11-12 0 6 6 0 0112 0z M14.5 14.5L20 20",
} as const;

function MapIcon({ name }: { name: keyof typeof iconPaths }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.55"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d={iconPaths[name]} />
  </svg>;
}

function WaitingLabel({ item, copy }: { item: SelectionProgressItem; copy: Copy }) {
  const owner = item.waitingFor && copy.waiting[item.waitingFor as keyof Copy["waiting"]];
  return owner ? <span className="selection-owner" data-self={item.waitingFor === "self"}>{owner}</span> : null;
}

function Appointment({ item, copy, locale, compact = false }: {
  item: SelectionProgressItem; copy: Copy; locale: Locale; compact?: boolean;
}) {
  const appointment = item.meeting;
  if (!appointment || appointment.kind === "completed") return null;
  const tentative = appointment.kind === "tentative";
  const round = appointmentLabel(item, locale, copy);
  const label = compact && item.stage === "offer" ? copy.confirmed + " · " + round : round;
  return <span className="selection-appointment" data-kind={appointment.kind}>
    <span className="selection-appointment-state">
      <MapIcon name={appointment.kind} />{tentative ? copy.tentative : label}
    </span>
    {(tentative ? item.candidates : [appointment]).map(candidate =>
      <span className="selection-time" key={candidate.date + candidate.time}>
        <time dateTime={candidate.date}>{dayLabel(candidate.date)}</time>{" "}{timeLabel(candidate, copy)}
      </span>)}
  </span>;
}

function SelectionTicket({ item, copy, locale, selected, inspectorId, onSelect }: {
  item: SelectionProgressItem; copy: Copy; locale: Locale; selected: boolean;
  inspectorId: string; onSelect: (button: HTMLButtonElement) => void;
}) {
  const company = splitCompanyName(item.company).core;
  const upcoming = item.meeting && item.meeting.kind !== "completed";
  return <li className="selection-branch">
    <button type="button" className="selection-ticket" aria-expanded={selected} aria-controls={inspectorId}
      onClick={event => onSelect(event.currentTarget)} title={item.company}>
      <span className="selection-ticket-meta">
        <span>{copy.reasons[item.reason]}</span>
        {item.stale && <span className="selection-stale-mark" title={copy.staleHint(SELECTION_PROGRESS_QUIET_DAYS)}>{copy.staleMark}</span>}
      </span>
      <strong className="selection-company" lang={isJapaneseName(company) ? "ja" : undefined}>{company}</strong>
      {upcoming ? <Appointment item={item} locale={locale} copy={copy} compact /> : <span className="selection-ticket-foot">
        <WaitingLabel item={item} copy={copy} />
        {item.latestDate && <time className="selection-time" dateTime={item.latestDate} title={copy.updated}>{dayLabel(item.latestDate)}</time>}
      </span>}
      <span className="selection-ticket-arrow"><MapIcon name="right" /></span>
    </button>
  </li>;
}

function RecordLinks({ notePath, source, open, copy }: {
  notePath: string; source: string; open: (path: string) => void; copy: Copy;
}) {
  return <div className="selection-card-links">
    <button type="button" onClick={() => open(notePath)}>{copy.details}<MapIcon name="right" /></button>
    {source && <a href={source} target="_blank" rel="noreferrer">{copy.source}<MapIcon name="external" /></a>}
  </div>;
}

const historyIcon = {
  contact: "contact", application: "screening", screening: "screening", conversation: "conversation",
  interview: "interview", offer: "offer", update: "update",
} as const;

function TimelineStep({ stage, title, date, today, current, open, onToggle, children }: {
  stage: Stage | "update"; title: string; date?: string; today: string; current?: boolean;
  open: boolean; onToggle: () => void; children: React.ReactNode;
}) {
  const panelId = useId();
  return <li className="selection-timeline-step" data-stage={stage} aria-current={current ? "step" : undefined}>
    <button type="button" className="selection-timeline-button" aria-expanded={open} aria-controls={panelId} onClick={onToggle}>
      <span className="selection-timeline-mark"><MapIcon name={stage} /></span>
      {date && <time dateTime={date} title={date}>{date.slice(0, 4) === today.slice(0, 4) ? dayLabel(date) : date}</time>}
      <span className="selection-timeline-title" title={title}>{title}</span>
      <span className="selection-timeline-arrow"><MapIcon name="right" /></span>
    </button>
    <div id={panelId} className="selection-timeline-body" hidden={!open}>{open && children}</div>
  </li>;
}

function SelectionDetail({ item, copy, locale, today, open }: {
  item: SelectionProgressItem; copy: Copy; locale: Locale; today: string; open: (notePath: string) => void;
}) {
  const timelineId = useId();
  const [expanded, setExpanded] = useState<string | null>(null);
  const appointment = item.meeting && item.meeting.kind !== "completed" ? item.meeting : null;
  const owner = item.waitingFor && copy.waiting[item.waitingFor as keyof Copy["waiting"]];
  const currentAction = item.nextAction || item.statusDetail;
  const toggle = (id: string) => setExpanded(previous => previous === id ? null : id);
  return <>
    <h2 lang={isJapaneseName(item.company) ? "ja" : undefined}>{item.company}</h2>
    {item.position && <p className="selection-position" lang="und">{item.position}</p>}
    <div className="selection-current-brief">
      <div className="selection-current-part">
        <small>{copy.current}</small><strong>{copy.reasons[item.reason]}</strong>
      </div>
      <div className="selection-current-part selection-current-owner" data-waiting={item.waitingFor || undefined}>
        <small>{copy.next}</small>
        {owner ? <WaitingLabel item={item} copy={copy} /> : <span>{copy.noOwner}</span>}
      </div>
      {currentAction && <p className="selection-current-action" title={currentAction} lang="und">{currentAction}</p>}
      {appointment && <div className="selection-current-time">
        <small>{appointment.kind === "tentative" ? copy.candidates : copy.confirmed} · JST</small>
        <Appointment item={item} locale={locale} copy={copy} />
      </div>}
    </div>

    <section className="selection-history" aria-labelledby={timelineId}>
      <h3 id={timelineId}>{copy.history}</h3>
      {item.timeline.length === 0 && <p className="selection-history-empty">{copy.noHistory}</p>}
      <ol className="selection-timeline">
        {item.timeline.map(entry => {
          const kindLabel = entry.completed && entry.kind === "interview" ? copy.interviewDone
            : entry.completed && entry.kind === "conversation" ? copy.reasons["conversation-completed"] : copy.milestone[entry.kind];
          return <TimelineStep key={entry.id} stage={historyIcon[entry.kind]}
            title={entry.title || kindLabel} date={entry.date} today={today} open={expanded === entry.id}
            onToggle={() => toggle(entry.id)}>
            {entry.time && <span className="selection-timeline-hour">{timeLabel({ time: entry.time, endTime: entry.endTime }, copy)} JST</span>}
            {entry.detail && <p lang="und">{entry.detail}</p>}
            <RecordLinks notePath={entry.notePath} source={entry.source} open={open} copy={copy} />
          </TimelineStep>;
        })}
        <TimelineStep stage={item.stage} title={copy.currentDetails} today={today} current
          open={expanded === "current"} onToggle={() => toggle("current")}>
          {item.statusDetail && <p lang="und">{item.statusDetail}</p>}
          {item.nextAction && <p className="selection-next-action"><strong>{copy.next} </strong><span lang="und">{item.nextAction}</span></p>}
          <RecordLinks notePath={item.notePath} source={item.source} open={open} copy={copy} />
        </TimelineStep>
      </ol>
    </section>
  </>;
}

function matchesQuery(item: SelectionProgressItem, query: string, copy: Copy) {
  const searchable = [item.company, item.position, item.channel, copy.reasons[item.reason], item.nextAction]
    .join(" ").normalize("NFKC").toLocaleLowerCase();
  return query.split(/\s+/u).every(term => searchable.includes(term));
}

function matchesMode(item: SelectionProgressItem, mode: FilterMode) {
  if (mode === "all") return true;
  if (mode === "self") return item.waitingFor === "self";
  return item.meeting?.kind === mode;
}

export default function SelectionView({ notes, today, loading, error, onRetry, calendarHref, onOpen }: {
  notes: Note[]; today: string; loading: boolean; error?: boolean; onRetry?: () => void;
  calendarHref: string; onOpen: (note: Note) => void;
}) {
  const { locale } = useUiLocale();
  const copy = copyByLocale[locale];
  const searchId = useId();
  const inspectorId = useId();
  const ticketButton = useRef<HTMLButtonElement>(null);
  const [phase, setPhase] = useState<Stage | null>(null);
  const [mode, setMode] = useState<FilterMode>("all");
  const [showStale, setShowStale] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const items = useMemo(() => buildSelectionProgress(notes, today), [notes, today]);

  const normalizedQuery = query.normalize("NFKC").toLocaleLowerCase().trim();
  const matchingQuery = items.filter(item => !normalizedQuery || matchesQuery(item, normalizedQuery, copy));
  const staleCount = matchingQuery.filter(item => item.stale).length;
  const visible = matchingQuery.filter(item => showStale || !item.stale);
  const results = visible.filter(item => matchesMode(item, mode));
  const scope = phase ? results.filter(item => item.stage === phase) : results;
  const selected = scope.find(item => item.notePath === selectedPath);
  const litStage = phase || selected?.stage;
  const modeLabels = { all: copy.all, self: copy.waiting.self, confirmed: copy.confirmed, tentative: copy.tentative };

  const open = (path: string) => {
    const note = notes.find(note => note.path === path);
    if (note) onOpen(note);
  };
  const clear = () => {
    setMode("all");
    setPhase(null);
    setShowStale(false);
    setQuery("");
    setSelectedPath(null);
  };
  const closeInspector = () => {
    setSelectedPath(null);
    ticketButton.current?.focus({ preventScroll: true });
  };

  return <div className="selection-view">
    <header className="selection-header">
      <div>
        <a className="selection-back" href={calendarHref}><MapIcon name="back" />{copy.back}</a>
        <h1>{copy.title}</h1>
      </div>
      <label className="selection-search" htmlFor={searchId}>
        <MapIcon name="search" /><span className="selection-sr">{copy.search}</span>
        <input id={searchId} type="search" placeholder={copy.search} value={query}
          onChange={event => { setQuery(event.target.value); setSelectedPath(null); }} />
      </label>
    </header>

    {loading && items.length === 0 ? <div className="selection-state" role="status" aria-busy="true">{copy.loading}</div>
      : error && items.length === 0 ? <div className="selection-state" role="alert">
        {copy.error}{onRetry && <button type="button" className="selection-reset" onClick={onRetry}>{copy.retry}</button>}
      </div> : <section className="selection-process" aria-label={copy.flow}
        onKeyDown={event => {
          if (event.key === "Escape" && selected) {
            event.preventDefault();
            event.stopPropagation();
            closeInspector();
          }
        }}>
        <div className="selection-controls">
          <div className="selection-filters">
            {filterModes.map(value => <button type="button" key={value} data-mode={value} aria-pressed={mode === value}
              onClick={() => { setMode(value); setSelectedPath(null); }}>
              <MapIcon name={value} />{modeLabels[value]}
              <strong>{visible.filter(item => matchesMode(item, value)).length}</strong>
            </button>)}
          </div>
          {(staleCount > 0 || showStale) && <button type="button" className="selection-stale" title={copy.staleHint(SELECTION_PROGRESS_QUIET_DAYS)}
            aria-pressed={showStale} onClick={() => { setShowStale(current => !current); setSelectedPath(null); }}>
            <MapIcon name="stale" />{copy.stale}<strong>{staleCount}</strong>
          </button>}
        </div>

        <div className="selection-workspace" data-inspecting={Boolean(selected)}>
          <div className="selection-graph">
            <div className="selection-flow" data-lit={Boolean(litStage)}>
              <svg className="selection-track" viewBox="0 0 1000 24" preserveAspectRatio="none" aria-hidden="true" focusable="false">
                {stages.slice(0, -1).map((stage, index) => {
                  const start = index * 200 + 100;
                  const end = start + 200;
                  const midpoint = start + 100;
                  const highlighted = litStage === stage || litStage === stages[index + 1];
                  return <g key={stage} data-stage={stage} data-highlighted={highlighted}>
                    <line x1={start} x2={end} y1="12" y2="12" vectorEffect="non-scaling-stroke" />
                    <path d={`M${midpoint - 4} 8 l4 4 -4 4 M${midpoint + 3} 8 l4 4 -4 4`} vectorEffect="non-scaling-stroke" />
                  </g>;
                })}
              </svg>
              {stages.map(stage => {
                const group = results.filter(item => item.stage === stage);
                const focused = stage === phase;
                return <section className="selection-node" data-stage={stage} data-highlighted={stage === litStage}
                  data-dimmed={phase !== null && !focused} key={stage} aria-label={copy.stages[stage]}>
                  <button type="button" className="selection-node-heading" aria-pressed={focused}
                    onClick={() => { setPhase(focused ? null : stage); setSelectedPath(null); }}>
                    <span className="selection-node-mark"><MapIcon name={stage} /></span>
                    <span className="selection-node-label">{copy.stages[stage]} <strong>{group.length}</strong></span>
                  </button>
                  {(!phase || focused) && (group.length
                    ? <ul className="selection-node-cases">
                      {group.map(item => <SelectionTicket key={item.notePath} item={item} copy={copy} locale={locale}
                        selected={item.notePath === selected?.notePath} inspectorId={inspectorId}
                        onSelect={button => {
                          if (item.notePath === selected?.notePath) { closeInspector(); return; }
                          ticketButton.current = button;
                          setSelectedPath(item.notePath);
                        }} />)}
                    </ul>
                    : <p className="selection-lane-empty">{copy.laneEmpty}</p>)}
                </section>;
              })}
            </div>
            <div className="selection-board-foot">
              <span role="status">
                {phase && <span className="selection-foot-phase">{copy.stages[phase]}</span>}
                {scope.length ? copy.matchCount(scope.length) : copy.empty}
              </span>
              {(phase || mode !== "all" || query || showStale) && <button type="button" className="selection-reset" onClick={clear}>{copy.clear}</button>}
            </div>
          </div>
          <aside id={inspectorId} className="selection-inspector" data-stage={selected?.stage} hidden={!selected}
            aria-label={selected?.company}>
            {selected && <>
              <div className="selection-inspector-bar">
                <span><MapIcon name={selected.stage} />{copy.stages[selected.stage]}</span>
                <div className="selection-inspector-actions">
                  <button type="button" title={copy.details} aria-label={copy.details} onClick={() => open(selected.notePath)}>
                    <MapIcon name="update" />
                  </button>
                  <button type="button" ref={node => {
                    if (node && ticketButton.current === document.activeElement) {
                      node.focus({ preventScroll: true });
                    }
                  }} aria-label={copy.close} onClick={closeInspector}><MapIcon name="close" /></button>
                </div>
              </div>
              <SelectionDetail key={selected.notePath} item={selected} copy={copy} locale={locale} today={today} open={open} />
            </>}
          </aside>
        </div>
      </section>}
  </div>;
}
