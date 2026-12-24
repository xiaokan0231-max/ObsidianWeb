import { applicationLabel } from "../lib/housing-application.ts";
import { latestUpdate } from "../lib/housing-updates.ts";
import type { Rental, RentalCatalog, RentalPhoto, scoreLimits, SortKey } from "../lib/housing.ts";
import type { UiLocale } from "../lib/ui-locale.ts";

type Format = "yen" | "minutes" | "trip" | "area" | "months" | "long" | "url";
const fields = {
  rank: ["编号", "番号", 68], name: ["房源 / 车站", "物件 / 駅", 244],
  score: ["推荐分", "おすすめ度", 88], priority: ["进度", "状況", 102], merit: ["主要取舍", "特徴", 209, "long"], verify: ["先确认什么", "要確認", 248, "long"],
  url: ["房源网址", "募集ページ", 320, "url"],
  fixed: ["固定月费", "月額固定費", 110, "yen"], monthly: ["含网月付", "回線込み", 110, "yen"],
  average: ["两年折月", "月平均", 110, "yen"], upfront: ["签约现金", "初期費用", 121, "yen"],
  total: ["两年总成本", "2年総額", 130, "yen"], areaCost: ["每㎡月费", "月額 / ㎡", 113, "yen"],
  rent: ["房租", "家賃", 100, "yen"], management: ["管理费", "管理費", 99, "yen"],
  surcharge: ["固定附加费", "月額諸費用", 123, "yen"], internet: ["每月网费", "ネット月額", 114, "yen"],
  annualNet: ["一年网费", "ネット年額", 112, "yen"], depositMonths: ["押金月数", "敷金月数", 112, "months"],
  keyMonths: ["礼金月数", "礼金月数", 112, "months"], deposit: ["押金", "敷金", 99, "yen"],
  keyMoney: ["礼金", "礼金", 99, "yen"], guarantee: ["首年保证费", "初回保証料", 122, "yen"],
  renewal: ["次年保证费", "次年度保証料", 133, "yen"], insurance: ["保险", "保険", 103, "yen"],
  broker: ["中介费", "仲介手数料", 120, "yen"], signing: ["签约杂费", "契約諸費用", 116, "yen"],
  cleaning: ["另计退房费", "退去時費用", 124, "yen"],
  office: ["到近期办公地", "当面の勤務先まで", 115, "trip"], work: ["到公司", "勤務先まで", 115, "trip"], friend: ["到朋友家", "友人宅まで", 115, "trip"],
  longest: ["较远一程", "長い方", 114, "minutes"], station: ["车站与步行", "最寄り駅", 190],
  walk: ["到最近站", "駅徒歩", 112, "minutes"], address: ["地址", "所在地", 232],
  area: ["面积", "面積", 98, "area"], floor: ["楼层", "階", 86], layout: ["户型", "間取り", 161],
  twoRooms: ["能分两间睡", "2部屋で寝られる", 230, "long"],
  guestSleep: ["临时分睡", "別室で宿泊", 112],
  guestMat: ["单人地垫 90×190 cm", "マット 90×190 cm", 178],
  guestNote: ["铺垫位置与限制", "マットの位置と注意点", 340, "long"],
  year: ["建年", "築年", 88], structure: ["结构", "構造", 92], facing: ["朝向", "向き", 90],
  bath: ["浴厕", "風呂・トイレ", 106], desk: ["宽桌摆放", "机の配置", 260, "long"],
  network: ["网络条件", "ネット環境", 184], networkTerms: ["网费依据", "回線料金", 132],
  trash: ["24h 可燃垃圾", "24時間ゴミ出し", 165], elevator: ["电梯", "エレベーター", 126],
  bicycle: ["自行车位", "駐輪場", 159], road: ["主干道", "幹線道路", 160],
  found: ["找到日期", "見つけた日", 112], updated: ["最近更新", "最終更新", 234], checked: ["最近核对", "最終確認", 190],
  entry: ["入住时间", "入居時期", 183], foreign: ["外国籍", "外国籍", 173],
  student: ["留学生申请", "留学生", 166], smoke: ["吸烟限制", "喫煙", 146],
  visitor: ["访客限制", "訪問者", 158], contract: ["租约", "契約", 175], penalty: ["提前退租", "短期解約", 216],
  roomNotes: ["居住与桌位", "居室と設備", 386, "long"], feeNotes: ["签约与退房", "契約と退去", 420, "long"],
  travelNotes: ["出行与入住", "移動と入居", 360, "long"],
} satisfies Record<SortKey, [string, string, number, Format?]>;

