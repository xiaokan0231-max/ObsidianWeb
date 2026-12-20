import type { CalendarInterviewTarget } from "../lib/calendar-interview.ts";

export type AppView =
  | "session"
  | "prep"
  | "review"
  | "insights"
  | "practice"
  | "language"
  | "topics"
  | "reading"
  | "jobs"
  | "analytics"
  | "graduate"
  | "housing"
  | "onboarding"
  | "graph"
  | "calendar"
  | "selection"
  | "actions"
  | "activity"
  | "timeline"
  | "library"
  | "settings";

const VIEW_PATHS: Record<AppView, string> = {
  analytics: "/progress",
  jobs: "/jobs",
  graduate: "/graduate",
  housing: "/housing",
  onboarding: "/onboarding",
  calendar: "/calendar",
  selection: "/calendar/selection",
  actions: "/actions",
  activity: "/activity",
  session: "/interview",
  prep: "/interview/prep",
  review: "/interview/review",
  insights: "/interview/compare",
  practice: "/interview/practice",
  language: "/training",
  topics: "/training/topics",
  reading: "/training/reading",
  library: "/library",
  timeline: "/timeline",
  graph: "/graph",
  settings: "/settings",
};

/** 全部视图。导航表与 ⌘K 的覆盖测试以它为准，新增一页时漏配会被测试拦住。 */
export const APP_VIEWS: readonly AppView[] = Object.keys(VIEW_PATHS) as AppView[];

const PATH_VIEWS = new Map(
  Object.entries(VIEW_PATHS).map(([view, path]) => [path, view as AppView]),
);
// 旧书签继续到同一视图；新导航统一使用公司对比的地址。
PATH_VIEWS.set("/interview/insights", "insights");

function normalizedPath(pathname: string) {
  if (!pathname || pathname === "/") return "/";
  return pathname.replace(/\/+$/, "") || "/";
}

export function appViewFromPathname(pathname: string): AppView | null {
  return PATH_VIEWS.get(normalizedPath(pathname)) ?? null;
}

export function appViewHref(view: AppView, search?: URLSearchParams | string) {
  const query = typeof search === "string" ? search.replace(/^\?/, "") : search?.toString();
  return `${VIEW_PATHS[view]}${query ? `?${query}` : ""}`;
}

export type AppRouteSearchParams = Record<string, string | string[] | undefined>;

/** 旧入口仍能打开原笔记，但行动清单的筛选条件不应带进日历。 */
export function calendarRedirectHref(search: AppRouteSearchParams | URLSearchParams = {}) {
  const params = new URLSearchParams(search instanceof URLSearchParams ? search : undefined);
  if (!(search instanceof URLSearchParams)) {
    for (const [key, value] of Object.entries(search)) {
      if (value === undefined) continue;
      for (const item of Array.isArray(value) ? value : [value]) params.append(key, item);
    }
  }
  params.delete("tab");
  params.delete("who");
  return appViewHref("calendar", params);
}

/** 证据链接以完整整理稿路径定位；同日同轮、同号句子不能串到其他公司。 */
export function reviewEvidenceSearch(ref: { sourcePath: string; blockId: string; sentenceIds: string[] }) {
  const params = new URLSearchParams({ review: ref.sourcePath, panel: "source", block: ref.blockId });
  if (ref.sentenceIds[0]) params.set("sentence", ref.sentenceIds[0]);
  return params;
}

/** 公司画像也能独立于准备稿打开；始终保存真实案件或面谈路径。 */
export function companyOverviewSearch(company: string, contextPath: string, prepPath = "") {
  const params = new URLSearchParams();
  if (company) params.set("company", company);
  if (contextPath) params.set("context", contextPath);
  if (prepPath) params.set("prep", prepPath);
  return params;
}

/** 用正本路径恢复对比选择，避免同名公司或不同岗位互相顶替。 */
export function companyComparisonSearch(paths: string[]) {
  const params = new URLSearchParams();
  for (const path of new Set(paths.filter((value) => value.trim()))) params.append("compare", path);
  return params;
}

/** 日历入口保留场次信息，材料尚未加载或尚未建立时也能恢复同一场面试。 */
export function calendarInterviewSearch(target: CalendarInterviewTarget) {
  const params = new URLSearchParams({
    company: target.company,
    date: target.date,
    round: target.label,
    event: target.sourcePath,
  });
  if (target.caseId) params.set("case", target.caseId);
  if (target.time) params.set("time", target.time);
  if (target.path) params.set(target.view === "session" ? "prep" : "review", target.path);
  return params;
}

export function calendarInterviewFromSearch(view: AppView, search: string): CalendarInterviewTarget | null {
  if (view !== "session" && view !== "review") return null;
  const params = new URLSearchParams(search);
  const sourcePath = params.get("event");
  const date = params.get("date") ?? "";
  if (!sourcePath || !/^20\d{2}-\d{2}-\d{2}$/.test(date)) return null;
  return {
    view,
    path: params.get(view === "session" ? "prep" : "review"),
    company: params.get("company") ?? "",
    date,
    label: params.get("round") ?? "面试",
    sourcePath,
    caseId: params.get("case") ?? "",
    time: params.get("time") || undefined,
  };
}
