import type { Rental } from "./housing.ts";
import { applicationLabel, isClosed, type ApplicationStatus } from "./housing-application.ts";
import { reviewWarning } from "./housing-review.ts";

const clean = (text: string) => text.trim().replace(/。$/, "");
const availability = /(?:无人|没人|已有|还没有人|有人先)申请|申込|申请\s*0\s*件|空室|空着/;

/** 首屏只取完整短评。原调查可能早于中介反馈，不把当时的申请人数和受理条件当作现状。 */
function highlights(row: Rental, side: "good" | "bad", ja: boolean) {
  const plus = side === "good";
  const notes = (row.scoreNotes ?? []).filter(n => (n.points > 0) === plus)
    .sort((a, b) => Math.abs(b.points) - Math.abs(a.points));
  const result: string[] = [];
  for (const item of [...notes, ...(row.survey?.[side] ?? [])]) {
    const text = clean(item.text);
    // 没写短评时也可取一条稍长的调查原文，不能把句末的限制条件截掉。
    if (!text || text.length > (result.length ? 36 : 48) || availability.test(text)) continue;
    if (plus && /外籍|外国人|外国籍/.test(text)) continue;
    const top = /顶层|顶楼|楼上没有?人/;
    if (result.some(t => t.includes(text) || text.includes(t) || t.slice(0, 4) === text.slice(0, 4)
      || top.test(t) && top.test(text))) continue;
    result.push(text);
    if (result.length === 2) break;
  }
  if (result.length < 2 && !plus && row.guestSleep === "不适合" && !result.some(t => /分睡|地垫/.test(t))) {
    result.push(ja ? "別室での宿泊には不向き" : "卧室外不适合临时打地铺");
  }
  return result;
}

// 申请结果明确时，不再让旧调查里的「可以申请」盖过当前结论。
const outcomes: Partial<Record<ApplicationStatus, [string, string]>> = {
  taken: ["已有其他人申请，先看别的房源", "先に申込みがあるため、他の候補を優先"],
  rented: ["这套已出租，可以跳过", "成約済みのため候補外"],
  rejected: ["这次申请被拒，先看其他候选", "申込みが断られたため、他の候補を優先"],
  foreign: ["因外籍被拒，先看其他候选", "外国籍を理由に断られたため、他の候補を優先"],
};

// 只根据本户已有的疑点提示核实动作。窗向未知时，不能直接认定房间临街或吵。
function takeaway(row: Rental, warning: string, good: string[], bad: string[], ja: boolean) {
  const status = row.application?.status;
  if (status && outcomes[status]) return outcomes[status][ja ? 1 : 0];
  if (row.application?.archived || row.status === "excluded") return applicationLabel("archived", ja);
  const separate = row.guestSleep === "可分睡";
  const near = row.walk > 0 && row.walk <= 5;
  const benefit = separate ? (ja ? "別室にマットを敷ける" : "可以临时分开睡")
    : near ? (ja ? `駅まで徒歩${row.walk}分` : `步行 ${row.walk} 分钟到站`)
    : row.included ? (ja ? "ネット月額は0円" : "每月网费为 0 日元") : undefined;
  if (status === "applied" || status === "approved") return [applicationLabel(status, ja), benefit].filter(Boolean).join(" · ");
  const pair = (action: string) => [benefit, action].filter(Boolean).join(ja ? "。" : "，");
  const risk = bad[0] ?? "";
  if (row.review?.traffic === "heavy" && row.review.frontage === "unknown") {
    return pair(ja ? "まず窓が幹線道路に面するか確認" : "先看主窗是否正对干道");
  }
  if (/轨道|铁轨|车声|车流|铁路|路口.*有车/.test(warning + risk)) return pair(ja ? "窓を閉めて騒音を確認" : "看房时记得关窗听车声");
  if (/室内照|照片.*(?:别间|另一间|旧|反)|本户实拍/.test(warning + risk)) return pair(ja ? "この部屋の最新写真で判断" : "先看本户实拍再决定");
  if (/自行车位|停自行车/.test(warning) && row.friend.mode === "骑车") {
    return ja ? "友人宅への所要時間は駐輪場の確保次第" : "去朋友家要靠骑车，先问车位有没有空";
  }
  if (/交房|交钥匙|拿到钥匙|才能看房|月底才空/.test(warning + risk)) return pair(ja ? "鍵の受取日を確認" : "先问准哪天能拿钥匙");
  if (/限单身|单人入住|留宿/.test(risk)) return ja ? "親族の宿泊が可能か契約前に確認" : "亲友偶尔来住，签约前得先问清留宿限制";
  if (/保证费/.test(warning)) return ja ? "初期と月々の保証料を含めて比較" : "比较租金时，别漏算保证费";
  if (/外籍.*(?:未明|未写|待核|受理|能不能租)|先问外籍/.test(warning)) return ja ? "内見の前に外国籍で申し込めるか確認" : "约看房前，先确认房东是否接受外籍申请";
  if (row.guestSleep === "有希望") return ja ? "別室で寝られるか、間仕切りと広さを確認" : "有机会分开睡，重点看隔断和铺垫空间";
  const merit = clean(row.merit);
  if (merit && merit.length <= 30 && !availability.test(merit)) return merit;
  const watch = bad.find(t => t.length <= 24);
  if (watch) return pair(watch);
  return benefit || good.find(t => t.length <= 24) || (ja ? "判断材料が少ないため、調査記録を確認" : "简要信息不足，建议先看调查原文");
}

export function rentalBrief(row: Rental, ja = false) {
  const good = highlights(row, "good", ja), bad = highlights(row, "bad", ja);
  const alert = reviewWarning(row, ja);
  const full = alert || row.verify;
  const warning = full.length <= 60 ? full : full.match(/^.{1,58}?[。！？；]/)?.[0] || (ja ? "確認リストを見る" : "展开查看需要核实的事项");
  const checklist = [alert && alert !== warning ? alert : "", row.verify].filter(text => text && text !== warning).join("\n");
  const closed = row.application?.archived || row.status === "excluded" || isClosed(row.application?.status);
  return { headline: takeaway(row, full, good, bad, ja), good, bad, warning, checklist, closed };
}
