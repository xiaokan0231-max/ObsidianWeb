"use client";

import { memo, useMemo, type CSSProperties, type MouseEvent, type ReactNode, type HTMLAttributes } from "react";
import { headingAnchor, readingDocumentLines } from "@/lib/reading-document";
import { normalizeHeading } from "@/lib/memory-atlas-data";
import { ILLUSTRATION_ENDPOINT, attachReadings, inlinePlainText, isAllowedHref, isAttachmentTarget, splitRuby, tokenizeInline, type InlineToken } from "@/lib/markdown-inline";
import { calloutHead, collectFootnotes, fenceLanguage, parseListItem, type Footnotes } from "@/lib/markdown-syntax";
import { highlightCode } from "@/lib/markdown-code";
import { tableCells } from "@/lib/markdown-table";
import { prefersReducedMotion } from "@/lib/motion";
import type { Note } from "@/lib/notes";
import type { UiLocale } from "@/lib/ui-locale";
import { useCopyFlash } from "./copy-flash";
import Illustration from "./illustration";
import { useUiLocale } from "./ui-locale";
import { WikiPreviewLink, wikiMissingTitle } from "./wiki-preview";

/** 見出しに付ける id。行番号ベースなので、目次側と本文側で必ず一致する。 */
export { headingAnchor } from "@/lib/reading-document";

type InternalLinkResolver = (href: string) => { href: string; onNavigate: () => void } | null;
type WikiResolver = (target: string, section?: string) => Note | null;

/** 只渲染 [start, end) 这些行；行号与 readingDocumentLines 相同。 */
export type MarkdownRange = { start: number; end: number };

/**
 * 表格接管钩子。line 是表头行号（readingDocumentLines 的行号，和标记扫描对齐），
 * rows 是 tableCells 切好的原始单元格（未 trim，第一行是表头，分隔行已去掉）。
 * 返回 null 表示不接管，照原样出表；renderDefault() 每次返回同一个原表节点。
 */
export type MarkdownTableRenderer = (table: { line: number; rows: string[][]; renderDefault: () => ReactNode }) => ReactNode | null;

const MARKDOWN_COPY: Record<UiLocale, {
  copy: string;
  copied: string;
  copyLabel: (language: string) => string;
  plain: string;
  image: string;
  footnotes: string;
  footnotesFold: (count: number) => string;
  footnote: (number: number) => string;
  back: string;
  task: { open: string; done: string };
}> = {
  "zh-CN": {
    copy: "复制",
    copied: "已复制",
    copyLabel: (language) => `复制${language}代码`,
    plain: "文本",
    image: "图片",
    footnotes: "脚注",
    footnotesFold: (count) => `本节出处 ${count} 条（编号沿用整册）`,
    footnote: (number) => `脚注 ${number}`,
    back: "返回正文",
    task: { open: "未完成", done: "已完成" },
  },
  ja: {
    copy: "コピー",
    copied: "コピーしました",
    copyLabel: (language) => `${language}のコードをコピー`,
    plain: "テキスト",
    image: "画像",
    footnotes: "脚注",
    footnotesFold: (count) => `この節の出典 ${count} 件`,
    footnote: (number) => `脚注 ${number}`,
    back: "本文に戻る",
    task: { open: "未完了", done: "完了" },
  },
};

/*
 * 界面语言相关的文字都放进小组件里取：MarkdownDocument 本体保持无 hook，
 * 测试会把它当普通函数直接调用来检查链接的点击行为，本体一用 hook 就会在那里崩。
 */
function MarkdownTableRegion(props: HTMLAttributes<HTMLDivElement>) {
  const { locale } = useUiLocale();
  return <div {...props} role="region" aria-label={locale === "ja" ? "本文の表、横にスクロールできます" : "正文表格，可横向滚动"} tabIndex={0} />;
}

function useMarkdownCopy() {
  return MARKDOWN_COPY[useUiLocale().locale];
}

type InlineContext = {
  onWikiLink: (target: string, section?: string) => void;
  resolveInternalLink?: InternalLinkResolver;
  resolveWiki?: WikiResolver;
  footnotes: Footnotes;
  ruby?: boolean;
  /** 表格单元格里把读音放到词下面一行：ruby 会把窄列的字距撑开。 */
  rubyBelow?: boolean;
  /** 已经输出过的脚注引用：同一脚注被引用多次时，只有第一处是回跳的落点。 */
  referenced: Set<string>;
};

/**
 * 脚注与回跳不改地址栏 hash：外壳用 URL 记录视图状态，hash 跳转会触发 popstate，
 * 把「看个脚注」变成一次导航。目标只在同一篇文档里找——抽屉在阅读层下面仍挂着同一篇，
 * 用全局 id 会跳到被盖住的那份。滚过去后把焦点交给目标，键盘读者可以接着读。
 */
