// 往找房笔记里加房源，或按网址更新已有的一套，连图片一起存进 Vault。
// 用法：npm run housing:add -- 房源.json（一套写成对象，多套写成数组）
//
// 单独做成脚本，是因为手改那段 JSON 时最容易漏字段、撞编号，漏一处整页就读不出来。
// 没填的说明项写成「未写明」，页面照样能显示，之后带同一个 url 再跑一次即可补上。

import { createHash } from "node:crypto";
import { mkdir, readFile, rmdir, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { HOUSING_PATH, readRentals } from "../lib/housing.ts";
import { VAULT } from "./vault-lib.mjs";

const PHOTO_FOLDER = join(VAULT, "80_AI分析/_找房图");
const BLOCK = /^```json\s*\n([\s\S]*?)^```\s*$/m;
const REQUIRED = ["name", "address", "station", "walk", "area", "rent", "url", "work", "friend"];
const BLANK = {
  priority: "待看", status: "candidate", floor: "待核", layout: "未写明", year: 0, structure: "未写明", facing: "未写明", bath: "待核",
  management: 0, surcharge: 0, depositMonths: 0, keyMonths: 0, guarantee: null, insurance: null, renewal: null,
  signing: 0, cleaning: 0, included: false, network: "网费待查", networkTerms: "自付估算", entry: "待核", foreign: "未写明",
  student: "另核", smoke: "未写明", road: "待实看", trash: "未确认", elevator: "待核", bicycle: "未写明", visitor: "未写明",
  contract: "未写明", penalty: "待核", desk: "待量", merit: "", verify: "", roomNotes: "", feeNotes: "", travelNotes: "", evidence: [],
};

/** 只写一个数字时当作赶上车的最短用时，上限加 9 分钟等车余量，和已有房源同一口径。 */
const journey = (value) => typeof value === "number" ? { mode: "电车", min: value, max: value + 9 } : value;

/** 补图时接在原有的后面，同一张不重复放。找到清楚的版本后，旧的糊图写进 dropPhotos 拿掉。 */
const joinPhotos = (kept = [], more, drop = []) => [...new Map([...kept.filter((photo) => !drop.includes(photo.file)), ...more].map((photo) => [photo.file, photo])).values()];

const tokyo = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" });

// 重跑同一份资料、对象字段换序都不算新消息。模型另存，即使同日重建也能标记这一次变化。
function recordUpdate(row, before, at, modelChanged) {
  if (!modelChanged && isDeepStrictEqual(before, row)) return;
  const changed = key => !isDeepStrictEqual(before?.[key], row[key]);
  row.updated = at;
  row.updateKind = modelChanged || changed("space") ? "space"
    : changed("survey") ? "survey" : !before ? "found" : changed("photos") ? "photos"
    : changed("review") || changed("checked") ? "review" : "info";
}

export function mergeListings(markdown, entries, now = new Date(), { modelChanged = false } = {}) {
  const today = typeof now === "string" ? now : tokyo.format(now);
  const at = typeof now === "string" ? now : now.toISOString();
  const block = markdown.match(BLOCK);
  if (!block) throw new Error("找房笔记里没有房源列表");
  const { listings, ...catalog } = JSON.parse(block[1]);
  const added = [], updated = [];
  for (const { addPhotos = [], dropPhotos = [], ...entry } of entries) {
    // 没给值的项当作没提。先验字段时图会写成 undefined，不能因此把已存的图抹掉，漫游数据就引用着它们。
    const change = Object.fromEntries(Object.entries(entry).filter(([key, value]) =>
      value !== undefined && key !== "updated" && key !== "updateKind"));
    for (const key of ["office", "work", "friend"]) if (key in change) change[key] = journey(change[key]);
    const old = listings.findIndex((row) => row.url === entry.url);
    if (old >= 0) {
      const before = listings[old];
      listings[old] = { ...before, ...change, rank: before.rank };
      if (addPhotos.length || dropPhotos.length) listings[old].photos = joinPhotos(listings[old].photos, addPhotos, dropPhotos);
      recordUpdate(listings[old], before, at, modelChanged);
      updated.push(listings[old]);
      continue;
    }
    const missing = REQUIRED.filter((key) => change[key] === undefined);
    if (missing.length) throw new Error(`${entry.name ?? entry.url ?? "这套房源"} 缺少：${missing.join("、")}`);
    const row = {
      rank: Math.max(0, ...listings.map((item) => item.rank)) + 1, ...BLANK, found: today,
      map: "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(change.address), ...change,
    };
    if (addPhotos.length) row.photos = joinPhotos(row.photos, addPhotos);
    recordUpdate(row, undefined, at, false);
    listings.push(row);
    added.push(row);
  }
  const head = JSON.stringify({ ...catalog, asOf: today }, null, 2).replace(/\n\}$/, "");
  const json = `${head},\n  "listings": [\n${listings.map((row) => "    " + JSON.stringify(row)).join(",\n")}\n  ]\n}\n`;
  const next = markdown.replace(BLOCK, () => "```json\n" + json + "```").replace(/^updated: .*$/m, `updated: ${today}`);
  // 用页面自己的读取规则验一遍，写进去的一定读得出来。
  return { markdown: next, added, updated, visible: readRentals(next).listings };
}

