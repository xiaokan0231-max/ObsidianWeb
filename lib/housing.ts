import { applicationLabel, applicationSearch, applicationText, matchesApplication, isClosed, type ApplicationFilterKey, type rentalApplication } from "./housing-application.ts";
import { compareUpdates, validDay, validUpdate, type UpdateKind } from "./housing-updates.ts";

import { twoLargeZones, preferenceNotes, reviewStatus, screeningReason, validReview, reviewWarning, type RentalReview } from "./housing-review.ts";

/** 私人找房资料只存在 Vault。页面只读这一篇，不把个人地址打包进静态资源。 */
export const HOUSING_PATH = "80_AI分析/_找房.md";

export type Journey = { mode: string; min: number; max: number };
// 评估的是主卧以外的落脚处。能塞下床垫但会堵门时，不能当成两间可睡的房。
export const guestOptions = ["可分睡", "有希望", "待实测", "资料不足", "不适合"] as const;
const matOptions = ["能铺下", "可能铺下", "待实测", "待核图", "会挡路", "放不下", "无独立区"] as const;
/** 顺序就是看图时的先后。 */
export const photoKinds = ["plan", "room", "kitchen", "bath", "storage", "fitting", "balcony", "exterior", "common"] as const;
/** note 写图上看不出来的事，例如拍的是同楼另一间。 */
export type RentalPhoto = { kind: (typeof photoKinds)[number]; file: string; source: string; note?: string };
type Finding = { text: string; href?: string };
/** 深入调查的结果：哪天查的，查到哪些优点和要留意的事，能给出处的带链接。 */
export type RentalSurvey = { on: string; good: Finding[]; bad: Finding[] };
export type RentalDefaults = {
  budget: number; internet: number; brokerPercent: number;
  guaranteePercent: number; insurance: number; renewal: number;
};
export type Listing = {
  rank: number; name: string; priority: string; status: "candidate" | "hold" | "excluded";
  address: string; station: string; walk: number; work: Journey; friend: Journey;
  area: number; floor: number | string; layout: string; year: number; structure: string; facing: string; bath: string;
  rent: number; management: number; surcharge: number; depositMonths: number; keyMonths: number;
  guarantee: number | null; insurance: number | null; renewal: number | null; signing: number; cleaning: number;
  included: boolean; network: string; networkTerms: string; entry: string; foreign: string; student: string;
  smoke: string; road: string; trash: string; elevator: string; bicycle: string; visitor: string; contract: string;
  penalty: string; desk: string; merit: string; verify: string; roomNotes: string; feeNotes: string; travelNotes: string;
  url: string; map: string; evidence: { label: string; href: string }[];
  // 后加的字段都可省略：另一个工具按旧格式补房源时，页面照常显示，只是这几处留空。
  office?: Journey; found?: string; checked?: string; photos?: RentalPhoto[];
  /** 本户最近一次内容变更，与整篇笔记的修改日期、首次找到日期分开。 */
  updated?: string; updateKind?: UpdateKind;
  /** 公式算不出来的明显优缺点，看过资料后人工加减。 */
  scoreNotes?: { text: string; points: number }[];
  /** 家人来住时能分开睡的两个空间各多大。看过户型图才填：同样写 1DK，餐厨有的铺得下一床，有的只是过道。 */
  twoRooms?: string;
  guestSleep?: typeof guestOptions[number];
  guestMat?: typeof matOptions[number];
  guestNote?: string;
  survey?: RentalSurvey;
  review?: RentalReview;
  /** 哪天搭好了能走进去看的房间。数据在 `_找房3D/编号/model.json`，点开才读，由 scripts/housing-space.mjs 写入。 */
  space?: string;
};
export type RentalCatalog = {
  asOf: string; workLabel: string; friendLabel: string; moveIn: string; moveOut: string;
  /** 最晚哪天要能入住。不写就以退房日为界。 */
  moveInBy?: string;
  /** 刚入职时去的办公地。work 是之后可能长期去的那一处。 */
  officeLabel?: string;
  /** 三处的地址或坐标，点用时打开谷歌路线。不写就只显示分钟数。 */
  officeAt?: string; workAt?: string; friendAt?: string;
  /** 三处在卡片上的小图标，写一个表情符号。放在笔记里，公开的代码就看不出是哪些地方。 */
  officeIcon?: string; workIcon?: string; friendIcon?: string;
  defaults: RentalDefaults; listings: Listing[];
  /** 仅申请记录查询和补录需要。日常候选、批量调查和推荐仍只用 listings。 */
  archive?: Listing[];
};

