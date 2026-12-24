import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { mergeListings } from "../scripts/housing-add.mjs";
import { priceRental, readRentals } from "../lib/housing.ts";
import { rentalBrief } from "../lib/housing-brief.ts";
import { fieldLabel, sections } from "../app/housing-fields.ts";
import { loadAppModule } from "./helpers/render-tsx.mjs";

const on = "2025-02-03";
const defaults = { budget: 80000, internet: 3000, brokerPercent: 100, guaranteePercent: 50, insurance: 12000, renewal: 10000 };
const empty = "\x60\x60\x60json\n" + JSON.stringify({ asOf: on, workLabel: "甲", friendLabel: "乙", workAt: "测试站", moveIn: "", moveOut: "", defaults, listings: [] }) + "\n\x60\x60\x60";
const detail = "卧室带窗，".repeat(30) + "尺寸仍要复测。";
const survey = { on, good: [{ text: detail, href: "https://example.org/full" }, { text: "大衣柜" }, { text: "有门禁" }],
  bad: [{ text: "雨天要听屋顶的声音", href: "https://example.org/rain" }, { text: "窗户方向待确认" }] };
const listing = { name: "示例公寓", address: "示例町", url: "https://example.org/test", year: 2000, floor: 3,
  layout: "1K", station: "示例站", walk: 4, area: 28, rent: 75000, work: 20, friend: 15, office: 30, survey,
  verify: "量洗衣机位。试开窗户。", merit: "有大型收纳柜", roomNotes: "示例房间细节", feeNotes: "示例收费说明", travelNotes: "示例路线说明",
  guestSleep: "待实测", guestMat: "待实测", guestNote: "量门后净宽", evidence: [{ label: "补充图纸", href: "https://example.org/extra" }],
  review: { on, frontage: "unknown", traffic: "heavy", alert: "核实主窗方向",
    sources: [{ label: "甲中介", text: "楼栋位置已核对", href: "https://example.org/source", queue: "clear" }] } };
const catalog = readRentals(mergeListings(empty, [listing], on).markdown);
const row = priceRental(catalog.listings[0], defaults);

test("结论保留窗向的不确定性，临时分睡要有依据，首屏只选完整短评", () => {
  const before = structuredClone(row);
  const brief = rentalBrief(row);
  assert.match(brief.headline, /是否正对干道/);
  assert.doesNotMatch(brief.headline, /可以临时分开睡|一定很吵/);
  assert.deepEqual(brief.good, ["大衣柜", "有门禁"]);
  assert.equal(brief.warning, listing.review.alert);
  assert.equal(brief.checklist, listing.verify);
  assert.match(rentalBrief({ ...row, guestSleep: "可分睡", guestMat: "能铺下" }).headline, /可以临时分开睡/);
  assert.deepEqual(row, before);
});

test("按短评的重要性取舍、去重，旧申请信息和超长核对记录不挤占首屏", () => {
  const verify = "查空位。" + "看门廊。".repeat(40);
  const brief = rentalBrief({ ...row, review: undefined, verify,
    scoreNotes: [{ text: "门口有树", points: 1 }, { text: "现在还没人申请", points: 7 },
      { text: "顶楼角房", points: 5 }, { text: "顶层，楼上没人", points: 4 }, { text: "车站很近", points: 3 },
      { text: "窗外可能有车声", points: -4 }, { text: "窗外可能有车声。", points: -3 }] });
  assert.deepEqual(brief.good, ["顶楼角房", "车站很近"]);
  assert.deepEqual(brief.bad, ["窗外可能有车声", "雨天要听屋顶的声音"]);
  assert.equal(brief.warning, "查空位。");
  assert.equal(brief.checklist, verify);
  const plain = rentalBrief({ ...row, review: undefined, verify: "", survey: { on, bad: [], good: [] } });
  assert.deepEqual([plain.good, plain.bad, plain.warning], [[], [], ""]);
});

test("已出租、被拒和别人已申请时以最新记录为准，历史房源不再提示申请", () => {
  for (const status of ["rented", "taken", "foreign", "rejected"]) {
    const brief = rentalBrief({ ...row, application: { status } });
    assert.equal(brief.closed, true);
    assert.doesNotMatch(brief.headline, /干道|拿钥匙|步行/);
  }
  assert.equal(rentalBrief({ ...row, application: { status: "applied" } }).closed, false);
  assert.equal(rentalBrief({ ...row, application: { archived: true } }).headline, "已排除房源");
});

async function renderer(locale = "zh-CN") {
  const { RentalComparison } = await loadAppModule("app/housing-dialog.tsx", { stubs: { "./ui-locale": { useUiLocale: () => ({ locale }) } } });
  return rows => renderToStaticMarkup(createElement(RentalComparison, { rows, catalog, quotes: { [row.url]: 1200 },
    onQuote() {}, onClose() {}, tools: "漫游入口", label: key => fieldLabel(key, locale), cover: () => "相册和申请入口" }));
}

test("单套先看结论、正反两栏和核对清单，原文与出处、报价、路线及各项明细仍可查", async () => {
  const render = await renderer();
  const html = render([row]);
  assert.doesNotMatch(html, /rent-compare-scroll|<details[^>]* open=/);
  assert.match(html, /深查结论[^]*<h3>[^]*优点[^]*缺点与风险[^]*先确认[^]*核对清单[^]*调查原文[^]*评分明细/);
  assert.match(html, /<li>量洗衣机位。<\/li><li>试开窗户。<\/li>/);
  assert.match(html, /最近更新[^]*02\/03 · 深查/);
  const above = html.split('class="rent-report-more"')[0];
  assert.ok(!above.includes(detail));
  for (const item of [...survey.good, ...survey.bad, ...listing.evidence, ...listing.review.sources]) {
    if (item.href) assert.ok(html.includes(item.href));
    if (item.text) assert.ok(html.includes(item.text));
  }
  for (const name of ["搜索调查原文", "附加费", "漫游入口", "相册和申请入口", "rent-quote", 'value="1200"', "rent-route", "rent-score-parts", listing.guestNote]) {
    assert.ok(html.includes(name), name);
  }
  for (const key of [...sections.living, ...sections.commute, ...sections.cost, ...sections.apply]) {
    if (key !== "verify" && row[key] !== undefined && row[key] !== "") assert.ok(html.includes(fieldLabel(key, "zh-CN")), key);
  }
  const ja = (await renderer("ja"))([row]);
  assert.match(ja, /調査結果[^]*良い点[^]*注意点[^]*確認リスト[^]*調査記録/);
});

test("未调查房源和多套比较保留原表格，比较中仍显示调查出处与网费输入", async () => {
  const render = await renderer();
  const plain = { ...row, url: "https://example.org/other", survey: undefined };
  assert.doesNotMatch(render([plain]), /深查结论|调查原文/);
  const comparison = render([row, plain]);
  assert.match(comparison, /并排对比[^]*只看差异[^]*rent-compare-scroll[^]*深入调查/);
  assert.ok(comparison.includes(detail));
  assert.equal(comparison.match(/class="rent-quote"/g).length, 2);
});
