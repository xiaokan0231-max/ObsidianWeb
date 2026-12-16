import type { InterviewHistoryEntry } from "@/lib/interview-history";
import { appViewHref } from "./app-route";
import { useUiLocale } from "./ui-locale";

export default function InterviewHistory({ entries }: { entries?: InterviewHistoryEntry[] }) {
  const { locale } = useUiLocale();
  if (!entries?.length) return null;
  const ja = locale === "ja";
  const label = ja ? "過去の面談・面接" : "历次记录";
  return <nav className="session-history" aria-label={label}>
    <strong>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l3 2" />
      </svg>
      {label}
    </strong>
    <ol>{entries.map(({ date, time, round, review, transcript, prep }) => {
      const when = time && entries.some((other) => other.date === date && other.time !== time) ? `${date} ${time}` : date;
      const link = (href: string, text: string) => <a href={href} target="_blank" rel="noopener noreferrer"
        aria-label={`${when} ${round} · ${text}${ja ? "（新しいタブで開く）" : "（新标签页打开）"}`}>
        {text}<span aria-hidden="true">↗</span>
      </a>;
      return <li key={review || transcript || prep}>
        <time dateTime={date}>{when}</time>
        <b>{round || (ja ? "面談・面接" : "面谈记录")}</b>
        <div>
          {review && link(appViewHref("review", new URLSearchParams({ review, panel: "source" })), ja ? "対話記録" : "对话整理")}
          {transcript && link(appViewHref("library", new URLSearchParams({ note: transcript })), ja ? "逐語録" : "逐字稿")}
          {prep && link(appViewHref("session", new URLSearchParams({ prep })), ja ? "当時の準備稿" : "当时的准备稿")}
        </div>
      </li>;
    })}</ol>
  </nav>;
}
