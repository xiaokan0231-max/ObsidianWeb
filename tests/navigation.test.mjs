import assert from "node:assert/strict";
import test from "node:test";
import { APP_VIEWS } from "../app/app-route.ts";
import {
  DEFAULT_PAGE_COMMAND_VIEWS,
  MOBILE_PRIMARY_NAV_IDS,
  NAVIGATION,
  PAGE_COMMANDS,
  SECONDARY_NAVIGATION,
  TOP_BAR_SECTION_IDS,
  getNavigation,
  getSecondaryNavigation,
  getPageCommands,
  navigationView,
} from "../app/navigation.ts";

// 新增一页时只改了 app-route 而忘了导航表或 ⌘K，这页就只能靠手敲 URL 进去。

test("⌘K 页面命令对每个视图恰好一条", () => {
  const views = PAGE_COMMANDS.map((command) => command.view);
  assert.equal(new Set(views).size, views.length, "没有重复的视图");
  assert.deepEqual([...views].sort(), [...new Set(APP_VIEWS.map(navigationView))].sort());
});

test("切换为日语只改变文言，导航归属、视图覆盖和默认入口不变", () => {
  assert.deepEqual(getNavigation("zh-CN"), NAVIGATION);
  assert.deepEqual(getSecondaryNavigation("zh-CN"), SECONDARY_NAVIGATION);
  assert.deepEqual(getPageCommands("zh-CN"), PAGE_COMMANDS);
  const japaneseNavigation = getNavigation("ja");
  const japaneseSecondary = getSecondaryNavigation("ja");
  const japaneseCommands = getPageCommands("ja");
  assert.equal(japaneseNavigation[0].label, "カレンダー");
  for (const [index, item] of japaneseNavigation.entries()) {
    const { label, mobileLabel, ...route } = item;
    const { label: chineseLabel, mobileLabel: chineseMobileLabel, ...chineseRoute } = NAVIGATION[index];
    assert.deepEqual(route, chineseRoute);
    assert.ok(label && mobileLabel && chineseLabel && chineseMobileLabel);
    assert.notEqual(label, chineseLabel);
    assert.deepEqual(
      (japaneseSecondary[item.id] ?? []).map(({ id, glyph, caption }) => ({ id, glyph, caption })),
      (SECONDARY_NAVIGATION[item.id] ?? []).map(({ id, glyph, caption }) => ({ id, glyph, caption })),
    );
  }
  assert.deepEqual(japaneseCommands.map(({ view }) => view), PAGE_COMMANDS.map(({ view }) => view));
  const labels = new Set([
    ...japaneseNavigation.map(({ label }) => label),
    ...Object.values(japaneseSecondary).flat().map(({ label }) => label),
  ]);
  for (const [index, command] of japaneseCommands.entries()) {
    assert.ok(labels.has(command.label), `${command.view} 的日语命令名与菜单一致`);
    assert.notEqual(command.description, PAGE_COMMANDS[index].description);
    assert.equal(command.keywords, PAGE_COMMANDS[index].keywords);
    assert.ok(command.keywords.includes(command.label), "用日语菜单名可检索");
    assert.ok(command.keywords.includes(PAGE_COMMANDS[index].label), "用中文菜单名仍可检索");
  }
});

test("高频日历与面试优先，事项并入最近进展而不增加入口", () => {
  const calendar = NAVIGATION.find((item) => item.target === "calendar");
  assert.ok(calendar);
  assert.equal(NAVIGATION[0], calendar);
  assert.equal(calendar.label, "日历");
  assert.deepEqual(calendar.views, ["calendar", "selection", "actions", "activity"]);
  assert.deepEqual((SECONDARY_NAVIGATION[calendar.id] ?? []).map(item => item.id), ["calendar", "selection", "activity"]);
  assert.equal(PAGE_COMMANDS.some(command => command.view === "actions"), false);
  assert.equal(navigationView("actions"), "activity");
  assert.deepEqual(NAVIGATION.map(item => item.id), ["actions", "interview", "training", "career", "graduate", "housing", "onboarding", "resources", "settings"]);
  assert.deepEqual(SECONDARY_NAVIGATION.interview.map(item => item.id), ["session", "review", "insights", "practice", "prep"]);
  assert.equal(SECONDARY_NAVIGATION.interview[0].label, "面试准备");
  assert.ok(PAGE_COMMANDS.some(command => command.view === "activity" && command.label === "最近进展"));
  assert.ok(PAGE_COMMANDS.some(command => command.view === "selection" && command.label === "选考进展"));
  assert.equal(TOP_BAR_SECTION_IDS.has(calendar.id), false);
  assert.deepEqual(DEFAULT_PAGE_COMMAND_VIEWS, ["calendar", "session", "jobs"]);
  assert.equal(APP_VIEWS.includes("todo"), false);
  assert.equal(APP_VIEWS.includes("overview"), false);
  assert.equal(MOBILE_PRIMARY_NAV_IDS.has("overview"), false);
  assert.ok(NAVIGATION.every((item) => item.label !== "总览"));
  assert.ok(PAGE_COMMANDS.every((command) => !["行动清单", "总览"].includes(command.label)));
});

