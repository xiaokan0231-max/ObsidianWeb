import { parseCalendarCandidateStart } from "./calendar-candidates.ts";
import { interviewRound } from "./interview-round.ts";
import { jobStatusNote, normalizeJobStatus } from "./job-status.ts";
import { getString, getType, stripFrontmatter, type Note } from "./notes.ts";

export type SelectionTimelineKind = "contact" | "application" | "screening" | "conversation" | "interview" | "offer" | "update";

export type SelectionTimelineEntry = {
  id: string;
  date: string;
  time?: string;
  endTime?: string;
  completed?: boolean;
  title: string;
  kind: SelectionTimelineKind;
  detail: string;
  notePath: string;
  source: string;
};

type CompletedSession = {
  date: string;
  time: string;
  endTime?: string;
  label: string;
  note: Note;
};

type Evidence = Omit<SelectionTimelineEntry, "id"> & { round?: string; headingTime?: string };

const NOT_A_MILESTONE = /^(?:同期|同步|今後の|原会話再確認|原会話を回読)|^(?:午前|午後)の確認$|(?:面談|面接)前の(?:求人|準備|確認)|(?:事前|明日)の準備|未(?:返信|回答|着|通過|送付|提出|確定)|準備(?:資料|稿)|模擬(?:面接|面談)|模拟(?:面试|面谈)|回読(?:だけ|のみ)|(?:案内|結果|実施)(?:が|は)?(?:ない|なし)|(?:実施|提出|送信|回答|返信)していない|(?:予定|方針|検討)$/u;
const COMPLETED = /(?:面談|面接|面谈|面试)(?:の)?(?:実施|完了|举行|完成)|(?:実施|完了)済み/u;
const APPLICATION = /(?:正式)?(?:応募|エントリー)(?:を)?(?:した|済|完了|受理|受付|提出|送信)|(?:正式応募|正式エントリー)$|応募[・／]受理|(?:正式)?(?:投递|申请|应募)(?:已|完成|成功|受理|已提交)|已(?:投递|申请)/u;
const CONTACT = /(?:スカウト|Scout|原会話|採用担当|企業|人事|先方|本人|こちら|候補|案内|返信).{0,36}(?:受信|受領|返信|回答|送信|打診|届いた|受けた|受け取り|案内した|連絡した)|(?:受信|返信|回答)(?:済み|した)|邀约|邀請|企业来信|已回复|回复了/iu;

function read(note: Note, field: string) {
  return getString(note.frontmatter[field]).trim();
}

function calendarDay(value: string) {
  return parseCalendarCandidateStart(value.replace("T", " "))?.date ?? "";
}

function kindOf(title: string): SelectionTimelineKind | null {
  if (NOT_A_MILESTONE.test(title)) return null;
  if (/内定(?:通知|獲得|承諾|面談|の連絡)|内定$|オファー(?:通知|面談)|录用通知/u.test(title)) return "offer";
  if (/(?:書類|书类)(?:選考|选考|筛选|審査)?(?:の)?(?:通過|通过|合格|免除|結果|结果)|(?:書類|资料|履歴書).{0,18}(?:提出|送付|提交)/u.test(title)) return "screening";
  if (COMPLETED.test(title) && /面談|面谈/u.test(title)) return "conversation";
  if (/(?:面接|面试).{0,27}(?:案内|連絡|調整|確定|実施|経過|回答|返信|候補|結果|通過|确认|候选|通知|举行)/u.test(title)) return "interview";
  if (/(?:面談|面谈|交流|情報交換).{0,30}(?:案内|連絡|調整|確定|実施|回答|希望|返信|候補|打診|邀約|确认|通知|举行)|日程(?:調整と)?確定/u.test(title)) return "conversation";
  if (APPLICATION.test(title)) return "application";
  if (CONTACT.test(title) || /(?:を|に|へ)(?:返信|案内|送信)(?:した|$)/u.test(title)) return "contact";
  if (/(?:書類|同意書|署名|質問|补件).{0,25}(?:依頼|要請|提出|送付|回答|返信|已答复)|(?:追加|補足|照会).{0,20}(?:返信|確認|回答|送信)|(?:同意|出席|社内SE|書類提出).{0,18}(?:確定|返信|送信|提出)/u.test(title)) return "update";
  return null;
}

