"use client";

import { useId, useState } from "react";
import type { OfferReview } from "@/lib/interview-prep-offer";
import type { PrepBlock } from "@/lib/interview-prep-doc";
import { Blocks, Inlines } from "./prep-doc-render";
import "./styles/offer-review.css";

type Props = {
  review: OfferReview;
  refs: { onOpenWiki: (target: string, section?: string) => void; onOpenCard: (id: string) => void };
  t: (label: string) => string;
};

export default function OfferReviewView({ review, refs, t }: Props) {
  const id = useId();
  const [kana, setKana] = useState(true);
  const [japanese, setJapanese] = useState(false);
  const [expanded, setExpanded] = useState<number[]>([]);
  // 练习时只留自己会说的句子，旁注中的示例也要保留。
  const visible = (blocks: PrepBlock[]) => japanese
    ? blocks.filter(block => block.kind === "say" && block.speaker === "you") : blocks;
  const prompts = review.prompts.map(item => ({ ...item, follow: visible(item.follow) }));
  const notes = review.notes.map(note => ({ ...note, blocks: visible(note.blocks) })).filter(note => note.blocks.length);
  const expandable = prompts.flatMap((item, index) => item.follow.length ? [index] : []);
  const allOpen = expandable.every(index => expanded.includes(index));
  const toggle = (index: number) => setExpanded(current =>
    current.includes(index) ? current.filter(item => item !== index) : [...current, index]);

  return <div data-kana={kana}>
    <div className="review-tools">
      <div>{japanese ? <strong lang="ja">面談の質問</strong> :
        <Blocks blocks={review.intro} refs={refs} idPrefix="review-intro" />}</div>
      <div className="review-options">
        <label><input type="checkbox" checked={kana} onChange={event => setKana(event.target.checked)} />{t("显示假名")}</label>
        <label><input type="checkbox" checked={japanese} onChange={event => setJapanese(event.target.checked)} />{t("只看日语")}</label>
        {expandable.length > 0 && <button type="button" onClick={() => setExpanded(allOpen ? [] : expandable)}>
          {t(allOpen ? "收起全部追问" : "展开全部追问")}
        </button>}
      </div>
    </div>
    <div className="review-columns">
      <ol className="review-prompts">
        {prompts.map((item, index) => {
          const open = expanded.includes(index);
          const panel = id + "-" + index;
          const toggleLabel = t(open ? "收起" : "追问");
          return <li key={panel}>
            <span className="review-number" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
            <div>
              <div className="review-subject">
                {!japanese && <h3>{item.title}</h3>}
                {item.follow.length > 0 && <button type="button" aria-expanded={open} aria-controls={panel}
                  aria-label={toggleLabel + " " + (japanese ? index + 1 : item.title)} onClick={() => toggle(index)}>
                  {toggleLabel} <span aria-hidden="true">{open ? "−" : "+"}</span>
                </button>}
              </div>
              <p lang="ja" className="review-line"><Inlines nodes={item.line} refs={refs} /></p>
              {!japanese && item.hint.length > 0 && <p className="review-hint"><Inlines nodes={item.hint} refs={refs} /></p>}
              {item.follow.length > 0 && <div className="review-follow" hidden={!open} id={panel}>
                <Blocks blocks={item.follow} refs={refs} idPrefix={"review-follow-" + index} />
              </div>}
            </div>
          </li>;
        })}
      </ol>
      {notes.length > 0 && <aside>
        {notes.map((note, index) => <section key={index}>
          <h3>{japanese ? "表現例" : note.title}</h3>
          <Blocks blocks={note.blocks} refs={refs} idPrefix={"review-note-" + index} />
        </section>)}
      </aside>}
    </div>
  </div>;
}
