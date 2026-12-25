import test from "node:test";
import assert from "node:assert/strict";
import { appViewFromPathname, appViewHref } from "../app/app-route.ts";
import { NAVIGATION, getPageCommands } from "../app/navigation.ts";
import { allColumns, formatRental } from "../app/housing-fields.ts";
import { recommendedOrder, compareRentals, defaultFilters, filterRentals, priceRental, readRentals, routeLink, scoreLimits } from "../lib/housing.ts";
import { bathTerm, entryTerm, foreignTerm, rentalMarks, rentalRooms, rentalStations, rentalStatus } from "../lib/housing-marks.ts";
import { measurePhoto, measurePlan, planBox } from "../app/housing-plan.ts";
import { mergeListings } from "../scripts/housing-add.mjs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadAppModule } from "./helpers/render-tsx.mjs";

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
function note(listings, dates = {}) {
  return "# 测试\n\n" + "\x60\x60\x60json\n" + JSON.stringify({
    defaults, asOf:"2025-01-01", workLabel:"工作", friendLabel:"朋友", moveIn:"未定", moveOut:"未定", ...dates, listings,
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

test("明确不可的房源从目录移除，收藏、搜索、重置和不限预算都没有例外", () => {
  const entries = [
    { status: "excluded" }, { foreign: "明确外籍不可" }, { foreign: "外国籍 不可" },
    { foreign: "不接受外国人" }, { status: "hold", entry: "2月下旬" }, { entry: "3月中旬" },
    { entry: "2025-02-07" }, { entry: "2月7日" },
    { foreign: "外籍标签与图冲突", rent: 110000 }, { foreign: "外籍可谈，留学生不可" },
    { status: "hold", entry: "2月上旬" }, { status: "hold", entry: "2月，日期未定" },
    { entry: "2月6日" }, { entry: "2月下旬，提前交房待谈" }, { entry: "12月下旬" },
  ].map((change, i) => ({ ...fixture, ...change, rank:i+1, url:fixture.url + "/" + i }));
  const catalog = readRentals(note(entries, {asOf:"2024-12-15",moveOut:"2025-02-06"}));
  const rows = catalog.listings.map(r => priceRental(r, defaults));
  assert.deepEqual(rows.map(r => r.rank), [9,10,11,12,13,14,15]);
  const stars = [entries[0].url, entries[4].url, entries[8].url];
  const show = f => filterRentals(rows, {...defaultFilters, ...f}, defaults.budget, stars).map(r => r.rank);
  assert.deepEqual(show({group:"favorite"}), [9]);
  assert.deepEqual(show({query:entries[4].url}), []);
  assert.deepEqual(show({cap:"fixed"}), [10,11,12,13,14,15]);
  assert.deepEqual(show({}), [9,10,11,12,13,14,15]);
  assert.equal(readRentals(note([{...fixture,entry:"3月中旬"}])).listings.length, 1);
});

test("以退房日和最早可交房日为准，含糊的条件不会误删", () => {
  const dates = { asOf:"2024-11-01", moveOut:"2025-02-11" };
  const visible = change => readRentals(note([{...fixture, ...change}], dates)).listings.length === 1;
  for (const entry of ["2月中旬", "２０２５年２月１１日", "2025/02/11", "2025-02-30", "交房待谈", "2月下旬，系统写相談"]) {
    assert.equal(visible({entry}), true, entry);
  }
  for (const entry of ["3月", "02/12", "2025年2月下旬", "2025-02-12"]) assert.equal(visible({entry}), false, entry);
  // 退房日之前还要留搬家时间，写了最晚入住日就以它为界。
  const byJanuary = entry => readRentals(note([{...fixture, entry}], {...dates, moveInBy:"2025-01-31"})).listings.length === 1;
  assert.deepEqual(["1月下旬", "2025-01-31", "相談", "2月上旬", "2月", "2025-02-01"].map(byJanuary), [true,true,true,false,false,false]);
  for (const foreign of ["未写明", "未写外国籍不可", "外国籍可，留学生不可", "外国籍不可？", "外籍有条件"]) {
    assert.equal(visible({foreign}), true, foreign);
  }
  for (const foreign of ["外国籍：不可。", "外国人ＮＧ", "明确不接受外籍"]) assert.equal(visible({foreign}), false, foreign);
});

test("通勤按上限，候选、预算及收藏分别筛选，未写国籍不自动排除", () => {
  const r = priceRental(fixture, defaults);
  const keep = (f, stars=[]) => filterRentals([r], {...defaultFilters,...f}, r.fixed, stars).length;
  assert.equal(keep({group:"candidate", cap:"fixed",work:18,friend:11,query:"公寓 ２",separate:true,noKey:true}),1);
  for (const f of [{cap:"monthly"},{work:17},{friend:10},{group:"favorite"},{free:true}]) assert.equal(keep(f),0);
  assert.equal(keep({group:"favorite"},[r.url]),1);
});

test("搜索能找到编号、外籍条件和优缺点；「收外籍」只留写明可以的", () => {
  const rows = [{foreign:"外籍可"}, {foreign:"外籍可，联系人须日本籍"}, {foreign:"未写明，要问", scoreNotes:[{text:"洗衣机在阳台", points:-2}]}]
    .map((change, i) => priceRental({...fixture, ...change, rank:i+41, url:"https://itandibb.com/rent_rooms/9004" + i + "777"}, defaults));
  const show = f => filterRentals(rows, {...defaultFilters, ...f}, 0, []).map(r => r.rank);
  assert.deepEqual(show({foreign:true}), [41]);
  assert.deepEqual(show({query:"阳台 要问"}), [43]);
  assert.deepEqual(show({query:"#42"}), [42]);
  assert.deepEqual([show({query:"777"}), show({query:"90041777"})], [[], [42]]);
});

test("搭过 3D 的：顶上按钮写明几套，卡片和表格只给搭过的入口；一套都没有时不出现", async () => {
  const built = { ...fixture, space:"2025-01-04" }, plain = { ...fixture, name:"没搭过的公寓", url:fixture.url + "/plain", rank:2 };
  for (const layout of ["cards", "table"]) {
    const { RentalBoard } = await loadAppModule("app/housing-view.tsx", {
      globals:{ window:{ location:{ search:"" } }, localStorage:{ getItem: key => key === "echo:housing:v1" ? JSON.stringify({ layout }) : null } },
      stubs:{ "./note-detail-resource":{}, "./read-model-resource":{}, "./housing-space":{} },
    });
    const board = listings => renderToStaticMarkup(createElement(RentalBoard, { catalog:readRentals(note(listings)) }));
    const html = board([built, plain]);
    assert.match(html, /class="rent-walk-all" aria-pressed="false"[^]*?进屋走走<b>1<\/b>/);
    assert.equal(html.split('class="rent-walk"').length - 1, 1);
    assert.doesNotMatch(board([plain]), /rent-walk/);
  }
});

test("「能分两间睡」只留看过户型图、写了两间大小的，有门的大空间优先", () => {
  const two = "餐厨 6 帖＋洋室 6 帖，有门隔开";
  const rows = [{layout:"1DK"}, {layout:"1DK", twoRooms:two}].map((change, i) => priceRental({...fixture, ...change, rank:i+1, url:fixture.url + "/" + i}, defaults));
  const show = f => filterRentals(rows, {...defaultFilters, ...f}, 0, []).map(r => r.rank);
  assert.deepEqual([show({}), show({twoRooms:true}), show({query:"有门隔开"})], [[1,2], [2], [2]]);
  assert.equal(rows[1].score, rows[0].score + 2);
  assert.equal(readRentals(note([{...fixture, twoRooms:two}])).listings[0].twoRooms, two);
  for (const twoRooms of [true, ""]) assert.throws(() => readRentals(note([{...fixture, twoRooms}])));
});

test("挪桌后能临时铺地垫的厨房可筛选和优先显示，不算第二间卧室", async () => {
  const input = [
    {guestSleep:"不适合", guestMat:"会挡路", guestNote:"地垫会堵住唯一的窄过道"},
    {guestSleep:"有希望", guestMat:"可能铺下", guestNote:"需要确认隔门"},
    {guestSleep:"可分睡", guestMat:"能铺下", guestNote:"挪开桌椅，沿窗平铺，留出入口"},
  ].map((extra,i) => ({...fixture, ...extra, rank:i+1, url:fixture.url + "/" + i}));
  const catalog = readRentals(note(input));
  const rows = catalog.listings.map(r => priceRental(r,defaults));
  const select = changes => filterRentals(rows, {...defaultFilters, ...changes}, 0, []).map(r=>r.rank);
  assert.deepEqual(select({guestSleep:"可分睡"}), [3]);
  assert.deepEqual(select({query:"地垫 可分睡"}), [3]);
  assert.deepEqual(select({twoRooms:true}), []);
  assert.equal(rows[0].score, rows[2].score);
  assert.deepEqual([...rows].sort(recommendedOrder([])).map(r=>r.rank), [3,2,1]);
  assert.throws(() => readRentals(note([{...input[2],guestMat:"会挡路"}])));
  const { RentalCard } = await loadAppModule("app/housing-card.tsx");
  const html = renderToStaticMarkup(createElement(RentalCard,{row:rows[2],catalog,budget:defaults.budget}));
  assert.match(html,/临时分睡.*可分睡.*地垫.*90×190.*能铺下.*挪开桌椅/);
  assert.doesNotMatch(html,/能分两间睡/);
});

test("临时分睡和床垫分开评估，有希望不等于已确认两间，手选排序仍按原字段", async () => {
  const possible = {guestSleep:"有希望", guestMat:"可能铺下", guestNote:"靠长墙试铺，量门扇回转范围"};
  const input = [
    {guestSleep:"不适合", guestMat:"会挡路", guestNote:"堵住通道"},
    {guestSleep:"待实测", guestMat:"待实测", guestNote:"缺尺寸"},
    possible, {twoRooms:"两间有门，各能铺床"}, {...possible, status:"hold"}, {},
  ].map((extra,i) => ({...fixture, ...extra, rank:i+1, url:fixture.url + "/" + i}));
  const catalog = readRentals(note(input));
  const rows = catalog.listings.map((r,i) => ({...priceRental(r,defaults),score:80-i}));
  const select = changes => filterRentals(rows, {...defaultFilters, ...changes}, 0, []).map(r=>r.rank);
  assert.deepEqual(select({twoRooms:true}), [4]);
  assert.deepEqual(select({guestSleep:"可分睡"}), [4]);
  assert.deepEqual(select({guestSleep:"有希望", group:"candidate"}), [3]);
  assert.deepEqual(select({query:"床垫 长墙"}), [3,5]);
  assert.deepEqual([...rows].sort(recommendedOrder([])).map(r=>r.rank), [4,3,2,1,6,5]);
  assert.deepEqual([...rows].sort(recommendedOrder([rows[0].url,rows[4].url])).map(r=>r.rank), [1,4,3,2,6,5]);
  assert.deepEqual([...rows].sort((a,b)=>compareRentals(a,b,{key:"score",descending:true})).map(r=>r.rank), [1,2,3,4,5,6]);
  for (const bad of [{guestNote:" "}, {guestSleep:"可分睡"}, {guestMat:"会挡路"}, {guestMat:"未知状态"}]) {
    assert.throws(()=>readRentals(note([{...fixture,...possible,...bad}])));
  }
  const { RentalCard } = await loadAppModule("app/housing-card.tsx");
  const html = renderToStaticMarkup(createElement(RentalCard,{row:rows[2],catalog,budget:defaults.budget}));
  assert.match(html,/临时分睡.*有希望.*90×190.*可能铺下.*靠长墙/);
  assert.doesNotMatch(html,/能分两间睡/);
});

const PHOTO = "0123456789abcdef01234567.jpg";
const photo = (kind, file = PHOTO) => ({ kind, file, source: "https://example.org/photo/" + kind });

test("近期办公地、找到日期和图片都可省略；填了就要合格，没记录的排在最后", () => {
  assert.equal(readRentals(note([fixture])).listings.length, 1);
  for (const change of [{office:{mode:"电车",min:9,max:3}}, {found:"12月1日"}, {checked:3}, {photos:[photo("garden")]},
    {photos:[photo("plan", "../secret.jpg")]}, {photos:[{...photo("plan"), source:"http://example.org/a"}]}, {photos:[{...photo("plan"), note:""}]}]) {
    assert.throws(() => readRentals(note([{...fixture, ...change}])), JSON.stringify(change));
  }
  const rows = [{}, {office:{mode:"电车",min:30,max:39},found:"2025-01-01"}, {office:{mode:"电车",min:10,max:19},found:"2025-01-03"}]
    .map((change, i) => priceRental({...fixture, ...change, rank:i+1, url:fixture.url + "/" + i}, defaults));
  const order = (key, descending) => [...rows].sort((a, b) => compareRentals(a, b, {key, descending})).map(r => r.rank);
  assert.deepEqual(order("office", false), [3,2,1]);
  assert.deepEqual(order("office", true), [2,3,1]);
  assert.deepEqual(order("found", true), [3,2,1]);
  const keep = f => filterRentals(rows, {...defaultFilters, ...f}, 0, []).map(r => r.rank);
  assert.deepEqual(keep({office:20}), [3]);
  assert.deepEqual(keep({found:"2025-01-01"}), [2]);
  assert.deepEqual(rows.map(r => r.longest), [18,39,19]);
});

test("推荐分：三处都方便、便宜、写明收外籍的分高，明显缺点会扣，始终在 1 到 100 之间", () => {
  const near = { office:{mode:"电车",min:10,max:20}, work:{mode:"电车",min:10,max:20}, friend:{mode:"步行",min:4,max:8} };
  const best = { ...near, foreign:"外籍可", entry:"可即住", area:30, rent:60000, structure:"RC", year:2010, floor:3 };
  const rate = change => priceRental({...fixture, ...change}, defaults);
  assert.equal(Object.values(scoreLimits).reduce((sum, n) => sum + n, 0), 100);
  assert.equal(rate(best).score, 100);
  assert.equal(rate({...best, scoreNotes:[{text:"免押金", points:5}]}).score, 100);
  assert.deepEqual(rate(best).scoring, {...scoreLimits, notes:0});
  const far = {mode:"电车",min:60,max:70};
  const worst = { office:far, work:far, friend:far, area:10, rent:200000, bath:"一体", facing:"北", year:1960, entry:"相談" };
  assert.equal(rate({...worst, scoreNotes:[{text:"临大路", points:-10}]}).score, 1);
  // 三处平均用时一样，有一处特别远的要输。
  const trip = max => ({mode:"电车", min:max - 9, max});
  assert.ok(rate({office:trip(35), work:trip(35), friend:trip(35)}).scoring.travel > rate({office:trip(25), work:trip(25), friend:trip(55)}).scoring.travel);
  const access = foreign => rate({foreign, entry:"可即住"}).scoring.access;
  assert.deepEqual(["外籍可谈（图纸写明）", "外籍可，联系人须日本籍", "未写明，要问", "外籍标签与图冲突"].map(access), [11,11,9,9]);
  for (const scoreNotes of [[{text:"", points:3}], [{text:"吵", points:-11}], [{text:"吵", points:"-3"}], [{text:"平", points:0}], "吵"]) {
    assert.throws(() => readRentals(note([{...fixture, scoreNotes}])), JSON.stringify(scoreNotes));
  }
  // 同一天找到的按分数排，不同天的仍以日期为先。
  const rows = [{found:"2025-01-03"}, {found:"2025-01-03", ...best}, {found:"2025-01-02", ...best}]
    .map((change, i) => rate({...change, rank:i+1, url:fixture.url + "/" + i}));
  const order = key => [...rows].sort((a, b) => compareRentals(a, b, {key, descending:true})).map(r => r.rank);
  assert.deepEqual([order("found"), order("score")], [[2,1,3], [2,3,1]]);
});

test("点用时打开谷歌路线，方式跟着页面走；没写目的地就不给链接", () => {
  const catalog = { officeAt:"测试大楼", friendAt:"35.1,139.2" };
  const row = {...fixture, office:{mode:"电车",min:10,max:19}, friend:{mode:"骑车",min:8,max:12}};
  const read = key => { const url = new URL(routeLink(row, key, catalog)); return [url.origin + url.pathname, ...["origin","destination","travelmode"].map(k => url.searchParams.get(k))]; };
  assert.deepEqual(read("office"), ["https://www.google.com/maps/dir/", "测试街", "测试大楼", "transit"]);
  assert.deepEqual(read("friend").slice(2), ["35.1,139.2", "bicycling"]);
  assert.equal(routeLink(row, "work", catalog), undefined);
  assert.equal(routeLink({...row, office:undefined}, "office", catalog), undefined);
  assert.throws(() => readRentals(note([fixture], {officeAt:3})));
});

test("加房源只需几项必填，自动编号记日期；同一网址是更新，漏项不写入", () => {
  const start = "---\nupdated: 2025-01-01\n---\n说明 $1 保留\n" + note([{...fixture, rank:7}]) + "\n文末\n";
  const extra = { name:"虚构公寓 301", address:"测试街 3", station:"测试站3分", walk:3, area:22, rent:80000, url:"https://example.org/rooms/301",
    office:17, work:26, friend:{mode:"步行",min:5,max:8} };
  const first = mergeListings(start, [extra], "2025-01-05");
  const added = readRentals(first.markdown).listings.find(r => r.url === extra.url);
  assert.deepEqual([added.rank, added.found, added.foreign, added.status], [8, "2025-01-05", "未写明", "candidate"]);
  assert.deepEqual([added.office, added.friend], [{mode:"电车",min:17,max:26}, extra.friend]);
  assert.match(first.markdown, /^---\nupdated: 2025-01-05\n---\n说明 \$1 保留\n[^]*\n文末\n$/);
  assert.equal(readRentals(first.markdown).asOf, "2025-01-05");
  const second = mergeListings(first.markdown, [{url:extra.url, foreign:"明确外籍不可"}], "2025-01-06");
  assert.deepEqual([second.added.length, second.updated[0].rank, second.updated[0].found], [0, 8, "2025-01-05"]);
  assert.deepEqual(second.visible.map(r => r.rank), [7]);
  assert.throws(() => mergeListings(start, [{url:"https://example.org/new", name:"缺项"}], "2025-01-05"), /缺项 缺少：address、station/);
  assert.throws(() => mergeListings(start, [{...extra, url:"http://example.org/plain"}], "2025-01-05"));
});

test("押礼按整笔金额展示零碎月数，表格标明近似值，计算不舍入月数", async () => {
  const { MoneyFigure } = await loadAppModule("app/housing-figures.tsx");
  const row = priceRental({ ...fixture, depositMonths: 40000 / fixture.rent, keyMonths: 60000 / fixture.rent }, defaults);
  const render = row => renderToStaticMarkup(createElement(MoneyFigure, { row, budget: defaults.budget }));
  assert.equal(row.deposit, 40000);
  assert.equal(row.keyMoney, 60000);
  assert.equal(formatRental(row, "keyMonths", "zh"), "约0.86 个月");
  assert.equal(formatRental(row, "depositMonths", "ja"), "約0.57 か月");
  const html = render(row);
  assert.match(html, /押金<b>¥40,000<\/b>/);
  assert.match(html, /礼金<b>¥60,000<\/b>/);
  assert.doesNotMatch(html, /0\.(57142|85714)/);
  assert.match(render(priceRental({ ...fixture, keyMonths: 1.5, depositMonths: 0 }, defaults)), /押金<b>0<\/b>[^]*礼金<b>1.5 个月<\/b>/);
});

test("卡片写明哪天找到、到三处要多久，户型图之后每类照片先放一张", async () => {
  const { RentalCard } = await loadAppModule("app/housing-card.tsx");
  const catalog = readRentals(note([{...fixture, office:{mode:"电车",min:12,max:21}, found:"2025-01-03", checked:"2025-01-04 仍在募集",
    photos:[photo("exterior", PHOTO.replace("jpg","png")), photo("plan"), photo("bath", PHOTO.replace("jpg","gif")), photo("room", PHOTO.replace("jpg","webp"))]}],
  { officeLabel:"东站 · 甲大楼", officeAt:"甲大楼", officeIcon:"🚀", workLabel:"西站 · 乙大楼" }));
  const html = (change, props) => renderToStaticMarkup(createElement(RentalCard, { row:priceRental({...catalog.listings[0], ...change}, defaults), catalog, budget:80000,
    starred:false, checked:false, full:false, onStar() {}, onCheck() {}, onDetail() {}, onPhoto() {}, ...props }));
  const full = html({});
  assert.match(full, /class="rent-card-status"[^]*class="rent-media"[^]*class="rent-money"[^]*class="rent-lanes"[^]*class="rent-home"/);
  assert.match(full, /<time[^>]*title="1 月 3 日找到，1 月 4 日 仍在募集">1\/3 找到<\/time>/);
  assert.match(html({}, {fresh:true}), /<b>新<\/b>1\/3 找到/);
  assert.match(full, /东站<\/span>[^]*<strong>12–21<\/strong>[^]*西站<\/span>[^]*<strong>9–18<\/strong>[^]*朋友家<\/span>[^]*data-mode="步行"[^]*<strong>6–11<\/strong>/);
  // 笔记里写了图标的用图标，没写的用自带的；填了目的地的那一处能点开路线，读屏时也念得出要多久。
  assert.match(full, /aria-label="测试公寓 2 · 到东站 电车 12–21 分，点开看谷歌地图路线"><span class="rent-lane"><span class="rent-face" aria-hidden="true">🚀<\/span>/);
  assert.equal(full.split('class="rent-route"').length - 1, 1);
  assert.throws(() => readRentals(note([fixture], {friendIcon:3})));
  const shown = markup => [...markup.matchAll(/<img src="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(shown(full), ["jpg","webp","gif","png"].map(type => "/api/housing/photo?image=" + PHOTO.replace("jpg", type)));
  assert.match(html({scoreNotes:[{text:"猫会来串门", points:-2}]}), /title="交通 \d+\/50，[^"]*，优缺点 −2" aria-label="推荐分 \d+ · 测试公寓 2"[^]*title="−2 猫会来串门"/);
  // 扣得多的坏处要和小毛病分得开；押金、礼金都不用付时金币已经画了，下面不再写一遍。
  const marked = html({depositMonths:0, keyMonths:0, scoreNotes:[{text:"免押金免礼金", points:3}, {text:"就在环七边上，吵", points:-6}, {text:"猫会来串门", points:-2}]});
  assert.match(marked, /data-heavy="true" title="−6 就在环七边上，吵"[^]*data-heavy="false" title="−2 猫会来串门"/);
  assert.doesNotMatch(marked, /押礼全免/);
  assert.match(html({photos:[photo("exterior")]}), /data-shape="none"[^]*class="rent-shots" data-count="1"/);
  assert.match(html({photos:undefined}), /没有找到图片/);
  // 进屋按钮紧邻分数，不能占用照片或打开相册。
  const walk = html({space:"2025-01-04"}, {onWalk() {}});
  assert.deepEqual(shown(walk), shown(full));
  assert.match(walk, /class="rent-shots" data-count="3"><button [^>]*aria-label="放大 测试公寓 2 室内"/);
  assert.match(walk, /class="rent-card-actions"><button [^>]*class="rent-score"[^]*?<\/button><button [^>]*class="rent-walk"[^>]*aria-label="进屋走走 测试公寓 2"/);
  assert.equal(walk.match(/class="rent-walk"/g).length, 1);
  assert.match(html({space:"2025-01-04", photos:[photo("plan")]}, {onWalk() {}}), /data-shape="plan"[^]*class="rent-walk"/);
  assert.match(html({space:"2025-01-04", photos:[]}, {onWalk() {}}), /没有找到图片[^]*class="rent-walk"/);
  assert.match(html({}, {starred:true}), /aria-pressed="true" aria-label="收藏 测试公寓 2"[^]*已收藏/);
  assert.doesNotMatch(html({space:"2025-01-04"}) + full, /rent-walk/);
  const { WalkButton } = await loadAppModule("app/housing-card.tsx");
  assert.doesNotMatch(renderToStaticMarkup(createElement(WalkButton, { row:{...fixture, space:"2025-01-04"}, onWalk() {} })), /doll/);
});

test("句子画成图标配几个字：没说清的不打勾，要留意的事一条不漏", () => {
  const notes = (...list) => list.map(([points, text]) => ({points, text}));
  const names = row => rentalMarks(row).map(mark => mark.zh);
  // 能分两间睡放最前，其余按影响大小排；有人先申请另有牌子，不重复。
  assert.deepEqual(names({ twoRooms:"餐厨 6 帖＋洋室 6 帖，有门隔开", scoreNotes:notes([3,"卧室和餐厨分开，中间有门"], [2,"免礼金，也免中介费"], [-5,"已有人先申请，不一定轮得到"], [-6,"窗外就是大路，可能吵"], [-4,"一楼是烤肉店，开到很晚"]) }),
    ["能分两间睡", "临大路", "楼下烤肉店", "免礼金", "免中介费"]);
  assert.deepEqual(names({ scoreNotes:notes([-2,"一楼是花店"], [-2,"室内照是 2014 年拍的，现状不清楚"], [2,"免押金免礼金"]) }), ["楼下有店", "照片较旧", "押礼全免"]);
  // 同一个词，前后文不同意思就反过来。写错了会让人看错房，所以逐条对着原话核。
  const said = (text, points = -2) => names({ scoreNotes:notes([points, text]) }).join("＋");
  assert.deepEqual([["11 月刚翻新"], ["1 月翻新，地板换新"], ["厨房 2017 年 4 月翻新"], ["外墙刚大修"], ["角房，西、北两面有窗"], ["朝南角房"], ["四楼南向采光好"], ["两间洋室，但中间没有门"], ["找管理公司签，不收中介费"], ["厨房和浴室都很新"], ["顶层，楼上没人"], ["房间方正"], ["两间 6 帖洋室"], ["10 帖大房间"], ["朝南，厨房翻新过（2017 年或更早）"]].map(([text]) => said(text, 2)),
    ["翻新过", "交房前翻新", "翻新过", "外墙刚修过", "角房", "朝南", "采光好", "两间，中间没门", "免中介费", "厨卫很新", "楼上没有人", "房间方正", "两间洋室", "宽敞", "早年翻新过＋朝南"]);
  assert.deepEqual(["没有室内照片", "没有室内照片，网上只有同楼另外两间的", "室内照多半是同楼别间的", "在环七边上", "离环七只隔一个街区", "三家中介写限单身", "有一家中介写限单身", "去浴室要穿过厕所", "去厕所要穿过中间那间", "浴室和厕所很旧", "楼很旧", "窗外几米就是隔壁楼，采光可能差", "窗外紧挨隔壁楼，日照不好", "隔壁整栋租给游客", "可能只收不吸烟的人", "两人住要问，另一家写限一个人", "楼栋资料写限一人住"].map(text => said(text)),
    ["没有室内照", "照片是别间", "照片是别间", "临大路", "离大路近", "限单身", "可能限单身", "洗澡穿过厕所", "要穿过房间", "浴室旧", "楼很旧", "紧挨邻楼", "紧挨邻楼＋采光差", "隔壁是民宿", "可能限不吸烟", "两人住要问", "可能限单身"]);
  // 照片拍的是别间、限单身这几件事，优缺点里漏写时从别的栏补上；写过的不重复。说的是同一套里的另一间，不算。
  const shot = note => [photo("plan"), { ...photo("room"), note }];
  assert.deepEqual(names({ photos:shot("同楼另一间：一楼，左右相反"), roomNotes:"二楼。限单身。", scoreNotes:notes([-3, "写明限单身入住"], [1, "有监控"]) }), ["照片是别间", "限单身", "有监控"]);
  assert.deepEqual(names({ photos:shot("另一间洋室，朝西看"), roomNotes:"限单身的只有一家", scoreNotes:notes([-2, "有一家中介写限单身"]) }), ["可能限单身"]);
  assert.deepEqual(names({ visitor:"管理公司写希望单身入住", roomNotes:"图纸写明用别的房间照片。没有阳台。翻新后交房" }), ["希望单人住", "照片是别间", "没有阳台", "交房前翻新"]);
  // 看不了房，卡片上沿已经挂了牌子。
  assert.deepEqual(names({ priority:"暂无法内见", scoreNotes:notes([-8, "现在看不了房"], [-2, "没有电梯"]) }), ["没有电梯"]);
  // 没有对应图标的带原话：短的整句留着，长的截断要看得出截过。原话都在提示里。
  const odd = rentalMarks({ scoreNotes:notes([-1,"猫会来串门，毛多"], [1,"院子里有一棵很大很大很大的樱花树"]) });
  assert.deepEqual(odd.map(mark => [mark.icon, mark.zh, mark.text.length]), [["alert","猫会来串门",8], ["plus","院子里有一棵很大很大很…",16]]);
  const states = (read, texts) => texts.map(text => read(text).state);
  assert.deepEqual(states(foreignTerm, ["外籍可", "外籍可（图纸写明）", "外籍可，联系人须日本籍", "外籍可（保证费首期 100%）", "外籍可谈", "外籍可（图纸写明留学生也可以商量）", "没写，要问"]), ["yes","yes","talk","talk","talk","talk","ask"]);
  assert.deepEqual(states(bathTerm, ["分离", "一体", "待核"]), ["yes","one","ask"]);
  assert.deepEqual(["可即住", "可即住，起租待谈", "可即住，要先确认空房", "1月下旬", "2025-01-15", "1月中旬（图纸写1月末）", "12月25日空出，正在翻新", "待核"].map(text => Object.values(entryTerm(text)).slice(0, 2).join(" ")),
    ["yes 可即住", "talk 起租待谈", "talk 先确认空房", "date 1月下旬", "date 1月15日", "talk 1月中旬", "talk 翻新中", "ask 入住没写"]);
  assert.deepEqual([["已有 2 人申请"], ["已有人申请"], ["已申请"], ["暂缓", "hold"], ["待看"], ["待看", "candidate", "仍在登，页面看不到有没有人申请"]].map(([priority, status = "candidate", checked]) => rentalStatus({priority, status, checked})?.zh), ["2 人先申请", "有人先申请", "我已申请", "暂缓", undefined, "申请数不明"]);
  assert.deepEqual(rentalStations("甲站5分／乙站 12分／丙站"), [{name:"甲站",minutes:"5"}, {name:"乙站",minutes:"12"}, {name:"丙站",minutes:undefined}]);
});

test("户型示意图：能分开睡的两间各一张床，没写大小的不编数字", () => {
  const rooms = (layout, twoRooms) => rentalRooms({layout, twoRooms}).map(({kind, size, bed}) => kind + (size ?? "?") + (bed ? "床" : ""));
  assert.deepEqual(rooms("2K 洋6＋洋4.5＋厨3", "洋室 6 帖＋洋室 4.5 帖，中间隔着厨房"), ["room6床", "room4.5床", "kitchen3"]);
  assert.deepEqual(rooms("1DK", "餐厨（图上没标大小）＋洋室 6.2 帖，拉门隔开"), ["room6.2床", "kitchen?床"]);
  assert.deepEqual(rooms("1K 洋6＋阁楼"), ["room6床", "loft?"]);
  assert.deepEqual(rooms("1R"), ["room?床"]);
  assert.deepEqual(rooms("1DK 洋6"), ["room6床", "kitchen?"]);
});

test("户型图只留有内容的范围，零星噪点不算；整张空白的不动", t => {
  const draw = marks => {
    const data = new Uint8ClampedArray(200 * 100 * 4).fill(255);
    for (const [x0, y0, x1, y1] of marks) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data.fill(0, (y * 200 + x) * 4, (y * 200 + x) * 4 + 3);
    globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, drawImage() {}, getImageData: () => ({ data }) }) }) };
    return { naturalWidth:200, naturalHeight:100 };
  };
  const before = globalThis.document;
  t.after(() => { globalThis.document = before; });
  assert.deepEqual(measurePlan(draw([[44, 24, 144, 74], [3, 3, 4, 4]]), "a.jpg"), { inset:"inset(20.0% 26.0% 22.0% 20.0%)", ratio:1.86 });
  assert.equal(planBox("a.jpg").ratio, 1.86);
  assert.equal(measurePlan(draw([]), "b.jpg"), undefined);
  assert.equal(planBox("b.jpg"), undefined);
  assert.equal(measurePlan(draw([[91, 10, 109, 90]]), "tall.jpg").ratio, .3);
  assert.equal(measurePlan(draw([[91, 10, 109, 24]]), "speck.jpg"), undefined);
  // 照片：两边补的白边裁掉，紧挨照片那几列发花的也算白边；没有白边的一点都不动。
  assert.equal(measurePhoto(draw([[50, 0, 150, 100], [44, 10, 50, 14]]), "c.jpg").inset, "inset(0.0% 25.5% 0.0% 25.5%)");
  assert.equal(measurePhoto(draw([[0, 0, 200, 100]]), "d.jpg").inset, "inset(0.0% 0.0% 0.0% 0.0%)");
});

