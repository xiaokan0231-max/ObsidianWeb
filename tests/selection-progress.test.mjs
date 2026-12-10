import assert from "node:assert/strict";
import test from "node:test";
import { buildSelectionProgress } from "../lib/selection-progress.ts";

const today = "2026-08-20";

function note(id, fields = {}, content = "# テスト") {
  return {
    path: `20_求職/テスト/${id}.md`, content, tags: [], stat: { ctime: 0, mtime: 0, size: 0 },
    frontmatter: { company: `株式会社テスト${id}`, ...fields },
  };
}

function job(id, fields = {}, content) {
  return note(id, {
    type: "job-case", status: "応募済", status_updated: today, case_id: id,
    formal_application_status: "verified", waiting_for: "company", ...fields,
  }, content);
}

test("明确书类筛选与企业复核可见，批量回执和单向联系不会升级", () => {
  const directScreening = job("x", { waiting_label: "書類選考結果の郵送待ち" });
  const genericReceipt = job("y", { access_state: "company_received", next_action: "企業の受領・書類選考結果を待つ。" });
  const recruiterAskedToApply = job("z", { origin: "scout", waiting_label: "応募受理" },
    "# テスト\n\n## ✅ 受理の確認\n\n採用担当からの依頼に従い、募集サイトから応募。\n\n## 推荐理由\n\n求人を確認した。");
  const outboundOnly = job("w", { origin: "scout", interest_contact_kind: "casual-message" });
  const recruiterReview = job("v", { origin: "scout" });
  const reviewProof = note("review-proof", {
    type: "todo", case_id: "v", status: "進行中", action_owner: "company", action_kind: "waiting",
    action_reviewed_at: today, action: "採用担当からの次の案内を待つ", action_source: "https://example.com/messages",
    action_reason: "採用担当から応募内容を順次確認中との返信があった。",
  });
  const draft = note("early-prep", { type: "interview-prep", case_id: "y", date: "2026-08-22", round: "一次面接" });
  const archive = { ...job("historical", { status: "内定" }), path: "90_归档/古い求人.md" };
  const items = buildSelectionProgress([directScreening, genericReceipt, recruiterAskedToApply, outboundOnly, recruiterReview, reviewProof, draft, archive], today);
  assert.deepEqual(Object.fromEntries(items.map(({ caseId, reason }) => [caseId, reason])), {
    x: "screening", z: "application-requested", v: "application-under-review",
  });
});

test("候选保持 JST 时间及全天值，同案确约替代候选，拒绝关闭案件", () => {
  const options = ["2026-08-22 16:00", "2026-08-21", "2026-08-22 16:00", "2026-08-19", "2026-08-22 10:00+08:00"];
  const candidate = job("a", { status: "書類通過", next_event_candidates: options });
  const confirmed = job("b", {
    status: "面接中", next_event_candidates: options, next_event_at: "2026-08-23 15:00", next_event_end_at: "2026-08-23 16:00", next_event_label: "一次面接",
  });
  const rejected = job("c", { status: "不採用", next_event_at: "2026-08-22 10:00", next_event_label: "一次面接" });
  const draft = note("a-draft", { type: "interview-prep", case_id: "a", date: "2026-08-21", round: "一次面接" });
  const byId = new Map(buildSelectionProgress([candidate, confirmed, rejected, draft], today).map((item) => [item.caseId, item]));
  assert.equal(byId.size, 2);
  assert.equal(byId.get("a").meeting.kind, "tentative");
  assert.equal(byId.get("a").meeting.date, "2026-08-21");
  assert.deepEqual(byId.get("a").candidates, [{ date: "2026-08-21", time: "" }, { date: "2026-08-22", time: "16:00" }]);
  assert.equal(byId.get("b").meeting.kind, "confirmed");
  assert.equal(byId.get("b").meeting.endTime, "16:00");
  assert.deepEqual(byId.get("b").candidates, []);
});

