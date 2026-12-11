import assert from "node:assert/strict";
import test from "node:test";
import { buildJobSyncRuns } from "../lib/job-sync-runs.ts";
import { buildRecentProgress } from "../lib/recent-progress.ts";
import { includePublishedNote } from "../lib/vault-boundary.mjs";
import { noteInVaultScope } from "../lib/vault-scope.ts";

const TODAY = "2026-11-05";
const FOLDER = "20_求職/_応募書類/";
const REPORT = `${FOLDER}${TODAY}_求職情報同期記録.md`;
const ROW = {
  kind: "opportunity", company: "株式会社テスト", position: "Java", summary: "企業から面談の打診",
  source: "https://example.test/messages/81?EntryID=99",
};

function note(path, fields = {}) {
  return {
    path, content: "SECRET_BODY", tags: [],
    stat: { mtime: 0, ctime: 0, size: 0 },
    frontmatter: { type: "job_platform_sync", publish: false, ...fields },
  };
}

function run(fields = {}, filename = "batch.md") {
  return note(`${FOLDER}_同步更新/${filename}`, {
    status: "completed",
    sync_at: `${TODAY}T08:31:10+09:00`,
    sync_items: [ROW],
    sync_report: REPORT,
    ...fields,
  });
}

test("从 activity 中的私有运行记录提取允许展示的字段，历史正文不产生事件", () => {
  const log = run({ sync_items: [{ ...ROW, next: "確認を待つ", draft: "SECRET_DRAFT" }], comments: "SECRET_COMMENT" });
  const report = note(REPORT, { status: "completed" });
  assert.equal(noteInVaultScope(log, "activity"), true);
  assert.equal(includePublishedNote(log), false);

  const [projected] = buildJobSyncRuns([log, report], TODAY);
  assert.deepEqual({ ...projected, id: undefined, items: projected.items.map((row) => ({ ...row, id: undefined })) }, {
    id: undefined, at: `${TODAY}T08:31:10+09:00`, day: TODAY, time: "08:31",
    status: "completed", items: [{ ...ROW, id: undefined, next: "確認を待つ" }], coverage: [], reportPath: REPORT,
  });
  assert.doesNotMatch(JSON.stringify(projected), /SECRET_|batch\.md/);
  assert.deepEqual(buildJobSyncRuns([report], TODAY), []);
});

test("按运行时间排序，拒绝逾期之外的未来时间、无效日期和不明确的完成状态", () => {
  const first = run({ sync_at: "2026-11-04T23:45:00+09:00" }, "first.md");
  const newest = run({ sync_at: `${TODAY}T15:05+09:00`, status: "saved", sync_items: [] }, "latest.md");
  const now = buildJobSyncRuns([
    run(),
    first,
    newest,
    run({ sync_at: "2026-11-06T01:00:00+09:00" }, "future.md"),
    run({ sync_at: "2026-02-29T07:00:00+09:00" }, "impossible-date.md"),
    run({ sync_at: `${TODAY}T24:00:00+09:00` }, "impossible-time.md"),
    run({ sync_at: `${TODAY}T08:05:00+08:00` }, "wrong-zone.md"),
    run({ status: "unknown" }, "unknown.md"),
  ], TODAY);
  assert.deepEqual(now.map(({ day, time }) => [day, time]), [
    [TODAY, "15:05"], [TODAY, "08:31"], ["2026-11-04", "23:45"],
  ]);
  assert.equal(now[0].status, "partial");
  assert.deepEqual(now[0].items, []);
  assert.deepEqual(buildJobSyncRuns([newest], "not-a-date"), []);
});

test("同批去重同时保留同一会话的不同结果，并忽略同批副本", () => {
  const rows = [
    ROW,
    { ...ROW, summary: "  企業から面談の打診\n", next: "企業の返信待ち" },
    { ...ROW, kind: "reply", summary: "選考希望を返信済み" },
    { ...ROW, kind: "update", summary: "面談の日程を受信" },
    { ...ROW, kind: "update", summary: "面談の日程変更を受信" },
  ];
  const original = run({ sync_items: rows }, "original.md");
  const copy = run({ sync_items: rows }, "copy.md");
  const [projected] = buildJobSyncRuns([original], TODAY);
  assert.deepEqual(projected.items.map(({ kind }) => kind), ["opportunity", "reply", "update", "update"]);
  assert.equal(projected.items[0].next, "企業の返信待ち");
  assert.deepEqual(buildJobSyncRuns([original, original], TODAY), [projected]);
  assert.equal(buildJobSyncRuns([original, copy], TODAY).length, 1);
  assert.equal(new Set(projected.items.map(({ id }) => id)).size, 4);
});

test("拒绝不安全的来源、绝对路径和非本批日报，局部损坏保持部分核对", () => {
  const statuses = [
    "https://username:password@example.test/message",
    "https://example.test/message?api_key=SECRET_KEY",
    "https://example.test/message?token=SECRET_TOKEN",
    "https://example.test/message with spaces",
    "https:\\\\example.test",
    "http://example.test/message",
    "javascript:alert(1)",
  ];
  const report = note(REPORT, { private: true, status: "completed" });
  const rows = [
    ROW,
    ...statuses.map((source) => ({ ...ROW, source })),
    { ...ROW, kind: "sent-via-draft" },
    { ...ROW, summary: " " },
    { ...ROW, company: { value: "not a scalar" } },
    null,
  ];
  const [projected] = buildJobSyncRuns([run({ sync_items: rows, sync_coverage: [" Green  ", "Green", 42] }), report], TODAY);
  assert.equal(projected.status, "partial");
  assert.deepEqual(projected.coverage, ["Green"]);
  assert.equal(projected.items.length, 1);
  assert.equal(projected.reportPath, undefined);
  assert.doesNotMatch(JSON.stringify(projected), /SECRET_/);

  const unsafe = run({ sync_report: `/${REPORT}` });
  assert.equal(buildJobSyncRuns([unsafe, note(REPORT)], TODAY)[0].reportPath, undefined);
  assert.equal(buildJobSyncRuns([run({ sync_items: [] })], TODAY)[0].status, "completed");
});

test("可核实的记录始终来自专用目录且不显示 private、internal 或归档笔记", () => {
  assert.deepEqual(buildJobSyncRuns([
    run({ private: true }),
    run({ visibility: " INTeRNAL " }, "hidden.md"),
    run({ type: "note" }, "unrelated.md"),
    note(`90_归档/${run().path}`, run().frontmatter),
    run({}, "../unsafe.md"),
    note(`${FOLDER}写在日报之外.md`, run().frontmatter),
  ], TODAY), []);
});

test("同步批次不会在旧进展历史中与原日报重复出现", () => {
  const report = note(REPORT, { date: TODAY, status: "completed" });
  const batch = run({ date: TODAY });
  assert.equal(buildJobSyncRuns([batch, report], TODAY).length, 1);
  assert.equal(buildRecentProgress([batch, report], TODAY).entries.filter(entry => entry.sourceType === "platform-sync").length, 1);
});