function validGuest(row: Listing) {
  const { guestSleep, guestMat, guestNote } = row;
  if (guestSleep === undefined && guestMat === undefined && guestNote === undefined) return true;
  if (!guestSleep || !guestOptions.includes(guestSleep) || !guestMat || !matOptions.includes(guestMat)
    || typeof guestNote !== "string" || !guestNote.trim()) return false;
  // 方正的厨房也能临时打地铺。不能据此给户型加两间房的分，或在示意图上画第二张床。
  if (guestSleep === "可分睡") return guestMat === "能铺下";
  if (row.twoRooms) return false;
  return guestSleep !== "有希望" || guestMat === "可能铺下" || guestMat === "能铺下";
}

function amount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}
function validLink(value: string) {
  const target = URL.parse(value);
  return target?.protocol === "https:" && !target.username && !target.password;
}
function journey(value: Journey) {
  return value && typeof value.mode === "string" && amount(value.min) && amount(value.max) && value.min <= value.max;
}

function photo(value: RentalPhoto) {
  return value && photoKinds.includes(value.kind) && /^[a-f0-9]{24}\.(png|jpg|gif|webp)$/.test(value.file) && validLink(value.source)
    && (value.note === undefined || typeof value.note === "string" && value.note !== "");
}

function survey(value: RentalSurvey) {
  return value && typeof value.on === "string" && validDay(value.on) && [value.good, value.bad].every(list => Array.isArray(list)
    && list.every(f => f && typeof f.text === "string" && f.text !== "" && (f.href === undefined || validLink(f.href))));
}

// 单条加减封顶 10 分，免得一句印象盖过通勤和价格。
function scoreNote(value: { text: string; points: number }) {
  return value && typeof value.text === "string" && value.text !== "" && Number.isInteger(value.points)
    && value.points !== 0 && Math.abs(value.points) <= 10;
}

