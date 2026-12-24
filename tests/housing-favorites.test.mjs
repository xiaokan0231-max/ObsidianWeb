import test from "node:test";
import assert from "node:assert/strict";
import { favoriteList } from "../lib/housing-favorites.ts";
import { HOUSING_FAVORITES_PATH, includePublishedNote } from "../lib/vault-boundary.mjs";
import { loadAppModule } from "./helpers/render-tsx.mjs";

const url = "http://localhost:3000/api/housing/favorites";
const listings = [1, 2, 3].map(rank => ({ rank, name: "测试公寓 " + rank, url: "https://example.org/" + rank }));
const [a, b, c] = listings;

async function setup(initial, published = false, ignoreWrite = false) {
  let content = initial, writes = 0;
  const read = () => content === undefined ? null : { content };
  const { GET, POST } = await loadAppModule("app/api/housing/favorites/route.ts", { stubs: {
    "@/lib/housing": { HOUSING_PATH: "catalog", readRentals: () => ({ listings }) },
    "@/lib/server/obsidian": {
      usesPublishedVault: () => published,
      readNote: async path => path === "catalog" ? { content: "catalog" } : read(),
      readNoteOrNull: async () => read(),
      async writeNote(path, text) {
        assert.equal(path, HOUSING_FAVORITES_PATH);
        await new Promise(done => setTimeout(done, 5));
        if (!ignoreWrite) content = text;
        writes++;
      },
    },
  } });
  const post = (body, origin = "http://localhost:3000") => POST(new Request(url, {
    method: "POST", headers: { origin, "Content-Type": "application/json" }, body: JSON.stringify(body),
  }));
  return { GET, post, writes: () => writes, content: () => content,
    set: (row, starred) => post({ url: row.url, starred }),
    stars: async () => (await (await GET(new Request(url))).json()).stars };
}

test("两端并发收藏按网址合并，过期页面重复请求不反转，取消后不回灌", async () => {
  const api = await setup();
  assert.deepEqual(await api.stars(), []);
  const replies = await Promise.all([api.set(a, true), api.set(b, true)]);
  assert.deepEqual(replies.map(r => r.status), [200, 200]);
  assert.deepEqual((await api.stars()).sort(), [a.url, b.url]);
  await api.set(a, true);
  assert.equal(api.writes(), 2);
  await Promise.all([api.set(a, false), api.set(c, true)]);
  await api.set(a, false);
  assert.deepEqual((await api.stars()).sort(), [b.url, c.url]);
  assert.match(api.content(), /publish: false/);
});

test("保留暂时隐藏的收藏和手写备注，格式损坏时拒绝覆盖", async () => {
  const old = { rank: 6, url: "https://example.org/old", name: "已隐藏" };
  const initial = favoriteList().update(old, true).replaceAll("\n", "\r\n") + "备注\r\n";
  const api = await setup(initial);
  await api.set(b, true);
  assert.deepEqual(await api.stars(), [old.url, b.url]);
  await api.set(b, false);
  assert.equal(api.content(), initial);
  const broken = await setup("用户的其他内容");
  assert.equal((await broken.set(a, true)).status, 502);
  assert.equal(broken.writes(), 0);
});

test("个人收藏限本机、同源和目录内的单条变更，发布快照排除收藏", async () => {
  const api = await setup();
  assert.equal((await api.GET(new Request("https://example.org/api/housing/favorites"))).status, 404);
  assert.equal((await api.post({ url: a.url, starred: true }, "https://example.org")).status, 403);
  for (const body of [null, { stars: [] }, { url: a.url, starred: 1 }, { url: "https://example.org/unknown", starred: true }]) {
    assert.equal((await api.post(body)).status, 400);
  }
  assert.equal(api.writes(), 0);
  const cloud = await setup(undefined, true);
  assert.equal((await cloud.GET(new Request(url))).status, 404);
  assert.equal((await cloud.set(a, true)).status, 404);
  assert.equal(includePublishedNote({ path: HOUSING_FAVORITES_PATH }), false);
  assert.equal(includePublishedNote({ path: "renamed.md", frontmatter: { type: "housing-favorites" } }), false);
});

test("写入静默失败时不报告成功", async () => {
  const api = await setup(favoriteList().update(a, true), false, true);
  assert.equal((await api.set(c, true)).status, 409);
  assert.deepEqual(await api.stars(), [a.url]);
});

test("按房源独立保存中介反馈，重新读取、取消星标和撤销都保留其余记录", async () => {
  const initial = favoriteList().update(b, true).replaceAll("\n", "\r\n") + "私人备注\r\n";
  const api = await setup(initial);
  const change = (row, status, expected = null, note = "") => api.post({
    url: row.url, application: status ? { status, note } : null, expected,
  });
  const log = async () => (await (await api.GET(new Request(url))).json()).applications;
  const note = "已交材料\n<!-- /housing-applications -->\n```";
  await Promise.all([change(a, "asked", null, note), api.set(a, true), change(c, "rented")]);
  const first = (await log())[a.url][0];
  assert.equal(first.note, note);
  assert.deepEqual(await api.stars(), [b.url, a.url]);
  await api.set(a, false);
  await change(a, "foreign", first.at, "中介已确认");
  const history = (await log())[a.url];
  assert.deepEqual(history.map(e => e.status), ["asked", "foreign"]);
  assert.equal((await change(a, null, first.at)).status, 409);
  assert.equal((await change(a, "taken", first.at)).status, 409);
  assert.deepEqual((await log())[a.url], history);
  await change(a, null, history[1].at);
  assert.deepEqual((await log())[a.url], [first]);
  await change(a, null, first.at);
  const remaining = await log();
  assert.deepEqual(Object.keys(remaining), [c.url]);
  await change(c, null, remaining[c.url][0].at);
  assert.equal(api.content(), initial);
});

test("申请标记拒绝非本机、越界、非法或混合写入，笔记损坏和回读不一致时报告失败", async () => {
  const api = await setup();
  const mark = { url: a.url, application: {status:"applied", note:""}, expected:null };
  for (const body of [{...mark, starred:true}, {...mark, expected:undefined}, {...mark, url:"https://example.org/other"},
    {...mark, application:{status:"invalid", note:""}}, {...mark, application:{status:"rented", note:"字".repeat(241)}},
    {...mark, application:{status:"taken", note:null}}]) assert.equal((await api.post(body)).status, 400);
  assert.equal((await api.post(mark, "https://example.org")).status, 403);
  assert.equal((await (await setup(undefined, true)).post(mark)).status, 404);
  assert.equal(api.writes(), 0);
  const broken = await setup(favoriteList().update(a, true) + "<!-- housing-applications -->\n");
  assert.equal((await broken.post(mark)).status, 502);
  assert.equal(broken.writes(), 0);
  const ignored = await setup(favoriteList().update(a, true), false, true);
  assert.equal((await ignored.post(mark)).status, 409);
});
