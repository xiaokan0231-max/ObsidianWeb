import { parseCalendarCandidateStart } from "./calendar-candidates.ts";
import { interviewNoteTime, isInterviewEvent, resolveInterviewOwner } from "./calendar-interview.ts";
import { interviewRound } from "./interview-round.ts";
import { daysBetween, normalizeDay } from "./job-intake.ts";
import { jobPosition } from "./jobs.ts";
import { jobStatusNote, normalizeJobStatus, type JobStatus } from "./job-status.ts";
import { buildCalendarEvents, calendarCompanyIdentity, type CalendarEvent } from "./memory-atlas-data.ts";
import { getString, getTitle, getType, noteBasename, stripFrontmatter, type Note } from "./notes.ts";
import { buildSelectionTimeline, selectionEvidenceLink, type SelectionTimelineEntry } from "./selection-timeline.ts";
import { buildUserActions, type UserActionItem } from "./user-actions.ts";
import { includeRuntimeNote, JOB_CASE_TYPE } from "./vault-boundary.mjs";

export const SELECTION_PROGRESS_STAGES = ["offer", "interview", "screening", "conversation", "contact"] as const;
export const SELECTION_PROGRESS_QUIET_DAYS = 30;

export type SelectionProgressStage = (typeof SELECTION_PROGRESS_STAGES)[number];
export type SelectionProgressReason =
  | "offer" | "interview-scheduled" | "interview-candidates" | "interview-result" | "interview-in-progress"
  | "screening" | "screening-passed" | "conversation-scheduled" | "conversation-completed"
  | "application-under-review" | "application-for-conversation" | "application-requested" | "employer-questions";

type SelectionDate = { date: string; time: string };

export type SelectionProgressMeeting = SelectionDate & {
  endTime: string;
  label: string;
  kind: "confirmed" | "tentative" | "completed";
};

export type SelectionProgressItem = {
  stage: SelectionProgressStage;
  reason: SelectionProgressReason;
  stale: boolean;
  company: string;
  companyKey: string;
  position: string;
  channel: string;
  notePath: string;
  caseId: string;
  latestDate: string;
  nextAction: string;
  waitingFor: string;
  status: JobStatus | null;
  statusDetail: string;
  meeting: SelectionProgressMeeting | null;
  candidates: SelectionDate[];
  timeline: SelectionTimelineEntry[];
  source: string;
};

type SelectionProjection = Pick<SelectionProgressItem, "stage" | "reason" | "meeting" | "candidates">;
type SelectionEvent = CalendarEvent & { completed: boolean };

function read(note: Note, field: string) {
  return getString(note.frontmatter[field]).trim();
}

function dateOnly(value: string) {
  return parseCalendarCandidateStart(normalizeDay(value) ?? "")?.date ?? "";
}

function lastRecordedDay(today: string, ...values: string[]) {
  return values.map(dateOnly).filter((day) => day && day <= today).sort().at(-1) ?? "";
}

function selectionPosition(note: Note, company: string) {
  const declared = read(note, "position") || read(note, "meeting_topic");
  if (declared) return declared;
  if (getType(note) === JOB_CASE_TYPE) {
    // Local REST API 的保留键可能剥掉 position，旧案件标题常用全角分隔符。
    const heading = getTitle(note).match(/^(.+?)\s*[／｜：]\s*(.+)$/u);
    if (heading && calendarCompanyIdentity(heading[1]) === calendarCompanyIdentity(company)) return heading[2];
    return jobPosition(note);
  }
  return noteBasename(note.path).split("_")[1] ?? "";
}

function completionKey(owner: Note, date: string, time: string) {
  return JSON.stringify([owner.path, date, time]);
}