test("深入调查的优点和要留意的事分开列、带出处，不影响推荐分；没查过的不显示", async () => {
  const survey = { on:"2025-01-04", good:[{text:"超市就在隔壁"}], bad:[{text:"楼下是修车店", href:"https://example.org/shop"}, {text:"没有电梯"}] };
  const [checked, plain] = [{survey}, {}].map(change => priceRental({...readRentals(note([{...fixture, ...change}])).listings[0]}, defaults));
  assert.equal(checked.score, plain.score);
  // 查过的和没查过的都要能单独看。搜索框里打标志上的字、提示里的字或平时的叫法都要找得到，不然会以为一套都没查过。
  const show = f => filterRentals([{...checked, rank:1}, {...plain, rank:2}], {...defaultFilters, ...f}, 0, []).map(row => row.rank);
  assert.deepEqual([{}, {survey:"done"}, {survey:"none"}].map(show), [[1,2], [1], [2]]);
  for (const query of ["已深查", "已深入调查", "深度调查", "深度调研", "深度搜索", "調査済み"]) assert.deepEqual(show({query}), [1], query);
  for (const change of [{on:"1月4日"}, {good:undefined}, {bad:[{text:""}]}, {bad:[{text:"吵", href:"http://example.org"}]}]) {
    assert.throws(() => readRentals(note([{...fixture, survey:{...survey, ...change}}])), JSON.stringify(change));
  }
  const { RentalCard } = await loadAppModule("app/housing-card.tsx");
  const card = row => renderToStaticMarkup(createElement(RentalCard, { row, catalog:readRentals(note([fixture])), budget:80000,
    starred:false, checked:false, full:false, onStar() {}, onCheck() {}, onDetail() {}, onPhoto() {} }));
  // 深查标志紧靠发现日期，整张卡片只出现一次。
  assert.match(card(checked), /class="rent-show"[^]*<button type="button" class="rent-survey-logo" title="已深入调查 · 1 月 4 日：优点 1 条，要留意 2 条"[^>]*><svg[^]*?<\/svg>已深查<\/button>[^]*class="rent-card-body"/);
  assert.equal(card(checked).split("深入调查").length - 1, 2);
  assert.doesNotMatch(card(plain), /深入调查|已深查|rent-survey/);
});

