import { foreignPolicy, type Rental } from "./housing.ts";

/**
 * 笔记里都是句子，卡片上要画成图。这里决定一句话该画成什么、配哪几个字，不管怎么画。
 * 同一件事永远是同一个图标，翻几张卡片就认得。原句放在提示里，点「详情」也看得到。
 */
export type MarkIcon = "money" | "pair" | "rooms" | "desk" | "dry" | "parcel" | "lock" | "lift" | "basin" | "loft" | "fresh" | "sun" | "wide" | "tight" | "quiet" | "stove"
  | "closet" | "guard" | "train" | "key" | "inn" | "road" | "shop" | "bike" | "photo" | "shower" | "washer" | "sound" | "date" | "path" | "slope" | "old"
  | "stairs" | "balcony" | "wifi" | "paper" | "smoke" | "plus" | "alert";
export type Mark = { icon: MarkIcon; zh: string; ja: string; good: boolean; points: number; text: string };

/** 一句话里说了几件事就出几个。同一件事有粗有细时，细的写在前面，粗的不会再重复出现。 */
type Rule = [words: RegExp, icon: MarkIcon, zh: string, ja: string];
const good: Rule[] = [
  [/免押金免礼金/, "money", "押礼全免", "敷礼ゼロ"], [/免押金(?!免礼金)/, "money", "免押金", "敷金なし"], [/(?<!免押金)免礼金/, "money", "免礼金", "礼金なし"], [/免中介费/, "money", "免中介费", "仲介料なし"],
  [/两人住/, "pair", "可两人住", "二人入居可"], [/两间洋室/, "rooms", "两间洋室", "洋室2部屋"], [/(卧室和|餐厨|厨房).{0,4}(分开|独立|隔开)/, "rooms", "餐厨分开", "台所は別室"], [/折叠帘/, "rooms", "折叠帘隔开", "カーテンで仕切り"],
  [/阁楼/, "loft", "带阁楼", "ロフト付き"], [/翻新|新换|大修|都很新/, "fresh", "翻新过", "改装済み"], [/采光|有窗|开窗|角房|朝南|南向|遮挡/, "sun", "采光好", "日当たり良"], [/开阔/, "sun", "窗外开阔", "眺めが良い"],
  [/㎡|\d ?帖(?!大?阁楼|直墙)|宽敞|方正/, "wide", "宽敞", "広め"], [/宽桌|直墙|桌子好放/, "desk", "好放宽桌", "机を置ける"], [/壁橱/, "closet", "大壁橱", "収納が大きい"], [/安静/, "quiet", "安静", "静か"], [/窄路|小路|小巷/, "quiet", "不临大路", "大通りから離れる"], [/楼上没有人/, "quiet", "楼上没有人", "上の階なし"],
  [/干燥/, "dry", "浴室干燥", "浴室乾燥"], [/洗面台/, "basin", "独立洗面台", "独立洗面台"], [/燃气灶|系统厨房/, "stove", "厨房好用", "使いやすい台所"], [/宅配/, "parcel", "宅配箱", "宅配BOX"],
  [/门禁/, "lock", "自动门禁", "オートロック"], [/电梯/, "lift", "有电梯", "エレベーター"], [/管理员/, "guard", "有管理员", "管理人常駐"], [/监控/, "guard", "有监控", "防犯カメラ"], [/条线|急行|走路/, "train", "坐车方便", "駅が便利"], [/网费可能/, "wifi", "网费或免费", "ネット無料かも"],
];
const bad: Rule[] = [
  [/看不了房/, "key", "看不了房", "内見できない"], [/才能看房/, "key", "看房要等", "内見は先"], [/民宿/, "inn", "整栋民宿", "民泊が多い"],
  [/烤肉/, "shop", "楼下烤肉店", "階下が焼肉店"], [/居酒屋/, "shop", "近居酒屋", "居酒屋が近い"], [/维修/, "shop", "楼下修车店", "階下が整備店"], [/批发/, "shop", "楼下批发店", "階下が卸売店"], [/材料店|(一楼|楼下)(是|有)(?!.*(烤肉|居酒屋|维修|批发))/, "shop", "楼下有店", "階下が店舗"],
  [/铁路|线约 ?\d+ ?米|轨道/, "train", "靠铁路", "線路が近い"], [/高架/, "road", "靠高架路", "高架道路が近い"], [/环七|大路|通り/, "road", "临大路", "大通り沿い"],
  [/单身/, "pair", "限单身", "単身のみ"], [/希望单人/, "pair", "希望单人住", "単身希望"], [/穿过/, "path", "要穿过房间", "通り抜けの間取り"], [/两个人住不方便/, "pair", "不便两人住", "二人は不便"],
  [/只有淋浴/, "shower", "只有淋浴", "シャワーのみ"], [/洗衣机在门外/, "washer", "洗衣机在外", "洗濯機は室外"], [/洗衣机(位|放)/, "washer", "洗衣机位不明", "洗濯機置場不明"], [/(洗手池|洗脸盆|洗面台)在浴室/, "basin", "洗手池在浴室", "洗面は浴室内"], [/一口/, "stove", "只有一口灶", "コンロ1口"], [/没有阳台/, "balcony", "没有阳台", "ベランダなし"], [/自行车/, "bike", "不能停自行车", "駐輪不可"],
  [/隔音/, "sound", "隔音一般", "防音は弱め"], [/日照|采光|偏暗/, "sun", "采光差", "日当たり悪い"], [/朝西|夏天/, "sun", "夏天偏热", "夏は暑い"], [/斜/, "slope", "有斜墙", "斜めの壁"], [/衣柜/, "closet", "没有衣柜", "収納なし"], [/偏挤/, "tight", "偏挤", "手狭"], [/旧/, "old", "比较旧", "古め"], [/没有电梯/, "stairs", "没有电梯", "階段のみ"],
  [/没有室内照片/, "photo", "没有室内照", "室内写真なし"], [/照片?.*(年前|以前|年拍)/, "photo", "照片较旧", "写真が古い"], [/照片?.*另一间/, "photo", "照片是别间", "写真は別の部屋"], [/没有户型图|室内照很少|照片是(?!.*年)/, "photo", "照片不全", "写真が不足"], [/入住日/, "date", "入住日不定", "入居日が未定"], [/登记写.*图纸写/, "paper", "资料不一致", "資料が不一致"],
  [/押金/, "money", "押金偏重", "敷金が重い"], [/续约/, "money", "每年续约", "毎年更新"], [/收费|费用没写/, "money", "费用不清", "費用が不明"], [/收入证明/, "paper", "要收入证明", "収入証明が必要"], [/吸烟/, "smoke", "限不吸烟", "非喫煙者のみ"],
];