function recordedCompletions(notes: Note[], today: string) {
  const bySession = new Map<string, Set<string>>();
  for (const note of notes) {
    const type = getType(note);
    if (!["transcript", "transcript-study", "review"].includes(type) &&
      (type !== "interview-prep" || (read(note, "session_status") || read(note, "schedule_status")) !== "completed")) continue;
    const date = read(note, "date");
    if (!date || date > today || read(note, "session_kind") === "interview-coaching") continue;
    const label = read(note, "round") || read(note, "kind") || getTitle(note);
    const round = interviewRound(label);
    if (!isInterviewEvent({ kind: "event", label }) || round === "agent") continue;
    const owner = resolveInterviewOwner(note, notes);
    if (!owner) continue;
    const key = completionKey(owner, date, interviewNoteTime(note, date));
    const rounds = bySession.get(key) ?? new Set<string>();
    rounds.add(round);
    bySession.set(key, rounds);
  }
  return bySession;
}

function collectEvents(notes: Note[], today: string) {
  const byOwner = new Map<string, SelectionEvent[]>();
  const completions = recordedCompletions(notes, today);
  // 未标明确约的旧准备稿不能盖掉现行候选；保留无日期的准备稿供日历关联。
  const calendarNotes = notes.filter((note) => getType(note) !== "interview-prep" ||
    dateOnly(read(note, "date")) < today || Boolean(read(note, "session_status") || read(note, "schedule_status")));
  for (const event of buildCalendarEvents(calendarNotes, new Date(`${today}T12:00:00`))) {
    if (!isInterviewEvent(event) || interviewRound(event.label) === "agent" ||
      /模拟面谈|模擬面談/.test(event.label) || read(event.note, "session_kind") === "interview-coaching") continue;
    const owner = resolveInterviewOwner(event.note, notes, event.caseId);
    if (!owner) continue;
    const completed = event.date <= today && isCompleted(event, owner, completions.get(completionKey(owner, event.date, event.time)));
    const item = { ...event, completed };
    const existing = byOwner.get(owner.path);
    if (existing) existing.push(item);
    else byOwner.set(owner.path, [item]);
  }
  return byOwner;
}

function isCompleted(event: CalendarEvent, owner: Note, rounds: Set<string> | undefined) {
  if (event.tentative) return false;
  const round = interviewRound(event.label);
  // 合并同一场次后可能保留案件为日历来源。完成证据仍须指向同案、同起始时间且轮次兼容。
  if (round ? rounds?.has(round) || (rounds?.has("") && rounds.size === 1) : rounds?.size === 1) return true;
  const eventNote = event.note;
  const ownerRound = interviewRound(read(owner, "interview_round"));
  if (owner.frontmatter.interview_completed === true && dateOnly(read(owner, "interview_date")) === event.date &&
    (!round || !ownerRound || round === ownerRound)) return true;
  const state = read(eventNote, "session_status") || read(eventNote, "schedule_status");
  if (state === "completed") return true;
  if (["transcript", "transcript-study", "review"].includes(getType(eventNote))) {
    return read(eventNote, "date") === event.date;
  }
  return false;
}

function isConfirmed(event: CalendarEvent, owner: Note) {
  if (event.tentative) return false;
  const ownerStart = read(owner, "next_event_at");
  if (event.note.path === owner.path) return Boolean(ownerStart);
  // 日历已经通过 case_id 解析归属；关联待办自身的结构化确约也是该案件的预约。
  if (getType(event.note) === "todo" && read(event.note, "next_event_at")) return true;
  const start = parseCalendarCandidateStart(ownerStart.replace("T", " "));
  if (start && start.date === event.date && (!start.time || !event.time || start.time === event.time)) return true;
  // 已安排的准备稿可独立保存确约；只有目标日期的准备稿不能当作招聘方的约定。
  return getType(event.note) === "interview-prep" &&
    (read(event.note, "session_status") || read(event.note, "schedule_status")) === "scheduled";
}

function meetingOf(event: CalendarEvent, kind: SelectionProgressMeeting["kind"]): SelectionProgressMeeting {
  return { kind, date: event.date, time: event.time, endTime: event.endTime ?? "", label: event.label };
}

