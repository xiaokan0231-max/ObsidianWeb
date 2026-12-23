import type { RentalCatalog } from "./housing.ts";

const start = "<!-- housing-favorites -->";
const end = "<!-- /housing-favorites -->";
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
  return {
    stars: [...positions.keys()],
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