/** 有人先申请，卡片上沿另有牌子，这里不重复。 */
const queued = /先申请|「申込」/;

/** 影响大的排前面。没有对应图标的，用加号或叹号带上原话的前半句：截成半个词比多占点地方更难懂。 */
export function rentalMarks(row: Pick<Rental, "scoreNotes" | "twoRooms">): Mark[] {
  // 能分两间睡是本人专门在意的事，放最前面，也不再说第二遍「餐厨分开」。
  const first: Mark[] = row.twoRooms ? [{ icon: "rooms", zh: "能分两间睡", ja: "2部屋で寝られる", good: true, points: 0, text: row.twoRooms }] : [];
  const seen = new Set<string>();
  return [...first, ...[...row.scoreNotes ?? []].sort((a, b) => Math.abs(b.points) - Math.abs(a.points)).flatMap(({ text, points }) => {
    const plus = points > 0, clause = text.split(/[，。（]/)[0], short = clause.length > 12 ? clause.slice(0, 11) + "…" : clause;
    if (!plus && queued.test(text)) return [];
    const hits = (plus ? good : bad).filter(([words]) => words.test(text)).filter(([, icon]) => !(row.twoRooms && plus && icon === "rooms"));
    if (!hits.length && row.twoRooms && plus && /有门|分开|两间|互不打扰/.test(text)) return [];
    return (hits.length ? hits : [[/$/, plus ? "plus" : "alert", short, short] satisfies Rule])
      .filter(([, , zh]) => !seen.has(zh) && seen.add(zh)).map(([, icon, zh, ja]) => ({ icon, zh, ja, good: plus, points, text }));
  })];
}

/** 租不租得到的三个条件。yes 明确可以；talk 有附带条件或要商量；ask 没写，得问；date 有日期；one 浴厕一体，不好不坏。 */
export type Term = { state: "yes" | "talk" | "ask" | "date" | "one"; zh: string; ja: string };
const term = (state: Term["state"], zh: string, ja: string): Term => ({ state, zh, ja });

/** 「可」后面还跟着话的，多半是附带条件，不能画成打勾。只说明出处的不算。 */
export function foreignTerm(text: string) {
  const policy = foreignPolicy(text);
  if (policy === "unknown") return term("ask", "外籍没写", "外国籍 不明");
  if (/谈|相談/.test(text)) return term("talk", "外籍可谈", "外国籍 相談");
  return policy === "limited" || /[，（](?!图纸|页面|写明|留学生也可)/.test(text) ? term("talk", "外籍有条件", "外国籍 条件付") : term("yes", "外籍可", "外国籍可");
}

