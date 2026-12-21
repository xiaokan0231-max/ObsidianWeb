import assert from "node:assert/strict";
import test from "node:test";
import { collectFootnotes } from "../lib/markdown-syntax.ts";
import { locatableHeadings, pageIndexForKey, pageIndexForLine, pageMinutes, readingPages, shortTitle } from "../lib/onboarding-pages.ts";
import { readingDocumentLines, scanReadingHeadings } from "../lib/reading-document.ts";

const IMAGE = "0123456789abcdef01234567.webp";
const CHAPTER = `---
title: テスト業務：一条稿件的旅程
chapter_group: 业务
---
# テスト業務：一条稿件的旅程

开头一句，并入封面。

## 五分钟速读

- 要点一[^a]。

## 先分清两个词

正文[^b]，再提一次[^a]。示例 \`[^zz]\` 不是脚注。

\`\`\`md
## 围栏里的不是新的一节
\`\`\`

| 词 | 意思 |
|---|---|
| **降版**（こうはん） | 版面确定[^c] |

![流程](../../_入职图/${IMAGE})

### 小标题一

#### 更小的标题

### 小标题二

### 小标题三

## 先分清两个词

> ## 引用里的不算一节

重名的第二节。

[^a]: 出处 A
[^b]: 出处 B
[^c]: 出处 C
`;

test("拆页：每个 H2 一页，封面从第 0 行开始，围栏和引用里的 # 不切", () => {
  const pages = readingPages(CHAPTER);
  assert.deepEqual(pages.map((page) => page.key), ["五分钟速读", "先分清两个词", "先分清两个词（2）"]);
  assert.deepEqual(pages.map((page) => page.title), ["五分钟速读", "先分清两个词", "先分清两个词"]);
  const lines = readingDocumentLines(CHAPTER);
  assert.equal(pages[0].start, 0, "H1 和第一个 H2 之间的内容并入封面");
  assert.equal(pages.at(-1).end, lines.length);
  pages.slice(1).forEach((page, index) => assert.equal(page.start, pages[index].end, "相邻页首尾相接"));
  // 标题 id 和全文模式的目录一模一样，跳转和高亮不用分两套。
  assert.deepEqual(pages.map((page) => page.headingId), scanReadingHeadings(CHAPTER).filter((heading) => heading.level === 2).map((heading) => heading.id));
  for (const page of pages) assert.match(lines[Number(page.headingId.replace("doc-h-", ""))], /^## /);
});

test("每页的表、图、H3 与本页脚注", () => {
  const [cover, words, again] = readingPages(CHAPTER);
  assert.deepEqual([cover.tables, words.tables, again.tables], [0, 1, 0]);
  assert.deepEqual([cover.figures, words.figures, again.figures], [0, 1, 0]);
  assert.deepEqual(words.subheadings.map((heading) => heading.text), ["小标题一", "小标题二", "小标题三"]);
  assert.ok(words.subheadings.every((heading) => heading.id === `doc-h-${heading.line}`));
  // 编号沿用整册：a 在封面第一次出现，所以第二页的顺序是 a、b、c。代码里的 [^zz] 不算，定义行也不算引用。
  const numbers = collectFootnotes(readingDocumentLines(CHAPTER)).numbers;
  assert.deepEqual(cover.footnoteIds, ["a"]);
  assert.deepEqual(words.footnoteIds, ["a", "b", "c"]);
  assert.deepEqual(words.footnoteIds.map((id) => numbers.get(id)), [1, 2, 3]);
  assert.deepEqual(again.footnoteIds, []);
  assert.ok(words.chars > cover.chars);
});

test("脚注定义行和标记行不算字数", () => {
  const plain = readingPages("# T\n\n## 五分钟速读\n\n一二三。\n");
  const noisy = readingPages("# T\n\n## 五分钟速读\n\n<!-- viz:io cover -->\n\n一二三。\n\n[^x]: 很长很长的出处说明\n");
  assert.equal(noisy[0].chars, plain[0].chars);
});

test("每页分钟按字数分摊，最少 1 分钟", () => {
  const pages = readingPages(CHAPTER);
  assert.ok(pageMinutes(pages, 1).every((minutes) => minutes >= 1));
  assert.ok(pageMinutes(pages, 0).every((minutes) => minutes === 1), "目录里没写分钟也不出现 0");
  const minutes = pageMinutes([{ chars: 300 }, { chars: 100 }, { chars: 0 }], 20);
  assert.deepEqual(minutes, [15, 5, 1]);
});

test("按行号、小节键找页；没有 H2 的稿整册一页", () => {
  const pages = readingPages(CHAPTER);
  const lines = readingDocumentLines(CHAPTER);
  assert.equal(pageIndexForLine(pages, lines.findIndex((line) => line.startsWith("| 词"))), 1);
  assert.equal(pageIndexForLine(pages, 0), 0);
  assert.equal(pageIndexForLine(pages, lines.length + 5), -1);
  assert.equal(pageIndexForKey(pages, "先分清两个词（2）"), 2);
  assert.equal(pageIndexForKey(pages, null), 0);
  assert.equal(pageIndexForKey(pages, "不存在的节"), -1);
  const draft = readingPages("# 草稿\n\n只有一段。\n");
  assert.deepEqual(draft.map((page) => [page.key, page.title, page.headingId, page.start]), [["", "草稿", "", 0]]);
});

test("定位用的标题到 H4，供跨册链接翻到所在小页", () => {
  const headings = locatableHeadings(CHAPTER);
  assert.deepEqual(headings.map((heading) => [heading.level, heading.text]), [
    [2, "五分钟速读"], [2, "先分清两个词"], [3, "小标题一"], [4, "更小的标题"], [3, "小标题二"], [3, "小标题三"], [2, "先分清两个词"],
  ]);
  const pages = readingPages(CHAPTER);
  assert.equal(pageIndexForLine(pages, headings.find((heading) => heading.level === 4).line), 1);
});

test("短名按第一个全角「：」切，半角冒号是时刻不切", () => {
  assert.deepEqual(shortTitle("テスト業務：一条稿件的旅程"), { short: "テスト業務", subtitle: "一条稿件的旅程" });
  assert.deepEqual(shortTitle("报纸的 24 小时：我那 4 小时：在哪"), { short: "报纸的 24 小时", subtitle: "我那 4 小时：在哪" });
  assert.deepEqual(shortTitle("13:45 上班"), { short: "13:45 上班", subtitle: "" });
  assert.deepEqual(shortTitle(" 全量词库 "), { short: "全量词库", subtitle: "" });
});
