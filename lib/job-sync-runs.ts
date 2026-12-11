import { stableHash } from "./dojo/utils.ts";
import { getType, type Note } from "./notes.ts";
import { validActionDate } from "./todo-action-schema.ts";
import { isOperationalPath } from "./vault-boundary.mjs";

export type JobSyncKind = "opportunity" | "reply" | "application" | "update" | "action";

export type JobSyncItem = {
  id: string;
  kind: JobSyncKind;
  company: string;
  position?: string;
  summary: string;
  source: string;
  next?: string;
};

export type JobSyncRun = {
  id: string;
  at: string;
  day: string;
  time: string;
  status: "completed" | "partial";
  coverage: string[];
  reportPath?: string;
  items: JobSyncItem[];
};

const REPORT_FOLDER = "20_求職/_応募書類/";
const RUN_FOLDER = `${REPORT_FOLDER}_同步更新/`;
const KINDS = new Set<JobSyncKind>(["opportunity", "reply", "application", "update", "action"]);
const JST_TIMESTAMP = /^(\d{4}-\d{2}-\d{2})T((?:[01]\d|2[0-3]):[0-5]\d)(?::[0-5]\d(?:\.\d{1,3})?)?\+09:00$/;
const CREDENTIAL_QUERY = /^(?:access[_-]?token|refresh[_-]?token|id[_-]?token|token|api[_-]?key|password|secret|(?:x-(?:amz|goog)-)?signature|sig)$/i;

function line(value: unknown) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
}

function eligible(note: Note) {
  const fm = note.frontmatter;
  return getType(note) === "job_platform_sync" && isOperationalPath(note.path) && fm.private !== true
    && !["private", "internal"].includes(line(fm.visibility).toLowerCase());
}

export function isJobSyncRunNote(note: Note) {
  return getType(note) === "job_platform_sync" && note.path.startsWith(RUN_FOLDER)
    && /^[^/\\]+\.md$/.test(note.path.slice(RUN_FOLDER.length));
}

function evidenceUrl(value: unknown) {
  const input = typeof value === "string" ? value.trim() : "";
  if (!/^https:\/\//i.test(input) || /[\s\\]/u.test(input) || [...input].some((char) => char < " " || char === "\x7f")) return "";
  try {
    const url = new URL(input);
    // 站内会话链接可含普通参数（如申请编号），凭据链接只留在原始记录中。
    if (url.username || url.password || [...url.searchParams.keys()].some((key) => CREDENTIAL_QUERY.test(key))) return "";
    return url.href;
  } catch {
    return "";
  }
}

function projectItems(values: unknown[]) {
  const unique = new Map<string, JobSyncItem>();
  let incomplete = false;
  for (const value of values) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      incomplete = true;
      continue;
    }
    const row = value as Record<string, unknown>;
    const kind = line(row.kind) as JobSyncKind;
    const company = line(row.company);
    const position = line(row.position);
    const summary = line(row.summary);
    const source = evidenceUrl(row.source);
    const next = line(row.next);
    if (!KINDS.has(kind) || !company || !summary || !source) {
      incomplete = true;
      continue;
    }

    // 同一会话可能先收到结果、再发回复。来源相同不能让不同事件互相覆盖。
    const key = JSON.stringify([kind, company, position, summary, source]);
    const previous = unique.get(key);
    if (previous) {
      if (!previous.next && next) previous.next = next;
      continue;
    }
    unique.set(key, {
      id: `sync_item_${stableHash(key)}`, kind, company, summary, source,
      ...(position ? { position } : {}), ...(next ? { next } : {}),
    });
  }
  return { items: [...unique.values()], incomplete };
}

/** 只显示指定运行记录中有原文的更新；不会从旧同步正文推测事件或计数。 */
export function buildJobSyncRuns(notes: readonly Note[], today: string): JobSyncRun[] {
  if (!validActionDate(today)) return [];
  const sources = notes.filter(eligible);
  const availablePaths = new Set(sources.map((note) => note.path));
  const runNotes = sources.filter(isJobSyncRunNote);
  const visitedPaths = new Set<string>();
  const visitedRuns = new Set<string>();
  const runs: JobSyncRun[] = [];
  runNotes.sort((left, right) => left.path.localeCompare(right.path) || right.stat.mtime - left.stat.mtime);

  for (const note of runNotes) {
    if (visitedPaths.has(note.path)) continue;
    visitedPaths.add(note.path);
    const fm = note.frontmatter;
    const at = line(fm.sync_at);
    const match = JST_TIMESTAMP.exec(at);
    if (!match || !validActionDate(match[1]) || match[1] > today || !Array.isArray(fm.sync_items)
      || (fm.status !== "completed" && fm.status !== "saved")) continue;
    const [, day, time] = match;
    const { items, incomplete } = projectItems(fm.sync_items);
    const coverage = Array.isArray(fm.sync_coverage) ? [...new Set(fm.sync_coverage.map(line).filter(Boolean))] : [];
    const reportCandidate = `${REPORT_FOLDER}${day}_求職情報同期記録.md`;
    const reportPath = line(fm.sync_report) === reportCandidate && availablePaths.has(reportCandidate) ? reportCandidate : undefined;
    const runKey = JSON.stringify([Date.parse(at), items.map(({ id }) => id).sort(), coverage.slice().sort()]);
    if (visitedRuns.has(runKey)) continue;
    visitedRuns.add(runKey);

    runs.push({
      id: `sync_run_${stableHash(note.path)}`, at, day, time, items, coverage,
      status: fm.status === "saved" || coverage.length > 0 || incomplete ? "partial" : "completed",
      ...(reportPath ? { reportPath } : {}),
    });
  }
  return runs.sort((left, right) => Date.parse(right.at) - Date.parse(left.at) || left.id.localeCompare(right.id));
}