test("图按类别分组，点封面打开的仍是那一张；补图接在原有的后面，不重复", async () => {
  const file = n => String(n).repeat(24) + ".jpg";
  const photos = [photo("exterior", file(1)), {...photo("room", file(2)), note:"同楼另一间"}, photo("plan", file(3)), photo("room", file(4))];
  const { RentalGallery } = await loadAppModule("app/housing-card.tsx");
  const html = (list, start) => renderToStaticMarkup(createElement(RentalGallery, { row:priceRental({...fixture, photos:list}, defaults), start, onClose() {} }));
  const few = html(photos, 1);
  assert.match(few, /<figure data-kind="room"><img src="[^"]*2{24}\.jpg"[^]*<figcaption>同楼另一间/);
  assert.deepEqual([...few.matchAll(/<h3>([^<]+) <span>(\d+)/g)].map(m => m.slice(1).join("")), ["户型图1", "室内2", "外观1"]);
  assert.match(few, /data-many="false"/);
  assert.match(html(Array.from({length:13}, (_, i) => photo("room", String(i).padStart(24, "0") + ".jpg")), 0), /data-many="true"/);
  const merged = mergeListings(note([{...fixture, photos}]), [{url:fixture.url, addPhotos:[photo("room", file(4)), photo("bath", file(5))]}], "2025-01-06");
  assert.deepEqual(merged.updated[0].photos.map(p => p.file), [1,2,3,4,5].map(file));
  assert.equal("addPhotos" in merged.updated[0], false);
});

