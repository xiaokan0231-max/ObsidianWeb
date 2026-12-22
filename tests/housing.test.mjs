import test from "node:test";
import assert from "node:assert/strict";
import { appViewFromPathname, appViewHref } from "../app/app-route.ts";
import { NAVIGATION, getPageCommands } from "../app/navigation.ts";
import { allColumns } from "../app/housing-fields.ts";
import { compareRentals, defaultFilters, filterRentals, priceRental, readRentals, routeLink, scoreLimits } from "../lib/housing.ts";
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

test("「能分两间睡」只留看过户型图、写了两间大小的，不影响推荐分", () => {
  const two = "餐厨 6 帖＋洋室 6 帖，有门隔开";
  const rows = [{layout:"1DK"}, {layout:"1DK", twoRooms:two}].map((change, i) => priceRental({...fixture, ...change, rank:i+1, url:fixture.url + "/" + i}, defaults));
  const show = f => filterRentals(rows, {...defaultFilters, ...f}, 0, []).map(r => r.rank);
  assert.deepEqual([show({}), show({twoRooms:true}), show({query:"有门隔开"})], [[1,2], [2], [2]]);
  assert.equal(rows[1].score, rows[0].score);
  assert.equal(readRentals(note([{...fixture, twoRooms:two}])).listings[0].twoRooms, two);
  for (const twoRooms of [true, ""]) assert.throws(() => readRentals(note([{...fixture, twoRooms}])));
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
  assert.deepEqual(["外籍可谈（图纸写明）", "外籍可，联系人须日本籍", "未写明，要问", "外籍标签与图冲突"].map(access), [15,11,9,9]);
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

test("卡片写明哪天找到、到三处要多久，配户型图和一张实拍", async () => {
  const { RentalCard } = await loadAppModule("app/housing-card.tsx");
  const catalog = readRentals(note([{...fixture, office:{mode:"电车",min:12,max:21}, found:"2025-01-03", checked:"2025-01-04 仍在募集",
    photos:[photo("exterior", PHOTO.replace("jpg","png")), photo("plan"), photo("bath", PHOTO.replace("jpg","gif")), photo("room", PHOTO.replace("jpg","webp"))]}],
  { officeLabel:"东站 · 甲大楼", workLabel:"西站 · 乙大楼" }));
  const html = change => renderToStaticMarkup(createElement(RentalCard, { row:priceRental({...catalog.listings[0], ...change}, defaults), catalog, budget:80000,
    starred:false, checked:false, full:false, onStar() {}, onCheck() {}, onDetail() {}, onPhoto() {} }));
  const full = html({});
  assert.match(full, /1 月 3 日找到/);
  assert.match(full, /1 月 4 日 仍在募集/);
  assert.match(full, /东站<\/dt><dd><strong>12–21<\/strong>[^]*西站<\/dt><dd><strong>9–18<\/strong>[^]*朋友家<\/dt><dd><strong>6–11<\/strong> 分<small> 步行/);
  assert.deepEqual([...full.matchAll(/<img src="([^"]+)"/g)].map(m => m[1]), ["jpg","webp"].map(type => "/api/housing/photo?image=" + PHOTO.replace("jpg", type)));
  assert.match(html({scoreNotes:[{text:"洗衣机在阳台", points:-2}]}), /推荐分 \d+ · 测试公寓 2[^]*交通<\/dt>[^]*<b>−2<\/b> 洗衣机在阳台/);
  assert.match(html({photos:[photo("exterior")]}), /data-count="1"/);
  assert.match(html({photos:undefined}), /没有找到图片/);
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
  // 标志在封面之后、正文之前，整张卡片只出现一次：以前放在房名后和正文下面，本人看不到重点。
  assert.match(card(checked), /class="rent-cover"[^]*<button type="button" class="rent-survey-logo" title="已深入调查 · 1 月 4 日：优点 1 条，要留意 2 条"[^>]*><svg[^]*?<\/svg>已深查<\/button>[^]*class="rent-card-body"/);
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
