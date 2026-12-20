"use client";

import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import { prepInlineText, type InterviewPrepDoc, type PrepBlock } from "@/lib/interview-prep-doc";
import { prepOfferView } from "@/lib/interview-prep-offer";
import { prepV2StageSections } from "@/lib/interview-prep-v2";
import { meetingPrepRounds, selectRelevantInterviewPrepDoc, type InterviewPrepSeries } from "@/lib/interview-prep-index";
import type { Note } from "@/lib/notes";
import { OPEN_NOTE_LABEL } from "@/lib/ui-labels";
import { menuLabel } from "@/lib/ui-menu-labels";
import { Blocks, Inlines } from "./prep-doc-render";
import { copySelectionWithoutRuby } from "./ruby-copy";
import PrepMaterialReader from "./prep-material-reader";
import InterviewAiChat from "./interview-ai-chat";
import { prepCountdown } from "./interview-session-v2";
import { useUiLocale } from "./ui-locale";
import OfferResearchView, { offerResearchHasContent } from "./offer-research";
import OfferVocabularyView from "./offer-vocabulary";
import OfferDirectoryView from "./offer-directory";
import OfferReviewView from "./offer-review";
import "./styles/offer-session.css";

const OFFER_COPY_JA: Record<string, string> = {
  "出发前速看": "出発前の確認", "显示假名": "ふりがな", "只看日语": "日本語のみ", "追问": "追加質問",
  "展开全部追问": "追加質問をすべて表示", "收起全部追问": "追加質問をすべて閉じる", "收起": "閉じる",
  "人物与配属": "人物と配属", "面试官": "面接官", "部门与配属": "組織と配属", "役员": "役員", "业务图解": "事業の図解",
  "查姓名、假名、部门或业务": "氏名・カナ・部署・事業で検索", "没有匹配项": "該当なし", "清除": "クリア",
  "放大": "拡大", "关闭": "閉じる", "查看原图": "元の画像を見る", "朗读": "読み上げ",
  "未找到本机日语语音，请参考假名。": "端末の日本語音声を利用できません。かな表記をご確認ください。",
  "Offer 面谈准备": "オファー面談の準備",
  "轮次未定": "回次未定",
  "今天": "今日", "明天": "明日", "{n} 天后": "{n}日後", "{n} 天前": "{n}日前",
  "日程待定": "日程未定", "出席者未定": "出席者未定", "岗位": "職種",
  "这场要带走的": "この面談で持ち帰るもの",
  "先了解": "まず調べたこと",
  "年收对比": "年収の比較", "单位：万日元／年": "単位：万円／年", "本件上限 {n}": "本件の上限 {n}", "万": "万円",
  "你拿到的岗位": "提示された職種", "同公司的其他岗位": "同社の他職種", "合并前的公司": "合併前の会社",
  "同股东的兄弟公司": "同じ株主のグループ会社", "市场基准": "市場の水準",
  "年收是怎么构成的": "年収の内訳", "已确认": "判明", "推算": "推定", "公司没说": "会社から未提示",
  "和一般公司比": "一般的な会社との比較", "点上面的数字可以只看那一类。": "上の数字を押すと、その判定だけを表示します。",
  "按判定筛选": "判定で絞り込む", "判定": "判定", "这家公司": "この会社", "一般公司": "一般的な会社", "依据": "根拠",
  "要注意": "注意", "查不到": "不明", "比一般好": "良い", "和一般差不多": "普通",
  "调查之后还要确认的": "調査のあとで確認すること", "先问你": "まず本人に確認", "当天问公司": "当日会社に確認",
  "这些只有你知道。回复我之后，我再改问题和谈法。": "本人にしか分からない点です。回答を受けてから質問と進め方を直します。",
  "公开资料里查不到，或者查到的互相对不上。": "公開情報で確認できない、または情報同士が合わない点です。",
  "面谈前要定的事": "面談前に決めておくこと", "调查": "調査", "要定的事": "決めること", "条件": "条件", "要问的": "聞くこと", "当天与之后": "当日と面談後", "资料": "資料", "单词": "単語", "单词与表达": "単語と表現", "单词分类": "単語の分類", "共 {total} 条，台词里用到 {spoken} 条": "全{total}語、うちセリフに出る語 {spoken}", "只看台词里用到的": "セリフに出る語のみ", "遮住意思": "意味を隠す", "台词里用到": "セリフに出る", "这一类里没有台词用到的词。": "この分類にはセリフに出る語がありません。",
  "年收与构成": "年収と内訳", "还要确认的": "確認すること", "其他发现": "その他", "调查的子模块": "調査の項目",
  "条件確認": "条件確認", "怎么谈": "交渉と回答", "入职前要问": "入社前に聞くこと",
  "当天的几句话": "当日の一言", "面谈后": "面談後", "背景与资料": "背景と資料",
  "只有你能定。面谈前逐条想好，当天被问到就按你定的答。": "本人にしか決められません。面談前に一つずつ決め、当日はその内容で答えます。",
  "共 {total} 项": "全{total}項目", "已知 {n}": "既知 {n}", "公司未提示 {n}": "会社から未提示 {n}",
  "只看未提示": "未提示のみ",
  "項目": "項目", "已知": "既知", "当天要问": "当日確認すること",
  "未提示": "未提示",
  "这样问": "聞き方", "临场卡": "当日カード", "案件记录": "応募記録", "面谈记录": "面談記録",
  "这场面谈的背景": "この面談の背景", "研究资料": "調査資料",
  "切换公司、案件或面谈": "会社・応募・面談を切り替え", "公司／案件": "会社／応募", "轮次": "回次",
  "切换当前公司的面试轮次": "この会社の回次を切り替え", "轮": "回", "未定": "未定",
  "Offer 面谈步骤": "オファー面談の流れ",
};

