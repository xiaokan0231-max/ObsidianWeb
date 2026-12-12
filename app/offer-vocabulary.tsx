"use client";

import { useState } from "react";
import type { OfferVocabulary } from "@/lib/interview-prep-offer";
import { Blocks, Inlines } from "./prep-doc-render";

type Refs = { onOpenWiki: (target: string, section?: string) => void; onOpenCard: (id: string) => void };
type T = (label: string, values?: Record<string, string | number>) => string;

/**
 * 这场要用到的词。按分类切换，一次只看一类；
 * 「台词里用到」先背——这些词不认识，准备好的句子当天就说不出口。
 * 「遮住意思」用来自测：意思糊掉，指针移上去或用键盘聚焦才显示。
 */
export default function OfferVocabularyView({ vocabulary, refs, t }: { vocabulary: OfferVocabulary; refs: Refs; t: T }) {
  const [picked, setPicked] = useState(vocabulary.categories[0]?.name ?? "");
  const [spokenOnly, setSpokenOnly] = useState(false);
  const [hidden, setHidden] = useState(false);
  const category = vocabulary.categories.find((item) => item.name === picked) ?? vocabulary.categories[0];
  const total = vocabulary.categories.reduce((sum, item) => sum + item.words.length, 0);
  const spoken = vocabulary.categories.reduce((sum, item) => sum + item.words.filter((word) => word.inLines).length, 0);
  const words = (category?.words ?? []).filter((word) => !spokenOnly || word.inLines);
  return <div className="offer-vocab">
    {vocabulary.intro.length > 0 && <div className="v2-body offer-prose"><Blocks blocks={vocabulary.intro} refs={refs} idPrefix="offer-vocab-intro" /></div>}
    <div className="offer-vocab-bar">
      <div className="offer-subtabs" role="tablist" aria-label={t("单词分类")}>
        {vocabulary.categories.map((item) => {
          const count = spokenOnly ? item.words.filter((word) => word.inLines).length : item.words.length;
          return <button type="button" role="tab" key={item.name} aria-selected={category?.name === item.name} disabled={!count} onClick={() => setPicked(item.name)}>{item.name}<b>{count}</b></button>;
        })}
      </div>
      <div className="offer-vocab-tools">
        <span>{t("共 {total} 条，台词里用到 {spoken} 条", { total, spoken })}</span>
        <label><input type="checkbox" checked={spokenOnly} onChange={(event) => setSpokenOnly(event.target.checked)} />{t("只看台词里用到的")}</label>
        <label><input type="checkbox" checked={hidden} onChange={(event) => setHidden(event.target.checked)} />{t("遮住意思")}</label>
      </div>
    </div>
    {words.length ? <ol className="offer-vocab-list" data-hidden={hidden || undefined} lang="ja">
      {words.map((word) => <li key={word.term} data-spoken={word.inLines || undefined}>
        <div className="offer-vocab-term"><strong>{word.term}</strong>{word.reading && <span>{word.reading}</span>}
          {word.inLines && <em>{t("台词里用到")}</em>}</div>
        <div className="offer-vocab-meaning" lang="zh-CN" tabIndex={hidden ? 0 : undefined}><Inlines nodes={word.meaning} refs={refs} /></div>
        <div className="offer-vocab-example">{word.example.length > 0 && <Inlines nodes={word.example} refs={refs} />}</div>
      </li>)}
    </ol> : <p className="offer-hint">{t("这一类里没有台词用到的词。")}</p>}
  </div>;
}
