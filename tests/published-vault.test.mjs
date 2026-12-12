import assert from "node:assert/strict";
import test from "node:test";
import { createPublishedVaultReader } from "../lib/server/published-vault.ts";
import { publishedRequestResponse } from "../lib/server/published-access.ts";
import { sealAsset } from "../lib/server/sealed-assets.ts";
import { loadAppModule } from "./helpers/render-tsx.mjs";

const note = { path: "例.md", content: "# 内容", stat: { ctime: 1, mtime: 2, size: 10 }, tags: [], frontmatter: { type: "note" } };
const data = { schemaVersion: 2, publishedAt: "2026-01-01T00:00:00Z", scopes: { all: ["one.json"], jobs: [] }, chunks: { [note.path]: "one.json" } };

test("published reads use a single cloud snapshot with no local service", async () => {
  let calls = 0;
  const reader = createPublishedVaultReader(async () => { calls++; return data; }, async () => [note]);
  const [all, one] = await Promise.all([reader.readAll(), reader.readNote(note.path)]);
  assert.deepEqual(all, [note]);
  assert.deepEqual(one, note);
  assert.equal(calls, 2, "冷读请求不会共享另一个请求的未完成 I/O");
  assert.deepEqual(await reader.readAll("jobs"), []);
  assert.equal(calls, 2, "后续请求复用同一份解析完成的快照");
  await assert.rejects(reader.readNote("不存在.md"), /returned 404/);
});
test("failed or invalid snapshots retry rather than caching an empty result", async () => {
  let calls = 0;
  const reader = createPublishedVaultReader(async () => ++calls === 1 ? {} : data, async () => [note]);
  await assert.rejects(reader.readAll(), /格式无效/);
  assert.deepEqual(await reader.readAll(), [note]);
});

test("发布笔记列目录只读清单，逐篇查询可同时读取轮换前后封存的资源", async () => {
  const old = "12".repeat(32), next = "34".repeat(32);
  const seal = (value, key) => sealAsset(new TextEncoder().encode(JSON.stringify(value)), key);
  const files = new Map([
    ["manifest.json", await seal(data, next)],
    ["one.json", await seal([note], old)],
  ]);
  const calls = [];
  const env = {
    SITE_ASSET_SECRET: old, SITE_ASSET_SECRET_NEXT: next,
    ASSETS: { async fetch(request) {
      const name = new URL(request.url).pathname.split("/").pop();
      calls.push(name);
      return new Response(files.get(name), { status: files.has(name) ? 200 : 404 });
    } },
  };
  const reader = await loadAppModule("lib/server/obsidian.ts", {
    stubs: { "cloudflare:workers": { env }, "./codex-bridge.ts": {} },
    globals: { process: { env: { OBSIDIAN_DATA_SOURCE: "published" } } },
  });
  assert.deepEqual(await reader.listMarkdownFiles("例"), [note.path]);
  assert.deepEqual(await reader.listMarkdownFiles("其他"), []);
  assert.deepEqual(calls, ["manifest.json"]);
  assert.deepEqual(await reader.readNote(note.path), note);
  assert.deepEqual(calls, ["manifest.json", "one.json"]);
});
test("public visitors cannot write or generate through any API", async () => {
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    const response = publishedRequestResponse(new Request("https://example.com/api/review/deep", { method }), true);
    assert.equal(response.status, 403);
  }
  assert.equal(publishedRequestResponse(new Request("https://example.com/api/vault"), true), null);
  assert.equal(publishedRequestResponse(new Request("https://example.com/api/review/deep", { method: "POST" }), false), null);
  assert.match(await publishedRequestResponse(new Request("https://example.com/robots.txt"), true).text(), /Disallow: \//);
});

test("咨询目录同时读取面试和案件时，各范围重叠的分片只取一次", async () => {
  const calls = [];
  const items = {
    "shared.json": [{ ...note, path: "共同.md" }],
    "prep.json": [{ ...note, path: "面试.md" }],
    "jobs.json": [{ ...note, path: "案件.md" }],
  };
  const reader = createPublishedVaultReader(async () => ({
    ...data, scopes: { all: Object.keys(items), interview: ["shared.json", "prep.json"], jobs: ["shared.json", "jobs.json"] },
  }), async file => { calls.push(file); return items[file]; });
  const { loadConsultationNotes } = await loadAppModule("lib/server/consultation-library.ts", {
    stubs: { "./obsidian": { readAllNotes({ scope }) { return reader.readAll(scope); } } },
  });
  const notes = await loadConsultationNotes(true);
  assert.deepEqual(notes.map(item => item.path), ["共同.md", "面试.md", "案件.md"]);
  assert.deepEqual(calls, ["shared.json", "prep.json", "jobs.json"]);
});
