import type { Listing, Rental } from "./housing.ts";
import { queued } from "./housing-review.ts";

export const applicationStatuses = ["asked", "applied", "approved", "taken", "rented", "rejected", "foreign"] as const;
export type ApplicationStatus = typeof applicationStatuses[number];
export type ApplicationDraft = { status: ApplicationStatus; note: string };
export type ApplicationEvent = ApplicationDraft & { at: string };
export type ApplicationLog = Record<string, ApplicationEvent[]>;
export type ApplicationChange = { url: string; application: ApplicationDraft | null; expected: string | null };
export const noteLimit = 240;

export function validDraft(value: unknown): value is ApplicationDraft {
  const draft = value as ApplicationDraft | undefined;
  return !!draft && applicationStatuses.includes(draft.status)
    && typeof draft.note === "string" && draft.note.length <= noteLimit && !draft.note.includes("\0");
}

export function validEvent(value: unknown): value is ApplicationEvent {
  const at = (value as ApplicationEvent | null)?.at;
  return validDraft(value) && typeof at === "string" && Number.isFinite(Date.parse(at)) && new Date(at).toISOString() === at;
}

export const applicationOptions = ["tracked", "submitted", "none", ...applicationStatuses, "archived"] as const;
export type ApplicationFilterKey = typeof applicationOptions[number];

const labels: Record<ApplicationFilterKey, [string, string]> = {
  tracked: ["我的记录", "自分の記録"], submitted: ["我申请过", "申込履歴あり"], none: ["未标记", "未記録"],
  asked: ["已委托中介", "仲介に依頼済み"], applied: ["我已申请", "申込済み"], approved: ["审核通过", "審査通過"],
  taken: ["已被申请", "先客あり"], rented: ["已出租", "成約済み"], rejected: ["申请被拒", "申込拒否"],
  foreign: ["因外籍被拒", "外国籍で拒否"], archived: ["已排除房源", "候補外の物件"],
};
export const applicationLabel = (key: ApplicationFilterKey, ja: boolean) => labels[key][ja ? 1 : 0];
export const applicationCodec = {
  serialize: (values: readonly ApplicationFilterKey[]) => applicationOptions.filter(v => values.includes(v)).join("."),
  parse(raw: string) {
    const keys = new Set(raw.split("."));
    const values = applicationOptions.filter(v => keys.has(v));
    return values.length === keys.size ? values : null;
  },
};

export const isClosed = (key?: ApplicationStatus) => key === "taken" || key === "rented" || key === "rejected" || key === "foreign";
const submitted = (key: ApplicationStatus) => key === "applied" || key === "approved" || key === "rejected" || key === "foreign";

// 旧笔记只有「已申请」明确指本人。网页申请人数、外籍条件都不能凭空变成本人的申请经历。
export function rentalApplication(row: Listing, log: ApplicationLog, archived: boolean) {
  const history = log[row.url] ?? [];
  const source: ApplicationStatus | undefined = row.priority === "已申请" ? "applied" : queued(row) ? "taken" : undefined;
  const status = history.at(-1)?.status ?? source;
  const tracked = history.length > 0 || source === "applied";
  const applied = source === "applied" || history.some(e => submitted(e.status));
  return { history, source, status, archived, tracked, applied };
}

const aliases: Partial<Record<ApplicationFilterKey, string[]>> = {
  asked: ["已委托", "已请中介申请"], applied: ["已申请"], taken: ["已被他人申请", "别人已申请", "已有人申请", "有人先申请"],
  rented: ["已租出", "已被租"], rejected: ["被拒", "被拒绝", "全部被拒", "拒否すべて"], foreign: ["外籍被拒", "外国籍被拒", "外国人被拒"],
};
const keywords = new Map(applicationOptions.flatMap(key =>
  [...labels[key], ...(aliases[key] ?? [])].map(word => [word, key] as const)));

export function applicationSearch(words: string[]) {
  const statuses: ApplicationFilterKey[] = [], rest: string[] = [];
  for (const word of words) {
    const key = keywords.get(word);
    if (key) statuses.push(key);
    else rest.push(word);
  }
  return { statuses, rest };
}

export function matchesApplication(row: Rental, selected: readonly ApplicationFilterKey[], typed: ApplicationFilterKey[]) {
  const app = row.application;
  const archived = app?.archived || row.status === "excluded";
  const matches = (key: ApplicationFilterKey) => {
    if (key === "archived") return archived;
    if (key === "none") return !archived && !app?.status;
    if (key === "tracked") return app?.tracked;
    if (key === "submitted") return app?.applied;
    if (key === "rejected") return app?.status === "rejected" || app?.status === "foreign";
    return app?.status === key;
  };
  // 普通浏览、收藏、清空条件仍遵守原筛选。筛选框多选取并集，空格分开的搜索词取交集。
  if (!typed.length && !selected.length) return !archived;
  return (!selected.length || selected.some(matches)) && typed.every(matches);
}

export function applicationText(app: Rental["application"]) {
  if (!app) return "";
  return [...labels[app.status ?? "none"], ...app.history.map(e => e.note)].join(" ");
}