export const sections = {
  overview: ["score", "guestSleep", "guestMat", "fixed", "monthly", "area", "office", "work", "friend", "priority", "merit"],
  cost: ["fixed", "monthly", "upfront", "average", "total", "areaCost", "rent", "management", "surcharge", "internet",
    "annualNet", "deposit", "keyMoney", "depositMonths", "keyMonths", "broker", "guarantee", "insurance", "signing", "cleaning", "renewal", "feeNotes"],
  commute: ["office", "work", "friend", "longest", "walk", "station", "road", "bicycle", "address", "travelNotes"],
  living: ["area", "layout", "guestSleep", "guestMat", "guestNote", "twoRooms", "floor", "year", "bath", "networkTerms", "desk", "network", "trash", "elevator", "structure", "facing", "roomNotes"],
  apply: ["entry", "found", "updated", "checked", "foreign", "student", "smoke", "verify", "visitor", "contract", "penalty"],
  all: ["url", "score", "priority", "merit", "verify"],
} satisfies Record<string, SortKey[]>;

export type RentalView = keyof typeof sections;
export const details: RentalView[] = ["cost", "commute", "living", "apply"];
export const allColumns: SortKey[] = [...new Set<SortKey>([...sections.all, ...sections.overview, ...details.flatMap(k => sections[k])])];
export const groupLabels = {
  overview: ["综合", "概要"], cost: ["费用", "費用"], commute: ["通勤", "アクセス"],
  living: ["居住", "住み心地"], apply: ["申请", "入居条件"], all: ["全部明细", "全項目"],
};
export function fieldLabel(key: SortKey, locale: UiLocale) {
  return fields[key][locale === "ja" ? 1 : 0];
}
export function isSortKey(key: string): key is SortKey {
  return Object.hasOwn(fields, key);
}