function jumpTo(selector: string) {
  return (event: MouseEvent<HTMLAnchorElement>) => {
    const target = event.currentTarget.closest(".markdown-document")?.querySelector<HTMLElement>(selector);
    if (!target) return;
    event.preventDefault();
    // 落点在收起的 callout 里时先展开，不然滚过去的是一块看不见的地方。
    const fold = target.closest("details");
    if (fold) fold.open = true;
    // JS 里显式写 smooth 会绕过 CSS 的减弱动效兜底，所以这里自己问一次（含设置里的「总是减弱」）。
    // 前面还有图没载完时也直接跳：平滑滚动的终点在出发时就定了，途中图片撑开版面，滚动锚定的补偿会被它盖掉，落点偏出屏幕。
    // 只看分册附件图：别的笔记里的懒加载图滚到之前一直不载，算进来会让平滑滚动永远关掉。
    const settling = [...target.closest(".markdown-document")?.querySelectorAll<HTMLImageElement>(".illustration img") ?? []].some((image) => !image.complete);
    target.scrollIntoView({ block: "center", behavior: prefersReducedMotion() || settling ? "auto" : "smooth" });
    target.focus({ preventScroll: true });
  };
}

const footnoteSelector = (id: string) => `[data-footnote="${CSS.escape(id)}"]`;
const footnoteRefSelector = (id: string) => `[data-footnote-ref="${CSS.escape(id)}"]`;
const tableSlotSelector = (line: number) => `.md-table-slot[data-reading-anchor="md-${line}"]`;

function FootnoteRef({ id, number, anchor }: { id: string; number: number; anchor: boolean }) {
  const copy = useMarkdownCopy();
  return (
    <sup className="md-footnote-ref" data-footnote-ref={anchor ? id : undefined} tabIndex={anchor ? -1 : undefined}>
      <a href={`#fn-${encodeURIComponent(id)}`} onClick={(event) => jumpTo(footnoteSelector(id))(event)} aria-label={copy.footnote(number)}>{number}</a>
    </sup>
  );
}

/**
 * host：这条脚注只在被钩子接管的表里引用过。那张表多半正显示成图，引用处不在页面上；
 * 找不到引用处时回到那张图，而不是让链接按 href 改地址栏 hash。
 */
function FootnoteBack({ id, host }: { id: string; host?: number }) {
  const copy = useMarkdownCopy();
  return <a className="md-footnote-back" href={`#fnref-${encodeURIComponent(id)}`}
    onClick={(event) => jumpTo(host === undefined || event.currentTarget.closest(".markdown-document")?.querySelector(footnoteRefSelector(id))
      ? footnoteRefSelector(id) : tableSlotSelector(host))(event)} aria-label={copy.back}>↩</a>;
}

function FootnoteList({ line, children }: { line: number; children: ReactNode }) {
  const copy = useMarkdownCopy();
  return <section className="md-footnotes" data-reading-anchor={`md-${line}`} aria-label={copy.footnotes}><ol>{children}</ol></section>;
}

// 小节页的出处默认收起：一节只有几段正文，展开的长串出处会比正文还长。点上标时 jumpTo 会先展开它。
function FootnoteFold({ count, children }: { count: number; children: ReactNode }) {
  const copy = useMarkdownCopy();
  return <details className="md-footnotes-fold"><summary>{copy.footnotesFold(count)}</summary>{children}</details>;
}

function MarkdownImage({ src, alt, width }: { src: string; alt: string; width?: number }) {
  const copy = useMarkdownCopy();
  // 说明为空时也给 alt：读屏要知道这里有张图，而不是把地址念出来。
  // 图片地址来自 vault 正文、域名不可预知，next/image 需要预先登记域名，这里只能用原生 img。
  // eslint-disable-next-line @next/next/no-img-element
  return <img className="md-image" src={src} alt={alt || copy.image} width={width} loading="lazy" decoding="async" referrerPolicy="no-referrer" />;
}

function TaskMark({ state }: { state: "open" | "done" }) {
  const copy = useMarkdownCopy();
  return <i role="img" aria-label={copy.task[state]} />;
}

function CalloutTitle({ zh, ja }: { zh: string; ja: string }) {
  return <>{useUiLocale().locale === "ja" ? ja : zh}</>;
}

function WikiMissingLink({ onOpen, children }: { onOpen: () => void; children: ReactNode }) {
  const { locale } = useUiLocale();
  return <button className="wiki-link wiki-link--missing" onClick={onOpen} title={wikiMissingTitle(locale)}>{children}</button>;
}

