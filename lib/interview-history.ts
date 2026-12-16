import { interviewNoteTime } from "./calendar-interview.ts";
import { interviewSessionOwner } from "./interview-outcome.ts";
import { interviewRound } from "./interview-round.ts";
import { getString, getType, type Note } from "./notes.ts";

export type InterviewHistoryEntry = {
  date: string;
  time: string;
  round: string;
  review?: string;
  transcript?: string;
  prep?: string;
};

const validDate = /^\d{4}-\d{2}-\d{2}$/;
const kinds = ["review", "transcript", "prep"] as const;

function session(note: Note) {
  const date = getString(note.frontmatter.date);
  const round = getString(note.frontmatter.round);
  const primary = round.split(/[（(]/)[0].trim();
  const kind = getType(note) === "transcript-study" ? "review" : getType(note) === "transcript" ? "transcript" : "prep";
  return { note, kind, date, round, time: interviewNoteTime(note, date), id: getString(note.frontmatter.session_id),
    stage: interviewRound(primary) || primary } as const;
}

type Session = ReturnType<typeof session>;

function sameSession(a: Session, b: Session) {
  if (a.date !== b.date || (a.time && b.time && a.time !== b.time)) return false;
  if (a.id && b.id) return a.id === b.id;
  return !a.stage || !b.stage || a.stage === b.stage;
}

/** 用复盘页的归属规则串起面谈和后续面试。只投影路径，历史正文留到点击后再读。 */
export function indexInterviewHistory(notes: Note[], preps: Note[], today: string) {
  const byOwner = new Map<string, Session[]>();
  const ownerByPrep = new Map<string, string>();
  const materials = notes.filter((note) => ["transcript-study", "transcript"].includes(getType(note)));
  for (const note of [...materials, ...preps]) {
    const owner = interviewSessionOwner(note, notes);
    if (!owner) continue;
    const item = session(note);
    if (item.kind === "prep") ownerByPrep.set(note.path, owner.path);
    if (!validDate.test(item.date) || item.date > today || note.frontmatter.session_status === "cancelled") continue;
    const group = byOwner.get(owner.path) ?? [];
    group.push(item);
    byOwner.set(owner.path, group);
  }

  return (prep: Note): InterviewHistoryEntry[] => {
    const current = session(prep);
    const group = byOwner.get(ownerByPrep.get(prep.path) ?? "") ?? [];
    const earlier = group.filter((item) => {
      if (item.note === prep || (current.id && current.id === item.id)) return false;
      if (!validDate.test(current.date)) return item.date < today;
      return item.date < current.date || (item.date === current.date && item.time && item.time < current.time);
    });
    const entries: InterviewHistoryEntry[] = [];
    const used = new Set<Note>();
    // 旧稿可能缺少场次编号或时间；只有双向唯一时，才把同一天的不同材料放在一行。
    for (const item of earlier.sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind))) {
      if (used.has(item.note)) continue;
      if (item.kind === "prep" && item.note.frontmatter.session_status !== "completed") continue;
      const entry: InterviewHistoryEntry = { date: item.date, time: item.time, round: item.round, [item.kind]: item.note.path };
      const linked = [item];
      used.add(item.note);
      for (const kind of kinds) {
        if (kind === item.kind) continue;
        const matches = earlier.filter((other) => other.kind === kind && linked.every((part) => sameSession(part, other)));
        if (matches.length !== 1 || used.has(matches[0].note)) continue;
        const match = matches[0];
        if (earlier.some((other) => other !== item && other.kind === item.kind && sameSession(match, other))) continue;
        entry[kind] = match.note.path;
        entry.round ||= match.round;
        entry.time ||= match.time;
        used.add(match.note);
        linked.push(match);
      }
      entries.push(entry);
    }
    return entries.sort((a, b) => b.date.localeCompare(a.date) || b.time.localeCompare(a.time));
  };
}
