import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildInterviewReadModelRecords, INTERVIEW_RECORDS } from "../lib/interview-read-model.ts";
import { indexInterviewHistory } from "../lib/interview-history.ts";
import { loadAppModule } from "./helpers/render-tsx.mjs";

const today = "2026-11-01";
const note = (type, name, fields = {}) => ({
  path: `20_求職/テスト/${name}.md`, content: "# 面談\n\n## 要点\n本文です。", tags: [], stat: { mtime: 1 },
  frontmatter: { company: "株式会社テスト", case_id: "a", date: "2026-10-30", round: "カジュアル面談", type, ...fields },
});
const owner = note("job-case", "案件", { status: "面接中" });
const prep = note("interview-prep", "一次", { date: today, round: "一次面接", time: "15:00" });
const study = note("transcript-study", "面談 & 整理");
const raw = note("transcript", "逐字稿");
const first = note("interview-prep", "面談", { round: "カジュアル面談（30分）", session_status: "completed", time: "11:00" });

test("面谈到一次面试只投影同案历次资料链接，历史正文不进本场依赖", () => {
  const notes = [owner, prep, study, raw, first, note("job-case", "别的岗位", { case_id: "b" }),
    note("transcript-study", "别的岗位的面谈", { case_id: "b" }), note("transcript", "错误关联", { case: "[[不存在]]", case_id: "" })];
  const records = buildInterviewReadModelRecords(notes, { today });
  const context = (path) => records.find((r) => r.kind === INTERVIEW_RECORDS.context && r.key === path).value;
  assert.deepEqual(context(prep.path).history, [{ date: "2026-10-30", time: "11:00", round: "カジュアル面談",
    review: study.path, transcript: raw.path, prep: first.path }]);
  for (const n of [study, raw, first]) assert.ok(!context(prep.path).paths.includes(n.path));
  assert.equal(context(first.path).history, undefined);
});

test("同一天只取明确的前场，排除本场、未定时刻、未来和已取消的准备稿", () => {
  const morning = note("transcript", "上午", { date: today, time: "09:00" });
  const cancelled = note("interview-prep", "取消", { date: "2026-10-23", session_status: "cancelled" });
  const records = [owner, first, prep, cancelled, morning, ...["", "15:00", "17:00"].map((time) => note("transcript", time || "未定", { date: today, time }))];
  const history = indexInterviewHistory(records, [prep, first, cancelled], today)(prep);
  assert.deepEqual(history.map((item) => item.transcript || item.prep), [morning.path, first.path]);
});

test("同日两场记录不能共用一份归属不明的逐字稿", () => {
  const second = note("transcript-study", "另一场", { time: "14:00", session_id: "s2" });
  const early = note("transcript-study", "早场", { time: "09:00", session_id: "s1" });
  const records = indexInterviewHistory([owner, prep, raw, early, second], [prep], today)(prep);
  assert.equal(records.length, 3);
  assert.ok(!records.some((item) => item.review && item.transcript));
});

test("历次记录按完整路径在新标签页打开，空场次不占位", async () => {
  for (const locale of ["zh-CN", "ja"]) {
    const { default: History } = await loadAppModule("app/interview-history.tsx", { stubs: { "./ui-locale": { useUiLocale: () => ({ locale }) } } });
    assert.equal(renderToStaticMarkup(createElement(History, { entries: [] })), "");
    const entries = indexInterviewHistory([owner, first, prep, study, raw], [first, prep], today)(prep);
    const html = renderToStaticMarkup(createElement(History, { entries }));
    assert.ok(html.includes(locale === "ja" ? "逐語録" : "逐字稿"));
    assert.equal(html.match(/target="_blank"/g)?.length, 3);
    const links = [...html.matchAll(/href="([^"]+)"/g)].map((m) => new URL(m[1].replaceAll("&amp;", "&"), "https://example.com"));
    assert.deepEqual(links.map((link) => link.pathname), ["/interview/review", "/library", "/interview"]);
    assert.deepEqual(links.map((link) => Object.fromEntries(link.searchParams)), [{ review: study.path, panel: "source" }, { note: raw.path }, { prep: first.path }]);
  }
});

test("旧面谈标题括号内的选考流程说明不会把同场准备稿拆到另一行", () => {
  const oldPrep = note("interview-prep", "旧面谈", { round: "Web面談（選考フローでは1次選考）", session_status: "completed" });
  const oldStudy = note("transcript-study", "旧整理稿", { round: "Web面談" });
  const entries = indexInterviewHistory([owner, prep, oldPrep, oldStudy], [oldPrep, prep], today)(prep);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].prep, oldPrep.path);
  assert.equal(entries[0].review, oldStudy.path);
});
