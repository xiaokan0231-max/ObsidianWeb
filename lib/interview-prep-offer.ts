import { getPrepV2Section, prepInlineText, type InterviewPrepDoc, type PrepBlock, type PrepInline } from "./interview-prep-doc.ts";
import { prepV2Overview, takeSubsection } from "./interview-prep-v2.ts";
import { takeOfferDirectory, type OfferDirectory } from "./offer-directory.ts";
import { PREP_OFFER_RESEARCH_BLOCKS, PREP_OFFER_STAGE_BLOCKS, PREP_OFFER_VOCAB_CATEGORIES, PREP_OFFER_VOCAB_COLUMNS } from "./interview-prep-validation.mjs";

/** 条件確認表的一行。pending＝公司到现在还没提示过这一项，当天必须问到。 */
export type OfferTerm = {
  key: string;
  label: PrepInline[];
  known: PrepInline[];
  ask: PrepInline[];
  pending: boolean;
};

export type OfferTermGroup = {
  title: string;
  terms: OfferTerm[];
  /** 这一组里能直接问出口的话。 */
  says: PrepBlock[];
  /** 表与台词以外的说明。 */
  notes: PrepBlock[];
};

export type OfferPayKind = "本件" | "同社" | "前身" | "グループ" | "市場";
/** 年収对比的一行。min＝max 时是单一数值（平均、中位数），页面画成一个点。 */
export type OfferPayRow = { label: PrepInline[]; min: number; max: number; kind: OfferPayKind; note: PrepInline[] };
export type OfferPartState = "判明" | "推定" | "不明";
/** 年收的一个构成部分。amount 取单元格里第一个数（万円／年）；写不出数字的部分只列名、不进图。 */
export type OfferPart = { label: PrepInline[]; amount: number | null; amountText: string; state: OfferPartState; note: PrepInline[] };
export type OfferVerdict = "良い" | "普通" | "注意" | "不明";
export type OfferCompareRow = { label: PrepInline[]; company: PrepInline[]; typical: PrepInline[]; verdict: OfferVerdict; basis: PrepInline[] };
export type OfferConfirmRow = { label: PrepInline[]; who: "会社" | "本人"; reason: PrepInline[] };

export type OfferResearch = {
  /** 第一个小标题之前的总结。 */
  intro: PrepBlock[];
  pay: OfferPayRow[];
  /** 年収の比較表以外、写在同一小节里的说明（口径、读法）。 */
  payNotes: PrepBlock[];
  parts: OfferPart[];
  partNotes: PrepBlock[];
  compare: OfferCompareRow[];
  compareNotes: PrepBlock[];
  confirm: OfferConfirmRow[];
  /** 固定表以外的小节，原样成卡片。 */
  others: { title: string; blocks: PrepBlock[] }[];
};

/** 词表的一行。inLines＝这个词出现在本稿的台词里：先背这些，当天就能说出口。 */
export type OfferVocab = { term: string; reading: string; meaning: PrepInline[]; example: PrepInline[]; category: string; inLines: boolean };
export type OfferVocabulary = { intro: PrepBlock[]; categories: { name: string; words: OfferVocab[] }[] };

type ReviewNote = { title: string; blocks: PrepBlock[] };
export type OfferReview = {
  intro: PrepBlock[];
  prompts: { title: string; line: PrepInline[]; hint: PrepInline[]; follow: PrepBlock[] }[];
  notes: ReviewNote[];
};

export type OfferPrepView = {
  review: OfferReview | null;
  directory: OfferDirectory | null;
  research: OfferResearch;
  vocabulary: OfferVocabulary;
  dateTime: string;
  position: string;
  place: PrepInline[];
  /** 「当天要带走的…」那一节的列表：整场面谈的目标，放在页面最上面。 */
  goals: PrepInline[][];
  /** 「面谈前你要定的事」：只有本人能定，面谈前逐条想好。 */
  decisions: PrepInline[][];
  /** 纵览里其余的分析（这场是什么、此前说过的条件、回流）。 */
  background: PrepBlock[];
  /** 条件確認开头、第一个小标题之前的说明。 */
  termsIntro: PrepBlock[];
  termGroups: OfferTermGroup[];
  negotiation: PrepBlock[];
  questions: PrepBlock[];
  /** 当天开口用的固定几句：規律、冒頭、回答保留、締め。 */
  lines: { id: string; title: string; blocks: PrepBlock[] }[];
  /** 面谈结束后要做的事，以及临场备用里其余内容。 */
  after: PrepBlock[];
  resources: PrepBlock[];
};

const text = (inline: PrepInline[] | undefined) => prepInlineText(inline ?? []).trim();

