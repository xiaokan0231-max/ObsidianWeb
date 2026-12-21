import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

/*
 * 入职页都挂在 .session-v2 外壳里，外壳给所有按钮写了两条全局规则（interview-session-v2.css）：
 *   .session-v2 :is(button, select) { font: inherit; color: inherit; }                      特异性 (0,1,1)
 *   .session-v2 :is(button, a, select, [tabindex]):focus-visible { outline…; outline-offset: 4px; }  特异性 (0,3,0)
 * 入职样式里单个类名 (0,1,0) 写的字色、字号、字重、行高压不过第一条：日历 chip 因此变成正文色压在分类色上，
 * 深色主题下对比度全部不到 3:1。打平也不行：打平时谁赢看样式表的加载顺序，开发和构建产物的顺序不保证一样。
 * 这里不靠浏览器，直接读样式表算特异性：凡是落在按钮上、写了这些属性的规则，都必须严格高过对应的全局规则。
 * 只查下面列出的文件；其余入职样式文件（阅读器、待问、外壳、站盒、进出、矩阵、方阵）各有人维护，另行处理。
 */

const CHECKED = [
  "app/styles/onboarding-viz.css",
  "app/styles/onboarding-hub.css",
  "app/styles/onboarding-viz-calendar.css",
  "app/styles/onboarding-viz-day.css",
  "app/styles/onboarding-viz-timeline.css",
  "app/styles/onboarding-viz-words.css",
];

const RESET = [0, 1, 1];
const FOCUS_RESET = [0, 3, 0];
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