function renderWiki(token: Extract<InlineToken, { type: "wiki" }>, ctx: InlineContext, key: string) {
  const open = () => ctx.onWikiLink(token.target, token.section);
  // [[#章节]] 指向本篇、[[x.pdf]] 指向附件，都不在笔记索引里，不该被标成「找不到」。
  if (!ctx.resolveWiki || !token.target || isAttachmentTarget(token.target)) {
    return <button className="wiki-link" key={key} onClick={open}>{token.label} ↗</button>;
  }
  const note = ctx.resolveWiki(token.target, token.section);
  if (!note) return <WikiMissingLink key={key} onOpen={open}>{token.label}</WikiMissingLink>;
  return <WikiPreviewLink key={key} note={note} onOpen={open}>{token.label} ↗</WikiPreviewLink>;
}

type RenderToken = ReturnType<typeof attachReadings>[number] | { type: "ruby"; base: string; reading: string; tail: string };

/*
 * 读音在下时，md-term 是竖排的盒子：读音比列宽长，盒子就撑满整格，紧跟在后面的字只能落到读音下面，
 * 「**テスト新聞**（…）社」会拆成「底字 / 读音 / 社」三行。所以把紧跟读音的短词尾并进底字那一行。
 * 只收 1～4 个汉字・假名、后面是空白・标点或这段文字的结尾：表格里读音后面常直接接中文长说明
 * （「**検収**（けんしゅう）是交付之后的验收」），整句并进去，读音就被挤到整句下面，离开了那个词。
 */
const TERM_TAIL = /^[一-龥々〆ぁ-んァ-ヶー]{1,4}(?=[\s\p{P}\p{S}]|$)/u;

function attachTermTails(tokens: RenderToken[]): RenderToken[] {
  const result: RenderToken[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    const next = tokens[index + 1];
    if (token.type !== "ruby" || next?.type !== "text") { result.push(token); continue; }
    const tail = next.text.match(TERM_TAIL)?.[0];
    if (!tail) { result.push(token); continue; }
    result.push({ ...token, tail });
    const rest = next.text.slice(tail.length);
    if (rest) result.push({ type: "text", text: rest });
    index += 1;
  }
  return result;
}

/*
 * 一格文字大约占几个汉字宽，只用来挑「短列」。半角字符算半个；注音取底字和读音里较宽的一个：
 * 读音在下时是 .75rem 对表格的 .875rem，行内 ruby 的读音只有底字一半大小、还能伸到两旁。脚注上标几乎不占地方。
 */
const READING_SCALE = { below: 12 / 14, inline: 0.5 };

function textWidth(text: string) {
  let width = 0;
  for (const char of text) width += char === " " ? 0.3 : char.codePointAt(0)! < 0x2e80 ? 0.55 : 1;
  return width;
}

function rubyWidth(base: string, reading: string, ctx: InlineContext) {
  return Math.max(textWidth(base), textWidth(reading) * (ctx.rubyBelow ? READING_SCALE.below : READING_SCALE.inline));
}

function inlineWidth(tokens: InlineToken[], ctx: InlineContext): number {
  const list: RenderToken[] = ctx.ruby ? attachReadings(tokens) : tokens;
  return list.reduce((sum, token) => {
    switch (token.type) {
      case "ruby": return sum + rubyWidth(token.base, token.reading, ctx);
      case "text": return sum + (ctx.ruby ? splitRuby(token.text) : [token.text])
        .reduce((part, piece) => part + (typeof piece === "string" ? textWidth(piece) : rubyWidth(piece.base, piece.reading, ctx)), 0);
      case "code": return sum + textWidth(token.text);
      case "wiki": case "link": return sum + textWidth(token.label) + 1;
      case "footnote": return sum + 0.5;
      case "image": return Infinity;
      default: return sum + inlineWidth(token.children, ctx);
    }
  }, 0);
}

/**
 * 阅读表格里哪几列整列不折行：每格都不超过 limit 个汉字宽的列（职务、姓名、读音这类）。
 * 自动表格布局按各列最长内容的比例分宽度，长说明列会把短列挤成一两个字一行，名字、读音被拆成两截。
 * 短列加起来也有上限：从最窄的列起依次放进来，总宽超过 4 个 limit 就不再加，免得几列都不折把整张表撑出内容栏。
 */
function nowrapColumns(rows: string[][], columnCount: number, limit: number, ctx: InlineContext): boolean[] {
  const widths = Array.from({ length: columnCount }, (_, column) =>
    Math.max(0, ...rows.slice(1).map((row) => inlineWidth(tokenizeInline((row[column] ?? "").trim()), ctx))));
  const result = widths.map(() => false);
  let total = 0;
  for (const column of widths.map((_, index) => index).sort((left, right) => widths[left] - widths[right])) {
    const width = widths[column];
    if (width === 0 || width > limit || total + width > limit * 4) continue;
    total += width;
    result[column] = true;
  }
  return result;
}

