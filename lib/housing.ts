/** 私人找房资料只存在 Vault。页面只读这一篇，不把个人地址打包进静态资源。 */
export const HOUSING_PATH = "80_AI分析/_找房.md";

type Journey = { mode: string; min: number; max: number };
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
};
export type RentalCatalog = {
  asOf: string; workLabel: string; friendLabel: string; moveIn: string; moveOut: string;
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

export function readRentals(markdown: string): RentalCatalog {
  const data = markdown.match(/^\x60{3}json\s*\n([\s\S]*?)^\x60{3}\s*$/m);
  if (!data) throw new Error("找房笔记里没有房源列表");
  const catalog: RentalCatalog = JSON.parse(data[1]);
  const d = catalog.defaults;
  if (!Array.isArray(catalog.listings) || !d || ![d.budget, d.internet, d.brokerPercent, d.guaranteePercent,
    d.insurance, d.renewal].every(amount) || ![catalog.asOf, catalog.workLabel, catalog.friendLabel,
    catalog.moveIn, catalog.moveOut].every(s => typeof s === "string")) throw new Error("找房资料不完整");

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
      || !Array.isArray(row.evidence) || !row.evidence.every(e => typeof e.label === "string" && validLink(e.href))) {
      throw new Error("房源字段、链接或编号有误");
    }
    urls.add(row.url);
    ranks.add(row.rank);
  }
  return catalog;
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
    longest: Math.max(row.work.max, row.friend.max),
    included: override === undefined ? row.included : override === 0,
    networkTerms: override === undefined ? row.networkTerms : "自填报价",
  };
}
export type Rental = ReturnType<typeof priceRental>;
export type SortKey = Exclude<keyof Rental, "evidence" | "included" | "map" | "status">;
export type RentalSort = { key: SortKey; descending: boolean };

const collator = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });
export function compareRentals(a: Rental, b: Rental, { key, descending }: RentalSort) {
  let delta: number;
  if (key === "work" || key === "friend") {
    // 出行方式只用于展示，先按时间上限，再按下限比较。
    delta = a[key].max - b[key].max || a[key].min - b[key].min;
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
  query: string; group: "all" | Listing["status"] | "favorite"; cap: "fixed" | "monthly" | "off";
  work: number; friend: number; separate: boolean; upstairs: boolean; free: boolean; noKey: boolean;
};
export const defaultFilters: RentalFilter = {
  query: "", group: "all", cap: "off", work: 0, friend: 0,
  separate: false, upstairs: false, free: false, noKey: false,
};
export function filterRentals(rows: Rental[], f: RentalFilter, budget: number, stars: string[]) {
  const tokens = f.query.normalize("NFKC").toLowerCase().trim().split(/\s+/);
  return rows.filter(row => {
    if (f.group === "favorite" ? !stars.includes(row.url) : f.group !== "all" && f.group !== row.status) return false;
    if (f.cap !== "off" && row[f.cap] > budget) return false;
    if (f.work && row.work.max > f.work || f.friend && row.friend.max > f.friend) return false;
    if (f.separate && (!row.bath.includes("分离") || row.bath.includes("待核"))) return false;
    if (f.upstairs && (typeof row.floor !== "number" || row.floor < 2)) return false;
    if (f.free && !row.included || f.noKey && row.keyMoney > 0) return false;
    const search = [row.name, row.address, row.station, row.layout, row.url, row.merit].join(" ").normalize("NFKC").toLowerCase();
    return tokens.every(token => search.includes(token));
  });
}