test("房源图只在本机提供", async () => {
  const { GET } = await loadAppModule("app/api/housing/photo/route.ts", { stubs: { "@/lib/server/obsidian": {
    readRentalPhoto: async name => name === PHOTO ? { bytes:new Uint8Array([1]).buffer, type:"image/jpeg" } : null } } });
  const status = async url => (await GET(new Request(url))).status;
  assert.equal(await status("http://localhost/api/housing/photo?image=" + PHOTO), 200);
  assert.equal(await status("http://localhost/api/housing/photo?image=nope"), 404);
  assert.equal(await status("https://example.com/api/housing/photo?image=" + PHOTO), 404);
});

test("「进屋走走」的俯视小图只在本机提供，没拍过的是 404", async () => {
  const { GET } = await loadAppModule("app/api/housing/doll/route.ts", { stubs: { "@/lib/server/obsidian": {
    readRentalDoll: async rank => rank === "7" ? { bytes:new Uint8Array([1]).buffer, type:"image/webp" } : null } } });
  const reply = url => GET(new Request(url));
  const found = await reply("http://localhost/api/housing/doll?rank=7");
  assert.deepEqual([found.status, found.headers.get("content-type")], [200, "image/webp"]);
  assert.equal((await reply("http://localhost/api/housing/doll?rank=8")).status, 404);
  assert.equal((await reply("https://example.com/api/housing/doll?rank=7")).status, 404);
});