function plain(value: string) {
  return value
    .replace(/!\[\[[^\]\n]+\]\]/gu, "")
    .replace(/\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/gu, (_, target, label) => label || target)
    .replace(/\[([^\]\n]+)\]\(https?:\/\/[^\s)]+\)/gu, "$1")
    .replace(/<!--.*?-->/gu, "")
    .replace(/https?:\/\/[^\s)]+/gu, "")
    .replace(/[*`]/gu, "")
    .replace(/\s+/gu, " ").trim();
}

export function selectionEvidenceLink(value: string) {
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password ? url.href : "";
  } catch {
    return "";
  }
}

function linkedEvidence(value: string) {
  for (const match of value.matchAll(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/gu)) {
    if (!/原文|原会話|原メール|受信|通知|企業返信|送信|SENT|応募メッセージ|確定メッセージ|証拠/iu.test(match[1]) ||
      /参加|接続先|Zoom|Meet|求人原文|送信前/iu.test(match[1])) continue;
    const source = selectionEvidenceLink(match[2]);
    if (source) return source;
  }
  return "";
}

function excerpt(value: string) {
  const paragraph = value.trim().split(/\r?\n\s*\r?\n/u).map(plain).find(Boolean) ?? "";
  return paragraph.length > 340 ? paragraph.slice(0, 339) + "…" : paragraph;
}

function identityDate(day: string, recorded: string[]) {
  if (day.length === 10) return calendarDay(day);
  if (!recorded.length) return "";
  const [month, date] = day.split("/");
  const earliest = new Date(recorded[0] + "T00:00:00Z");
  // 旧记录常在建档前数日收到邀请。只在案件记载日期附近选唯一年份，不把陈年短日期挪到今年。
  earliest.setUTCDate(earliest.getUTCDate() - 31);
  const first = earliest.toISOString().slice(0, 10);
  const last = recorded[recorded.length - 1];
  const candidates = [];
  for (let year = Number(first.slice(0, 4)); year <= Number(last.slice(0, 4)); year += 1) {
    const candidate = calendarDay(`${year}-${month.padStart(2, "0")}-${date.padStart(2, "0")}`);
    if (candidate >= first && candidate <= last) candidates.push(candidate);
  }
  return candidates.length === 1 ? candidates[0] : "";
}

function datedText(value: string, recorded: string[]) {
  const match = value.normalize("NFKC").match(/^(20\d{2}-\d{2}-\d{2}|\d{1,2}\/\d{1,2})(?![\d/])(?:\s+([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?\s+JST\b)?(?:\s+JST\b)?[\s:、・，-]*(.+)$/u);
  if (!match) return null;
  const date = identityDate(match[1], recorded);
  if (!date) return null;
  return { date, time: match[2] ? match[2].padStart(2, "0") + ":" + match[3] : "", text: match[4] };
}

function sections(note: Note) {
  const records: { heading: string; lines: string[]; }[] = [{ heading: "", lines: [] }];
  let fenced = false;
  let comment = false;
  let generated = false;
  for (const line of stripFrontmatter(note.content).split(/\r?\n/u)) {
    // 示例、模板、生成区块和引用不构成已发生的证据。
    if (/^\s*(?:```|~~~)/u.test(line)) { fenced = !fenced; continue; }
    if (fenced) continue;
    if (line.includes("<!-- generated:")) generated = true;
    if (generated) {
      if (line.includes("<!-- /generated")) generated = false;
      continue;
    }
    if (line.includes("<!--")) comment = true;
    if (comment) {
      if (line.includes("-->")) comment = false;
      continue;
    }
    if (/^\s*>/u.test(line)) continue;
    const heading = line.match(/^#{1,6}\s+(.+)$/u);
    if (heading) records.push({ heading: heading[1], lines: [] });
    else records.at(-1)!.lines.push(line);
  }
  return records;
}