// 只采信独立的交房日期。区间取最早一天，带“相談”等说明的原文留给人工核实。
function tooLate(entry: string, { asOf, moveOut, moveInBy = moveOut }: RentalCatalog) {
  if (!validDay(moveInBy)) return false;
  const text = entry.normalize("NFKC").replace(/\s/g, "");
  if (validDay(text)) return text > moveInBy;
  const date = text.match(/^(?:(\d{4})年)?(\d{1,2})月(上旬|中旬|下旬|\d{1,2}日?)?$/)
    ?? text.match(/^(?:(\d{4})\/)?(\d{1,2})\/(\d{1,2})$/);
  if (!date) return false;
  const [, year, month, part = "上旬"] = date;
  if (!year && !validDay(asOf)) return false;
  // 跨年找房时，记录月份之后的十二月仍属当年，一月起才进入次年。
  let y = Number(year ?? asOf.slice(0, 4));
  if (!year && y < Number(moveInBy.slice(0, 4)) && Number(month) < Number(asOf.slice(5, 7))) y++;
  const day = part === "上旬" ? 1 : part === "中旬" ? 11 : part === "下旬" ? 21 : parseInt(part, 10);
  const earliest = `${y}-${month.padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return validDay(earliest) && earliest > moveInBy;
}

function eligible(row: Listing, catalog: RentalCatalog) {
  if (row.status === "excluded" || screeningReason(row)) return false;
  // 只匹配国籍栏的明确拒绝，不用“留学生不可”或相互矛盾的备注推断。
  const foreign = row.foreign.normalize("NFKC").replace(/[\s:]/g, "").replace(/^明[确確]/, "").replace(/。$/, "");
  if (/^(?:外国籍|外籍|外国人)?(?:不可|NG|不接受|不接收)$/i.test(foreign)
    || /^(?:不接受|不接收)(?:外国籍|外籍|外国人)$/.test(foreign)) return false;
  return !tooLate(row.entry, catalog);
}

export function readRentals(markdown: string, { includeArchive = false } = {}): RentalCatalog {
  const data = markdown.match(/^\x60{3}json\s*\n([\s\S]*?)^\x60{3}\s*$/m);
  if (!data) throw new Error("找房笔记里没有房源列表");
  const catalog: RentalCatalog = JSON.parse(data[1]);
  const d = catalog.defaults;
  if (!Array.isArray(catalog.listings) || !d || ![d.budget, d.internet, d.brokerPercent, d.guaranteePercent,
    d.insurance, d.renewal].every(amount) || ![catalog.asOf, catalog.workLabel, catalog.friendLabel,
    catalog.moveIn, catalog.moveOut, catalog.moveInBy ?? "", catalog.officeLabel ?? "",
    catalog.officeAt ?? "", catalog.workAt ?? "", catalog.friendAt ?? "", catalog.officeIcon ?? "", catalog.workIcon ?? "", catalog.friendIcon ?? ""].every(s => typeof s === "string")) throw new Error("找房资料不完整");

  const urls = new Set<string>();
  const ranks = new Set<number>();
  for (const row of catalog.listings) {
    if (!row || !validLink(row.url) || !validLink(row.map) || urls.has(row.url) || ranks.has(row.rank)
      || !Number.isInteger(row.rank) || row.rank <= 0 || !["candidate", "hold", "excluded"].includes(row.status)
      || !journey(row.work) || !journey(row.friend) || typeof row.included !== "boolean"
      || ![row.guarantee, row.insurance, row.renewal].every(n => n === null || amount(n))
      || ![row.walk, row.area, row.year, row.rent, row.management, row.surcharge, row.depositMonths,
        row.keyMonths, row.signing, row.cleaning].every(amount) || row.area === 0 || row.rent === 0
      || !(amount(row.floor) || typeof row.floor === "string")
      || ![row.name, row.address, row.station, row.priority, row.layout, row.structure, row.facing, row.bath,
        row.network, row.networkTerms, row.entry, row.foreign, row.student, row.smoke, row.road, row.trash,
        row.elevator, row.bicycle, row.visitor, row.contract, row.penalty, row.desk, row.merit, row.verify,
        row.roomNotes, row.feeNotes, row.travelNotes].every(s => typeof s === "string")
      || row.office !== undefined && !journey(row.office) || row.found !== undefined && !validDay(row.found)
      || row.checked !== undefined && typeof row.checked !== "string"
      || !validUpdate(row.updated, row.updateKind)
      || row.photos !== undefined && !(Array.isArray(row.photos) && row.photos.every(photo))
      || row.twoRooms !== undefined && (typeof row.twoRooms !== "string" || !row.twoRooms)
      || !validGuest(row)
      || row.survey !== undefined && !survey(row.survey)
      || row.review !== undefined && !validReview(row.review, validDay, validLink)
      || row.space !== undefined && !validDay(row.space)
      || row.scoreNotes !== undefined && !(Array.isArray(row.scoreNotes) && row.scoreNotes.every(scoreNote))
      || !Array.isArray(row.evidence) || !row.evidence.every(e => typeof e.label === "string" && validLink(e.href))) {
      throw new Error("房源字段、链接或编号有误");
    }
    urls.add(row.url);
    ranks.add(row.rank);
  }
  // 在生成收藏、对比和各分组计数前处理。预算只在用户选择上限时生效。
  const listings: Listing[] = [], archive: Listing[] = [];
  for (const row of catalog.listings) {
    if (eligible(row, catalog)) listings.push(reviewStatus(row));
    else if (includeArchive) archive.push(row);
  }
  return { ...catalog, listings, archive };
}

/** 四项满分合计 100。人工加减另算，最后收在 1 到 100 之间。 */
export const scoreLimits = { travel: 50, value: 25, access: 15, home: 10 };
export type RentalScore = Record<keyof typeof scoreLimits | "notes", number>;

/** 到 best 给满分，到 worst 归零，中间按比例。越大越好的项把 best 写得比 worst 大。 */
function ramp(value: number, best: number, worst: number, points: number) {
  return points * Math.min(1, Math.max(0, (worst - value) / (worst - best)));
}

/** 图纸写明可以、附条件，或没写要问。打分、筛选和卡片用同一个判断。 */
export function foreignPolicy(text: string) {
  if (/未写|没写|要问|冲突|待核|不明|不可[?？]|(?:外籍|外国籍|外国人)\s*不可/.test(text)) return "unknown";
  if (/须|需|仅|限|条件|可谈|相談|押金要/.test(text)) return "limited";
  return /可/.test(text) ? "open" : "unknown";
}

/**
 * 推荐分只用来排先后，不是客观评价。用时都取上限，与排序同一口径。
 * 交通占得最多，并单列最远一程：有一处特别远的，要输给三处都中等的。
 */
function scoreRental(row: Listing, average: number, budget: number): RentalScore {
  const near = row.office ?? row.work;
  const travel = ramp(near.max, 25, 65, 16) + ramp(row.work.max, 25, 60, 11) + ramp(row.friend.max, 15, 55, 13)
    + ramp(Math.max(near.max, row.work.max, row.friend.max), 35, 60, 10);
  // 比两年折下来的月成本，不比房租：礼金、保证费和退房费都摊在里面。
  const value = ramp(average / budget, 0.9, 1.5, 15) + ramp(row.area, 26, 14, 10);
  const foreign = { open: 10, limited: 6, unknown: 4 }[foreignPolicy(row.foreign)];
  const entry = /即/.test(row.entry) || !/待|相談|商量|未定/.test(row.entry) ? 5 : 2;
  const bath = /待核/.test(row.bath) ? 2 : row.bath.startsWith("分离") ? 5 : 0;
  const build = (/RC/.test(row.structure) ? 1 : 0) + (row.year ? ramp(row.year, 2002, 1975, 2) : 0);
  const place = (/南/.test(row.facing) ? 1 : 0) + (typeof row.floor === "number" && row.floor >= 3 ? 1 : 0);
  return {
    travel: Math.round(travel), value: Math.round(value), access: foreign + entry, home: Math.round(bath + build + place),
    notes: (row.scoreNotes ?? []).reduce((sum, note) => sum + note.points, 0) + (twoLargeZones(row.twoRooms) ? 2 : 0),
  };
}

// 报价 0 表示明确免费。可退押金只占用现金，首月租金已包含在 24 个月里。
export function priceRental(row: Listing, d: RentalDefaults, override?: number) {
  if (row.scoreNotes) row = { ...row, scoreNotes: preferenceNotes(row.scoreNotes) };
  const fixed = row.rent + row.management + row.surcharge;
  const internet = override ?? (row.included ? 0 : d.internet);
  const monthly = fixed + internet;
  const broker = Math.round(row.rent * d.brokerPercent / 100);
  const deposit = Math.round(row.rent * row.depositMonths);
  const keyMoney = Math.round(row.rent * row.keyMonths);
  const guarantee = row.guarantee ?? Math.round((row.rent + row.management) * d.guaranteePercent / 100);
  const insurance = row.insurance ?? d.insurance;
  const renewal = row.renewal ?? d.renewal;
  const setup = keyMoney + broker + guarantee + insurance + row.signing;
  const upfront = fixed + deposit + setup;
  const total = monthly * 24 + setup + renewal + row.cleaning;
  const average = Math.round(total / 24);
  const scoring = scoreRental(row, average, d.budget);
  return {
    ...row, scoring, score: Math.min(100, Math.max(1, Object.values(scoring).reduce((sum, n) => sum + n, 0))), fixed, internet, monthly, deposit, keyMoney, broker, guarantee, insurance, renewal, upfront,
    total, average, annualNet: internet * 12, areaCost: Math.round(fixed / row.area),
    longest: Math.max(row.office?.max ?? 0, row.work.max, row.friend.max),
    included: override === undefined ? row.included : override === 0,
    networkTerms: override === undefined ? row.networkTerms : "自填报价",
  };
}
export type Rental = ReturnType<typeof priceRental> & { application?: ReturnType<typeof rentalApplication> };
export type SortKey = Exclude<keyof Rental, "updateKind" | "application" | "evidence" | "included" | "map" | "status" | "photos" | "scoring" | "scoreNotes" | "survey" | "review" | "space">;
export type RentalSort = { key: SortKey; descending: boolean };

const collator = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });
export function compareRentals(a: Rental, b: Rental, { key, descending }: RentalSort) {
  if (key === "updated") return compareUpdates(a, b, descending);
  let delta: number;
  // 没记录的一律排在后面，正反序都一样。
  if (a[key] === undefined || b[key] === undefined) {
    return Number(a[key] === undefined) - Number(b[key] === undefined) || a.rank - b.rank;
  }
  if (key === "priority") {
    const progress = (row: Rental) => row.application?.status ? applicationLabel(row.application.status, false) : row.priority;
    delta = collator.compare(progress(a), progress(b));
  } else if (key === "guestSleep") {
    delta = guestOptions.indexOf(a.guestSleep!) - guestOptions.indexOf(b.guestSleep!);
  } else if (key === "guestMat") {
    delta = matOptions.indexOf(a.guestMat!) - matOptions.indexOf(b.guestMat!);
  } else if (key === "work" || key === "friend" || key === "office") {
    // 出行方式只用于展示，先按时间上限，再按下限比较。
    const x = a[key]!, y = b[key]!;
    delta = x.max - y.max || x.min - y.min;
  } else {
    const x = a[key], y = b[key];
    if (key === "floor" && typeof x !== typeof y) return typeof x === "number" ? -1 : 1;
    delta = typeof x === "number" && typeof y === "number" ? x - y : collator.compare(String(x), String(y));
  }
  // 同一天找到的有十几套，按推荐分排开。
  return (descending ? -delta : delta) || key === "found" && b.score - a.score || a.rank - b.rank;
}

// 分睡只改变默认次序，缺图不加分。手动排序及总分不因临时铺床的推测改变。
function guestPriority(row: Listing) {
  if (row.twoRooms || row.guestSleep === "可分睡") return 0;
  return row.guestSleep === "有希望" ? 1 : row.guestSleep === "待实测" ? 2 : 3;
}

export function recommendedOrder(stars: readonly string[]) {
  const saved = new Set(stars);
  const group = (row: Rental) => isClosed(row.application?.status) ? 3 : row.priority === "已申请" ? 0 : saved.has(row.url) ? 1 : 2;
  return (a: Rental, b: Rental) => Number(a.status === "hold") - Number(b.status === "hold")
    || group(a) - group(b) || guestPriority(a) - guestPriority(b) || b.score - a.score || b.scoring.home - a.scoring.home || a.rank - b.rank;
}

const travelModes: Record<string, string> = { 电车: "transit", 步行: "walking", 骑车: "bicycling" };
/** 谷歌地图路线：从这套房到三处之一，方式与页面上写的一致。 */
export function routeLink(row: Listing, key: "office" | "work" | "friend", catalog: RentalCatalog) {
  const trip = row[key], destination = catalog[`${key}At`];
  if (!trip || !destination) return;
  const query = new URLSearchParams({ api: "1", origin: row.address, destination, travelmode: travelModes[trip.mode] ?? "transit" });
  return "https://www.google.com/maps/dir/?" + query;
}

export type RentalFilter = {
  application: readonly ApplicationFilterKey[];
  guestSleep: "" | NonNullable<Listing["guestSleep"]>;
  query: string; group: "all" | "candidate" | "hold" | "favorite"; cap: "fixed" | "monthly" | "off";
  found: string; office: number; work: number; friend: number; foreign: boolean; separate: boolean; twoRooms: boolean; free: boolean; noKey: boolean;
  /** 搭过房间、能进去走的。 */
  space: boolean;
  /** 深入调查过没有。两边都要能单独看：查过的拿来比，没查的拿来挑下一批。 */
  survey: "" | "done" | "none";
};
export const defaultFilters: RentalFilter = {
  application: [],
  query: "", group: "all", cap: "off", found: "", office: 0, work: 0, friend: 0,
  guestSleep: "",
  foreign: false, separate: false, twoRooms: false, free: false, noKey: false, space: false, survey: "",
};
export function filterRentals(rows: Rental[], f: RentalFilter, budget: number, stars: string[]) {
  // 「三 D」「3 D」「三维」说的都是 3D。语音输入常出这几种写法。
  const tokens = f.query.normalize("NFKC").toLowerCase().replace(/(?<!\d)[3三]\s*d(?![a-z])|三[维維]/g, "3d").trim().split(/\s+/);
  const { statuses, rest } = applicationSearch(tokens);
  return rows.filter(row => {
    if (!matchesApplication(row, f.application, statuses)) return false;
    if (f.group === "favorite" ? !stars.includes(row.url) : f.group !== "all" && f.group !== row.status && !(f.group === "candidate" && row.application?.archived)) return false;
    if (f.cap !== "off" && row[f.cap] > budget) return false;
    if (f.found && row.found !== f.found) return false;
    if (f.office && !(row.office && row.office.max <= f.office)) return false;
    if (f.work && row.work.max > f.work || f.friend && row.friend.max > f.friend) return false;
    if (f.separate && (!row.bath.includes("分离") || row.bath.includes("待核"))) return false;
    if (f.twoRooms && !row.twoRooms || f.space && !row.space) return false;
    const sleep = row.twoRooms ? "可分睡" : row.guestSleep;
    if (f.guestSleep && sleep !== f.guestSleep) return false;
    if (f.survey && (f.survey === "done") !== Boolean(row.survey)) return false;
    if (f.foreign && (row.application?.status === "foreign" || foreignPolicy(row.foreign) !== "open" || /可谈|相談|商量|押金要/.test(row.foreign)
      || row.review?.sources.some(s => s.foreign === "consult" || s.foreign === "conditional" || s.foreign === "refused"))) return false;
    if (f.free && !row.included || f.noKey && row.keyMoney > 0) return false;
    // 卡片上看得到的字都能搜。网址里有长串数字，短词会误中，只有像房源编号那么长时才去比。
    const search = ["#" + row.rank, row.name, row.address, row.station, row.layout, row.structure, row.bath, row.foreign, row.entry, row.merit, row.verify, row.twoRooms ?? "",
      applicationText(row.application), row.guestSleep && "临时分睡 单人床垫 地垫 打地铺 90×190", sleep, row.guestMat, row.guestNote,
      row.priority, row.facing, row.desk, row.roomNotes, row.network, row.networkTerms, row.trash, row.road, row.feeNotes, row.travelNotes,
      ...(row.survey?.good ?? []).map(item => item.text), ...(row.survey?.bad ?? []).map(item => item.text),
      row.found, reviewWarning(row), ...(row.review?.sources ?? []).flatMap(s => [s.label, s.text]),
      row.space ? "可进屋走走 可进去走走 可以3D看房 3D模型 3D建模 室内を歩く 室内を歩ける 3D内見" : "",
      row.survey ? "已深查 已深入调查 深度调查 深度调研 深度搜索 調査済み" : "",
      ...(row.scoreNotes ?? []).map(note => note.text)].join(" ").normalize("NFKC").toLowerCase();
    return rest.every(token => search.includes(token) || token.length > 5 && row.url.toLowerCase().includes(token));
  });
}