function meetingOfCompletedTodo(note: Note, today: string) {
  // 已归档的面谈待办可能没有发布逐字稿，仍可凭已核实的实况说明和原确约日期恢复这条时间线。
  const dateTime = parseCalendarCandidateStart(read(note, "next_event_at"));
  const label = read(note, "next_event_label");
  const reviewedAt = dateOnly(read(note, "action_reviewed_at"));
  const evidence = read(note, "action_reason");
  if (!dateTime || dateTime.date > today || !reviewedAt || reviewedAt < dateTime.date || reviewedAt > today ||
    !label || read(note, "status") !== "完了" || !read(note, "action_source") ||
    !/(?:面談|面谈).{0,12}(?:実施|完了|举行|完成)/u.test(evidence)) return null;
  const end = parseCalendarCandidateStart(read(note, "next_event_end_at"));
  return { ...dateTime, endTime: end?.date === dateTime.date && end.time > dateTime.time ? end.time : "", label, kind: "completed" } as const;
}

function uniqueCandidates(value: unknown, today: string) {
  if (!Array.isArray(value)) return [];
  const dates = new Map<string, SelectionDate>();
  for (const candidate of value) {
    const start = parseCalendarCandidateStart(candidate);
    if (start && start.date >= today) dates.set(`${start.date} ${start.time}`, start);
  }
  return [...dates.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([, start]) => start);
}

const SCREENING_EVIDENCE = /(?:書類(?:選考|審査)|履歴書審査)(?:中|結果|の結果|待ち)|书类(?:筛选|审查|选考)(?:中|结果|待结果)/u;
const EMPLOYER_REVIEW = /応募(?:内容)?(?:を)?(?:順次)?(?:確認中|確認してい|審査中)|(?:正在|现正)(?:审核|审查)(?:申请|应募)/u;
const EMPLOYER_QUESTION = /(?:採用担当|人事|企業|招聘|人事担当|对方|對方).{0,125}(?:質問|照会|追問|追问|詢問|询问)/u;
const REPLIED = /(?:返信|回答).{0,20}(?:済み|送信済)|已(?:回复|回答|回覆)/u;