/** 只在最外层（不在括号、方括号、引号里）按分隔字符切开。 */
function splitTop(text, separator) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let current = "";
  for (const char of text) {
    if (quote) {
      if (char === quote) quote = null;
    } else if (char === "\"" || char === "'") quote = char;
    else if (char === "(" || char === "[") depth += 1;
    else if (char === ")" || char === "]") depth -= 1;
    else if (char === separator && depth === 0) {
      parts.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

/** 样式表里的每条普通规则（@media、@container 里的也算），带上所在文件。 */
function cssRules(text, file) {
  const source = text.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [];
  const walk = (body) => {
    let index = 0;
    while (index < body.length) {
      const open = body.indexOf("{", index);
      if (open < 0) break;
      const prelude = body.slice(index, open).trim();
      let depth = 1;
      let close = open + 1;
      for (; close < body.length && depth > 0; close += 1) {
        if (body[close] === "{") depth += 1;
        else if (body[close] === "}") depth -= 1;
      }
      const inner = body.slice(open + 1, close - 1);
      if (prelude.startsWith("@")) {
        if (/^@(media|supports|container|layer)\b/.test(prelude)) walk(inner);
      } else {
        const declarations = splitTop(inner, ";").map((item) => {
          const colon = item.indexOf(":");
          return colon < 0 ? null : { property: item.slice(0, colon).trim(), value: item.slice(colon + 1).trim() };
        }).filter(Boolean);
        rules.push({ file, selectors: splitTop(prelude, ","), declarations });
      }
      index = close;
    }
  };
  walk(source);
  return rules;
}

/** 选择器的特异性 [id, 类／属性／伪类, 元素／伪元素]；:is/:not/:has 取参数里最高的，:where 记 0。 */
function specificity(selector) {
  const total = [0, 0, 0];
  const add = (value) => value.forEach((part, index) => { total[index] += part; });
  const ident = (from) => {
    let end = from;
    while (end < selector.length && /[\w-]/.test(selector[end])) end += 1;
    return end;
  };
  const balanced = (from, openChar, closeChar) => {
    let depth = 0;
    for (let end = from; end < selector.length; end += 1) {
      if (selector[end] === openChar) depth += 1;
      else if (selector[end] === closeChar && --depth === 0) return end;
    }
    return selector.length - 1;
  };
  let index = 0;
  while (index < selector.length) {
    const char = selector[index];
    if (char === "#") { total[0] += 1; index = ident(index + 1); continue; }
    if (char === ".") { total[1] += 1; index = ident(index + 1); continue; }
    if (char === "[") { total[1] += 1; index = balanced(index, "[", "]") + 1; continue; }
    if (char === ":") {
      if (selector[index + 1] === ":") {
        total[2] += 1;
        index = ident(index + 2);
        if (selector[index] === "(") index = balanced(index, "(", ")") + 1;
        continue;
      }
      const end = ident(index + 1);
      const name = selector.slice(index + 1, end);
      if (selector[end] === "(") {
        const close = balanced(end, "(", ")");
        const args = selector.slice(end + 1, close);
        if (["is", "not", "has", "matches"].includes(name)) {
          add(splitTop(args, ",").map(specificity).reduce((best, next) => compare(next, best) > 0 ? next : best, [0, 0, 0]));
        } else if (name !== "where") total[1] += 1;
        index = close + 1;
      } else {
        total[1] += 1;
        index = end;
      }
      continue;
    }
    if (/[a-zA-Z]/.test(char)) { total[2] += 1; index = ident(index); continue; }
    index += 1;
  }
  return total;
}

function compare(left, right) {
  for (let index = 0; index < 3; index += 1) if (left[index] !== right[index]) return left[index] - right[index];
  return 0;
}

/** 选择器最右边那一段（真正被样式命中的元素）。 */
function subject(selector) {
  let depth = 0;
  let start = 0;
  for (let index = 0; index < selector.length; index += 1) {
    const char = selector[index];
    if (char === "(" || char === "[") depth += 1;
    else if (char === ")" || char === "]") depth -= 1;
    else if (depth === 0 && /[\s>+~]/.test(char)) start = index + 1;
  }
  return selector.slice(start);
}

/** 入职组件里画成 <button> 的类名：从源码里的 <button … className="…"> 收集。 */
function buttonClasses() {
  const files = [
    ...readdirSync(new URL("../app/", import.meta.url)).filter((name) => /^onboarding.*\.tsx$/.test(name)).map((name) => `app/${name}`),
    ...readdirSync(new URL("../app/onboarding-viz/", import.meta.url)).filter((name) => name.endsWith(".tsx")).map((name) => `app/onboarding-viz/${name}`),
  ];
  const classes = new Set();
  for (const file of files) {
    for (const match of read(file).matchAll(/<button\b((?:[^>{}]|\{(?:[^{}]|\{[^{}]*\})*\})*?)className="([^"]+)"/g)) {
      for (const name of match[2].split(/\s+/)) classes.add(name);
    }
  }
  return classes;
}

const FONT_PROPERTIES = /^(color|font|font-[\w-]+|line-height)$/;
const OUTLINE_PROPERTIES = /^outline(-[\w-]+)?$/;

/**
 * 最右一段里写出的元素名：开头的，或 :is(…) 参数里的。
 * 属性值里的字（例如 [type="button"]）、:not()／:has()／:nth-*() 括号里的都不算：它们不限定这一段是什么元素。
 */
function typesIn(compound) {
  const plain = compound.replace(/\[[^\]]*\]/g, "").replace(/:(?:not|has|nth-[\w-]+)\([^)]*\)/g, "");
  return new Set([...plain.matchAll(/(?:^|[(,])\s*([a-z][\w-]*)/g)].map((match) => match[1]));
}

/**
 * 落在按钮上的规则：最右一段写了 button／select，或没写元素名而带一个画成按钮的类名。
 * 写明了别的元素（例如 :is(li, span).x）就碰不到按钮；伪元素另算一个元素，也不受外壳规则影响。
 */
function hitsButton(selector, classes) {
  const last = subject(selector);
  if (last.includes("::")) return false;
  const types = typesIn(last);
  if (types.size) return types.has("button") || types.has("select");
  return [...last.replace(/\[[^\]]*\]/g, "").matchAll(/\.([\w-]+)/g)].some((match) => classes.has(match[1]));
}

