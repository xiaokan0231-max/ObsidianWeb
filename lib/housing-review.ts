import type { Listing } from "./housing.ts";

/** 只记录同一户本轮仍有效的条件。过期、未定位到房间的网页仅作文字线索。 */
export type RentalReview = {
  on: string;
  frontage: "direct" | "side" | "unknown";
  /** 窗向与车流分别取证。普通街道不代表没有夜间人声。 */
  traffic?: "heavy" | "local" | "unknown";
  seismic?: "old" | "new" | "unknown";
  alert?: string;
  sources: {
    label: string; text: string; href?: string;
    queue?: "taken" | "clear" | "unknown";
    foreign?: "refused" | "listed" | "consult" | "conditional" | "unknown";
  }[];
};

export function validReview(r: RentalReview, day: (s: string) => boolean, link: (s: string) => boolean) {
  const written = (s: string) => typeof s === "string" && !!s.trim();
  return r && written(r.on) && day(r.on) && ["direct", "side", "unknown"].includes(r.frontage)
    && (r.traffic === undefined || ["heavy", "local", "unknown"].includes(r.traffic))
    && (r.seismic === undefined || ["old", "new", "unknown"].includes(r.seismic))
    && (r.alert === undefined || written(r.alert)) && Array.isArray(r.sources) && r.sources.length > 0
    && r.sources.every(s => s && written(s.label) && written(s.text)
      && (s.href === undefined || (written(s.href) && link(s.href)))
      && (s.queue === undefined || ["taken", "clear", "unknown"].includes(s.queue))
      && (s.foreign === undefined || ["refused", "listed", "consult", "conditional", "unknown"].includes(s.foreign)));
}

export function queued(row: Listing) {
  // 同房不同登记的 0 不能抹掉另一家已有的申请。「可先申请」和「申请数不明」都不代表有人排队。
  const sources = row.review?.sources ?? [];
  if (sources.some(s => s.queue === "taken")) return true;
  const priority = (row.priority ?? "").normalize("NFKC").replace(/\s/g, "");
  if (/^(?:已申请|已有申请|已有(?:[1-9]\d*|一|多)?人?(?:先)?申请|有人先申请|申込(?:み)?(?:あり|有)|WEB申込[1-9]\d*件|「申込」)/.test(priority)) return true;
  if (sources.some(s => s.queue === "clear")) return false;
  const status = (row.checked ?? "").normalize("NFKC").replace(/\s/g, "");
  return /(?:^|[,，。、;； ·]|\d{4}-\d{2}-\d{2})(?:已有申请|已有(?:[1-9]\d*|一|多)?人?申请|有人先申请|申込(?:み)?(?:あり|有)|WEB申込[1-9]\d*件)(?![？?])/.test(status);
}

/** 旧记录只采信明确写出的繁忙干道暴露。路名带「通り」、路口或两车道都不能证明车流大。 */
function facesBusyRoad(row: Listing) {
  const r = row.review;
  if (r?.traffic !== undefined) return r.frontage === "direct" && r.traffic === "heavy";
  if (r?.frontage === "side") return false;
  const road = (row.road ?? "").normalize("NFKC").replace(/\s/g, "");
  if (/未确认|待核|是否|不直接|不临|不正对|背街|背路|隔着|车流(?:量)?(?:小|不大|少)|[?？]/.test(road)) return false;
  const busy = /主干道|主幹道|环七|環七|環状七号|甲州街道|靖国通|首都高|车流(?:量)?(?:很大|大|密集|繁忙)|交通量が多/;
  const direct = /^(?:(?:窗户?|主窗|卧室|阳台|窗和阳台)?(?:正对|直面|紧贴|直接临|紧邻|临(?!近))|在(?:环七|環七|甲州街道)边上)/;
  if ((r?.frontage === "direct" || /^(完全|直接)临街/.test(road)) && /车流(?:量)?(?:很大|大|密集|繁忙)/.test(road)) return true;
  return road.split(/[,。;]/).some(part => direct.test(part) && busy.test(part));
}

export function roadSummary(row: Listing, ja = false) {
  const r = row.review;
  if (!r) return "—";
  const direction = ja ? { direct: "道路に面する", side: "道路から奥・裏側", unknown: "窓の向き未確認" }
    : { direct: "直接临街", side: "侧面、背街或有遮挡", unknown: "窗向待核" };
  const flow = ja ? { heavy: "交通量の多い幹線", local: "生活道路・商店街", unknown: "交通量未確認" }
    : { heavy: "繁忙干道", local: "普通街道或小路", unknown: "车流待核" };
  return direction[r.frontage] + " · " + flow[r.traffic ?? "unknown"];
}

export function screeningReason(row: Listing) {
  const review = row.review;
  if (review?.sources.some(s => s.foreign === "refused")) return "外籍不受理";
  if (queued(row)) return "已有申请";
  const floor = String(row.floor).normalize("NFKC").replace(/\s/g, "");
  if (/^(?:0?1|一)(?:[Ff楼階层])?(?:$|[/／(・、]|[-~〜至或])/.test(floor)) return "一楼";
  // 竣工年只能排除明显早于制度切换的房子，不能据此声称已经验证了新耐震。
  if (review?.seismic === "old" || (row.year > 0 && row.year < 1981)) return "旧耐震";
  if (facesBusyRoad(row)) return "直接临繁忙干道";
}

/** 没有申请数时留在暂缓区，避免把「募集中」读成无人排队。 */
export function reviewStatus(row: Listing): Listing {
  const r = row.review;
  if (row.status !== "candidate") return row;
  const uncertain = (row.year === 1981 || (r && !row.year)) && r?.seismic !== "new";
  if (!uncertain && (!r || r.sources.some(s => s.queue === "clear"))) return row;
  return { ...row, status: "hold", priority: uncertain ? "耐震待确认" : "排位待确认" };
}

/** 同一条兼有实际隐患时保留，如漏气、油烟倒灌。单纯灶口数或店铺业态不扣分。 */
export function preferenceNotes(notes: Listing["scoreNotes"]) {
  return notes?.filter(({ text, points }) => points >= 0 ||
    !/^(?:灶只有一口|(?:只有)?(?:一口灶|单灶|单口灶|1口灶)|(?:楼下|一楼)(?:是|有)烤肉店)[。.]?$/.test(text.trim()));
}

/** 同样写 1DK，确认有门且两处均能独立摆家具的户型优先。 */
export function twoLargeZones(rooms = "") {
  const sizes = rooms.normalize("NFKC").match(/(?:^|[^\d.])(?:[6-9]|1\d)(?:\.\d+)?\s*[帖畳]/g);
  return (sizes?.length ?? 0) >= 2 && /有门|移门|拉门|隔门/.test(rooms) && !/没有门|无门|仅有帘|移门已拆/.test(rooms);
}

export function reviewWarning(row: Listing, ja = false) {
  const r = row.review;
  if (r?.alert) return r.alert;
  if (row.year === 1981 && r?.seismic !== "new") return ja ? "建築確認日を要確認" : "1981 年建成，待核建筑确认日";
  if (!r) return;
  if (!r.sources.some(x => x.queue === "clear")) return ja ? "申込状況は未確認" : "申请排位待确认";
  if (r.frontage === "direct" && r.traffic !== "local") return ja ? "交通量と夜間の騒音を確認" : "临街，核高峰和夜间车流";
  if (r.frontage === "unknown") return ja ? "窓の向きは要確認" : "主窗是否临街待确认";
}