function hasRequestedApplication(note: Note) {
  // 旧案件没有来信类型时，仅从已核实的受理段读取「按招聘方要求投递」这一条事实。
  const receipt = stripFrontmatter(note.content)
    .match(/^##\s+✅[^\n]*\n([\s\S]*?)(?=^#{1,2}\s|(?![\s\S]))/mu)?.[1] ?? "";
  return /(?:採用担当|企業|人事)からの(?:依頼|案内|指示)に従い[^。\n]{0,100}(?:応募|エントリー)/u.test(receipt);
}

function applicationStage(note: Note, action: UserActionItem | undefined): Pick<SelectionProgressItem, "stage" | "reason"> | null {
  // 受理邮件可能是自动通知，`応募済` 和批量回执本身都不足以当作明确推进。
  if (read(note, "formal_application_status") !== "verified") return null;
  const waiting = read(note, "waiting_label");
  if (SCREENING_EVIDENCE.test(waiting)) return { stage: "screening", reason: "screening" };
  if (action?.owner === "company" && EMPLOYER_REVIEW.test(action.reason)) return { stage: "contact", reason: "application-under-review" };
  if (read(note, "origin") !== "scout" || read(note, "waiting_for") !== "company") return null;
  if (read(note, "interest_contact_kind") === "casual-message" &&
    (read(note, "access_state") === "company_selected" || /(?:面談|面谈|情報交換|交流).{0,24}(?:日程|候補).{0,12}(?:待ち|待つ|回复|回覆)/u.test(waiting))) {
    return { stage: "contact", reason: "application-for-conversation" };
  }
  return hasRequestedApplication(note) ? { stage: "contact", reason: "application-requested" } : null;
}

function selectionForCase(note: Note, status: JobStatus, events: SelectionEvent[], action: UserActionItem | undefined, today: string): SelectionProjection | null {
  const upcoming = events.find((event) => event.date >= today && isConfirmed(event, note) && !event.completed);
  const completed = events.findLast((event) => event.completed);
  const waitingCandidate = events.find((event) => event.tentative);
  const candidates = waitingCandidate ? uniqueCandidates(note.frontmatter.next_event_candidates, today) : [];
  const scheduledMeeting = upcoming ? meetingOf(upcoming, "confirmed") : null;
  const completedMeeting = completed ? meetingOf(completed, "completed") : null;
  const projection = (
    stage: SelectionProgressStage, reason: SelectionProgressReason,
    meeting: SelectionProgressMeeting | null = null,
  ) => ({ stage, reason, meeting, candidates });

  if (status === "内定") return projection("offer", "offer", scheduledMeeting);
  if (upcoming && (interviewRound(upcoming.label) === "casual" ||
    upcoming.label === "面谈" && status !== "書類通過" && status !== "面接中")) {
    return projection("conversation", "conversation-scheduled", scheduledMeeting);
  }
  if (upcoming) return projection("interview", "interview-scheduled", scheduledMeeting);
  if (waitingCandidate && candidates.length > 0) {
    return projection("interview", "interview-candidates", { ...meetingOf(waitingCandidate, "tentative"), ...candidates[0] });
  }
  if (completed && interviewRound(completed.label) !== "casual" &&
    (status === "面接中" || status === "書類通過" || /面试|面接/.test(completed.label))) {
    return projection("interview", "interview-result", completedMeeting);
  }
  if (status === "面接中") {
    // 过去的预约不表示面试已经发生。只用当轮的实况证据和明确的结果等待记录。
    const waitingForResult = /(?:面接|面试).{0,5}結果.{0,8}待|面试结果.{0,8}待|等.{0,5}面试结果/u.test(read(note, "waiting_label")) ||
      /(?:面接|面试).{0,6}(?:実施|完成).{0,4}(?:[／/・、，]\s*)?(?:結果|结果)(?:待ち|待定)/u.test(jobStatusNote(read(note, "status")));
    if (waitingForResult) return projection("interview", "interview-result", completedMeeting);
    return projection("interview", "interview-in-progress");
  }
  if (status === "書類通過") return projection("screening", "screening-passed");
  if (status === "応募済") {
    const application = applicationStage(note, action);
    if (application) return projection(application.stage, application.reason);
  }
  if (completed && interviewRound(completed.label) === "casual" && read(note, "waiting_for") === "company") {
    return projection("conversation", "conversation-completed", completedMeeting);
  }
  return null;
}

function selectionForTodo(note: Note, events: SelectionEvent[], action: UserActionItem | undefined, today: string): SelectionProjection | null {
  const selection = read(note, "selection_status");
  if (selection === "closed" || read(note, "status") === "保留") return null;
  const upcoming = events.find((event) => event.date >= today && isConfirmed(event, note) && !event.completed);
  const completed = events.findLast((event) => event.completed);
  if (upcoming) {
    const round = interviewRound(upcoming.label);
    if (round.startsWith("round-") || round === "final" || /面试|面接/.test(upcoming.label)) {
      return { stage: "interview", reason: "interview-scheduled", meeting: meetingOf(upcoming, "confirmed"), candidates: [] };
    }
    return { stage: "conversation", reason: "conversation-scheduled", meeting: meetingOf(upcoming, "confirmed"), candidates: [] };
  }
  if (selection === "waiting") {
    const meeting = completed ? meetingOf(completed, "completed") : meetingOfCompletedTodo(note, today);
    if (meeting) return { stage: "conversation", reason: "conversation-completed", meeting, candidates: [] };
  }
  if (action?.owner === "company" && EMPLOYER_QUESTION.test(action.reason) && REPLIED.test(action.action)) {
    return { stage: "contact", reason: "employer-questions", meeting: null, candidates: [] };
  }
  return null;
}

function preferredAction(current: UserActionItem | undefined, candidate: UserActionItem) {
  if (current?.category === "current" && candidate.category !== "current") return current;
  return !current || candidate.category !== current.category || candidate.reviewedAt > current.reviewedAt ? candidate : current;
}

/** 从案件、已核实的行动记录及日历关联导出；看板不新增一套选考状态。 */
export function buildSelectionProgress(notes: Note[], today: string): SelectionProgressItem[] {
  if (!dateOnly(today)) return [];
  const sourceNotes = notes.filter(includeRuntimeNote);
  const actions = buildUserActions(sourceNotes, today);
  const actionBySource = new Map<string, UserActionItem>();
  for (const action of [...actions.current, ...actions.waiting]) {
    const path = action.caseNote?.path ?? action.note.path;
    actionBySource.set(path, preferredAction(actionBySource.get(path), action));
  }
  const eventsByOwner = collectEvents(sourceNotes, today);
  const todosByOwner = new Map<string, Note[]>();
  for (const todo of sourceNotes) {
    if (getType(todo) !== "todo" || read(todo, "audience") === "system" || !read(todo, "case_id") && !read(todo, "case") && !read(todo, "meeting")) continue;
    const owner = resolveInterviewOwner(todo, sourceNotes);
    if (!owner || owner.path === todo.path) continue;
    const todos = todosByOwner.get(owner.path) ?? [];
    todos.push(todo);
    todosByOwner.set(owner.path, todos);
  }
  const items: SelectionProgressItem[] = [];

  for (const note of sourceNotes) {
    const type = getType(note);
    if (type !== JOB_CASE_TYPE && type !== "todo") continue;
    const company = read(note, "company");
    const companyKey = calendarCompanyIdentity(company);
    if (!companyKey) continue;
    const status = type === JOB_CASE_TYPE ? normalizeJobStatus(read(note, "status")) : null;
    const caseId = read(note, "case_id");
    if (type === JOB_CASE_TYPE ? !status || ["不採用", "保留"].includes(status) : Boolean(caseId || read(note, "audience") === "system")) continue;
    const action = actionBySource.get(note.path);
    const events = eventsByOwner.get(note.path) ?? [];
    const selection = status ? selectionForCase(note, status, events, action, today) : selectionForTodo(note, events, action, today);
    if (!selection) continue;
    const latestDate = lastRecordedDay(today, read(note, "status_updated"), read(note, "updated"),
      read(note, "action_reviewed_at"), action?.reviewedAt ?? "", read(note, "applied_on"),
      selection.meeting?.kind === "completed" ? selection.meeting.date : "");
    const daysQuiet = daysBetween(latestDate, today);
    const stale = (!selection.meeting || selection.meeting.kind === "completed") && daysQuiet !== null && daysQuiet >= SELECTION_PROGRESS_QUIET_DAYS;
    const nextAction = action?.action || read(note, "next_action") || read(note, "action") || read(note, "waiting_label");
    const waitingFor = action?.owner === "user" ? "self" : read(note, "waiting_for") || action?.owner || read(note, "action_owner");
    const completedSessions = events.filter(event => event.completed);
    const fallback = selection.meeting?.kind === "completed" && !completedSessions.length ? [{ ...selection.meeting, note }] : [];
    const timeline = buildSelectionTimeline(note, todosByOwner.get(note.path) ?? [], [...completedSessions, ...fallback], today);
    items.push({
      ...selection, stale, company, companyKey, caseId, latestDate, nextAction, waitingFor, timeline,
      position: selectionPosition(note, company), channel: read(note, "channel"), notePath: note.path, status,
      statusDetail: status ? jobStatusNote(read(note, "status")) : "",
      source: selectionEvidenceLink(action?.source ?? "") || selectionEvidenceLink(read(note, "action_source")) || selectionEvidenceLink(read(note, "url")),
    });
  }
  return items.sort((left, right) => Number(left.stale) - Number(right.stale) ||
    SELECTION_PROGRESS_STAGES.indexOf(left.stage) - SELECTION_PROGRESS_STAGES.indexOf(right.stage) ||
    right.latestDate.localeCompare(left.latestDate) || left.company.localeCompare(right.company) || left.notePath.localeCompare(right.notePath));
}
