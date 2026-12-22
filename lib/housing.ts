/** 私人找房资料只存在 Vault。页面只读这一篇，不把个人地址打包进静态资源。 */
export const HOUSING_PATH = "80_AI分析/_找房.md";

export type Journey = { mode: string; min: number; max: number };
export const photoKinds = ["plan", "room", "kitchen", "bath", "exterior"] as const;
export type RentalPhoto = { kind: (typeof photoKinds)[number]; file: string; source: string };
export type RentalDefaults = {
  budget: number; internet: number; brokerPercent: number;
  guaranteePercent: number; insurance: number; renewal: number;
};
type Listing = {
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
};
export type RentalCatalog = {
  asOf: string; workLabel: string; friendLabel: string; moveIn: string; moveOut: string;
  /** 最晚哪天要能入住。不写就以退房日为界。 */
  moveInBy?: string;
  /** 刚入职时去的办公地。work 是之后可能长期去的那一处。 */
  officeLabel?: string;
  defaults: RentalDefaults; listings: Listing[];
};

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
  return value && photoKinds.includes(value.kind) && /^[a-f0-9]{24}\.(png|jpg|gif|webp)$/.test(value.file) && validLink(value.source);
}

// 只采信独立的交房日期。区间取最早一天，带“相談”等说明的原文留给人工核实。
function validDay(day: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day))
    && new Date(day).toISOString().slice(0, 10) === day;
}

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
  if (row.status === "excluded") return false;
  // 只匹配国籍栏的明确拒绝，不用“留学生不可”或相互矛盾的备注推断。
  const foreign = row.foreign.normalize("NFKC").replace(/[\s:]/g, "").replace(/^明[确確]/, "").replace(/。$/, "");
  if (/^(?:外国籍|外籍|外国人)?(?:不可|NG|不接受|不接收)$/i.test(foreign)
    || /^(?:不接受|不接收)(?:外国籍|外籍|外国人)$/.test(foreign)) return false;
  return !tooLate(row.entry, catalog);
}

export function readRentals(markdown: string): RentalCatalog {
  const data = markdown.match(/^\x60{3}json\s*\n([\s\S]*?)^\x60{3}\s*$/m);
  if (!data) throw new Error("找房笔记里没有房源列表");
  const catalog: RentalCatalog = JSON.parse(data[1]);
  const d = catalog.defaults;
  if (!Array.isArray(catalog.listings) || !d || ![d.budget, d.internet, d.brokerPercent, d.guaranteePercent,
    d.insurance, d.renewal].every(amount) || ![catalog.asOf, catalog.workLabel, catalog.friendLabel,
    catalog.moveIn, catalog.moveOut, catalog.moveInBy ?? "", catalog.officeLabel ?? ""].every(s => typeof s === "string")) throw new Error("找房资料不完整");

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
      || row.photos !== undefined && !(Array.isArray(row.photos) && row.photos.every(photo))
      || !Array.isArray(row.evidence) || !row.evidence.every(e => typeof e.label === "string" && validLink(e.href))) {
      throw new Error("房源字段、链接或编号有误");
    }
    urls.add(row.url);
    ranks.add(row.rank);
  }
  // 在生成收藏、对比和各分组计数前处理。预算只在用户选择上限时生效。
  return { ...catalog, listings: catalog.listings.filter(row => eligible(row, catalog)) };
}

// 报价 0 表示明确免费。可退押金只占用现金，首月租金已包含在 24 个月里。
export function priceRental(row: Listing, d: RentalDefaults, override?: number) {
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
  return {
    ...row, fixed, internet, monthly, deposit, keyMoney, broker, guarantee, insurance, renewal, upfront,
    total, average: Math.round(total / 24), annualNet: internet * 12, areaCost: Math.round(fixed / row.area),
    longest: Math.max(row.office?.max ?? 0, row.work.max, row.friend.max),
    included: override === undefined ? row.included : override === 0,
    networkTerms: override === undefined ? row.networkTerms : "自填报价",
  };
}
export type Rental = ReturnType<typeof priceRental>;
export type SortKey = Exclude<keyof Rental, "evidence" | "included" | "map" | "status" | "photos">;
export type RentalSort = { key: SortKey; descending: boolean };

const collator = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });
export function compareRentals(a: Rental, b: Rental, { key, descending }: RentalSort) {
  let delta: number;
  // 没记录的一律排在后面，正反序都一样。
  if (a[key] === undefined || b[key] === undefined) {
    return Number(a[key] === undefined) - Number(b[key] === undefined) || a.rank - b.rank;
  }
  if (key === "work" || key === "friend" || key === "office") {
    // 出行方式只用于展示，先按时间上限，再按下限比较。
    const x = a[key]!, y = b[key]!;
    delta = x.max - y.max || x.min - y.min;
  } else if (key === "priority") {
    delta = a.rank - b.rank;
  } else {
    const x = a[key], y = b[key];
    if (key === "floor" && typeof x !== typeof y) return typeof x === "number" ? -1 : 1;
    delta = typeof x === "number" && typeof y === "number" ? x - y : collator.compare(String(x), String(y));
  }
  return (descending ? -delta : delta) || a.rank - b.rank;
}

export type RentalFilter = {
  query: string; group: "all" | "candidate" | "hold" | "favorite"; cap: "fixed" | "monthly" | "off";
  found: string; office: number; work: number; friend: number; separate: boolean; upstairs: boolean; free: boolean; noKey: boolean;
};
export const defaultFilters: RentalFilter = {
  query: "", group: "all", cap: "off", found: "", office: 0, work: 0, friend: 0,
  separate: false, upstairs: false, free: false, noKey: false,
};
export function filterRentals(rows: Rental[], f: RentalFilter, budget: number, stars: string[]) {
  const tokens = f.query.normalize("NFKC").toLowerCase().trim().split(/\s+/);
  return rows.filter(row => {
    if (f.group === "favorite" ? !stars.includes(row.url) : f.group !== "all" && f.group !== row.status) return false;
    if (f.cap !== "off" && row[f.cap] > budget) return false;
    if (f.found && row.found !== f.found) return false;
    if (f.office && !(row.office && row.office.max <= f.office)) return false;
    if (f.work && row.work.max > f.work || f.friend && row.friend.max > f.friend) return false;
    if (f.separate && (!row.bath.includes("分离") || row.bath.includes("待核"))) return false;
    if (f.upstairs && (typeof row.floor !== "number" || row.floor < 2)) return false;
    if (f.free && !row.included || f.noKey && row.keyMoney > 0) return false;
    const search = [row.name, row.address, row.station, row.layout, row.url, row.merit].join(" ").normalize("NFKC").toLowerCase();
    return tokens.every(token => search.includes(token));
  });
}
