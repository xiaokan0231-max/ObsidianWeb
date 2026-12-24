import type { Rental } from "./housing.ts";

// 同一天的旧记录没有先后时，先看新增的漫游和深查，避免被批量核对淹没。
const savedKinds = ["review", "found", "info", "photos", "survey", "space"] as const;
export type UpdateKind = typeof savedKinds[number];
const kinds = [...savedKinds, "application"] as const;
type Kind = typeof kinds[number];
type Update = { kind: Kind; at: string; time: number };

export function validDay(day: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day))
    && new Date(day).toISOString().slice(0, 10) === day;
}

export function validUpdate(at?: string, kind?: UpdateKind) {
  if (at === undefined) return kind === undefined;
  return typeof at === "string" && (validDay(at) || Number.isFinite(Date.parse(at)) && new Date(at).toISOString() === at)
    && (kind === undefined || savedKinds.includes(kind));
}

/** 旧笔记的核对栏还带有文字，只取开头的核对时间，不能把后面的入住日期当成更新。 */
function checkedAt(text?: string) {
  const match = text?.trim().match(/^(\d{4}-\d\d-\d\d)(?!\d)(?:[ T]([01]\d|2[0-3]):([0-5]\d))?/);
  if (!match) return;
  const [, day, hour, minute] = match;
  if (!validDay(day)) return;
  return hour ? day + "T" + hour + ":" + minute + ":00+09:00" : day;
}

export function latestUpdate(row: Rental) {
  let latest: Update | undefined;
  function consider(kind: Kind, at?: string) {
    if (!at) return;
    const time = Date.parse(at.length === 10 ? at + "T00:00:00+09:00" : at);
    if (!Number.isFinite(time)) return;
    if (!latest || time > latest.time || time === latest.time && kinds.indexOf(kind) > kinds.indexOf(latest.kind)) {
      latest = { kind, at, time };
    }
  }
  consider("found", row.found);
  consider("review", row.review?.on);
  consider("review", checkedAt(row.checked));
  consider("survey", row.survey?.on);
  consider("space", row.space);
  consider(row.updateKind ?? "info", row.updated);
  consider("application", row.application?.history.at(-1)?.at);
  return latest;
}

export function compareUpdates(a: Rental, b: Rental, descending: boolean) {
  const x = latestUpdate(a), y = latestUpdate(b);
  if (!x || !y) return Number(!x) - Number(!y) || a.rank - b.rank;
  return (descending ? y.time - x.time : x.time - y.time)
    || kinds.indexOf(y.kind) - kinds.indexOf(x.kind) || b.score - a.score || a.rank - b.rank;
}