type Step = { id: string; label: string };

/** 按三级标题切成卡片；第一个标题之前的内容作为这一节的引言。 */
function cardsOf(blocks: PrepBlock[]) {
  const intro: PrepBlock[] = [];
  const cards: { title: string; blocks: PrepBlock[] }[] = [];
  for (const block of blocks) {
    if (block.kind === "heading" && block.depth === 3) cards.push({ title: prepInlineText(block.inline), blocks: [] });
    else (cards.at(-1)?.blocks ?? intro).push(block);
  }
  return { intro, cards };
}

/**
 * Offer 面谈专用页。面试页回答的是「对方会问什么、我怎么答」，这里回答的是
 * 「对方会提示什么、我要问清什么、哪些还没定」，所以不沿用故事／评价／原稿三栏：
 * 上面是这场要带走的东西，往下按面谈的先后排，条件逐项可记录。
 */
export default function OfferSession({
  doc, series, selectedSeries, today, onSelect, onOpen, onOpenWiki, onOpenCard, contextPicker, companyAction, historyLinks, chatRevision, japaneseContent,
}: {
  doc: InterviewPrepDoc;
  series: InterviewPrepSeries[];
  selectedSeries: InterviewPrepSeries | null;
  today: string;
  onSelect: (doc: InterviewPrepDoc) => void;
  onOpen: (note: Note) => void;
  onOpenWiki: (target: string, section?: string) => void;
  onOpenCard: (id: string) => void;
  contextPicker: ReactNode;
  companyAction: ReactNode;
  historyLinks?: ReactNode;
  chatRevision?: string;
  japaneseContent?: boolean;
}) {
  const { locale } = useUiLocale();
  const t = (label: string, values: Record<string, string | number> = {}) =>
    (locale === "ja" ? OFFER_COPY_JA[label] ?? menuLabel(label, locale) : label)
      .replace(/\{(\w+)\}/g, (match, name: string) => String(values[name] ?? match));
  const view = useMemo(() => prepOfferView(doc), [doc]);
  const meetingRounds = meetingPrepRounds(selectedSeries?.rounds ?? []);
  const stageSections = useMemo(() => prepV2StageSections(doc), [doc]);
  const refs = { onOpenWiki, onOpenCard };
  const [pendingOnly, setPendingOnly] = useState(false);
  const [stage, setStage] = useState(false);
  const [chatOpen, setChatOpen] = useState<boolean | null>(null);
  const chatId = useId();
  const navRef = useRef<HTMLElement>(null);
  const chatButtonRef = useRef<HTMLButtonElement>(null);
  const showingChat = Boolean(chatRevision) && chatOpen === true;

  const terms = view.termGroups.flatMap((group) => group.terms);
  const pendingCount = terms.filter((term) => term.pending).length;
  const negotiation = useMemo(() => cardsOf(view.negotiation), [view.negotiation]);
  const questions = useMemo(() => cardsOf(view.questions), [view.questions]);
  const after = useMemo(() => cardsOf(view.after), [view.after]);
  const hasStageLines = stageSections.some((item) => item.blocks.some((block) => block.kind === "say"));

  const hasResearch = offerResearchHasContent(view.research);
  const cautionCount = view.research.compare.filter((row) => row.verdict === "注意").length;
  const steps: Step[] = [
    view.review ? { id: "review", label: t("出发前速看") } : null,
    view.directory ? { id: "directory", label: t("人物与配属") } : null,
    hasResearch ? { id: "research", label: t("调查") } : null,
    view.decisions.length ? { id: "decide", label: t("要定的事") } : null,
    terms.length ? { id: "terms", label: t("条件") } : null,
    view.negotiation.length ? { id: "negotiation", label: t("怎么谈") } : null,
    view.questions.length ? { id: "questions", label: t("要问的") } : null,
    view.lines.length || view.after.length ? { id: "lines", label: t("当天与之后") } : null,
    view.vocabulary.categories.length ? { id: "vocabulary", label: t("单词") } : null,
    view.background.length || view.resources.length ? { id: "background", label: t("资料") } : null,
  ].filter((step): step is Step => step !== null);
  const [current, setCurrent] = useState(steps[0]?.id ?? "");
  const shown = steps.some((step) => step.id === current) ? current : steps[0]?.id ?? "";
  const jump = (id: string) => {
    setCurrent(id);
    // 换模块后回到模块开头，不停在上一个模块滚到的位置。
    requestAnimationFrame(() => {
      const panel = document.getElementById("offer-panel");
      if (!panel || !navRef.current) return;
      // 语言和窗口宽度都会改变粘性导航的行数，避免模块标题藏在工具栏下方。
      panel.style.setProperty("--offer-nav-height", `${navRef.current.offsetHeight}px`);
      panel.scrollIntoView({ block: "start", behavior: "instant" });
    });
  };

  const countdown = prepCountdown(doc.date, today);
  const countdownText = countdown === null ? "" : countdown.days === 0 ? t("今天") : countdown.days === 1 ? t("明天")
    : countdown.days > 0 ? t("{n} 天后", { n: countdown.days }) : t("{n} 天前", { n: -countdown.days });
  const cardGrid = (prefix: string, cards: { title: string; blocks: PrepBlock[] }[]) => <div className="offer-cards">
    {cards.map((card, index) => <article className="offer-card v2-body" key={card.title}>
      <h3>{card.title}</h3>
      <Blocks blocks={card.blocks} refs={refs} idPrefix={`${prefix}-${index}`} />
    </article>)}
  </div>;
  const sectionHead = (index: number, title: string, aside?: ReactNode) => <header className="offer-section-head">
    <h2><span aria-hidden="true">{index}</span>{title}</h2>{aside}
  </header>;
  const stepNumber = (id: string) => steps.findIndex((step) => step.id === id) + 1;

  return <div className="session-v2 session-v2--compact offer-session" lang={japaneseContent ? "ja" : undefined} onCopy={copySelectionWithoutRuby}>
    <header className="v2-header">
      <div className="v2-heading">
        <p className="v2-kicker">{t("Offer 面谈准备")} <span>{doc.round || t("轮次未定")}</span>
          {countdown && <b className={`v2-countdown ${countdown.tone}`}>{countdownText}</b>}</p>
        <h1>{doc.company || doc.title}</h1>
      </div>
      <div className="v2-switches">
        {contextPicker || <label>{t("公司／案件")}<select aria-label={t("切换公司、案件或面谈")} value={selectedSeries?.key ?? ""} onChange={(event) => {
          const item = series.find((candidate) => candidate.key === event.target.value);
          const next = item && selectRelevantInterviewPrepDoc(item.rounds, today);
          if (next) onSelect(next);
        }}>{series.map((item) => <option key={item.key} value={item.key}>{item.company}（{meetingPrepRounds(item.rounds).length}{t("轮")}）</option>)}</select></label>}
        {meetingRounds.length > 1 && <label>{t("轮次")}<select aria-label={t("切换当前公司的面试轮次")} value={doc.note.path} onChange={(event) => {
          const next = meetingRounds.find((candidate) => candidate.note.path === event.target.value);
          if (next) onSelect(next);
        }}>{meetingRounds.map((item) => <option key={item.note.path} value={item.note.path}>{`${item.round} · ${item.date || t("未定")}`}</option>)}</select></label>}
        {companyAction}
      </div>
      <div className="v2-logistics offer-logistics"><time>{view.dateTime || t("日程待定")}</time>
        {doc.format && <span>{doc.format}</span>}
        {view.place.length > 0 && <span><Inlines nodes={view.place} refs={refs} /></span>}
        <span>{doc.interviewers || t("出席者未定")}</span>
        {view.position && <span>{t("岗位")}：{view.position}</span>}
      </div>
      {historyLinks}
    </header>

    {view.goals.length > 0 && <details className="offer-goals">
      <summary>{t("这场要带走的")} <span>({view.goals.length})</span></summary>
      <ol>{view.goals.map((goal, index) => <li key={index}><span aria-hidden="true">{index + 1}</span><p><Inlines nodes={goal} refs={refs} /></p></li>)}</ol>
    </details>}

    <nav ref={navRef} className="offer-nav" aria-label={t("Offer 面谈步骤")}>
      <ol role="tablist">{steps.map((step, index) => <li key={step.id} role="presentation"><button type="button" role="tab" id={`offer-tab-${step.id}`} aria-controls="offer-panel" aria-selected={shown === step.id}
        onClick={() => jump(step.id)}><span aria-hidden="true">{index + 1}</span>{step.label}
        {step.id === "terms" && pendingCount > 0 && <b>{pendingCount}</b>}
        {step.id === "research" && cautionCount > 0 && <b>{cautionCount}</b>}</button></li>)}</ol>
      <div className="offer-nav-actions">
        {hasStageLines && <button type="button" className="offer-stage" onClick={() => setStage(true)}>{t("临场卡")} ↗</button>}
        {chatRevision && <button ref={chatButtonRef} type="button" aria-expanded={showingChat} aria-controls={chatOpen !== null ? chatId : undefined} onClick={() => setChatOpen(!showingChat)}>{locale === "ja" ? "AI チャット" : "AI 对话"}</button>}
        <button type="button" onClick={() => onOpen(doc.note)}>{t(OPEN_NOTE_LABEL)}</button>
        {(doc.caseLink || doc.meetingLink) && <button type="button" onClick={() => onOpenWiki(doc.caseLink || doc.meetingLink)}>{t(doc.caseLink ? "案件记录" : "面谈记录")}</button>}
      </div>
    </nav>

    <div className={`offer-layout${showingChat ? " offer-layout-chat" : ""}`}>
      <main className="offer-main" id="offer-panel" role="tabpanel" aria-labelledby={`offer-tab-${shown}`}>
        {shown === "review" && view.review && <section className="offer-section offer-review" aria-label={t("出发前速看")}>
          <OfferReviewView review={view.review} refs={refs} t={t} />
        </section>}

        {shown === "directory" && view.directory && <section className="offer-section offer-directory" aria-label={t("人物与配属")}>
          <OfferDirectoryView directory={view.directory} refs={refs} t={t} />
        </section>}

        {shown === "research" && <section className="offer-section" id="offer-research" aria-label={t("先了解")}>
          {sectionHead(stepNumber("research"), t("先了解"))}
          <OfferResearchView research={view.research} refs={refs} t={t} />
        </section>}

        {shown === "decide" && <section className="offer-section" id="offer-decide">
          {sectionHead(stepNumber("decide"), t("面谈前要定的事"))}
          <p className="offer-hint">{t("只有你能定。面谈前逐条想好，当天被问到就按你定的答。")}</p>
          <ol className="offer-decisions">{view.decisions.map((item, index) => <li key={index}><span aria-hidden="true">{index + 1}</span><p><Inlines nodes={item} refs={refs} /></p></li>)}</ol>
        </section>}

        {shown === "terms" && <section className="offer-section" id="offer-terms" aria-label={t("条件確認")}>
          {sectionHead(stepNumber("terms"), t("条件確認"), <div className="offer-term-tools">
            <label><input type="checkbox" checked={pendingOnly} onChange={(event) => setPendingOnly(event.target.checked)} />{t("只看未提示")}</label>
          </div>)}
          <p className="offer-tally"><span>{t("共 {total} 项", { total: terms.length })}</span><span>{t("已知 {n}", { n: terms.length - pendingCount })}</span>
            <span className="pending">{t("公司未提示 {n}", { n: pendingCount })}</span></p>
          {view.termsIntro.length > 0 && <div className="v2-body offer-prose"><Blocks blocks={view.termsIntro} refs={refs} idPrefix="offer-terms-intro" /></div>}
          {view.termGroups.map((group, groupIndex) => {
            const shown = group.terms.filter((term) => !pendingOnly || term.pending);
            if (!shown.length) return null;
            return <section className="offer-term-group" key={group.title} aria-label={group.title}>
              <h3>{group.title}</h3>
              <div className="offer-term-table" role="table">
                <div className="offer-term-row offer-term-head" role="row"><span role="columnheader">{t("項目")}</span><span role="columnheader">{t("已知")}</span><span role="columnheader">{t("当天要问")}</span></div>
                {shown.map((term) => <div className="offer-term-row" role="row" key={term.key} data-pending={term.pending}>
                  <div role="cell" className="offer-term-name"><strong><Inlines nodes={term.label} refs={refs} /></strong>{term.pending && <em>{t("未提示")}</em>}</div>
                  <div role="cell" className="offer-term-known"><Inlines nodes={term.known} refs={refs} /></div>
                  <div role="cell" className="offer-term-ask"><Inlines nodes={term.ask} refs={refs} /></div>
                </div>)}
              </div>
              {(group.says.length > 0 || group.notes.length > 0) && <details className="offer-term-says" open={!pendingOnly}>
                <summary>{t("这样问")}</summary>
                <div className="v2-body"><Blocks blocks={[...group.notes, ...group.says]} refs={refs} idPrefix={`offer-terms-${groupIndex}`} /></div>
              </details>}
            </section>;
          })}
        </section>}

        {shown === "negotiation" && <section className="offer-section" id="offer-negotiation" aria-label={t("怎么谈")}>
          {sectionHead(stepNumber("negotiation"), t("怎么谈"))}
          {negotiation.intro.length > 0 && <div className="v2-body offer-prose"><Blocks blocks={negotiation.intro} refs={refs} idPrefix="offer-negotiation-intro" /></div>}
          {cardGrid("offer-negotiation", negotiation.cards)}
        </section>}

        {shown === "questions" && <section className="offer-section" id="offer-questions" aria-label={t("入职前要问")}>
          {sectionHead(stepNumber("questions"), t("入职前要问"))}
          {questions.intro.length > 0 && <div className="v2-body offer-prose"><Blocks blocks={questions.intro} refs={refs} idPrefix="offer-questions-intro" /></div>}
          {cardGrid("offer-questions", questions.cards)}
        </section>}

        {shown === "lines" && <section className="offer-section" id="offer-lines" aria-label={t("当天的几句话")}>
          {sectionHead(stepNumber("lines"), t("当天的几句话"))}
          {cardGrid("offer-lines", [...view.lines, ...after.cards])}
        </section>}

        {shown === "vocabulary" && <section className="offer-section" id="offer-vocabulary" aria-label={t("单词与表达")}>
          {sectionHead(stepNumber("vocabulary"), t("单词与表达"))}
          <OfferVocabularyView vocabulary={view.vocabulary} refs={refs} t={t} />
        </section>}

        {shown === "background" && <section className="offer-section" id="offer-background" aria-label={t("背景与资料")}>
          {sectionHead(stepNumber("background"), t("背景与资料"))}
          <div className="offer-cards">
            {view.background.length > 0 && <article className="offer-card v2-body"><h3>{t("这场面谈的背景")}</h3><Blocks blocks={view.background} refs={refs} idPrefix="offer-background" /></article>}
            {view.resources.length > 0 && <article className="offer-card v2-body"><h3>{t("研究资料")}</h3><Blocks blocks={view.resources} refs={refs} idPrefix="offer-resources" /></article>}
          </div>
        </section>}
      </main>
      {chatRevision && chatOpen !== null && <InterviewAiChat key={`${doc.note.path}:${chatRevision}`} id={chatId}
        open={showingChat} path={doc.note.path} revision={chatRevision} scope={[doc.company || doc.title, view.position, doc.round].filter(Boolean).join(" · ")}
        onClose={() => { setChatOpen(false); chatButtonRef.current?.focus(); }} />}
    </div>
    {stage && <PrepMaterialReader prepVersion={2} presentation="stage" documentKey={`${doc.note.path}:stage`} title={`${doc.company || doc.title} · ${t("临场卡")}`}
      sections={stageSections} onClose={() => setStage(false)} onOpenWiki={onOpenWiki} onOpenCard={onOpenCard} />}
  </div>;
}