/**
 * 读音在下时，整格只有一个注音词（可带并进来的词尾、后面的脚注）：读音是这一格自己的一行，列宽要放得下它。
 * 夹在句子里的词另算：读音只在词下面伸出去，不撑宽句子。两种由调用方的样式按 data-term 区分。
 */
function loneTerm(text: string, ctx: InlineContext) {
  if (!ctx.ruby || !ctx.rubyBelow) return false;
  const rest = attachTermTails(attachReadings(tokenizeInline(text)))
    .filter((token) => token.type !== "footnote" && !(token.type === "text" && !token.text.trim()));
  if (rest.length !== 1) return false;
  const [only] = rest;
  if (only.type === "ruby") return true;
  if (only.type !== "text") return false;
  const parts = splitRuby(only.text).filter((part) => typeof part !== "string" || part.trim());
  return parts.length === 1 && typeof parts[0] !== "string";
}

function renderTokens(tokens: InlineToken[], ctx: InlineContext, keyPrefix = ""): ReactNode[] {
  const list: RenderToken[] = ctx.ruby ? attachReadings(tokens) : tokens;
  return (ctx.rubyBelow ? attachTermTails(list) : list).map((token, index) => {
    const key = `${keyPrefix}${index}`;
    switch (token.type) {
      // lang 放在外层：底字也是日语词，只标读音的话汉字会按中文字形显示。
      // 带词尾时 b 仍是盒子的第一个直接子元素：样式按「> :first-child」「> b」定底字粗细，
      // 包一层 span 的话里面的 b 只剩浏览器默认的加粗，和同列不带词尾的底字粗细不一样。
      // lang 只给底字和读音：词尾可能是日语（社），也可能是中文（为准），照旧按周围的语言排字。
      // 这一行不折：窄列（1280 宽时首列只有 90px 上下）会把「テスト新聞社」这类名字折成「テスト新聞 / 社」，
      // 并进来也白并。不折时首列的最小宽度就是整个名字，表格自己从别的列匀出地方。
      // 不加粗的「漢字（かな）」不并：底字和后文没有粗细之分，词的边界全靠读音盒子的宽度标出来。
      case "ruby": return ctx.rubyBelow
        ? "tail" in token
          ? <span key={key} className="md-term"><b style={{ whiteSpace: "nowrap" }}><span lang="ja">{token.base}</span>{token.tail}</b><small lang="ja">{token.reading}</small></span>
          : <span key={key} className="md-term" lang="ja"><b>{token.base}</b><small>{token.reading}</small></span>
        : <strong key={key}><ruby lang="ja">{token.base}<rt>{token.reading}</rt></ruby></strong>;
      case "text": return ctx.ruby ? splitRuby(token.text).map((part, offset) => typeof part === "string" ? part
        : ctx.rubyBelow ? <span key={`${key}-ruby-${offset}`} className="md-term" lang="ja"><span>{part.base}</span><small>{part.reading}</small></span>
          : <ruby key={`${key}-ruby-${offset}`} lang="ja">{part.base}<rt>{part.reading}</rt></ruby>) : token.text;
      case "code": return <code key={key}>{token.text}</code>;
      case "wiki": return renderWiki(token, ctx, key);
      case "link": {
        const internal = ctx.resolveInternalLink?.(token.href);
        if (internal) return <a className="md-link" key={key} href={internal.href} onClick={event => {
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          internal.onNavigate();
        }}>{token.label}</a>;
        // vault 里的 [题](url) 直接变成 <a href>：只放行 http(s)・mailto・obsidian，javascript: 之类原样当文本。
        if (!isAllowedHref(token.href)) return token.raw;
        return (
          <a className="md-link" key={key} href={token.href} target="_blank" rel="noreferrer">
            {token.label}<i>↗</i>
          </a>
        );
      }
      case "image": return token.src.startsWith(ILLUSTRATION_ENDPOINT) ? <Illustration key={key} src={token.src} label={token.alt} /> : <MarkdownImage key={key} src={token.src} alt={token.alt} width={token.width} />;
      case "footnote": {
        const number = ctx.footnotes.numbers.get(token.id);
        if (!number) return token.raw;
        const anchor = !ctx.referenced.has(token.id);
        ctx.referenced.add(token.id);
        return <FootnoteRef key={key} id={token.id} number={number} anchor={anchor} />;
      }
      case "strong": return <strong key={key}>{renderTokens(token.children, ctx, `${key}-`)}</strong>;
      case "em": return <em key={key}>{renderTokens(token.children, ctx, `${key}-`)}</em>;
      case "del": return <del key={key}>{renderTokens(token.children, ctx, `${key}-`)}</del>;
      case "mark": return <mark className="md-mark" key={key}>{renderTokens(token.children, ctx, `${key}-`)}</mark>;
    }
  });
}