function bodyEvidence(note: Note, today: string): Evidence[] {
  const recorded = [
    "created", "updated", "status_updated", "source_date", "applied_on", "interest_contact_on", "action_reviewed_at", "interview_date",
  ].map(key => calendarDay(read(note, key))).filter(day => day && day <= today).sort();
  const evidence: Evidence[] = [];
  for (const { heading, lines } of sections(note)) {
    const dated = datedText(heading, recorded);
    if (dated) {
      const title = plain(dated.text);
      const kind = kindOf(title);
      const detail = lines.join("\n");
      if (kind && dated.date <= today) {
        evidence.push({ date: dated.date, time: dated.time, title, kind, detail: excerpt(detail), notePath: note.path,
          source: linkedEvidence(detail), completed: COMPLETED.test(title), round: interviewRound(title), headingTime: dated.time });
      }
      continue;
    }
    // 首次来信不一定有标题；只读日期开头的实际收发记录，不从正文里的预约时间倒推。
    if (/准备|準備|推荐|推薦|评分|採点|要件|面談前|職種判定|调研|調査|検討|复盘|復盤|今後/u.test(heading)) continue;
    for (const line of lines) {
      const recordedLine = datedText(line.trim().replace(/^(?:[-*]\s+)?\*{0,2}/u, ""), recorded);
      if (!recordedLine || recordedLine.date > today) continue;
      const firstSentence = plain(recordedLine.text).replace(/^(?:に|の)\s*/u, "").split("。")[0];
      const kind = kindOf(firstSentence);
      if (!kind || firstSentence.length > 135) continue;
      if (kind !== "contact" && !recordedLine.time) continue;
      evidence.push({ date: recordedLine.date, time: recordedLine.time, title: firstSentence.length <= 46 ? firstSentence : "",
        kind, detail: excerpt(recordedLine.text), notePath: note.path, source: linkedEvidence(recordedLine.text),
        completed: COMPLETED.test(firstSentence), round: interviewRound(firstSentence) });
    }
  }
  return evidence;
}

function formalApplication(note: Note, today: string): Evidence | null {
  const date = calendarDay(read(note, "applied_on"));
  const status = normalizeJobStatus(read(note, "status"));
  if (!date || date > today || !status || status === "未応募" || read(note, "formal_application_status") !== "verified") return null;
  const at = read(note, "applied_at").match(/^(20\d{2}-\d{2}-\d{2})[T ]((?:[01]\d|2[0-3]):[0-5]\d)(?::[0-5]\d)?(?:\+09:00|\s+JST)?$/u);
  return { date, time: at?.[1] === date ? at[2] : "", title: "", kind: "application", detail: read(note, "channel"),
    notePath: note.path, source: "" };
}

function completedSession(session: CompletedSession, today: string): Evidence | null {
  if (!calendarDay(session.date) || session.date > today) return null;
  const round = interviewRound(session.label);
  const kind = round === "casual" || /面談|面谈/u.test(session.label) && !round ? "conversation" : "interview";
  return { date: session.date, time: session.time, endTime: session.endTime, title: "", kind, detail: session.label,
    notePath: session.note.path, source: selectionEvidenceLink(read(session.note, "action_source")), completed: true, round };
}

function addStructured(evidence: Evidence[], entry: Evidence | null) {
  if (!entry) return;
  const same = evidence.filter(existing => existing.date === entry.date && existing.kind === entry.kind &&
    (entry.completed ? existing.completed && (!entry.round || !existing.round || entry.round === existing.round) &&
      (!entry.time || !existing.time || entry.time === existing.time) : true));
  if (same.length === 1) {
    // 正文的进展标题较易读；结构化证据补足确切时刻。
    same[0].time ||= entry.time;
    same[0].endTime ||= entry.endTime;
  } else if (!same.length) {
    evidence.push(entry);
  }
}

