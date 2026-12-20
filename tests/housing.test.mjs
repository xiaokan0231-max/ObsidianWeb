import test from "node:test";
import assert from "node:assert/strict";
import { appViewFromPathname, appViewHref } from "../app/app-route.ts";
import { NAVIGATION, getPageCommands } from "../app/navigation.ts";
import { allColumns } from "../app/housing-fields.ts";
import { compareRentals, defaultFilters, filterRentals, priceRental, readRentals } from "../lib/housing.ts";

const defaults = { budget: 80000, internet: 3000, brokerPercent: 100, guaranteePercent: 50, insurance: 14000, renewal: 10000 };
const fixture = {
  rank: 1, name: "测试公寓 2", address: "测试街", station: "测试站5分", walk: 5, status: "candidate", priority: "候选",
  work: {mode:"电车", min:9, max:18}, friend: {mode:"步行", min:6, max:11}, area:20, floor:2,
  layout:"1K", year:2000, structure:"木造", facing:"南", bath:"分离", rent:70000, management:2000, surcharge:500,
  depositMonths:1, keyMonths:0, guarantee:null, insurance:null, renewal:null, signing:20000, cleaning:30000, included:false,
  network:"待核", networkTerms:"自付", entry:"待核", foreign:"未写明", student:"另核", smoke:"未写明", road:"待核",
  trash:"待核", elevator:"待核", bicycle:"待核", visitor:"待核", contract:"待核", penalty:"待核",
  desk:"", merit:"", verify:"", roomNotes:"", feeNotes:"", travelNotes:"",
  url:"https://example.org/rooms/2", map:"https://example.org/map", evidence:[],
};
function note(listings) {
  return "# 测试\n\n" + "\x60\x60\x60json\n" + JSON.stringify({
    defaults, asOf:"2025-01-01", workLabel:"工作", friendLabel:"朋友", moveIn:"未定", moveOut:"未定", listings,
  }) + "\n\x60\x60\x60\n";
}
test("找房是独立一级入口，可从中日文命令面板打开", () => {
  const item = NAVIGATION.find(x => x.id === "housing");
  assert.deepEqual(item.views, ["housing"]);
  assert.equal(appViewFromPathname(appViewHref(item.target)), "housing");
  assert.equal(getPageCommands("ja").find(x => x.view === item.target).label, "部屋探し");
  assert.ok(getPageCommands("zh-CN").find(x => x.view === item.target).keywords.includes("租房"));
});

test("明细保留原始 URL，拒绝非网页地址、重复和无效报价", () => {
  assert.equal(readRentals(note([fixture])).listings[0].url, fixture.url);
  for (const change of [{url:"javascript:alert(1)"},{map:"data:text/plain,abc"},{evidence:[{label:"A",href:"file:///example"}]},
    {rent:"70,000"}, {floor:null}, {work:{mode:"步行", min:21,max:19}}]) {
    assert.throws(() => readRentals(note([{...fixture,...change}])));
  }
  assert.throws(() => readRentals(note([fixture,fixture])));
  assert.equal(new Set(allColumns).size, allColumns.length);
  assert.ok(["url","upfront","total","work","friend","student","desk","smoke"].every(key => allColumns.includes(key)));
});

test("首月不重复、返还押金不计入总额，费用报价为零时不回退", () => {
  const r = priceRental(fixture, defaults);
  assert.equal(r.fixed, 72500);
  assert.equal(r.monthly, 75500);
  assert.equal(r.upfront, 72500 + 70000 + 70000 + 36000 + 14000 + 20000);
  assert.equal(r.total, 75500 * 24 + 70000 + 36000 + 14000 + 20000 + 30000 + 10000);
  assert.equal(priceRental(fixture,defaults,0).total, r.total - 24 * 3000);
  assert.equal(priceRental({...fixture,guarantee:0,insurance:0,renewal:0},defaults).total, r.total - 60000);
  assert.equal(priceRental({...fixture,included:true}, defaults).internet, 0);
  assert.equal(priceRental({...fixture,included:true}, defaults, 1000).annualNet, 12000);
});

test("按实际金额、分钟、面积以及带数字的中日文房名排序，链接和费用始终同行", () => {
  const first = priceRental(fixture, defaults);
  const second = priceRental({...fixture,name:"测试公寓 10",rank:2,url:"https://example.org/rooms/10",
    floor:"待核", area:9, rent:100000, work:{mode:"步行", min:4, max:25}}, defaults);
  const order = (key, descending = false) => [second,first].sort((a,b)=>compareRentals(a,b,{key,descending})).map(x=>x.url);
  for (const key of ["work","name","rank","fixed","monthly","total"]) {
    assert.deepEqual(order(key),[first.url,second.url]);
    assert.deepEqual(order(key,true),[second.url,first.url]);
  }
  assert.deepEqual(order("area"),[second.url,first.url]);
  assert.deepEqual(order("floor",true),[first.url,second.url]);
});

test("通勤按上限，候选、预算及收藏分别筛选，未写国籍不自动排除", () => {
  const r = priceRental(fixture, defaults);
  const keep = (f, stars=[]) => filterRentals([r], {...defaultFilters,...f}, r.fixed, stars).length;
  assert.equal(keep({group:"candidate", cap:"fixed",work:18,friend:11,query:"公寓 ２",separate:true,upstairs:true,noKey:true}),1);
  for (const f of [{cap:"monthly"},{work:17},{friend:10},{group:"excluded"},{group:"favorite"},{free:true}]) assert.equal(keep(f),0);
  assert.equal(keep({group:"favorite"},[r.url]),1);
});
