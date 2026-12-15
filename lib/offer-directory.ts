import { prepInlineText, type PrepBlock, type PrepInline } from "./interview-prep-doc.ts";
import { takeSubsection } from "./interview-prep-v2.ts";

export type DirectoryImage = { url: string; label: string };
export type DirectoryEntry = {
  group: string; name: string; reading: string; role: string; detail: string;
  phrase: string; image: DirectoryImage | null; sources: PrepInline[]; clip?: string;
};
export type DirectoryPage = {
  title: string; intro: PrepBlock[]; entries: DirectoryEntry[]; notes: PrepBlock[];
};
export type OfferDirectory = { chart: DirectoryImage | null; prompts: PrepBlock[]; pages: DirectoryPage[] };

// 准备稿的内联解析器会把 Markdown 图片拆成「!」和链接。只在专用图位加载图片。
function directoryImage(nodes: PrepInline[]): DirectoryImage | null {
  const link = nodes.find(node => node.kind === "link");
  if (!link || !/^https:\/\//i.test(link.href) || !URL.canParse(link.href)) return null;
  return { url: link.href, label: prepInlineText(link.children) };
}

/** 纵览里的可选小节。表头缺失时保留在原稿背景中，避免把列错配到人名或照片。 */
export function takeOfferDirectory(blocks: PrepBlock[]): { directory: OfferDirectory | null; remaining: PrepBlock[] } {
  const fallback = { directory: null, remaining: blocks };
  const section = takeSubsection(blocks, "人物与配属", 3);
  if (!section) return fallback;
  const starts = section.body.flatMap((block, i) => block.kind === "heading" && block.depth === 4 ? [i] : []);
  const pages: DirectoryPage[] = [];
  for (const [index, start] of starts.entries()) {
    const heading = section.body[start];
    const body = section.body.slice(start + 1, starts[index + 1]);
    const table = body.find(block => block.kind === "table");
    if (heading.kind !== "heading" || !table?.rows.length) return fallback;
    const columns = table.head.map(prepInlineText);
    if (!["分组", "名称", "读音", "职能", "说明", "现场", "图片", "出处"].every(key => columns.includes(key))) return fallback;
    const entries = table.rows.map(row => {
      const cell = (key: string) => row[columns.indexOf(key)] ?? [];
      const value = (key: string) => prepInlineText(cell(key)).trim();
      const recording = cell("读音").find(node => node.kind === "link");
      const clip = recording?.href.match(/^\.\.\/_面接音声\/([a-f0-9]{24})\.mp3$/)?.[1];
      return {
        group: value("分组"), name: value("名称"), reading: value("读音"), clip, role: value("职能"),
        detail: value("说明"), phrase: value("现场"), image: directoryImage(cell("图片")), sources: cell("出处"),
      };
    });
    if (entries.some(entry => !entry.name)) return fallback;
    const at = body.indexOf(table);
    pages.push({ title: prepInlineText(heading.inline), intro: body.slice(0, at), entries, notes: body.slice(at + 1) });
  }
  if (!pages.length) return fallback;
  const prompts = section.body.slice(0, starts[0]);
  const first = prompts[0];
  const chart = first?.kind === "paragraph" && prepInlineText(first.inline).startsWith("!") ? directoryImage(first.inline) : null;
  return { directory: { chart, prompts: chart ? prompts.slice(1) : prompts, pages }, remaining: section.rest };
}

// 支持听到读音后直接敲片假名、半角假名，或用全角缩写查项目。
function normalize(text: string) {
  return text.normalize("NFKC").toLowerCase().replace(/\s+/gu, "")
    .replace(/[ァ-ヶ]/gu, char => String.fromCharCode(char.charCodeAt(0) - 0x60));
}

export function findDirectoryEntries(pages: DirectoryPage[], query: string) {
  const words = query.trim().split(/\s+/u).map(normalize);
  return pages.map(page => ({ ...page, entries: page.entries.filter(entry => {
    const text = normalize([page.title, entry.name, entry.reading, entry.group, entry.role, entry.detail, entry.phrase].join(" "));
    return words.every(word => text.includes(word));
  }) })).filter(page => page.entries.length);
}