function equivalentAction(entry: Evidence) {
  const text = entry.title || entry.detail;
  if (entry.completed) return "meeting-held";
  if (entry.kind === "application") return "applied";
  if (entry.kind === "offer" && /内定通知|オファー通知|录用通知/u.test(text)) return "offer-received";
  if (entry.kind === "screening" && /通過|通过|免除|合格/u.test(text)) return "screening-decision";
  if (entry.kind === "conversation" || entry.kind === "interview") {
    if (/確定|确认/u.test(text) && !/候補|候选|確定待/u.test(text)) return "meeting-booked";
    if (/案内|邀約|邀约|打診/u.test(text) && !/候補.*(?:返信|回答|送信)|候选.*(?:回复|回答)/u.test(text)) return "meeting-invite";
  }
  if (entry.kind === "update" && /依頼|要請/u.test(text)) return "document-request";
  return "";
}

function stableIdentity(entry: Evidence) {
  return JSON.stringify([entry.notePath, entry.date, entry.kind, entry.title || entry.detail, entry.headingTime ?? entry.time]);
}

function mergeRelatedEvidence(evidence: Evidence[]) {
  const remaining = [...evidence];
  const curated = evidence.filter(entry => entry.headingTime !== undefined);
  for (const preferred of curated) {
    if (!remaining.includes(preferred)) continue;
    const action = equivalentAction(preferred);
    if (!action) continue;
    const matches = remaining.filter(entry => entry !== preferred && (entry.headingTime === undefined || entry.notePath !== preferred.notePath) &&
      entry.date === preferred.date && entry.kind === preferred.kind && equivalentAction(entry) === action &&
      (!entry.round || !preferred.round || entry.round === preferred.round) &&
      (!entry.time || !preferred.time || entry.time === preferred.time));
    // 同日可能确实有多封邀约或不同场次，只有能唯一配对时才合并。
    if (matches.length !== 1) continue;
    const matched = matches[0];
    preferred.time ||= matched.time;
    preferred.endTime ||= matched.endTime;
    preferred.source ||= matched.source;
    remaining.splice(remaining.indexOf(matched), 1);
  }
  return remaining;
}

/** 只按已记录的通知和实况画历史；当前候选和未来安排由详情的当前状态单独展示。 */
export function buildSelectionTimeline(note: Note, relatedTodos: Note[], sessions: CompletedSession[], today: string): SelectionTimelineEntry[] {
  const evidence = mergeRelatedEvidence([note, ...relatedTodos].flatMap(source => bodyEvidence(source, today)));
  if (getType(note) === "job-case") {
    addStructured(evidence, formalApplication(note, today));
    const date = calendarDay(read(note, "interest_contact_on"));
    if (date && date <= today) addStructured(evidence, {
      date, title: "", kind: "contact", detail: "", notePath: note.path, source: "",
    });
    const state = normalizeJobStatus(read(note, "status"));
    const changed = calendarDay(read(note, "status_updated"));
    // 只补明确结果；不把例行更新或准备日期当作一条选考历史。
    if (changed && changed <= today && (state === "書類通過" || state === "内定")) {
      const kind = state === "内定" ? "offer" : "screening";
      // 一段状态的最新编辑可能对应后续排期，已记录明确结果时保留原通知日。
      const historicalResult = evidence.some(entry => entry.kind === kind &&
        (kind === "offer" ? /内定(?:通知|獲得)|录用通知/u : /通過|通过|合格|免除/u).test(entry.title));
      if (!historicalResult) addStructured(evidence, {
        date: changed, title: state, kind, detail: jobStatusNote(read(note, "status")), notePath: note.path, source: "",
      });
    }
  }
  for (const session of sessions) addStructured(evidence, completedSession(session, today));

  const unique = new Map<string, Evidence>();
  for (const entry of evidence) {
    const key = JSON.stringify([entry.date, entry.time || "", entry.kind, entry.title || entry.detail.slice(0, 100)]);
    const previous = unique.get(key);
    if (!previous || !previous.source && entry.source) unique.set(key, entry);
  }
  return [...unique.values()]
    .sort((left, right) => left.date.localeCompare(right.date) ||
      (left.time || "99:99").localeCompare(right.time || "99:99"))
    .map(entry => {
      const { date, time, endTime, completed, title, kind, detail, notePath, source } = entry;
      return { id: stableIdentity(entry), date, time, endTime, completed, title, kind, detail, notePath, source };
    });
}
