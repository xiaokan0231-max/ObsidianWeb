"use client";

import "./styles/housing-application.css";
import { useEffect, useId, useRef, useState } from "react";
import {
  applicationLabel, applicationOptions, applicationStatuses, isClosed, noteLimit,
  type ApplicationChange, type ApplicationDraft, type ApplicationFilterKey, type ApplicationStatus,
} from "../lib/housing-application";
import type { Rental } from "../lib/housing";
import { RentalDialog } from "./housing-dialog";
import { RentalIcon } from "./housing-icons";
import { useUiLocale } from "./ui-locale";

const recordedAt = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});
function MarkIcon({ status }: { status?: ApplicationStatus }) {
  if (!isClosed(status) && status !== "approved") return <RentalIcon name="paper" size={15} />;
  return <svg aria-hidden="true" width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <path d={status === "approved" ? "M3 10l5 5 9-10" : "M5 5l10 10M15 5 5 15"} />
  </svg>;
}

export function ApplicationMark({ row, disabled, onOpen }: { row: Rental; disabled: boolean; onOpen: (row: Rental) => void }) {
  const ja = useUiLocale().locale === "ja";
  const { status, history, archived } = row.application!;
  const last = history.at(-1);
  const name = ja ? "申込状況" : "申请状态";
  const text = status ? applicationLabel(status, ja) : archived ? (ja ? "記録を追加" : "补录状态") : name;
  const title = [archived && applicationLabel("archived", ja), text, last ? recordedAt.format(new Date(last.at))
    : status && (ja ? "物件情報より" : "来自房源资料"), last?.note].filter(Boolean).join(" · ");
  return <button type="button" className="rent-application" data-state={status ?? "none"}
    title={title} aria-label={[name, row.name, status && text].filter(Boolean).join(" · ")} aria-haspopup="dialog"
    disabled={disabled} onClick={() => onOpen(row)}>
    <MarkIcon status={status} />{text}<RentalIcon name="chevron" size={12} />
  </button>;
}

export function ApplicationEditor({ row, saving, onSave, onClose }: {
  row: Rental; saving: boolean; onSave: (change: ApplicationChange) => Promise<boolean>; onClose: () => void;
}) {
  const ja = useUiLocale().locale === "ja";
  // 以打开时看到的最后一条为准，轮询不能在编辑过程中替换正在撤销的记录。
  const { history, source, archived } = row.application!;
  const last = history.at(-1);
  const [status, setStatus] = useState<ApplicationStatus | undefined>(last?.status ?? source);
  const [note, setNote] = useState("");
  const [failed, setFailed] = useState(false);
  const changed = status && (status !== last?.status || (!!note.trim() && note.trim() !== last?.note));
  async function save(application: ApplicationDraft | null) {
    if (await onSave({ url: row.url, application, expected: last?.at ?? null })) onClose();
    else setFailed(true);
  }
  return <RentalDialog compact title={ja ? "申込状況" : "申请状态"} onClose={onClose}>
    <form className="rent-application-form" onSubmit={event => {
      event.preventDefault();
      if (status && changed && !saving) void save({ status, note: note.trim() });
    }}>
      <h3><span>#{row.rank}</span> {row.name}</h3>
      {(archived || source) && <p>{[archived && (ja ? "候補外" : "历史房源，当前不在候选中"),
        source && (ja ? "物件情報では " : "房源资料显示") + applicationLabel(source, ja)].filter(Boolean).join(" · ")}</p>}
      <fieldset disabled={saving}>
        <legend className="sr-only">{ja ? "現在の状況" : "当前状态"}</legend>
        {applicationStatuses.map(key => <label key={key} data-state={key}>
          <input type="radio" name="application" checked={status === key} onChange={() => setStatus(key)} />
          <MarkIcon status={key} />{applicationLabel(key, ja)}
        </label>)}
      </fieldset>
      <label className="rent-feedback-note">{ja ? "仲介会社からの連絡（任意）" : "中介反馈（选填）"}
        <textarea rows={2} maxLength={noteLimit} value={note} onChange={e => setNote(e.target.value)}
          placeholder={ja ? "理由や次の確認事項を記録" : "例如，已有一人申请，可以排第二顺位"} />
      </label>
      {history.length > 0 && <section className="rent-log">
        <h4>{ja ? "記録履歴（日本時間）" : "跟进记录（日本时间）"}</h4>
        <ol>{[...history].reverse().map(entry => <li key={entry.at}>
          <time dateTime={entry.at}>{recordedAt.format(new Date(entry.at))}</time>
          <strong>{applicationLabel(entry.status, ja)}</strong>{entry.note && <span>{entry.note}</span>}
        </li>)}</ol>
      </section>}
      {failed && <p role="alert">{ja ? "保存を確認できません。閉じて再読込してください。" : "未能确认保存，请关闭后重新读取，核对最新记录。"}</p>}
      <footer>
        {last && <button type="button" disabled={saving} onClick={() => void save(null)}>
          {ja ? "直前の記録を取り消す" : "撤销上次标记"}
        </button>}
        <button type="button" onClick={onClose}>{ja ? "キャンセル" : "取消"}</button>
        <button className="rent-primary" type="submit" disabled={saving || !changed}>
          {saving ? (ja ? "保存中…" : "保存中…") : (ja ? "記録を保存" : "保存标记")}
        </button>
      </footer>
    </form>
  </RentalDialog>;
}

export function ApplicationFilter({ selected, onChange, count, total }: {
  selected: readonly ApplicationFilterKey[]; onChange: (keys: readonly ApplicationFilterKey[]) => void;
  count: (value: ApplicationFilterKey) => number; total: number;
}) {
  const ja = useUiLocale().locale === "ja";
  const name = ja ? "申込状況" : "申请状态";
  const label = (key: ApplicationFilterKey) => key === "rejected" ? (ja ? "拒否すべて" : "全部被拒") : applicationLabel(key, ja);
  const summary = selected.length === 1 ? label(selected[0]) : selected.length ? name + " · " + selected.length : name;
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => { setOpen(false); trigger.current?.focus({ preventScroll: true }); };
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);
  return <div className="rent-application-filter" ref={root} onKeyDown={e => {
    if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); close(); }
  }}>
    <button ref={trigger} type="button" className="rent-application-trigger" data-on={!!selected.length}
      aria-expanded={open} aria-controls={open ? id : undefined} aria-label={selected.length ? name + " · " + selected.map(label).join("、") : name}
      onClick={() => setOpen(!open)}>
      <RentalIcon name="paper" size={16} />{summary}<RentalIcon name="chevron" size={13} />
    </button>
    {open && <div id={id} className="rent-application-menu" role="group" aria-label={name}>
      <p>{ja ? "複数選択可・いずれかに一致" : "可多选，符合任一项即可"}</p>
      {applicationOptions.map(key => {
        const checked = selected.includes(key);
        return <label key={key} data-option={key}>
          <input type="checkbox" checked={checked} onChange={() => onChange(checked ? selected.filter(k => k !== key) : [...selected, key])} />
          {label(key)}<small>{count(key)} {ja ? "件" : "套"}</small>
        </label>;
      })}
      <div>
        <button type="button" disabled={!selected.length} onClick={() => onChange([])}>{ja ? "選択を解除" : "清除状态"}</button>
        <button className="rent-primary" type="button" onClick={close}>{ja ? total + " 件を表示" : "查看 " + total + " 套"}</button>
      </div>
    </div>}
  </div>;
}