/**
 * 引用の先頭に付いた記号で色を決める。vault 側は 🔴＝禁止・⚠️＝注意・⭐＝最重要…と
 * 記号で強弱を書き分けているのに、全部同じ灰色の箱で出すとその区別が消える。
 */
const CALLOUT_TONES: [string, string][] = [
  ["🔴", "danger"], ["❌", "danger"], ["⛔", "danger"],
  ["⚠️", "warn"], ["⚠", "warn"],
  ["🔑", "key"], ["⭐", "key"],
  ["📊", "data"], ["🔍", "data"],
  ["🎯", "aim"], ["✅", "aim"],
  ["💡", "idea"],
];

function calloutTone(firstLine: string) {
  const head = firstLine.trimStart();
  // ** で始まる強調や > の入れ子を剥いでから記号を見る
  const bare = head.replace(/^(\*\*|>|\s)+/, "");
  for (const [mark, tone] of CALLOUT_TONES) {
    if (bare.startsWith(mark)) return tone;
  }
  return null;
}

/**
 * 代码块单独成组件：复制后的「已复制」只重绘这一块，不让整篇文档跟着重新逐行解析。
 * 着色在 lib/markdown-code.ts，认不出的语言原样输出。
 */
function CodeBlock({ code, language, line }: { code: string; language: string; line: number }) {
  const { copiedId, flash } = useCopyFlash();
  const tokens = useMemo(() => highlightCode(code, language), [code, language]);
  const copy = useMarkdownCopy();
  const label = language || copy.plain;
  const onCopy = () => {
    // 非安全上下文里没有 clipboard；复制失败时不报「已复制」，按钮保持原样即是提示。
    navigator.clipboard?.writeText(code).then(() => flash("code"), () => {});
  };
  return (
    <figure className="md-code" data-reading-anchor={`md-${line}`} data-language={language || undefined}>
      <div className="md-code-bar">
        <span>{label}</span>
        <button type="button" className="md-code-copy" onClick={onCopy} data-copied={copiedId ? "" : undefined}
          aria-label={copiedId ? copy.copied : copy.copyLabel(label)}>
          <span aria-live="polite">{copiedId ? copy.copied : copy.copy}</span>
        </button>
      </div>
      <pre><code>{tokens.map((token, index) => token.kind === "plain"
        ? token.text
        : <span key={index} className={`md-tok-${token.kind}`}>{token.text}</span>)}</code></pre>
    </figure>
  );
}

type MarkdownDocumentProps = {
  content: string;
  onWikiLink: (target: string, section?: string) => void;
  reading?: boolean;
  resolveInternalLink?: InternalLinkResolver;
  /**
   * 传了才检查双链：解析不到（或同名多篇返回 null）的标成虚线，解析到的悬停出预览卡。
   * 不传时链接与以前完全一样。请传稳定引用（useCallback），否则 memo 失效、每次都重排全文。
   */
  resolveWiki?: WikiResolver;
  /** 把「漢字（かな）」显示成注音。默认关：多数笔记里括号只是补充说明。 */
  ruby?: boolean;
  /**
   * 分页阅读只出一页：脚注编号仍按全文算，和全文模式对得上；文末只列本页引用到的脚注。
   * 起点不在第一行时，区间里的 H1 不再当作笔记题名丢掉。
   */
  range?: MarkdownRange;
  /** collapsed：文末脚注收进默认收起的 details。默认 list，与以前相同。 */
  footnotes?: "list" | "collapsed";
  /** 表格交给调用方画（例如可视化）。请传稳定引用，否则 memo 失效。 */
  renderTable?: MarkdownTableRenderer;
  /** below：表格单元格里的注音改成「词在上、读音在下一行」，正文不受影响。默认 inline。 */
  tableRuby?: "inline" | "below";
  /** 阅读模式下按段落、列表项的纯文本给出 data-kind（例如推断段落）。请传稳定引用。 */
  paragraphKind?: (plainText: string) => string | undefined;
  /**
   * 阅读模式的表格：一列里每格都不超过这么多个汉字宽时，这一列的单元格加 data-nowrap，由调用方的样式决定不折行。
   * 不传时不加，与以前相同。
   */
  tableNowrapWidth?: number;
};