test("独立面谈待办已完成仍可保留选考线索，过去的预约本身不算已面谈", () => {
  const fields = {
    type: "todo", status: "完了", selection_status: "waiting", next_event_at: "2026-08-19 13:00",
    next_event_end_at: "2026-08-19 13:30", next_event_label: "カジュアル面談", meeting_topic: "開発エンジニア",
    action_reviewed_at: "2026-08-19", action_source: "https://example.com/messages",
  };
  const completed = note("completed", { ...fields, action_reason: "面談の実施を確認。" });
  const unconfirmed = note("unconfirmed", { ...fields, action_reason: "予定の記録のみ。" });
  const closed = note("closed", { ...fields, selection_status: "closed", action_reason: "面談の実施を確認。" });
  const [item, ...others] = buildSelectionProgress([completed, unconfirmed, closed], today);
  assert.equal(others.length, 0);
  assert.equal(item.notePath, completed.path);
  assert.equal(item.reason, "conversation-completed");
  assert.equal(item.meeting.kind, "completed");
  assert.equal(item.meeting.time, "13:00");
  assert.equal(item.position, "開発エンジニア");
});

test("长期未更新来自已记载日期，近期面试和两个岗位保持独立", () => {
  const company = "株式会社テスト";
  const stale = job("old", { company, status: "面接中", status_updated: "2026-07-01", waiting_label: "面接結果の連絡待ち" });
  const active = job("new", {
    company, status: "面接中", status_updated: "2026-07-01", next_event_at: "2026-08-24 09:00", next_event_label: "一次面接",
  });
  const [future, historical] = buildSelectionProgress([stale, active], today);
  assert.equal(future.stale, false);
  assert.equal(future.reason, "interview-scheduled");
  assert.equal(historical.stale, true);
  assert.equal(historical.reason, "interview-result");
  assert.equal(future.companyKey, historical.companyKey);
  assert.notEqual(future.caseId, historical.caseId);
});

test("同案待办的已确认面试进入该案件的阶段与日程", () => {
  const owner = job("confirmed-via-todo", { status: "書類通過", next_event_candidates: ["2026-08-24 14:00"] });
  const appointment = note("appointment", {
    type: "todo", case_id: "confirmed-via-todo", status: "進行中", company: owner.frontmatter.company,
    next_event_at: "2026-08-25 10:00", next_event_end_at: "2026-08-25 11:00", next_event_label: "二次面接",
  });
  const items = buildSelectionProgress([owner, appointment], today);
  assert.equal(items.length, 1);
  assert.equal(items[0].notePath, owner.path);
  assert.equal(items[0].reason, "interview-scheduled");
  assert.equal(items[0].meeting.kind, "confirmed");
  assert.equal(items[0].meeting.date, "2026-08-25");
  assert.equal(items[0].meeting.endTime, "11:00");
});

test("同案同时间同轮次的逐字稿和复盘在合并后仍确认面试完成", () => {
  const owner = job("a-owner", { status: "書類通過", next_event_at: `${today} 10:00`, next_event_label: "二次面接" });
  const fields = { case: `[[${owner.path}]]`, company: owner.frontmatter.company, date: today, time: "10:00", round: "二次面接" };
  for (const type of ["transcript", "review"]) {
    const evidence = note("z-evidence", { ...fields, type });
    const [item] = buildSelectionProgress([owner, evidence], today);
    assert.equal(item.reason, "interview-result", type);
    assert.equal(item.meeting.kind, "completed", type);
    assert.equal(item.meeting.time, "10:00", type);
  }
  for (const override of [{ time: "09:00" }, { round: "一次面接" }, { case: "[[另一个案件]]" }]) {
    const evidence = note("z-unmatched", { ...fields, type: "transcript", ...override });
    const [item] = buildSelectionProgress([owner, evidence], today);
    assert.equal(item.reason, "interview-scheduled", JSON.stringify(override));
    assert.equal(item.meeting.kind, "confirmed", JSON.stringify(override));
    assert.equal(item.meeting.time, "10:00", JSON.stringify(override));
  }
});