export function bathTerm(text: string) {
  if (/待核|未写|没写/.test(text)) return term("ask", "浴厕没写", "風呂は不明");
  return text.includes("分离") ? term("yes", "浴厕分开", "トイレ別") : /一体/.test(text) ? term("one", "浴厕一体", "トイレ同室") : term("ask", "浴厕没写", "風呂は不明");
}

/** 「可即住，起租待谈」不是马上能住。先看有没有要商量的，再看日期，最后才算可以。 */
export function entryTerm(text: string) {
  const main = text.normalize("NFKC").replace(/\([^)]*\)/g, "").trim();
  if (!main || /^(待核|未写明?|没写)/.test(main)) return term("ask", "入住没写", "入居は不明");
  if (/空房/.test(main)) return term("talk", "先确认空房", "空室は要確認");
  if (/起租/.test(main)) return term("talk", "起租待谈", "開始日は相談");
  if (/谈|商量|相談|未定|待/.test(main)) return term("talk", "入住待谈", "入居は相談");
  const now = /即/.test(main), day = /(\d{1,2}) ?月 ?(上旬|中旬|下旬|初|底|末|\d{1,2} ?日)/.exec(main) ?? /(\d{1,2})[-/](\d{1,2})$/.exec(main);
  if (now) return term(/写(?!可即)/.test(main) ? "talk" : "yes", "可即住", "即入居可");
  if (!day) return term("ask", "入住没写", "入居は不明");
  const name = `${+day[1]}月${/^\d+$/.test(day[2]) ? `${+day[2]}日` : day[2].replace(" ", "")}`;
  // 几处写的日子不一样时，最早那个不能当准信。
  return term(/写/.test(text) ? "talk" : "date", name, name);
}

/** 卡片上沿的牌子：已经有人抢在前面、自己申请过，或暂时不用看。普通的不挂牌。 */
export function rentalStatus({ priority, status }: Pick<Rental, "priority" | "status">) {
  const people = /已有 ?(\d*) ?人申请/.exec(priority);
  if (people) return { tone: "queued", zh: `${people[1] ? people[1] + " " : "有"}人先申请`, ja: people[1] ? `先に${people[1]}人申込` : "先に申込あり" } as const;
  if (priority === "已申请") return { tone: "mine", zh: "我已申请", ja: "申込済み" } as const;
  if (priority === "待看") return;
  return { tone: status === "hold" ? "hold" : "plain", zh: priority, ja: ({ 暂缓: "保留", 暂无法内见: "内見不可" } as Record<string, string>)[priority] ?? priority } as const;
}

/** 「甲站5分／乙站12分」拆成一块块站牌。 */
export const rentalStations = (station: string) => station.split("／").map(part => {
  const found = /^(.+?) ?(\d[\d–-]*) ?分$/.exec(part.trim());
  return { name: found?.[1] ?? part.trim(), minutes: found?.[2] };
});

/** 一个空间多少帖、铺不铺床。没写大小的不留 size，画成虚线。 */
export type RoomShape = { kind: "room" | "kitchen" | "loft"; size?: number; bed: boolean };
function shapes(text: string): RoomShape[] {
  return [...text.matchAll(/(洋室?|客餐厨|餐厨|餐厅|厨房|厨|阁楼|[DK])? ?(\d+(?:\.\d+)?|\?)/g)].map(([, word = "洋", size]) => ({
    kind: word === "阁楼" ? "loft" : word.startsWith("洋") ? "room" : "kitchen", bed: false, ...(size !== "?" && { size: Number(size) }),
  }));
}
export function rentalRooms(row: Pick<Rental, "layout" | "twoRooms">): RoomShape[] {
  // 「餐厨（图上没标大小…）」留一个问号占位。逗号后面说的是门和厨房，不是能睡的地方。
  const pair = row.twoRooms ? shapes(row.twoRooms.replace(/（[^）]*）/g, "?").split("，")[0]).slice(0, 2) : [];
  const written = shapes(row.layout.replace(/^\d?[SLDKR]+ ?/, "")), lofts = written.filter(room => room.kind === "loft");
  if (/阁楼/.test(row.layout) && !lofts.length) lofts.push({ kind: "loft", bed: false });
  let rooms = written.filter(room => room.kind !== "loft");
  if (rooms.length < Math.max(1, pair.length)) rooms = pair.length ? pair : [{ kind: "room", bed: false }];
  // 能分开睡的两间各铺一床，其余只铺一床。
  for (const want of pair.length ? pair : [rooms[0]]) {
    const free = rooms.filter(room => !room.bed), room = free.find(r => r.kind === want.kind && r.size === want.size) ?? free[0];
    if (room) room.bed = true;
  }
  return [...rooms.filter(room => room.kind === "room"), ...rooms.filter(room => room.kind === "kitchen"), ...lofts];
}
