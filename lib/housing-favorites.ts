import type { RentalCatalog } from "./housing.ts";
import { validEvent, type ApplicationDraft, type ApplicationLog } from "./housing-application.ts";

const start = "<!-- housing-favorites -->";
const end = "<!-- /housing-favorites -->";
const logStart = "<!-- housing-applications -->";
const logEnd = "<!-- /housing-applications -->";
const blank = [
  "---", "type: housing-favorites", "publish: false", "---", "# 找房收藏", "",
  "[打开我的收藏](http://localhost:3000/housing?rentGroup=favorite) · [[_找房]]", "",
  start, end, "",
].join("\n");

// 收藏按原网址识别。只改目标行，目录暂时不显示的房源和本人写在清单外的备注都保留。
export function favoriteList(content: string = blank) {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(eol);
  const first = lines.indexOf(start), last = lines.indexOf(end);
  if (first < 0 || last <= first || first !== lines.lastIndexOf(start) || last !== lines.lastIndexOf(end)) {
    throw new Error("找房收藏笔记的清单标记不完整");
  }
  const positions = new Map<string, number>();
  for (let i = first + 1; i < last; i++) {
    if (!lines[i].trim()) continue;
    const url = /^- \[.*\]\(<(https:\/\/[^<>\s]+)>\)\s*$/.exec(lines[i])?.[1];
    if (!url || positions.has(url)) throw new Error("找房收藏中存在无效或重复的房源");
    positions.set(url, i);
  }
  // 与星标共用私有笔记、写入队列和跨浏览器同步，取消收藏不会删除申请记录。
  // 每次反馈占一行 JSON，备注里的换行、链接或清单标记不会改动 Markdown 结构。
  const from = lines.indexOf(logStart), to = lines.indexOf(logEnd);
  const applications: ApplicationLog = {};
  const latest = new Map<string, number>();
  if (from !== -1 || to !== -1) {
    if (from <= last || to <= from + 2 || from !== lines.lastIndexOf(logStart) || to !== lines.lastIndexOf(logEnd)
      || lines[from + 1] !== "```jsonl" || lines[to - 1] !== "```") throw new Error("申请记录标记不完整");
    for (let i = from + 2; i < to - 1; i++) {
      const { url, status, note, at } = JSON.parse(lines[i]);
      if (typeof url !== "string" || !/^https:\/\/[^<>\s]+$/.test(url) || !validEvent({ status, note, at })) {
        throw new Error("申请记录格式有误");
      }
      (applications[url] ??= []).push({ status, note, at });
      latest.set(url, i);
    }
  }
  return {
    stars: [...positions.keys()],
    applications,
    record({ name, rank, url }: Pick<RentalCatalog["listings"][number], "name" | "rank" | "url">, draft: ApplicationDraft | null) {
      const next = [...lines];
      if (draft === null) {
        const index = latest.get(url);
        if (index === undefined) return content;
        if (to === from + 4) next.splice(from, 5);
        else next.splice(index, 1);
      } else {
        const { status, note } = draft;
        const entry = JSON.stringify({ rank, name, url, status, note, at: new Date().toISOString() });
        if (from === -1) next.splice(last + 1, 0, logStart, "```jsonl", entry, "```", logEnd);
        else next.splice(to - 1, 0, entry);
      }
      return next.join(eol);
    },
    update({ name, rank, url }: Pick<RentalCatalog["listings"][number], "name" | "rank" | "url">, starred: boolean) {
      const index = positions.get(url);
      if (starred === (index !== undefined)) return content;
      const next = [...lines];
      if (index !== undefined) next.splice(index, 1);
      else {
        if (!/^https:\/\/[^<>\s]+$/.test(url)) throw new Error("房源网址无效");
        const title = name.replace(/[\r\n]+/g, " ").replace(/([\\[\]])/g, "\\$1");
        next.splice(last, 0, `- [${String(rank).padStart(2, "0")} · ${title}](<${url}>)`);
      }
      return next.join(eol);
    },
  };
}