/** 以本人台词开头的小节是主问题，紧跟的 ▷ 为提示。其余小节保留为旁注，旧稿不增加空页。 */
function offerReview(blocks: PrepBlock[]): OfferReview | null {
  const groups: ReviewNote[] = [];
  const review: OfferReview = { intro: [], prompts: [], notes: [] };
  for (const block of blocks) {
    if (block.kind === "heading" && block.depth === 4) groups.push({ title: text(block.inline), blocks: [] });
    else (groups.at(-1)?.blocks ?? review.intro).push(block);
  }
  for (const group of groups) {
    const [line, second] = group.blocks;
    if (line?.kind !== "say" || line.speaker !== "you" || !text(line.inline)) {
      review.notes.push(group);
      continue;
    }
    const hint = second?.kind === "note" && second.tone === "zh" ? second.inline : null;
    review.prompts.push({ title: group.title, line: line.inline, hint: hint ?? [], follow: group.blocks.slice(hint ? 2 : 1) });
  }
  return review.prompts.length ? review : null;
}

/** 取出标题匹配的小节及其第一张列表；找不到时原样返回。 */
function takeList(blocks: PrepBlock[], match: RegExp) {
  const heading = blocks.find((block) => block.kind === "heading" && block.depth === 3 && match.test(text(block.inline)));
  const taken = heading && heading.kind === "heading" ? takeSubsection(blocks, text(heading.inline), 3) : null;
  const list = taken?.body.find((block) => block.kind === "list");
  if (!taken || !list || list.kind !== "list") return { items: [] as PrepInline[][], rest: blocks };
  // 列表之外的说明留在原处，只把列表本身提到页面上方。
  const body = taken.body.filter((block) => block !== list);
  return { items: list.items, rest: body.length ? [...taken.rest, taken.heading, ...body] : taken.rest };
}

function termGroups(blocks: PrepBlock[]) {
  const intro: PrepBlock[] = [];
  const groups: OfferTermGroup[] = [];
  for (const block of blocks) {
    if (block.kind === "heading" && block.depth === 3) {
      groups.push({ title: text(block.inline), terms: [], says: [], notes: [] });
      continue;
    }
    const group = groups.at(-1);
    if (!group) {
      intro.push(block);
    } else if (block.kind === "table") {
      // 列按表头找，不按位置：稿里多一列或换了顺序时，页面不会把「当天要确认」当成「已知」。
      const column = (match: RegExp, fallback: number) => {
        const index = block.head.findIndex((cell) => match.test(text(cell)));
        return index < 0 ? fallback : index;
      };
      const [label, known, ask] = [column(/項目|项目/, 0), column(/已知|既知/, 1), column(/确认|確認/, 2)];
      for (const row of block.rows) {
        const name = text(row[label]);
        if (!name) continue;
        group.terms.push({
          key: `${group.title}／${name}`,
          label: row[label] ?? [], known: row[known] ?? [], ask: row[ask] ?? [],
          pending: /^(?:公司)?未提示/.test(text(row[known])) || !text(row[known]),
        });
      }
    } else if (block.kind === "say") {
      group.says.push(block);
    } else {
      group.notes.push(block);
    }
  }
  return { intro, groups };
}

type ResearchSpec = typeof PREP_OFFER_RESEARCH_BLOCKS[number];

/** 按契约里的表头规则读一张固定表；其余列（出处、根拠、理由、备注）合成一格放在行尾。 */
function researchRows(body: PrepBlock[], spec: ResearchSpec) {
  const table = body.find((block) => block.kind === "table");
  if (!table || table.kind !== "table") return [];
  const at: Record<string, number> = Object.fromEntries(Object.entries(spec.columns).map(([key, match]) => [key, table.head.findIndex((cell) => match.test(text(cell)))]));
  if (Object.values(at).some((index) => index < 0)) return [];
  const used = new Set(Object.values(at));
  return table.rows.map((row) => ({
    cell: (key: string) => row[at[key]] ?? [],
    rest: row.flatMap((cell, index) => used.has(index) || !text(cell) ? [] : [cell])
      .flatMap((cell, index) => index ? [{ kind: "text" as const, text: "　" }, ...cell] : cell),
  }));
}

function offerResearch(blocks: PrepBlock[]): OfferResearch {
  const research: OfferResearch = { intro: [], pay: [], payNotes: [], parts: [], partNotes: [], compare: [], compareNotes: [], confirm: [], others: [] };
  const sections: { title: string; blocks: PrepBlock[] }[] = [];
  for (const block of blocks) {
    if (block.kind === "heading" && block.depth === 3) sections.push({ title: text(block.inline), blocks: [] });
    else (sections.at(-1)?.blocks ?? research.intro).push(block);
  }
  for (const section of sections) {
    const spec = PREP_OFFER_RESEARCH_BLOCKS.find((item) => item.title === section.title);
    const rows = spec ? researchRows(section.blocks, spec) : [];
    if (!spec || !rows.length) { research.others.push(section); continue; }
    const notes = section.blocks.filter((block) => block.kind !== "table");
    const allowed = <T extends string>(value: string) => (spec.values as string[]).includes(value) ? value as T : null;
    if (spec.id === "pay") {
      research.payNotes = notes;
      for (const row of rows) {
        const [min, max, kind] = [Number(text(row.cell("min"))), Number(text(row.cell("max"))), allowed<OfferPayKind>(text(row.cell("kind")))];
        if (kind && Number.isFinite(min) && Number.isFinite(max) && max >= min) research.pay.push({ label: row.cell("label"), min, max, kind, note: row.rest });
      }
    } else if (spec.id === "composition") {
      research.partNotes = notes;
      for (const row of rows) {
        const state = allowed<OfferPartState>(text(row.cell("state")));
        const amountText = text(row.cell("amount"));
        const amount = amountText.match(/\d+(?:\.\d+)?/);
        if (state) research.parts.push({ label: row.cell("label"), amount: amount ? Number(amount[0]) : null, amountText, state, note: row.rest });
      }
    } else if (spec.id === "compare") {
      research.compareNotes = notes;
      for (const row of rows) {
        const verdict = allowed<OfferVerdict>(text(row.cell("verdict")));
        if (verdict) research.compare.push({ label: row.cell("label"), company: row.cell("company"), typical: row.cell("typical"), verdict, basis: row.rest });
      }
    } else {
      for (const row of rows) {
        const who = allowed<"会社" | "本人">(text(row.cell("who")));
        if (who) research.confirm.push({ label: row.cell("label"), who, reason: row.rest });
      }
    }
  }
  return research;
}

