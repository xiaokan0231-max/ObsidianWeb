import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { applicationCodec, rentalApplication } from "../lib/housing-application.ts";
import { defaultFilters, filterRentals, priceRental, readRentals, recommendedOrder } from "../lib/housing.ts";
import { mergeListings } from "../scripts/housing-add.mjs";
import { loadAppModule } from "./helpers/render-tsx.mjs";

const defaults = { budget:90000, internet:4000, brokerPercent:100, guaranteePercent:50, insurance:12000, renewal:10000 };
const empty = "```json\n" + JSON.stringify({ defaults, workLabel:"甲", friendLabel:"乙", moveIn:"", moveOut:"", listings:[] }) + "\n```";
const entries = [{}, {}, {}, {priority:"已申请"}, {priority:"已有 1 人申请"}, {foreign:"外国籍不可"}, {status:"excluded"}]
  .map((patch, i) => ({name:"样本公寓 " + (i+1), url:"https://example.org/unit/" + (i+1), address:"示例町", station:"测试站",
    walk:5, work:15, friend:17, area:28, rent:74000, year:2000, floor:2, foreign:"外国籍可", ...patch}));
const { markdown } = mergeListings(empty, entries, "2025-01-01");
const catalog = readRentals(markdown, { includeArchive:true });
const [a,b,c,d,e,f,g] = entries.map(r => r.url);
const event = (status, note = "") => ({status, note, at:"2025-01-01T17:10:00.000Z"});
const applications = {
  [a]: [event("asked","周四回电"),event("foreign")], [b]: [event("asked")], [g]: [event("applied"),event("rented")],
};
const rows = [...catalog.listings, ...catalog.archive].map(row => ({
  ...priceRental(row, defaults), application:rentalApplication(row, applications, catalog.archive.includes(row)),
}));
const find = (application, filters = {}) => filterRentals(rows, {...defaultFilters,application,...filters}, defaults.budget,[a,d,e,f])
  .map(r => r.url);

test("主动查状态才能看到候选外的申请，资料写外籍不可不等于本人被拒", () => {
  assert.deepEqual(find([]), [a,b,c]);
  assert.deepEqual(find([], { group:"favorite" }), [a]);
  assert.deepEqual(find(["none"]), [c]);
  assert.deepEqual(find(["tracked"]), [a,b,d,g]);
  assert.deepEqual(find(["submitted"]), [a,d,g]);
  assert.deepEqual(find(["applied"]), [d]);
  assert.deepEqual(find(["taken"]), [e]);
  assert.deepEqual(find(["rejected"]), [a]);
  assert.deepEqual(find(["foreign"]), [a]);
  assert.deepEqual(find(["archived"]), [d,e,f,g]);
  assert.deepEqual(find(["asked","applied","taken"], {group:"favorite"}), [d,e]);
  assert.deepEqual(find(["tracked"], {foreign:true}), [b,d,g]);
  assert.deepEqual(find(["foreign","rented"], {query:"周四回电"}), [a]);
  assert.deepEqual(find([], {query:"我申请过 已出租"}), [g]);
  assert.deepEqual(find([], {query:"已申请"}), [d]);
  assert.deepEqual(find([], {query:"已被申请 测试站"}), [e]);
  assert.deepEqual(find([], {query:"被拒"}), [a]);
  assert.deepEqual(find([], {query:"外国籍不可"}), []);
  assert.deepEqual(find([], {query:"申込済み"}), [d]);
  assert.equal(rows[0].score, rows[2].score);
  assert.ok(recommendedOrder([a])(rows[0],rows[2]) > 0);
  assert.equal(applicationCodec.serialize(["rented","asked","asked"]), "asked.rented");
  assert.equal(applicationCodec.parse("asked.fake"), null);
});

test("申请筛选直达卡片和表格，跟进记录使用日本时间，原有资料和已选状态可区分", async () => {
  const location = {search:"?rentApplication=foreign.taken"};
  let layout;
  const opts = {globals:{ window:{location}, localStorage:{getItem:()=>JSON.stringify({layout})} },
    stubs:{"./use-housing-favorites":{useHousingFavorites:()=>({urls:[a,d,e],applications})},
      "./note-detail-resource":{}, "./read-model-resource":{}, "./housing-space":{}}};
  const { RentalBoard } = await loadAppModule("app/housing-view.tsx", opts);
  for (layout of ["cards","table"]) {
    const page = renderToStaticMarkup(createElement(RentalBoard,{catalog}));
    assert.match(page, /申请状态 · 样本公寓 1 · 因外籍被拒/);
    assert.match(page, /申请状态 · 样本公寓 5 · 已被申请/);
    assert.doesNotMatch(page, /样本公寓 [23467]/);
  }
  const { ApplicationEditor } = await loadAppModule("app/housing-application.tsx");
  const view = renderToStaticMarkup(createElement(ApplicationEditor, {row:rows[0], saving:false}));
  assert.match(view, /2025\/01\/02 02:10/);
  assert.match(view, /撤销上次标记/);
  assert.match(view, /周四回电/);
});
