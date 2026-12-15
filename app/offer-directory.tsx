"use client";

import { useRef, useState } from "react";
import { findDirectoryEntries, type DirectoryImage, type OfferDirectory } from "@/lib/offer-directory";
import { localJapaneseVoice } from "./language-scenario-state";
import { Blocks, Inlines } from "./prep-doc-render";
import "./styles/offer-directory.css";

type Translate = (label: string) => string;
type Refs = { onOpenWiki: (target: string, section?: string) => void; onOpenCard: (id: string) => void };

function Illustration({ image, t }: { image: DirectoryImage; t: Translate }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [failed, setFailed] = useState(false);
  const original = <a href={image.url} target="_blank" rel="noreferrer">{t("查看原图")} ↗</a>;
  // 原图地址由各篇私有笔记提供，外站不需要知道正在看的准备稿路径。
  // eslint-disable-next-line @next/next/no-img-element
  const picture = <img src={image.url} alt={image.label} referrerPolicy="no-referrer" decoding="async" onError={() => setFailed(true)} />;
  if (failed) return <div className="directory-unavailable">{image.label} · {original}</div>;
  return <>
    <button type="button" className="directory-image" aria-label={t("放大") + " " + image.label} onClick={() => dialog.current?.showModal()}>
      {picture}<span aria-hidden="true">⤢</span>
    </button>
    <dialog ref={dialog} className="directory-dialog" aria-label={image.label} onClick={event => {
      if (event.target === event.currentTarget) dialog.current?.close();
    }}>
      <header><strong>{image.label}</strong>{original}<button type="button" onClick={() => dialog.current?.close()}>{t("关闭")} ×</button></header>
      {picture}
    </dialog>
  </>;
}

export default function OfferDirectoryView({ directory, refs, t }: { directory: OfferDirectory; refs: Refs; t: Translate }) {
  const [active, setActive] = useState(directory.pages[0].title);
  const [query, setQuery] = useState("");
  const [voiceError, setVoiceError] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState("");
  const searching = Boolean(query.trim());
  const pages = searching ? findDirectoryEntries(directory.pages, query) : directory.pages.filter(page => page.title === active);
  const showChart = !searching && (active === "面试官" || active === "部门与配属") && (directory.chart || directory.prompts.length > 0);

  async function pronounce(reading: string, clip?: string) {
    const player = audio.current;
    setVoiceError(false);
    player?.pause();
    if (player && clip) {
      player.src = "/api/interview/pronunciation?clip=" + clip;
      setPlaying(clip);
      try {
        await player.play();
        return;
      } catch (error) {
        // 连点换人时上一次播放会被取消，不能再补读上一个名字。
        if (error instanceof DOMException && error.name === "AbortError") return;
        setPlaying("");
      }
    }
    const speech = window.speechSynthesis;
    const voice = localJapaneseVoice(speech?.getVoices() ?? []);
    if (!voice) return setVoiceError(true);
    speech.cancel();
    const utterance = new SpeechSynthesisUtterance(reading);
    utterance.lang = "ja-JP";
    utterance.voice = voice;
    utterance.rate = 0.85;
    utterance.onerror = event => {
      if (!["interrupted", "canceled"].includes(event.error)) setVoiceError(true);
    };
    speech.speak(utterance);
  }

  return <>
    <audio ref={audio} onEnded={() => setPlaying("")} />
    <div className="directory-tools">
      <div role="group" aria-label={t("人物与配属")}>
        {directory.pages.map(page => <button type="button" key={page.title} aria-pressed={!searching && page.title === active}
          onClick={() => { setActive(page.title); setQuery(""); }}>{t(page.title)} <small>{page.entries.length}</small></button>)}
      </div>
      <input type="search" aria-label={t("查姓名、假名、部门或业务")} placeholder={t("查姓名、假名、部门或业务")}
        value={query} onChange={event => setQuery(event.target.value)} />
    </div>
    {voiceError && <p role="status">{t("未找到本机日语语音，请参考假名。")}</p>}
    <div className={showChart ? "directory-split" : undefined}>
      <div>
        {!pages.length && <p role="status">{t("没有匹配项")} <button type="button" onClick={() => setQuery("")}>{t("清除")}</button></p>}
        {pages.map(page => {
          const interviews = page.title === "面试官";
          const units = page.title === "部门与配属";
          return <section key={page.title} aria-label={t(page.title)}>
            {searching && <h3>{t(page.title)}</h3>}
            {page.intro.length > 0 && <div className="directory-intro"><Blocks blocks={page.intro} refs={refs} /></div>}
            <div className={interviews || units ? "directory-list" : "directory-grid"} data-portraits={page.title === "役员" || undefined}>
              {page.entries.map(entry => {
                const spoken = interviews ? entry.reading.split(/\s/u)[0] + "さま" : entry.reading;
                return <article key={entry.group + entry.name} className={interviews ? "directory-person" : units ? "directory-unit" : "directory-tile"}>
                  {entry.image && <Illustration image={entry.image} t={t} />}
                  {interviews && <small className="directory-round">{entry.group}</small>}
                  <div className="directory-title">
                    {!interviews && <small>{entry.group}</small>}
                    <h4 lang="ja">{entry.name}</h4>
                    {entry.reading && <button type="button" lang="ja" className="directory-sound" aria-label={t("朗读") + " " + spoken}
                      data-playing={entry.clip === playing || undefined} onClick={() => pronounce(spoken, entry.clip)}><span>{entry.reading}</span>
                      <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M3 9h4l5-4v14l-5-4H3zM16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14" />
                      </svg>
                    </button>}
                  </div>
                  <div className="directory-body">
                    <strong>{entry.role}</strong>
                    {entry.detail.split("／").map((line, i) => <p key={i}>{line}</p>)}
                    {!interviews && entry.phrase && <p lang="ja" className="directory-phrase">{entry.phrase}</p>}
                  </div>
                  <footer>
                    {interviews && <strong lang="ja">{entry.phrase}</strong>}
                    <div><Inlines nodes={entry.sources} refs={refs} /></div>
                  </footer>
                </article>;
              })}
            </div>
            {!searching && page.notes.length > 0 && <div className="directory-notes"><Blocks blocks={page.notes} refs={refs} /></div>}
          </section>;
        })}
      </div>
      {showChart && <aside>
        {directory.chart && <Illustration image={directory.chart} t={t} />}
        <div className="directory-prompts"><Blocks blocks={directory.prompts} refs={refs} /></div>
      </aside>}
    </div>
  </>;
}
