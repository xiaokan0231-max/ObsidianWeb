import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { compareRentals, priceRental, readRentals } from "../lib/housing.ts";
import { latestUpdate } from "../lib/housing-updates.ts";
import { updateLabel } from "../app/housing-fields.ts";
import { mergeListings } from "../scripts/housing-add.mjs";
import { loadAppModule } from "./helpers/render-tsx.mjs";

const defaults = { budget: 80000, internet: 3000, brokerPercent: 100, guaranteePercent: 50, insurance: 14000, renewal: 10000 };
const empty = "```json\n" + JSON.stringify({ defaults, asOf: "2025-01-01", workLabel: "甲", friendLabel: "乙",
  moveIn: "", moveOut: "", listings: [] }) + "\n```";
const flat = { name: "测试公寓", address: "测试街", station: "测试站", walk: 6, floor: 2, area: 24, rent: 75000,
  work: 24, friend: 15, url: "https://example.org/1" };
const survey = { on: "2025-01-03", good: [{ text: "有门" }], bad: [] };
const first = mergeListings(empty, [flat], "2025-01-01");
const order = (rows, key = "updated", descending = true) => [...rows]
  .sort((a, b) => compareRentals(a, b, { key, descending })).map(r => r.rank);

test("最近更新兼容旧核对、深查和漫游日期，同日先看漫游和深查，缺失始终排末尾", () => {
  const { updated, updateKind, found, ...old } = first.visible[0];
  assert.deepEqual([updated, updateKind, found], ["2025-01-01", "found", "2025-01-01"]);
  const rows = [
    { checked: "待核 2025-09-01 入住" }, { found: "2025-01-03" }, { found, survey }, { found, space: "2025-01-03" },
    { checked: "2025-01-04 09:15 JST 复查" }, { review: { on: "2025-01-03" } },
    { found, checked: "2025-02-30 核对" },
  ].map((fields, i) => priceRental({ ...old, ...fields, rank: i + 1 }, defaults));
  assert.deepEqual(order(rows), [5, 4, 3, 2, 6, 7, 1]);
  assert.deepEqual(order(rows, "updated", false), [7, 4, 3, 2, 6, 5, 1]);
  assert.equal(order(rows, "found")[0], 2);
  assert.equal(updateLabel(rows[3], "zh-CN").text, "01/03 3D");
  assert.equal(updateLabel(rows[4], "ja").full, "2025/01/04 09:15 · 確認");
  assert.equal(latestUpdate(rows[0]), undefined);
  for (const value of ["2025-02-30", 3, "not-a-date"]) {
    assert.throws(() => readRentals(first.markdown.replace('"updated":"2025-01-01"', '"updated":' + JSON.stringify(value))));
  }
});

test("同日有时刻的变动按实际先后排，跨日本午夜，撤销申请记录即恢复", () => {
  const a = priceRental({ ...first.visible[0], updated: "2025-01-02T14:59:59.000Z", updateKind: "space" }, defaults);
  const b = priceRental({ ...first.visible[0], rank: 2, survey }, defaults);
  const c = priceRental({ ...first.visible[0], rank: 3, updated: "2025-01-02T15:02:00.001Z", updateKind: "photos" }, defaults);
  assert.deepEqual(order([a, b, c]), [3, 2, 1]);
  a.application = { history: [{ at: "2025-01-02T15:02:00.002Z" }] };
  assert.deepEqual(order([a, b, c]), [1, 3, 2]);
  assert.equal(updateLabel(a, "zh-CN").full, "2025/01/03 00:02 · 申请记录");
  a.application.history.pop();
  assert.deepEqual(order([a, b, c]), [3, 2, 1]);
});

test("合并只给实际变化的房源记时，同日改调查和补图都算，重跑不刷新", () => {
  const { url } = flat;
  const save = (base, patch, clock) => mergeListings(base.markdown, [{ url, ...patch }], new Date("2025-01-03T" + clock + "Z"));
  const a = save(first, { survey }, "03:00");
  const b = save(a, { survey: { ...survey, bad: [{ text: "噪声" }] } }, "04:00");
  assert.equal(b.visible[0].updateKind, "survey");
  assert.equal(b.visible[0].updated, "2025-01-03T04:00:00.000Z");
  const same = save(b, { survey: { bad: b.visible[0].survey.bad, on: survey.on, good: survey.good } }, "04:20");
  assert.deepEqual(same.visible, b.visible);
  const addPhotos = [{ file: "a".repeat(24) + ".jpg", kind: "room", source: url }];
  const c = save(b, { addPhotos }, "05:00");
  assert.equal(c.visible[0].updateKind, "photos");
  assert.deepEqual(save(c, { addPhotos }, "05:10").visible, c.visible);
  const d = save(c, { rent: 73000 }, "06:00");
  assert.deepEqual([d.visible[0].updateKind, d.visible[0].found], ["info", "2025-01-01"]);
});

test("最近更新的链接刷新后卡片和表格顺序一致，切回最新找到仍按首次收录", async () => {
  const { markdown } = mergeListings(first.markdown, [{ ...flat, name: "测试新屋", url: flat.url + "2" }], "2025-01-02");
  const catalog = readRentals(mergeListings(markdown, [{ url: flat.url, survey }], new Date("2025-01-03T05:30Z")).markdown);
  const location = { search: "?rentSort=updated" };
  let layout = "cards";
  const { RentalBoard } = await loadAppModule("app/housing-view.tsx", {
    globals: { window: { location }, localStorage: { getItem: () => JSON.stringify({ layout, selected: [] }) } },
    stubs: { "./note-detail-resource": {}, "./read-model-resource": {}, "./housing-space": {} },
  });
  const render = () => renderToStaticMarkup(createElement(RentalBoard, { catalog }));
  const cards = render();
  assert.match(cards, /最近更新/);
  assert.match(cards, /data-rank="1"[^]*01\/03 14:30 深查[^]*data-rank="2"/);
  layout = "table";
  assert.match(render(), /data-field="updated"[^>]*aria-sort="descending"[^]*测试公寓[^]*测试新屋/);
  location.search = "?rentSort=updated.reverse";
  assert.match(render(), /aria-sort="ascending"[^]*测试新屋[^]*测试公寓/);
  layout = "cards";
  location.search = "?rentSort=found";
  assert.match(render(), /data-rank="2"[^]*1\/2 找到[^]*data-rank="1"/);
  location.search = "?rentSort=unknown";
  assert.match(render(), /默认推荐/);
});