const updateNames = {
  found: ["找到", "新着"], review: ["核对", "確認"], survey: ["深查", "調査"], space: ["进屋走走", "室内を歩く"],
  photos: ["照片", "写真"], info: ["资料", "情報"], application: ["申请记录", "申込記録"],
};
const updateClock = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
export function updateLabel(row: Rental, locale: UiLocale) {
  const update = latestUpdate(row);
  if (!update) return;
  const { at, kind, time } = update;
  const date = at.length === 10 ? at.replaceAll("-", "/") : updateClock.format(time);
  const label = updateNames[kind][locale === "ja" ? 1 : 0];
  const short = kind === "space" ? "3D" : label.slice(0, 2);
  return { at, text: date.slice(5) + " " + short, full: date + " · " + label };
}
/** 地名来自私人笔记，代码里只有通用叫法。朋友家不报站名，按关系更好认。 */
export function placeName(key: "office" | "work" | "friend", catalog: RentalCatalog, locale: UiLocale) {
  if (key === "friend") return locale === "ja" ? "友人宅" : "朋友家";
  return (key === "office" ? catalog.officeLabel : catalog.workLabel)?.split(" · ")[0] || fieldLabel(key, locale).replace(/^到|まで$/g, "");
}
/** 推荐分的四项，按占分从多到少。 */
export const scoreNames: Record<keyof typeof scoreLimits, [string, string]> = {
  travel: ["交通", "アクセス"], value: ["性价比", "割安感"], access: ["能否租下", "契約しやすさ"], home: ["房子", "部屋"],
};
const photoNames: Record<RentalPhoto["kind"], [string, string]> = {
  plan: ["户型图", "間取り図"], room: ["室内", "室内"], kitchen: ["厨房", "キッチン"], bath: ["浴室", "浴室"],
  storage: ["玄关收纳", "玄関・収納"], fitting: ["设备", "設備"], balcony: ["阳台风景", "眺望"], exterior: ["外观", "外観"], common: ["楼内周边", "共用部・周辺"],
};
export const photoName = (kind: RentalPhoto["kind"], locale: UiLocale) => photoNames[kind][locale === "ja" ? 1 : 0];
export const photoUrl = (photo: Pick<RentalPhoto, "file">) => "/api/housing/photo?image=" + photo.file;
/** 房源登在哪家网站。 */
export function siteName(url: string, locale: UiLocale) {
  const { hostname } = new URL(url);
  return hostname === "itandibb.com" ? "ITANDI" : hostname === "suumo.jp" ? "SUUMO" : hostname === "www.homes.co.jp" ? "HOME’S"
    : hostname === "realestate.yahoo.co.jp" ? "Yahoo!" : locale === "ja" ? "掲載元" : "公开页";
}
export function dayName(day: string, locale: UiLocale) {
  const [, month, date] = day.split("-").map(Number);
  return locale === "ja" ? `${month}月${date}日` : `${month} 月 ${date} 日`;
}

export function fieldWidth(key: SortKey) { return fields[key][2]; }
export function fieldFormat(key: SortKey) { return fields[key][3]; }

/** 笔记里的出行方式只写中文，日文界面换成日文。 */
const travelNames: Record<string, string> = { 电车: "電車", 步行: "徒歩", 骑车: "自転車" };
export const tripText = ({ mode, min, max }: { mode: string; min: number; max: number }, locale: UiLocale) =>
  `${locale === "ja" ? travelNames[mode] ?? mode : mode} ${min}–${max} 分`;

const number = new Intl.NumberFormat("ja-JP");
export const yen = (value: number) => "¥" + number.format(value);
const guestJa = {
  可分睡: "別室可", 有希望: "見込みあり", 待实测: "要採寸", 资料不足: "情報不足", 不适合: "不向き",
  能铺下: "敷ける", 可能铺下: "敷けそう", 待核图: "図面要確認", 会挡路: "通路を塞ぐ", 放不下: "入らない", 无独立区: "別室なし",
};
export function guestLabel(value: NonNullable<Rental["guestSleep" | "guestMat"]>, locale: UiLocale) {
  return locale === "ja" ? guestJa[value] : value;
}
export function formatRental(row: Rental, key: SortKey, locale: UiLocale) {
  if (key === "updated") return updateLabel(row, locale)?.full ?? "—";
  if (key === "priority" && row.application?.status) return applicationLabel(row.application.status, locale === "ja");
  if (key === "guestSleep" || key === "guestMat") return row[key] ? guestLabel(row[key], locale) : "—";
  const value = row[key];
  const format = fieldFormat(key);
  if (value === undefined) return "—";
  if (typeof value === "object") return tripText(value, locale);
  if (format === "yen" && typeof value === "number") return yen(value);
  if (format === "area") return value + " ㎡";
  if (format === "minutes") return value + " 分";
  if (format === "months" && typeof value === "number") {
    // 固定金额除以月租可能是循环小数，近似值只用于展示，不回填费用计算。
    const rounded = Math.round(value * 100) / 100;
    const prefix = rounded === value ? "" : locale === "ja" ? "約" : "约";
    return prefix + rounded + (locale === "ja" ? " か月" : " 个月");
  }
  if (key === "floor" && typeof value === "number") return value + (locale === "ja" ? " 階" : " 楼");
  return String(value);
}
