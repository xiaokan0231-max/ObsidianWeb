import assert from "node:assert/strict";
import test from "node:test";
import { formatOnboardingLocation, parseOnboardingLocation, sameOnboardingLocation } from "../lib/onboarding-location.ts";

const known = { chapterIds: ["入职分册_01_テスト業務", "入职分册_02_テスト製品"], groups: ["业务", "产品"] };
const parse = (raw) => parseOnboardingLocation(raw, known);

test("入职准备的地址：每种位置写出去再读回来不变", () => {
  for (const location of [
    { kind: "home" }, { kind: "asks" }, { kind: "sheet" }, { kind: "sources" },
    { kind: "group", group: "产品" },
    { kind: "chapter", id: "入职分册_01_テスト業務", section: null },
    { kind: "chapter", id: "入职分册_02_テスト製品", section: "先分清五个词" },
    { kind: "chapter", id: "入职分册_02_テスト製品", section: "先分清五个词（2）" },
  ]) {
    const raw = formatOnboardingLocation(location);
    assert.deepEqual(parse(raw), { location }, raw);
    assert.ok(sameOnboardingLocation(parse(raw).location, location));
  }
  // 总览写成空串、封面不带后缀：同一个位置只有一种写法。
  assert.equal(formatOnboardingLocation({ kind: "home" }), "");
  assert.equal(formatOnboardingLocation({ kind: "chapter", id: "入职分册_01_テスト業務", section: null }), "入职分册_01_テスト業務");
  assert.equal(formatOnboardingLocation({ kind: "group", group: "产品" }), "group/产品");
});

test("旧地址照常打开：home、asks、sheet、sources 和不带小节的分册 id", () => {
  assert.deepEqual(parse("").location, { kind: "home" });
  assert.deepEqual(parse(null).location, { kind: "home" });
  assert.deepEqual(parse("home").location, { kind: "home" });
  assert.deepEqual(parse("asks").location, { kind: "asks" });
  assert.deepEqual(parse("sheet").location, { kind: "sheet" });
  assert.deepEqual(parse("sources").location, { kind: "sources" });
  assert.deepEqual(parse("入职分册_01_テスト業務"), { location: { kind: "chapter", id: "入职分册_01_テスト業務", section: null } });
  // 末尾多一个「/」仍是封面，不是一个叫空串的小节。
  assert.deepEqual(parse("入职分册_01_テスト業務/").location, { kind: "chapter", id: "入职分册_01_テスト業務", section: null });
});

test("认不出的组和分册回总览，并交出原值", () => {
  assert.deepEqual(parse("group/旧组名"), { location: { kind: "home" }, unknown: "group/旧组名" });
  assert.deepEqual(parse("入职分册_09_已改名"), { location: { kind: "home" }, unknown: "入职分册_09_已改名" });
  assert.deepEqual(parse("入职分册_09_已改名/某一节"), { location: { kind: "home" }, unknown: "入职分册_09_已改名/某一节" });
  assert.deepEqual(parse("gone"), { location: { kind: "home" }, unknown: "gone" });
});

test("节名里带「/」时只按第一个「/」切", () => {
  assert.deepEqual(parse("入职分册_02_テスト製品/输入/输出：从哪来到哪去").location,
    { kind: "chapter", id: "入职分册_02_テスト製品", section: "输入/输出：从哪来到哪去" });
  const location = { kind: "chapter", id: "入职分册_02_テスト製品", section: "A/B/C" };
  assert.deepEqual(parse(formatOnboardingLocation(location)).location, location);
});