/**
 * 读出笔记、改完、写回去，中间不让别人插进来。几套房源常常同时在查，不排队的话，后写的会把先写的盖掉。
 * 占着不放的（中途被关掉），过半分钟就当它不在。
 */
export async function updateNote(note, change) {
  const lock = join(dirname(note), ".housing.lock");
  while (!await mkdir(lock).then(() => true, (error) => { if (error.code !== "EEXIST") throw error; })) {
    const since = await stat(lock).then((entry) => entry.mtimeMs, () => Date.now());
    if (Date.now() - since > 30_000) await rmdir(lock).catch(() => {});
    else await new Promise((resolve) => setTimeout(resolve, 100));
  }
  try {
    const result = change(await readFile(note, "utf8"));
    await writeFile(note, result.markdown);
    return result;
  } finally { await rmdir(lock).catch(() => {}); }
}

function imageType(bytes) {
  const head = bytes.subarray(0, 12).toString("latin1");
  return head.startsWith("\xff\xd8") ? "jpg" : head.startsWith("\x89PNG") ? "png" : head.startsWith("GIF8") ? "gif"
    : head.startsWith("RIFF") && head.endsWith("WEBP") ? "webp" : null;
}

/** 图片写 from：网址或本机文件。文件名取来源地址的哈希，同一张图重跑不会存两份。 */
async function savePhotos(list, url) {
  const photos = [];
  for (const { kind, from, source = /^https:/.test(from ?? "") ? from : url, ...rest } of list) {
    if (!from) { photos.push({ kind, source, ...rest }); continue; }
    const online = /^https:/.test(from);
    let bytes;
    if (online) {
      const response = await fetch(from);
      if (!response.ok) throw new Error(`图片取不到（${response.status}）：${from}`);
      bytes = Buffer.from(await response.arrayBuffer());
    } else bytes = await readFile(from);
    const type = imageType(bytes);
    if (!type) throw new Error(`不是图片：${from}`);
    const file = createHash("sha256").update(online ? from : bytes).digest("hex").slice(0, 24) + "." + type;
    await mkdir(PHOTO_FOLDER, { recursive: true });
    await writeFile(join(PHOTO_FOLDER, file), bytes);
    photos.push({ kind, file, source, ...rest });
  }
  return photos;
}

async function main(input) {
  if (!input) throw new Error("请给出房源 JSON 文件：npm run housing:add -- 房源.json");
  const note = join(VAULT, HOUSING_PATH);
  const entries = [JSON.parse(await readFile(input, "utf8"))].flat();
  // 先不带图验一遍，字段不对就不去下载。
  const { updated: known } = mergeListings(await readFile(note, "utf8"), entries.map((entry) => ({ ...entry, photos: undefined, addPhotos: undefined, dropPhotos: undefined })));
  for (const { url, dropPhotos } of entries.filter((entry) => entry.dropPhotos)) {
    const model = await readFile(join(VAULT, "80_AI分析/_找房3D", String(known.find((row) => row.url === url)?.rank), "model.json"), "utf8").catch(() => "");
    const used = dropPhotos.filter((file) => model.includes(file));
    if (used.length) throw new Error(`「进屋走走」正贴着这几张，先从草稿里换掉：${used.join("、")}`);
  }
  const ready = [];
  for (const entry of entries) {
    const saved = { ...entry };
    for (const key of ["photos", "addPhotos"]) if (entry[key]) saved[key] = await savePhotos(entry[key], entry.url);
    ready.push(saved);
  }
  // 下载图片要时间，笔记可能已被别的工具改过，写之前重新读。
  const { added, updated, visible } = await updateNote(note, (markdown) => mergeListings(markdown, ready));
  for (const row of added) console.log(`新增 ${row.rank} ${row.name}（图 ${row.photos?.length ?? 0} 张）`);
  if (updated.length) console.log(`更新 ${updated.length} 套`);
  const hidden = [...added, ...updated].filter((row) => !visible.some((item) => item.url === row.url));
  if (hidden.length) console.log(`页面不显示（已排除或不符合当前找房条件）：${hidden.map((row) => row.name).join("、")}`);
  console.log(`页面共 ${visible.length} 套`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv[2]).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