test("房源有增减时列表先不动，只出「有更新」按钮；卡片上的收藏状态照常跟着列表", async () => {
  const catalog = readRentals(note([fixture, { ...fixture, name: "测试公寓 3", rank: 2, url: fixture.url + "/3" }]));
  const { RentalBoard } = await loadAppModule("app/housing-view.tsx", {
    globals: { window: { location: { search: "" } }, localStorage: { getItem: () => null } },
    stubs: { "./use-housing-favorites": { useHousingFavorites: () => ({ urls: [fixture.url], applications: {} }) },
      "./note-detail-resource": {}, "./read-model-resource": {}, "./housing-space": {} },
  });
  const quiet = renderToStaticMarkup(createElement(RentalBoard, { catalog }));
  assert.doesNotMatch(quiet, /rent-fresh/);
  assert.match(quiet, /aria-pressed="true" aria-label="收藏 测试公寓 2"/);
  assert.match(quiet, /aria-pressed="false" aria-label="收藏 测试公寓 3"/);
  assert.match(quiet, /class="rent-application"[^>]*aria-label="申请状态 · 测试公寓 3"/);
  assert.match(renderToStaticMarkup(createElement(RentalBoard, { catalog, onFresh() {} })), /class="rent-primary rent-fresh"[^>]*>[^]*?有更新<\/button>/);
});