test("公司对比替换旧横向对照入口，导航和搜索使用同一中日文名称", () => {
  const item = SECONDARY_NAVIGATION.interview.find(({ id }) => id === "insights");
  assert.equal(item.label, "公司对比");
  assert.equal(item.caption, "COMPARE");
  assert.equal(getSecondaryNavigation("ja").interview.find(({ id }) => id === "insights").label, "企業比較");
  const command = PAGE_COMMANDS.find(({ view }) => view === "insights");
  assert.equal(command.label, item.label);
  assert.match(command.description, /口碑.*岗位契合.*工作条件/);
  for (const keyword of ["公司", "评分", "OpenWork", "転職会議", "横向", "企業", "比較"]) assert.ok(command.keywords.includes(keyword));
  assert.equal(getPageCommands("ja").find(({ view }) => view === "insights").label, "企業比較");
  assert.ok(SECONDARY_NAVIGATION.interview.every(({ label }) => label !== "横向对照"));
});

test("每个视图都有一个真正能点到的入口", () => {
  // 侧栏只画两种链接：一级项（去 target）和二级项（SECONDARY_NAVIGATION）。
  // item.views 只用来判断「当前在哪个分区」，本身不产生链接——所以不能拿它当「可达」。
  const linked = new Set();
  for (const item of NAVIGATION) {
    const secondary = SECONDARY_NAVIGATION[item.id] ?? [];
    if (secondary.length === 0) linked.add(item.target);
    for (const sub of secondary) linked.add(sub.id);
  }
  for (const view of APP_VIEWS) assert.ok(linked.has(navigationView(view)), `${view} 在侧栏里没有链接，只能手敲 URL 进去`);
  for (const item of NAVIGATION) {
    assert.ok(item.views.includes(item.target), `${item.id} 的 target 属于自己的分区`);
    const secondary = SECONDARY_NAVIGATION[item.id] ?? [];
    // 有二级项的分区：views 里每一页都要有自己的二级项，否则它在侧栏没有入口、⌘K 里还会顶着分区名出现第二次。
    if (secondary.length > 0) {
      for (const view of item.views) assert.ok(secondary.some((sub) => sub.id === navigationView(view)), `${item.id} 分区的 ${view} 没有二级导航项`);
    }
  }
});

test("二级导航的每一项都是真实视图，且归属自己的一级分区", () => {
  const known = new Set(APP_VIEWS);
  for (const item of NAVIGATION) {
    for (const sub of SECONDARY_NAVIGATION[item.id] ?? []) {
      assert.ok(known.has(sub.id), `${sub.id} 不是 AppView`);
      assert.ok(item.views.includes(sub.id), `${sub.id} 应列在 ${item.id}.views 里`);
    }
  }
});

test("命令与导航的文字都不为空，命令名取自导航表", () => {
  const navLabels = new Set([
    ...NAVIGATION.map((item) => item.label),
    ...Object.values(SECONDARY_NAVIGATION).flat().map((item) => item.label),
  ]);
  for (const item of NAVIGATION) {
    assert.ok(item.label.trim() && item.mobileLabel.trim(), `${item.id} 缺名字`);
  }
  const labels = PAGE_COMMANDS.map((command) => command.label);
  assert.equal(new Set(labels).size, labels.length, "两条命令同名＝有一页借用了分区名");
  for (const command of PAGE_COMMANDS) {
    assert.ok(command.label.trim(), `${command.view} 缺 label`);
    assert.ok(command.description.trim(), `${command.view} 缺说明`);
    assert.ok(command.keywords.trim(), `${command.view} 缺检索词`);
    assert.ok(navLabels.has(command.label), `${command.view} 的名字「${command.label}」与导航不一致`);
  }
  for (const view of DEFAULT_PAGE_COMMAND_VIEWS) {
    assert.ok(PAGE_COMMANDS.some((command) => command.view === view), `默认命令 ${view} 必须存在`);
  }
});

test("大学院是求职下方的同级入口，⌘K 用中日文和「研究生／修士」都能找到", () => {
  const index = NAVIGATION.findIndex((item) => item.id === "graduate");
  assert.equal(NAVIGATION[index - 1].id, "career");
  assert.equal(NAVIGATION[index].target, "graduate");
  assert.deepEqual(NAVIGATION[index].views, ["graduate"]);
  assert.equal(SECONDARY_NAVIGATION.graduate, undefined, "单页分区不另设二级菜单");
  const command = PAGE_COMMANDS.find(({ view }) => view === "graduate");
  assert.equal(command.label, "大学院");
  for (const keyword of ["研究生", "修士", "编入", "院試", "graduate"]) assert.ok(command.keywords.includes(keyword), keyword);
  assert.equal(getPageCommands("ja").find(({ view }) => view === "graduate").label, "大学院・編入");
});