/** 台词里出现过的词：去掉「〜」「…」等占位，再在全部台词里找。 */
function offerVocabulary(blocks: PrepBlock[], says: string[]): OfferVocabulary {
  const table = blocks.find((block) => block.kind === "table");
  const intro = blocks.filter((block) => block !== table);
  if (!table || table.kind !== "table") return { intro, categories: [] };
  const at: Record<string, number> = Object.fromEntries(Object.entries(PREP_OFFER_VOCAB_COLUMNS).map(([key, match]) => [key, table.head.findIndex((cell) => match.test(text(cell)))]));
  if (Object.values(at).some((index) => index < 0)) return { intro: blocks, categories: [] };
  const spoken = says.join("\n");
  const words = table.rows.flatMap((row) => {
    const term = text(row[at.term]);
    const category = text(row[at.category]);
    if (!term || !(PREP_OFFER_VOCAB_CATEGORIES as string[]).includes(category)) return [];
    const stem = term.replace(/[〜～…]/g, "").split(/[／/]/)[0].trim();
    return [{ term, reading: text(row[at.reading]), meaning: row[at.meaning] ?? [], example: row[at.example] ?? [], category, inLines: stem.length > 1 && spoken.includes(stem) }];
  });
  return { intro, categories: PREP_OFFER_VOCAB_CATEGORIES.map((name) => ({ name, words: words.filter((word) => word.category === name) })).filter((item) => item.words.length) };
}

/**
 * offer 面谈页要的不是「按章节读一遍」，而是按面谈的先后把要用的东西摆出来：
 * 目标 → 面谈前要定的事 → 逐项条件 → 交涉 → 入职者的问题 → 当天的几句话 → 面谈后。
 * 这里只做切分和归类，不改写内容；稿里没有的部分返回空，由页面决定不显示。
 */
export function prepOfferView(doc: InterviewPrepDoc): OfferPrepView {
  const overview = prepV2Overview(doc);
  // 页头已经显示岗位、日時、場所；基本情報这一节整段不再重复。
  const withoutInfo = takeSubsection(overview.blocks, "基本情報", 3)?.rest ?? overview.blocks;
  const { directory, remaining } = takeOfferDirectory(withoutInfo);
  const quick = takeSubsection(remaining, "出发前速看", 3);
  const review = quick && offerReview(quick.body);
  const goals = takeList(quick && review ? quick.rest : remaining, /带走|持ち帰/);
  const decisions = takeList(goals.rest, /要定的事|決めておく/);
  const info = getPrepV2Section(doc.sections, "overview")?.blocks ?? [];
  const place = info.flatMap((block) => block.kind === "table" ? block.rows : [])
    .find((row) => text(row[0]) === "場所")?.[1] ?? [];
  const terms = termGroups(getPrepV2Section(doc.sections, "terms")?.blocks ?? []);
  let rest = getPrepV2Section(doc.sections, "backup")?.blocks ?? [];
  const lines: OfferPrepView["lines"] = [];
  for (const spec of PREP_OFFER_STAGE_BLOCKS) {
    const taken = takeSubsection(rest, spec.title, 3);
    if (!taken) continue;
    lines.push({ id: spec.id, title: spec.title, blocks: taken.body });
    rest = taken.rest;
  }
  return {
    review,
    directory,
    research: offerResearch(getPrepV2Section(doc.sections, "research")?.blocks ?? []),
    vocabulary: offerVocabulary(getPrepV2Section(doc.sections, "vocabulary")?.blocks ?? [],
      doc.sections.flatMap((section) => section.blocks.flatMap((block) => block.kind === "say" ? [text(block.inline)] : []))),
    dateTime: overview.dateTime, position: overview.position, place,
    goals: goals.items, decisions: decisions.items, background: decisions.rest,
    termsIntro: terms.intro, termGroups: terms.groups,
    negotiation: getPrepV2Section(doc.sections, "negotiation")?.blocks ?? [],
    questions: getPrepV2Section(doc.sections, "onboarding")?.blocks ?? [],
    lines, after: rest,
    resources: getPrepV2Section(doc.sections, "resources")?.blocks ?? [],
  };
}
