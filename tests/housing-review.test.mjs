import test from "node:test";
import assert from "node:assert/strict";
import { defaultFilters, filterRentals, priceRental, readRentals } from "../lib/housing.ts";
import { reviewWarning, roadSummary, twoLargeZones } from "../lib/housing-review.ts";
import { mergeListings } from "../scripts/housing-add.mjs";

const on = "2025-08-31";
const defaults = { budget: 90000, internet: 4000, brokerPercent: 100, guaranteePercent: 50, insurance: 12000, renewal: 10000 };
const empty = "```json\n" + JSON.stringify({ defaults, asOf:on, workLabel:"甲", friendLabel:"乙", moveIn:"", moveOut:"", listings:[] }) + "\n```";
const first = { name:"样本 201", address:"测试町", station:"测试站", walk:17, work:23, friend:15, area:28, rent:75000,
  url:"https://example.org/201", year:1990, floor:2, foreign:"外籍可" };
const page = { label:"原页", text:"空室", queue:"clear", foreign:"listed" };
const review = { on, frontage:"side", sources:[page] };
const visible = change => mergeListings(empty,[{ ...first,...change }],on).visible;
test("本户一份有效拒绝或任意一份先申请，均不进入列表和收藏", () => {
  for (const negative of [{queue:"taken"}, {foreign:"refused"}]) {
    const other = {label:"管理图",text:"另有条件", ...negative};
    for (const sources of [[page,other],[other,page]]) assert.equal(visible({review:{...review,sources}}).length, 0);
  }
  for (const priority of ["已申请","已有 1 人申请","已有人申请","申込あり","申込み有"]) {
    assert.equal(visible({priority,review}).length,0,priority);
  }
  assert.equal(visible({checked:on+" WEB申込１件"}).length,0);
  for (const checked of ["申请数不明","还没人申请","先申请可","申込なし","WEB申込0件"]) assert.equal(visible({checked}).length,1);
});
test("低楼层、建年边界和主窗位置按本户区分", () => {
  for (const floor of [1,"一楼","１階","1F/3F","1或3楼"]) assert.equal(visible({floor}).length,0);
  for (const floor of [11,"11階","2/11"]) assert.equal(visible({floor}).length,1);
  assert.equal(visible({year:1980}).length,0);
  assert.equal(visible({year:1981,review})[0].status,"hold");
  assert.equal(visible({year:1981,review:{...review,seismic:"new"}})[0].status,"candidate");
  assert.equal(visible({review:{...review,seismic:"old"}}).length,0);
  assert.equal(visible({review:{...review,frontage:"direct"}}).length,1);
  assert.equal(visible({road:"主窗正对主干道"}).length,0);
  assert.equal(visible({road:"小路，不直接临街",roomNotes:"一楼是烤肉店"}).length,1);
});
test("未公开申请数不作零件，公开页可谈不能筛成明确接受", () => {
  const [r] = visible({review:{...review,sources:[{...page,queue:"unknown",foreign:"consult"}]}});
  assert.equal(r.status,"hold");
  assert.match(reviewWarning(r),/待确认/);
  assert.equal(filterRentals([priceRental(r,defaults)],{...defaultFilters,foreign:true},defaults.budget,[]).length,0);
  for (const invalid of [{on:"2025-02-30"},{frontage:"yes"},{traffic:"quiet?"},{sources:[]},{sources:[{...page,queue:"yes"}]},
    {sources:[{...page,href:"javascript:alert(1)"}]}]) assert.throws(()=>visible({review:{...review,...invalid}}));
});
test("旧的单灶和烤肉店标签不扣分，更新保留已有编号和证据", () => {
  const note = mergeListings(empty,[{...first,review}],on).markdown;
  const scoreNotes = ["一口灶","楼下是烤肉店"].map(text => ({text,points:-3}));
  const updated = mergeListings(note,[{url:first.url,scoreNotes,walk:22,roomNotes:"楼下是烤肉店"}],on);
  const row = readRentals(updated.markdown).listings[0];
  assert.deepEqual([row.rank,row.review],[1,review]);
  assert.equal(priceRental(row,defaults).score,priceRental(visible({})[0],defaults).score);
});
test("两个有门的大空间优先，面积和户型名称不替代净尺寸", () => {
  assert.ok(twoLargeZones("洋室 ６.５ 帖和 DK ６ 帖有移门"));
  for (const plan of ["DK 6 帖和洋室 4.6 帖有门", "卧室6帖，餐厨6帖没有门", "1DK 26㎡", "洋室 6 帖有门"]) {
    assert.equal(twoLargeZones(plan), false, plan);
  }
});

test("临街与车流分开判断，附近有主路不等于窗前有车流", () => {
  for (const frontage of ["direct","side","unknown"]) {
    for (const traffic of ["heavy","local","unknown"]) {
      const rows = visible({review:{...review,frontage,traffic}});
      assert.equal(rows.length, frontage === "direct" && traffic === "heavy" ? 0 : 1);
    }
  }
  const direct = {...review,frontage:"direct"};
  assert.match(reviewWarning(visible({review:direct})[0]),/车流/);
  assert.match(roadSummary(visible({review:{...direct,traffic:"local"}})[0]),/直接临街.*普通街道/);
  for (const road of ["正对住宅小路，离环七约 100 米","窗和阳台正对两车道的示例通り","直接临街","临近环七","背街，正门临主干道"]) {
    assert.equal(visible({road}).length,1,road);
  }
  for (const road of ["阳台正对环七","临甲州街道","直接临街，车流量很大"]) assert.equal(visible({road}).length,0,road);
  const local = {...direct,traffic:"local"};
  for (const change of [{floor:1},{year:1975},{priority:"已有 1 人申请"},{foreign:"外国籍不可"}]) {
    assert.equal(visible({...change,review:local}).length,0);
  }
});