function MarkdownDocument({
  content,
  onWikiLink,
  reading = false,
  resolveInternalLink,
  resolveWiki,
  ruby,
  range,
  footnotes: footnoteMode = "list",
  renderTable,
  tableRuby = "inline",
  paragraphKind,
  tableNowrapWidth,
}: MarkdownDocumentProps) {
  const lines = readingDocumentLines(content);
  const footnotes = collectFootnotes(lines);
  const ctx: InlineContext = { onWikiLink, resolveInternalLink, resolveWiki, footnotes, ruby, referenced: new Set() };
  const inline = (text: string) => renderTokens(tokenizeInline(text), ctx);
  // 单元格另用一份上下文：只换注音排法，referenced 仍是同一个集合，脚注落点照全文顺序算。
  const cellCtx: InlineContext = tableRuby === "below" ? { ...ctx, rubyBelow: true } : ctx;
  const kindOf = (text: string) => reading && paragraphKind ? paragraphKind(inlinePlainText(text).trim()) : undefined;
  const from = range ? Math.max(0, range.start) : 0;
  const to = range ? Math.min(lines.length, range.end) : lines.length;
  const blocks: ReactNode[] = [];
  let codeLines: string[] = [];
  let codeFence = "";
  let codeStart = 0;
  let codeLanguage = "";
  let paragraphLines: string[] = [];
  let paragraphStart = 0;
  const flushParagraph = () => {
    if (!paragraphLines.length) return;
    const text = paragraphLines.join("\n");
    blocks.push(<p key={`paragraph-${paragraphStart}`} data-reading-anchor={`md-${paragraphStart}`} data-kind={kindOf(text)}>{inline(text)}</p>);
    paragraphLines = [];
  };
  // 連続する > 行は1つの引用にまとめる。1行ごとに箱を作ると、
  // 数行の注意書きが分断されて読めなくなる。
  let quoteLines: string[] = [];
  let quoteStart = 0;
  // 表も同じ理由でまとめる。行ごとに独立した箱だと、
  // ヘッダ行と本体行の区別も、枠線の一体感も出せない。
  let tableLines: string[][] = [];
  let tableHasSeparator = false;
  let tableStart = 0;
  let seenTitle = from > 0;
  // 被钩子接管的表里首次出现的脚注 → 那张表的行号。它们要列进出处，回跳时也要有地方可去。
  const hostedFootnotes = new Map<string, number>();
  const flushQuote = () => {
    if (!quoteLines.length) return;
    const buffered = quoteLines;
    quoteLines = [];
    // Obsidian 原生 [!type] 写法：标题行单独成一行，色调按类型；没有类型时仍按开头的 emoji 判色。
    const head = calloutHead(buffered[0] ?? "");
    const tone = head ? head.tone ?? calloutTone(head.title) : calloutTone(buffered[0] ?? "");
    const body = head ? buffered.slice(1) : buffered;
    // [!type]- 默认收起、[!type]+ 默认展开：交给原生 details，键盘、读屏与页内查找自动展开都不用另写。
    if (head?.fold) {
      blocks.push(
        <details key={`quote-${quoteStart}`} className="md-callout" data-reading-anchor={`md-${quoteStart}`}
          data-callout={tone ?? undefined} data-callout-kind={head.kind} open={head.fold === "open"}>
          <summary className="md-callout-title">{head.title ? inline(head.title) : <CalloutTitle zh={head.titleZh} ja={head.titleJa} />}</summary>
          {body.map((quoted, offset) => (
            <span key={offset}>{inline(quoted)}</span>
          ))}
        </details>,
      );
      return;
    }
    blocks.push(
      <blockquote key={`quote-${quoteStart}`} data-reading-anchor={`md-${quoteStart}`} data-callout={tone ?? undefined} data-callout-kind={head?.kind}>
        {head && <span className="md-callout-title">{head.title ? inline(head.title) : <CalloutTitle zh={head.titleZh} ja={head.titleJa} />}</span>}
        {body.map((quoted, offset) => (
          <span key={offset}>{inline(quoted)}</span>
        ))}
      </blockquote>,
    );
  };
  const tableNode = (rows: string[][], line: number, cell: InlineContext) => {
    const cellInline = (text: string) => renderTokens(tokenizeInline(text), cell);
    const columnCount = Math.max(...rows.map((row) => row.length));
    if (reading) {
      const nowrap = tableNowrapWidth ? nowrapColumns(rows, columnCount, tableNowrapWidth, cell) : null;
      // 独立的行网格会被各行的长文本撑成不同宽度；原生表格让所有行共用列宽。
      // 空单元格仍然占位，宽表仅在容器内滚动，不拉宽整张书页。
      return (
        <MarkdownTableRegion className="md-table" key={`table-${line}`} data-reading-anchor={`md-${line}`}>
          <table className="reader-markdown-table" style={{ minWidth: `${columnCount * 8}em` }}>
            <thead>
              <tr>{Array.from({ length: columnCount }, (_, cellIndex) => (
                <th key={cellIndex} scope="col">{cellInline((rows[0][cellIndex] ?? "").trim())}</th>
              ))}</tr>
            </thead>
            <tbody>
              {rows.slice(1).map((row, rowIndex) => (
                <tr key={rowIndex}>{Array.from({ length: columnCount }, (_, cellIndex) => {
                  const text = (row[cellIndex] ?? "").trim();
                  return <td key={cellIndex} data-nowrap={nowrap?.[cellIndex] ? "" : undefined} data-term={loneTerm(text, cell) ? "" : undefined}>{cellInline(text)}</td>;
                })}</tr>
              ))}
            </tbody>
          </table>
        </MarkdownTableRegion>
      );
    }
    // 行结构保持 div 行 + span 格（测试与周复盘样式都依赖它）；列数交给外层，
    // 各行用 subgrid 共用同一组列轨，长文本把整列一起撑宽，而不是只撑歪自己那一行。
    return (
      <MarkdownTableRegion className="md-table md-table--grid" key={`table-${line}`} data-reading-anchor={`md-${line}`}
        style={{ "--md-cols": columnCount } as CSSProperties}>
        {rows.map((row, rowIndex) => (
          <div className={`md-table-row${rowIndex === 0 ? " md-table-head" : ""}`} key={rowIndex}>
            {row.map((cellText, cellIndex) => (
              <span key={cellIndex}>{cellInline(cellText.trim())}</span>
            ))}
          </div>
        ))}
      </MarkdownTableRegion>
    );
  };
  const flushTable = () => {
    if (!tableLines.length) return;
    const rows = tableLines;
    const line = tableStart;
    tableLines = [];
    tableHasSeparator = false;
    if (renderTable) {
      // 原表在一份副本集合上先建好：接管的表多半显示成图，里面的引用不能抢走后文可见引用的回跳落点。
      // 只建这一次，renderDefault 不管何时调用都拿同一个节点，不会在别的组件渲染时再改 referenced。
      const seen = new Set(ctx.referenced);
      const fallback = tableNode(rows, line, { ...cellCtx, referenced: seen });
      const custom = renderTable({ line, rows, renderDefault: () => fallback });
      if (custom !== null && custom !== undefined && custom !== false) {
        const introduced = [...seen].filter((id) => !ctx.referenced.has(id));
        for (const id of introduced) if (!hostedFootnotes.has(id)) hostedFootnotes.set(id, line);
        // 外层沿用原表的 key 与阅读位置锚点；表里有新出处时它也是回跳的落点，所以要能接焦点。
        blocks.push(
          <div className="md-table-slot" key={`table-${line}`} data-reading-anchor={`md-${line}`} tabIndex={introduced.length ? -1 : undefined}>
            {custom}
          </div>,
        );
        return;
      }
    }
    blocks.push(tableNode(rows, line, cellCtx));
  };
  const pushCode = (key: string) => {
    blocks.push(<CodeBlock key={key} code={codeLines.join("\n")} language={codeLanguage} line={codeStart} />);
    codeLines = [];
  };
  // 区间外的行不解析；行号仍用全文的，标题 id 和阅读锚点与全文模式一致。
  lines.slice(from, to).forEach((line, offset) => {
    const index = from + offset;
    const marker = line.trimStart().match(/^(`{3,}|~{3,})/)?.[1];
    if (marker && (!codeFence || (marker[0] === codeFence[0] && marker.length >= codeFence.length))) {
      flushParagraph();
      flushQuote();
      flushTable();
      if (codeFence) pushCode(`code-${codeStart}`);
      else {
        codeStart = index;
        codeLanguage = fenceLanguage(line);
      }
      codeFence = codeFence ? "" : marker;
      return;
    }
    if (codeFence) { codeLines.push(line); return; }
    // 脚注定义与续行统一收到文末，原位置只当段落分隔。
    if (footnotes.skip.has(index)) {
      flushParagraph();
      flushQuote();
      flushTable();
      return;
    }
    if (line.startsWith(">")) {
      flushParagraph();
      flushTable();
      if (!quoteLines.length) quoteStart = index;
      quoteLines.push(line.replace(/^>\s?/, ""));
      return;
    }
    if (line.startsWith("|")) {
      flushParagraph();
      flushQuote();
      if (!tableLines.length) tableStart = index;
      const cells = tableCells(line);
      // 分隔行必须每列都是横线；负数或以横线开头的正文不能被当成分隔行删掉。
      const separator = !tableHasSeparator && tableLines.length === 1 && cells.length === tableLines[0].length
        && cells.every((cell) => /^:?-+:?$/.test(cell.trim()));
      if (separator) tableHasSeparator = true;
      else tableLines.push(cells);
      return;
    }
    flushQuote();
    flushTable();
    if (!line.trim()) { flushParagraph(); return; }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flushParagraph();
      blocks.push(<hr key={index} />);
      return;
    }
    const heading = line.match(/^(#{1,6})\s+(.+)/);
    if (heading) {
      flushParagraph();
      const level = heading[1].length;
      const data = { "data-md-heading": normalizeHeading(heading[2]), id: headingAnchor(index) };
      // 冒頭の H1 は Obsidian 慣例でノート題名＝drawer が既に大きく出しているので捨てる。
      // 2つ目以降の H1 は本文の見出しなので h2 として出す。
      if (level === 1) {
        if (!seenTitle) { seenTitle = true; return; }
        blocks.push(<h2 key={index} {...data}>{inline(heading[2])}</h2>);
      }
      else if (level === 2) blocks.push(<h2 key={index} {...data}>{inline(heading[2])}</h2>);
      else if (level === 3) blocks.push(<h3 key={index} {...data}>{inline(heading[2])}</h3>);
      else blocks.push(<h4 key={index} {...data}>{inline(heading[2])}</h4>);
      return;
    }
    // 单独一行的图片当插图：带说明、占整行，并能作为阅读位置的锚点。
    const lone = tokenizeInline(line.trim());
    if (lone.length === 1 && lone[0].type === "image") {
      flushParagraph();
      const image = lone[0];
      blocks.push(
        <figure className="md-figure" key={index} data-reading-anchor={`md-${index}`}>
          {renderTokens(lone, ctx, `figure-${index}-`)}
          {image.alt && <figcaption>{image.alt}</figcaption>}
        </figure>,
      );
      return;
    }
    const item = parseListItem(line);
    if (item) {
      flushParagraph();
      // 序号与缩进两种模式都输出：普通详情页以前只画圆点、全部平铺，有序步骤和层级都丢了。
      blocks.push(
        <div className="md-list-item" key={index} data-reading-anchor={`md-${index}`}
          data-ordered={item.ordered ? "" : undefined} data-depth={item.depth || undefined} data-task={item.task ?? undefined}
          data-kind={kindOf(item.text)} style={item.depth ? { marginLeft: `${item.depth}em` } : undefined}>
          {item.task
            ? <TaskMark state={item.task} />
            : <i>{item.ordered ? item.marker : reading ? "·" : null}</i>}
          <span>{inline(item.text)}</span>
        </div>,
      );
      return;
    }
    if (reading) {
      if (!paragraphLines.length) paragraphStart = index;
      paragraphLines.push(line);
    } else blocks.push(<p key={index} data-reading-anchor={`md-${index}`}>{inline(line)}</p>);
  });
  flushQuote();
  flushTable();
  flushParagraph();
  if (codeFence && codeLines.length) pushCode("unclosed-code");
  // 正文已经渲染完，referenced 里就是真正被引用过的脚注：没被引用的不给回跳箭头。
  const referenced = new Set(ctx.referenced);
  // 分页时只列本页引用到的；li 的 value 仍是整册编号。
  const ordered = [...footnotes.numbers].sort((left, right) => left[1] - right[1])
    .filter(([id]) => !range || referenced.has(id) || hostedFootnotes.has(id));
  if (ordered.length) {
    const firstLine = Math.min(...ordered.map(([id]) => footnotes.definitions.get(id)!.line));
    const list = (
      <FootnoteList key="footnotes" line={firstLine}>
        {ordered.map(([id, number]) => (
          <li key={id} data-footnote={id} value={number} tabIndex={-1}>
            <span>{inline(footnotes.definitions.get(id)!.text)}</span>
            {referenced.has(id) ? <FootnoteBack id={id} /> : hostedFootnotes.has(id) && <FootnoteBack id={id} host={hostedFootnotes.get(id)} />}
          </li>
        ))}
      </FootnoteList>
    );
    blocks.push(footnoteMode === "collapsed" ? <FootnoteFold key="footnotes" count={ordered.length}>{list}</FootnoteFold> : list);
  }
  return <article className="markdown-document">{blocks}</article>;
}

// range 常写成字面量 {start, end}：按值比较，父组件因别的状态重绘时不重排本页。其余属性与默认的浅比较相同。
function sameProps(prev: Readonly<MarkdownDocumentProps>, next: Readonly<MarkdownDocumentProps>) {
  const keys = Object.keys(prev) as (keyof MarkdownDocumentProps)[];
  if (keys.length !== Object.keys(next).length) return false;
  return keys.every((key) => Object.hasOwn(next, key) && (key === "range"
    ? prev.range?.start === next.range?.start && prev.range?.end === next.range?.end
    : Object.is(prev[key], next[key])));
}

// 読書進捗（scroll ごとの setState）で NoteDrawer が毎フレーム再レンダーしても、
// 本文（content と onWikiLink が変わらない限り）を逐行パースし直さない。
export default memo(MarkdownDocument, sameProps);