test("时间线合并同案邀约并保留历史资料、回复时间与反馈证据", () => {
  const owner = job("timeline", {
    status: "書類通過", applied_on: "2026-08-01", applied_at: "2026-08-01T14:08:09+09:00",
    next_event_candidates: ["2026-08-22 13:00"],
  }, `# テスト
## 2026-08-03 カジュアル面談の案内

採用担当から面談の案内を受信。

## 2026-08-08 10:15 JST：カジュアル面談実施

実際に面談を実施した。

## 2026-08-08 書類を提出

期限内に書類を提出した。

## 2026-08-17 書類通過・一次面接の案内

企業から書類通過の結果を受信。 [選考通知](https://example.com/result)

## 2026-08-20 一次面接の候補を回答

送信済みの本文を確認。`);
  const linked = note("invite", {
    type: "todo", case_id: "timeline", created: "2026-08-03", updated: "2026-08-05",
  }, `# 連絡履歴
8/3 09:30 JST、採用担当がカジュアル面談を案内した。[原会話](https://example.com/invite)`);
  const otherRole = note("unrelated-invite", {
    type: "todo", case_id: "other", company: owner.frontmatter.company,
  }, `# 連絡履歴
## 2026-08-02 オンライン面談の案内

同じ企業の別の職種。`);
  const [item] = buildSelectionProgress([owner, linked, otherRole], today);
  assert.deepEqual(item.timeline.map(entry => [entry.date, entry.kind, entry.time ?? "", Boolean(entry.completed)]), [
    ["2026-08-01", "application", "14:08", false],
    ["2026-08-03", "conversation", "09:30", false],
    ["2026-08-08", "conversation", "10:15", true],
    ["2026-08-08", "screening", "", false],
    ["2026-08-17", "screening", "", false],
    ["2026-08-20", "interview", "", false],
  ]);
  assert.equal(item.timeline[1].source, "https://example.com/invite");
  assert.equal(item.timeline[1].notePath, owner.path);
  assert.equal(item.timeline[4].source, "https://example.com/result");
  assert.equal(item.meeting.kind, "tentative");
  assert.equal(item.waitingFor, "company");
});

test("时间线只纳入可确定日期与真实事件，不读取准备、生成区和未来预约", () => {
  const owner = job("history-evidence", {
    status: "面接中", applied_on: "2026-08-01", formal_application_status: "unverified",
    next_event_at: "2026-08-24 10:00", next_event_label: "一次面接",
  }, `# テスト
## 2026-08-02 面接前の求人確認

## 2026-08-09 面接実施なし

## 2026-08-12 正式応募予定

<!-- generated:log 勿手改 -->
## 2026-08-13 内定通知
<!-- /generated -->

## 2026-08-16 同期:面接案内の状況

> ## 2026-08-18 二次面接確定

## 2026-08-21 最終面接の正式案内
`);
  const lackedCompletion = note("only-prep", {
    type: "interview-prep", case_id: "history-evidence", date: "2026-08-11", round: "一次面接",
  });
  const [item] = buildSelectionProgress([owner, lackedCompletion], today);
  assert.deepEqual(item.timeline, []);
  assert.equal(item.meeting.kind, "confirmed");
  assert.equal(item.meeting.date, "2026-08-24");
});

test("旧待办的短日期只能关联唯一的年份，并且新增记录不改变旧时间线节点标识", () => {
  const fields = {
    type: "todo", status: "完了", selection_status: "waiting", created: "2026-08-03",
    updated: "2026-08-19", action_reviewed_at: "2026-08-19", next_event_at: "2026-08-19 13:00",
    next_event_label: "カジュアル面談", action_reason: "面談の実施を確認。", action_source: "https://example.com/record",
  };
  const content = `# テスト
7/31 15:26 JST、カジュアルな交流を案内した。

## 8/19 JST：カジュアル面談実施

実際に面談を実施した。`;
  const [initial] = buildSelectionProgress([note("standalone", fields, content)], today);
  const [after] = buildSelectionProgress([note("standalone", fields, content + "\n\n## 2026-08-03 会社からの返信受領\n")], today);
  const [ambiguous] = buildSelectionProgress([note("standalone", { ...fields, created: "2025-07-01" }, content)], today);
  assert.deepEqual(initial.timeline.map(entry => entry.date), ["2026-07-31", "2026-08-19"]);
  assert.deepEqual(after.timeline.map(entry => entry.date), ["2026-07-31", "2026-08-03", "2026-08-19"]);
  assert.deepEqual(after.timeline.filter(entry => entry.date !== "2026-08-03").map(entry => entry.id), initial.timeline.map(entry => entry.id));
  assert.deepEqual(ambiguous.timeline.map(entry => entry.date), ["2026-08-19"]);
  assert.equal(ambiguous.timeline[0].completed, true);
});

test("同日不同时间的同类来信保留两个稳定节点", () => {
  const owner = job("same-day", { status: "面接中" }, `# テスト
## 2026-08-03 09:30 JST：一次面接の案内

## 2026-08-03 12:30 JST：一次面接の案内`);
  const [item] = buildSelectionProgress([owner], today);
  assert.deepEqual(item.timeline.map(entry => entry.time), ["09:30", "12:30"]);
  assert.equal(new Set(item.timeline.map(entry => entry.id)).size, 2);
});