/** 外壳的焦点规则只管 button、a、select 和带 tabindex 的元素：只写 summary、input 的焦点框不受它影响。 */
function hitsFocusReset(selector) {
  const last = subject(selector);
  if (!last.includes(":focus-visible") || last.includes("::")) return false;
  const types = typesIn(last);
  if (["button", "a", "select"].some((type) => types.has(type))) return true;
  return !["summary", "input", "textarea"].some((type) => types.has(type));
}

function resetConflicts(files) {
  const classes = buttonClasses();
  const conflicts = [];
  for (const file of files) {
    for (const rule of cssRules(read(file), file)) {
      // 写成 inherit 的和外壳规则同值，谁赢都一样。
      const font = rule.declarations.filter((item) => FONT_PROPERTIES.test(item.property) && item.value !== "inherit");
      const outline = rule.declarations.filter((item) => OUTLINE_PROPERTIES.test(item.property));
      for (const selector of rule.selectors) {
        const weight = specificity(selector);
        if (font.length && hitsButton(selector, classes) && compare(weight, RESET) <= 0) {
          conflicts.push(`${file}: ${selector} (${weight}) 写了 ${font.map((item) => item.property).join("、")}，压不过 .session-v2 :is(button, select)`);
        }
        if (outline.length && hitsFocusReset(selector) && compare(weight, FOCUS_RESET) <= 0) {
          conflicts.push(`${file}: ${selector} (${weight}) 写了焦点框，压不过 .session-v2 …:focus-visible`);
        }
      }
    }
  }
  return conflicts;
}

test("特异性按规范算：:is 取最高的参数，:where 记 0，伪元素算元素", () => {
  assert.deepEqual(specificity(".session-v2 :is(button, select)"), [0, 1, 1]);
  assert.deepEqual(specificity(".session-v2 :is(button, a, select, [tabindex]):focus-visible"), [0, 3, 0]);
  assert.deepEqual(specificity(":where(.ob-viz, .ob-viz-scope) [data-cat=\"1\"]"), [0, 1, 0]);
  assert.deepEqual(specificity(".ob-cal .ob-cal-event[data-span=\"single\"]"), [0, 3, 0]);
  assert.deepEqual(specificity("button.ob-viz-key[aria-pressed=\"false\"][data-cat]::before"), [0, 3, 2]);
  assert.deepEqual(specificity(".ob-tl button.ob-tl-dot:focus-visible"), [0, 3, 1]);
});

test("审计本身认得出问题：单个类名、打平的规则都算压不过", () => {
  const rules = cssRules(".a { color: red; }\n@media print { .a button { font-size: 1px; } }\n.b { color: inherit; font: inherit; }", "x.css");
  assert.deepEqual(rules.map((rule) => rule.selectors[0]), [".a", ".a button", ".b"]);
  const classes = new Set(["a", "b"]);
  assert.equal(hitsButton(".a", classes), true);
  assert.equal(hitsButton(".a > span", classes), false);
  assert.equal(hitsButton(".x button", classes), true);
  assert.equal(hitsButton(".a::before", classes), false);
  assert.equal(hitsButton(".a [type=\"button\"]", new Set()), false);
  assert.equal(hitsButton(":is(button, a).x", new Set()), true);
  assert.equal(hitsButton(":is(li, span).a", classes), false);
  assert.equal(hitsButton(".a:not(.b)", classes), true);
  assert.equal(hitsFocusReset(".ob-word-example summary:focus-visible"), false);
  assert.equal(hitsFocusReset(".x :is(button, summary):focus-visible"), true);
  assert.equal(hitsFocusReset(".ob-day-seg:focus-visible"), true);
  assert.ok(buttonClasses().has("ob-cal-event"));
  assert.ok(buttonClasses().has("ob-hub-continue"));
});

test("入职图和主题页里画在按钮上的字色、字号、焦点框，都压得过外壳的全局按钮规则", () => {
  assert.deepEqual(resetConflicts(CHECKED), []);
});
