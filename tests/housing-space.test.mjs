import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import test from "node:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as THREE from "three";
import { boxPanels, canStand, conflicts, footprint, groundAt, groundLevels, project, roomAt, skipped, slabs, spacePanels, throughDoor, validSpace } from "../lib/housing-space.ts";
import { defaultFilters, filterRentals, priceRental, readRentals } from "../lib/housing.ts";
import { mergeListings, updateNote } from "../scripts/housing-add.mjs";
import { faults, finishSpace, loadDraft, saveSpace, solveCameras } from "../scripts/housing-space.mjs";
import { loadAppModule } from "./helpers/render-tsx.mjs";

const PLAN = "a".repeat(24) + ".png", SHOT = "b".repeat(24) + ".jpg";
// 虚构的两间房，100 像素一米：左边 3×3 米，右边是缺一角的 L 形，中间隔墙 10 像素厚，开一道门。
const space = {
  plan: PLAN, planSize: [700, 400], scale: 100, margin: "误差约一成", ceiling: 2.4, start: [150, 200, 0],
  rooms: [
    { id: "a", name: "左间", outline: [[0, 0], [300, 0], [300, 300], [0, 300]], view: [150, 200, 0], wall: "#ffffff", floor: "#aa8866" },
    { id: "b", name: "右间", outline: [[310, 0], [610, 0], [610, 200], [510, 200], [510, 300], [310, 300]], wall: "#ffffff", floor: "#aa8866" },
  ],
  openings: [{ rect: [300, 100, 310, 180], from: 0, to: 2, open: true }],
  boxes: [{ room: "a", name: "灶台", rect: [0, 0, 100, 60], from: 0, to: 0.8, color: "#cccccc" }, { room: "a", name: "梁", rect: [0, 280, 300, 300], from: 2.1, to: 2.4, color: "#cccccc" }],
  photos: [{ file: SHOT, room: "a", size: [800, 600], camera: { at: [250, 250, 1.4], turn: [0.7, -0.1, 0.02], focal: 0.5 }, gain: [1, 1, 1] }],
};
const area = panel => Math.hypot(...panel.across) * Math.hypot(...panel.up);
const total = (panels, keep) => Number(panels.filter(keep).reduce((sum, panel) => sum + area(panel), 0).toFixed(3));

test("照片换算和 three 的镜头一致，否则贴图会整体偏掉", () => {
  const { camera: { at, turn, focal }, size: [w, h] } = space.photos[0];
  const camera = new THREE.PerspectiveCamera(2 * Math.atan(h / (2 * focal * w)) * 180 / Math.PI, w / h, 0.05, 20);
  camera.position.set(at[0] / 100, at[2], at[1] / 100);
  camera.rotation.set(turn[1], turn[0], turn[2], "YXZ");
  camera.updateMatrixWorld();
  for (const [x, y, height] of [[0, 0, 0], [120, 0, 2.4], [0, 180, 1.1], [60, 30, 0.8]]) {
    const ours = project(space.photos[0].camera, [w, h], 100, x, y, height);
    const theirs = new THREE.Vector3(x / 100, height, y / 100).project(camera);
    assert.ok(Math.abs(ours.u - (theirs.x + 1) / 2 * w) < 1e-6 && Math.abs(ours.v - (1 - theirs.y) / 2 * h) < 1e-6);
  }
  assert.ok(project(space.photos[0].camera, [w, h], 100, 300, 300, 1).depth < 0);
});

test("墙、地板都朝屋里；门洞关着补上、开着留空，门两侧有门框", () => {
  const panels = spacePanels(space);
  for (const panel of panels.filter(p => p.kind === "wall" || p.kind === "floor" || p.kind === "ceiling")) {
    const normal = new THREE.Vector3(...panel.across).cross(new THREE.Vector3(...panel.up)).normalize();
    const middle = new THREE.Vector3(...panel.origin).addScaledVector(new THREE.Vector3(...panel.across), 0.5).addScaledVector(new THREE.Vector3(...panel.up), 0.5);
    const inward = middle.clone().addScaledVector(normal, 0.05);
    assert.equal(roomAt(space, inward.x * 100, inward.z * 100)?.id, panel.room, JSON.stringify(panel));
    assert.ok(inward.y > 0 && inward.y < 2.4);
  }
  // 左间四面墙共 12 米长，减去 0.8×2 的门。
  assert.equal(total(panels, p => p.room === "a" && p.kind === "wall" && p.when !== "closed"), 27.2);
  assert.equal(total(panels, p => p.kind === "wall" && p.when === "closed"), 3.2);
  assert.equal(total(panels, p => p.room === "b" && p.kind === "floor"), 3 * 3 - 1);
  // 门框两侧立在门洞的两头，不能横在路中间。
  const frame = panels.filter(p => p.kind === "frame" && p.when === "open");
  assert.equal(frame.length, 4);
  assert.deepEqual(frame.filter(p => p.up[1] > 0).map(p => [p.origin[2], Math.abs(p.across[2])]), [[1, 0], [1.8, 0]]);
  for (const face of boxPanels([1, 2, 2, 4], 0.5, 1.5)) {
    const normal = new THREE.Vector3(...face.across).cross(new THREE.Vector3(...face.up));
    const middle = new THREE.Vector3(...face.origin).addScaledVector(new THREE.Vector3(...face.across), 0.5).addScaledVector(new THREE.Vector3(...face.up), 0.5);
    assert.ok(normal.dot(middle.sub(new THREE.Vector3(1.5, 1, 3))) > 0, "设备的面要朝外");
  }
  assert.deepEqual(slabs(space.rooms[1].outline), [[310, 0, 610, 200], [310, 200, 510, 300]]);
  const balcony = spacePanels({ ...space, openings: [], boxes: [], rooms: [{ ...space.rooms[0], ceiling: 0, low: [2] }] });
  assert.equal(balcony.some(p => p.kind === "ceiling"), false);
  assert.equal(total(balcony, p => p.kind === "wall"), 24.9);
});

test("人走得过开着的门，过不了墙、关着的门、灶台和家具；头顶的梁和地上的被褥不挡路", () => {
  assert.equal(canStand(space, [true], 305, 140), true);
  assert.equal(canStand(space, [false], 305, 140), false);
  assert.equal(canStand(space, [true], 305, 250), false);
  assert.equal(canStand(space, [true], 295, 250), false);
  assert.equal(canStand(space, [true], 560, 250), false);
  assert.equal(canStand(space, [true], 60, 40), false);
  assert.equal(canStand(space, [true], 150, 281), true);
  // 骑在五厘米的薄墙上不算站得住，否则会卡在那里。
  const thin = { ...space, openings: [], rooms: [{ ...space.rooms[0], outline: [[0, 0], [305, 0], [305, 300], [0, 300]] }, space.rooms[1]] };
  for (let x = 290; x <= 325; x++) assert.equal(canStand(thin, [], x, 200), false, `x=${x}`);
  // 开着的窗可以看出去，但跨不过去。
  const wall = [300, 200, 310, 280], ledge = from => ({ ...space, openings: [{ rect: wall, from, to: 2, open: true }] });
  assert.deepEqual([canStand(ledge(0.9), [true], 305, 240), canStand(ledge(0.14), [true], 305, 240)], [false, true]);
  const bed = { kind: "bed", size: [1, 2, 0.45], at: [150, 180], turn: 0 };
  assert.deepEqual([0.9, 0.14].map(from => conflicts(ledge(from), [{ ...bed, at: [240, 190] }], 0)), [[], ["door"]]);
  assert.equal(canStand(space, [true], 150, 200, [bed]), false);
  assert.equal(canStand(space, [true], 150, 200, [{ ...bed, kind: "futon", size: [1, 2, 0.12] }]), true);
});

test("家具贴墙放得下，伸进墙里、压到设备、互相重叠、挡住门口各有提示", () => {
  const bed = (at, turn = 0) => ({ kind: "bed", size: [1, 2, 0.45], at, turn });
  const check = (...items) => conflicts(space, items, 0);
  assert.deepEqual(footprint(bed([150, 200], 1), 100), [50, 150, 250, 250]);
  assert.deepEqual(check(bed([50, 200])), []);
  assert.deepEqual(check(bed([45, 200])), ["wall"]);
  assert.deepEqual(check(bed([50, 100])), ["fixture"]);
  assert.deepEqual(check(bed([50, 200]), bed([120, 200])), ["furniture"]);
  assert.deepEqual(check(bed([240, 200])), ["door"]);
  // 跨在隔墙上不算在哪一间里。
  assert.ok(check(bed([305, 200])).includes("wall"));
  // 门关着就不用留路。
  assert.deepEqual(conflicts({ ...space, openings: [{ ...space.openings[0], open: false }] }, [bed([240, 200])], 0), []);
  // 高过吊柜底的才算碰到。
  const shelf = height => [{ kind: "shelf", size: [0.6, 0.3, height], at: [150, 285], turn: 0 }];
  assert.deepEqual([conflicts(space, shelf(1.8), 0), conflicts(space, shelf(2.2), 0)], [[], ["fixture"]]);
  // 又长又窄的，多出几厘米或者插过隔墙都要说放不下。
  const long = (w, at) => conflicts({ ...space, boxes: [], openings: [] }, [{ kind: "shelf", size: [w, 0.3, 1.8], at, turn: 0 }], 0);
  assert.deepEqual([long(3, [150, 250]), long(3.04, [150, 250]), long(1.8, [305, 50])], [[], ["wall"], ["wall"]]);
  const tall = (height, change = {}) => conflicts({ ...space, boxes: [], rooms: [{ ...space.rooms[0], ...change }, space.rooms[1]] }, [{ kind: "wardrobe", size: [0.8, 0.5, height], at: [150, 100], turn: 0 }], 0);
  assert.deepEqual([tall(2.4), tall(2.45), tall(2.2, { ceiling: 2.1 }), tall(2.8, { ceiling: 0 })], [[], ["ceiling"], ["ceiling"], []]);
});

test("数据写错不收：照片不在这套房里、多边形斜边或逆时针、门洞倒置、水印超过两处", () => {
  const files = [PLAN, SHOT];
  assert.equal(validSpace(space, files), true);
  const room = change => ({ ...space, rooms: [{ ...space.rooms[0], ...change }, space.rooms[1]] });
  const shot = change => ({ ...space, photos: [{ ...space.photos[0], ...change }] });
  for (const [name, wrong] of Object.entries({
    plan: { ...space, plan: "没有.png" }, file: shot({ file: "c".repeat(24) + ".jpg" }), slanted: room({ outline: [[0, 0], [300, 10], [300, 300], [0, 300]] }),
    reversed: room({ outline: [[0, 0], [0, 300], [300, 300], [300, 0]] }), color: room({ wall: "white" }), twin: room({ id: "b" }), view: room({ view: [1, 2] }),
    opening: { ...space, openings: [{ ...space.openings[0], rect: [310, 100, 300, 180] }] }, height: { ...space, openings: [{ ...space.openings[0], to: 0 }] },
    box: { ...space, boxes: [{ ...space.boxes[0], room: "没有" }] }, hide: shot({ hide: [[0, 0, 1, 1], [0, 0, 1, 1], [0, 0, 1, 1]] }), stamp: shot({ stamp: [[5, 5, 1, 1]] }), gain: shot({ gain: [1, 1] }),
    gains: shot({ gains: { wall: [1, 1] } }), surface: shot({ gains: { 门: [1, 1, 1] } }), cut: shot({ cut: [5, 5, 5, 5] }),
    many: { ...space, photos: Array(9).fill(space.photos[0]) }, furniture: { ...space, furniture: [{ kind: "没有", size: [1, 1, 1], at: [0, 0], turn: 0 }] },
    start: { ...space, start: [1, 2] }, low: room({ low: [4] }), ceiling: { ...space, ceiling: 1.2 }, only: shot({ only: ["门"] }), stray: shot({ room: "没有" }),
    at: shot({ camera: { ...space.photos[0].camera, at: [1, 2] } }), focal: shot({ camera: { ...space.photos[0].camera, focal: 0 } }), unsolved: { ...space, boxes: [{ ...space.boxes[0], to: "H" }] }, missing: undefined,
  })) assert.equal(Boolean(validSpace(wrong, files)), false, name);
  for (const right of [shot({ gains: { floor: [1, 1.2, 0.8] }, cut: [0, 600, 100, 0] }), room({ view: [150, 200, 0, -0.6] })]) assert.equal(validSpace(right, files), true);
});

test("斜着的门扇和窗框：从下往上画遮右边，从上往下画遮左边", () => {
  const seen = (cut, u) => !skipped({ ...space.photos[0], cut }, u, 300);
  assert.deepEqual([seen([400, 600, 400, 0], 390), seen([400, 600, 400, 0], 410), seen([400, 0, 400, 600], 390), seen([400, 0, 400, 600], 410)], [true, false, false, true]);
  // 线往右上方斜，越往上能贴的越宽。
  const slanted = { ...space.photos[0], cut: [200, 600, 600, 0], hide: [[0, 0, 50, 50]] };
  assert.deepEqual([[300, 590], [300, 100], [20, 20]].map(([u, v]) => skipped(slanted, u, v)), [true, false, true]);
});

test("按对应点求出拍摄位置，量不出的高度由几张照片一起定，看错的点会在误差里露出来", () => {
  const truth = [
    { at: [250, 260, 1.5], turn: [0.7, -0.15, 0.01], focal: 0.55 },
    { at: [40, 270, 1.3], turn: [-0.6, -0.1, 0], focal: 0.5 },
  ];
  const spots = [[0, 0, 0], [0, 0, "H"], [300, 0, 0], [300, 0, "H"], [100, 0, 0], [100, 0, 0.8], [0, 60, 0], [0, 60, 0.8], [300, 100, 0], [300, 100, 2], [300, 180, 0], [300, 180, 2]];
  const size = [800, 600];
  const photos = truth.map((camera, i) => ({
    file: SHOT, room: "a", size, gain: [1, 1, 1], from: [150 + (i ? -80 : 80), 230], look: [150 - (i ? -60 : 60), 20],
    marks: spots.map(([x, y, h]) => ({ x, y, h, ...project(camera, size, 100, x, y, h === "H" ? 2.4 : h) }))
      .filter(p => p.depth > 0.3 && p.u > -200 && p.u < 1000 && p.v > -200 && p.v < 800).map(p => [p.u, p.v, p.x, p.y, p.h]),
  }));
  const { known, cameras } = solveCameras({ scale: 100, photos, unknown: { H: [2.2, 0.3] } });
  assert.ok(Math.abs(known.H - 2.4) < 0.05, `层高算成 ${known.H}`);
  cameras.forEach((camera, i) => {
    assert.ok(Math.hypot(camera.at[0] - truth[i].at[0], camera.at[1] - truth[i].at[1]) < 12, JSON.stringify(camera));
    assert.ok(Math.abs(camera.turn[0] - truth[i].turn[0]) < 0.05);
  });
  const slipped = [{ ...photos[0], marks: photos[0].marks.with(0, photos[0].marks[0].with(0, photos[0].marks[0][0] + 60)) }, photos[1]];
  const again = solveCameras({ scale: 100, photos: slipped, unknown: { H: [2.2, 0.3] } });
  const [wrong, ...rest] = again.misses[0];
  assert.ok(wrong > 40 && Math.max(...rest) < 10, JSON.stringify(again.misses[0]));
  assert.ok(Math.abs(again.known.H - 2.4) < 0.05);
  // 写了名字的地方都要换成求出来的数，漏一处就写不进笔记。
  const unknown = { H: [2.2, 0.3], X: [306, 2] };
  photos[0].marks.push([...photos[0].marks[0].slice(0, 2), 0, 0, 0]);
  const draft = {
    ...space, ceiling: "H", unknown, photos, boxes: [{ ...space.boxes[1], rect: [0, 280, "X", 300], to: "H" }], openings: [{ ...space.openings[0], rect: ["X", 100, 310, 180], to: "H" }],
    rooms: [space.rooms[0], { ...space.rooms[1], ceiling: "H", outline: space.rooms[1].outline.map(([x, y]) => [x === 310 ? "X" : x, y]) }],
  };
  const { known: { H, X }, marks, space: done } = finishSpace(draft);
  assert.equal(X, 306, "没有照片拍到的数留在估计值");
  assert.deepEqual([done.ceiling, done.boxes[0].to, done.boxes[0].rect[2], done.openings[0].to, done.openings[0].rect[0], done.rooms[1].ceiling, done.rooms[1].outline[0][0]], [H, H, X, H, X, H, X]);
  assert.ok(marks.flat(2).every(Number.isFinite));
  assert.equal(validSpace(done, [PLAN, SHOT]), true);
  assert.deepEqual(Object.keys(done.photos[0]).filter(key => ["marks", "from", "look"].includes(key)), []);
  assert.throws(() => solveCameras({ scale: 100, photos, unknown: {} }), /没有给出 H/);
});

test("厨房高一级时能走上去，家具放在台面上，跨着台阶摆会提醒", () => {
  const raised = { ...space, openings: [], boxes: [{ room: space.rooms[0].id, name: "台阶", rect: [0, 0, 300, 100], from: 0, to: 0.12, color: "#b98f68" }] };
  assert.deepEqual([groundAt(raised, 150, 50), groundAt(raised, 150, 200), groundLevels(raised)], [0.12, 0, [0.12, 0]]);
  for (const y of [50, 100, 200]) assert.equal(canStand(raised, [], 150, y), true, `y=${y}`);
  const at = (y, height = 1.8) => conflicts(raised, [{ kind: "wardrobe", size: [0.8, 0.5, height], at: [150, y], turn: 0 }], 0);
  assert.deepEqual([at(50), at(100), at(200)], [[], ["step"], []]);
  // 门洞里踩的是门槛，不会一脚踏空。
  assert.equal(groundAt({ ...space, openings: [{ rect: [300, 100, 310, 180], from: 0.14, to: 2, open: true }] }, 305, 140), 0.14);
  // 马桶只挡脚，贴着边能站；灶台要留出身体的宽度。
  const beside = to => canStand({ ...raised, boxes: [{ ...raised.boxes[0], rect: [100, 150, 200, 190], to }] }, [], 150, 193);
  assert.deepEqual([beside(0.5), beside(0.9)], [true, false]);
  // 能贴着站，不等于能站进浴缸里。
  assert.equal(canStand({ ...raised, boxes: [{ ...raised.boxes[0], rect: [100, 150, 200, 250], to: 0.5 }] }, [], 150, 200), false);
  // 站在台阶上，离天花板就近了一截。
  assert.deepEqual([at(50, 2.35), at(200, 2.35)], [["ceiling"], []]);
  const under = { ...raised, boxes: [...raised.boxes, { ...raised.boxes[0], name: "吊柜", from: 2, to: 2.4 }] };
  assert.deepEqual(conflicts(under, [{ kind: "shelf", size: [0.8, 0.3, 1.95], at: [150, 50], turn: 0 }], 0), ["fixture"], "地面垫高了，吊柜就低了");
  // 两头都在平地上，中间压着洗衣机盘，也放不平。
  const pan = { ...raised, boxes: [{ ...raised.boxes[0], name: "洗衣机盘", rect: [100, 0, 160, 60], to: 0.1 }] };
  assert.deepEqual(conflicts(pan, [{ kind: "bed", size: [2.4, 0.5, 0.4], at: [130, 26], turn: 0 }], 0), ["step"]);
  // 照片按墙、地板这些分开数：只贴墙的那几张不占地板的名额。
  const shots = [...Array(8).fill({ ...space.photos[0], only: ["wall"] }), ...Array(8).fill({ ...space.photos[0], only: ["floor"] })];
  assert.equal(validSpace({ ...space, photos: shots }, [PLAN, SHOT]), true);
});

const empty = "\x60\x60\x60json\n" + JSON.stringify({ asOf: "2025-01-01", workLabel: "工作", friendLabel: "朋友", moveIn: "未定", moveOut: "未定", listings: [],
  defaults: { budget: 80000, internet: 3000, brokerPercent: 100, guaranteePercent: 50, insurance: 14000, renewal: 10000 } }) + "\n\x60\x60\x60\n";
const flat = { name: "虚构公寓 301", address: "测试街 3", layout: "1K", structure: "钢混", bath: "分离", foreign: "可", entry: "可即住", merit: "", verify: "", station: "测试站3分", walk: 3, area: 22, rent: 80000, url: "https://example.org/rooms/301",
  office: 17, work: 26, friend: { mode: "步行", min: 5, max: 8 }, photos: ["plan", "room"].map((kind, i) => ({ file: [PLAN, SHOT][i], kind, source: "https://example.org/rooms/301" })) };

test("搭好的房间单独存，笔记记下实际更新时刻，照片对不上时两边都不写", async t => {
  const vault = await mkdtemp(join(tmpdir(), "vault-")), folder = join(vault, "80_AI分析/_找房3D/1"), note = join(vault, "80_AI分析/_找房.md");
  t.after(() => rm(vault, { recursive: true, force: true }));
  await mkdir(folder, { recursive: true });
  const before = mergeListings(empty, [flat], "2025-01-05").markdown;
  await writeFile(note, before);
  await assert.rejects(saveSpace(1, { ...space, photos: [{ ...space.photos[0], file: "c".repeat(24) + ".jpg" }] }, vault), /照片 c{24}/);
  await assert.rejects(saveSpace(7, space, vault), /没有 #7/);
  assert.equal(await readFile(note, "utf8"), before);
  await assert.rejects(readFile(join(folder, "model.json")));
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2025-01-05T15:01:00Z") });
  assert.equal((await saveSpace(1, space, vault)).name, flat.name);
  assert.deepEqual(JSON.parse(await readFile(join(folder, "model.json"), "utf8")), space);
  const [row] = readRentals(await readFile(note, "utf8")).listings;
  assert.equal(row.space, "2025-01-06");
  assert.equal(row.updateKind, "space");
  assert.equal(row.updated, "2025-01-05T15:01:00.000Z");
  t.mock.timers.tick(60_000);
  await saveSpace(1, space, vault);
  assert.equal(readRentals(await readFile(note, "utf8")).listings[0].updated, row.updated);
  await saveSpace(1, { ...space, ceiling: space.ceiling + 0.01 }, vault);
  const [rebuilt] = readRentals(await readFile(note, "utf8")).listings;
  assert.equal(rebuilt.updated, "2025-01-05T15:02:00.000Z");
  assert.equal(rebuilt.found, "2025-01-05");
  t.mock.timers.reset();
  // 几套同时在查，写笔记要排队，谁也不能把谁盖掉。
  const more = [2, 3, 4, 5, 6].map(n => ({ ...flat, name: `虚构公寓 30${n}`, url: `https://example.org/rooms/30${n}` }));
  await Promise.all(more.map(entry => updateNote(note, markdown => mergeListings(markdown, [entry], "2025-01-06"))));
  assert.equal(readRentals(await readFile(note, "utf8")).listings.length, 6);
  await assert.rejects(updateNote(note, () => { throw new Error("写到一半出错"); }), /写到一半/);
  await updateNote(note, markdown => ({ markdown }));
});

test("隔着门洞拍的照片，只有门洞里的部分算数；背靠墙拍的不受影响", () => {
  // 左间和右间隔着一道墙，门在 y 100 到 180。照片都贴在左间。
  const between = { ...space, openings: [{ rect: [300, 100, 310, 180], from: 0, to: 2, open: true }] };
  const at = (x, y) => throughDoor(between, { ...space.photos[0], room: "a", camera: { ...space.photos[0].camera, at: [x, y, 1.2] } });
  assert.deepEqual({ 屋里: at(200, 140), 站在门洞里: at(305, 140), 站在隔壁: at(420, 140), 背靠隔墙算偏了一点: at(312, 40), 屋外算偏了一点: at(-20, 140) },
    { 屋里: false, 站在门洞里: true, 站在隔壁: true, 背靠隔墙算偏了一点: false, 屋外算偏了一点: false });
});

test("房间数据只在本机提供，编号以外的写法一律当作没有", async () => {
  const { GET } = await loadAppModule("app/api/housing/space/route.ts", { stubs: { "@/lib/server/obsidian": {
    readRentalSpace: async rank => rank === "43" ? { bytes: new TextEncoder().encode("{}").buffer, type: "application/json" } : null } } });
  const status = async url => (await GET(new Request(url))).status;
  assert.deepEqual([await status("http://localhost/api/housing/space?rank=43"), await status("http://localhost/api/housing/space?rank=../43"), await status("http://localhost/api/housing/space"), await status("https://example.com/api/housing/space?rank=43")], [200, 404, 404, 404]);
});

test("搭过房间的房源才有「进屋走走」，能筛、能搜", async () => {
  const read = extra => mergeListings(empty, [{ ...flat, ...extra }], "2025-01-05").added[0];
  const built = "2025-01-04";
  for (const wrong of [space, "昨天", true]) assert.throws(() => read({ space: wrong }));
  // 先验字段时图写成 undefined，不能把已存的图抹掉，搭好的房间就引用着它们。
  const stored = mergeListings(empty, [{ ...flat, space: built }], "2025-01-05").markdown;
  const [clear] = mergeListings(stored, [{ url: flat.url, addPhotos: [{ kind: "room", file: "d".repeat(24) + ".jpg", source: flat.url }], dropPhotos: [flat.photos[0].file, "没有这张.jpg"] }], "2025-01-06").updated;
  assert.deepEqual([clear.photos.map(photo => photo.file), "dropPhotos" in clear], [[...flat.photos.slice(1).map(photo => photo.file), "d".repeat(24) + ".jpg"], false], "清楚的换掉糊的");
  const [again] = mergeListings(stored, [{ url: flat.url, rent: 81000, photos: undefined, addPhotos: undefined }], "2025-01-06").updated;
  assert.deepEqual([again.rent, again.photos.length, again.space], [81000, 2, built]);
  // 71 套里只有几套搭过，要能筛出来，搜索框里也能搜到。
  const rows = [{ ...flat, rank: 1 }, { ...flat, rank: 2, space: built }].map(row => priceRental(row, readRentals(empty).defaults));
  const show = f => filterRentals(rows, { ...defaultFilters, ...f }, 0, []).map(row => row.rank);
  assert.deepEqual([show({ space: true }), ...["3D", "3d看房", "三 D 看房", "三维", "进屋走走", "室内を歩ける"].map(query => show({ query }))], Array(7).fill([2]));
  const { WalkButton } = await loadAppModule("app/housing-card.tsx");
  const html = row => renderToStaticMarkup(createElement(WalkButton, { row: priceRental(row, readRentals(empty).defaults), onWalk() {} }));
  assert.match(html(read({ space: built })), /aria-label="进屋走走 虚构公寓 301"/);
  assert.equal(html(read({})), "");
});

test("草稿可以写成脚本，调色结果自动读进来；写错时说得出是哪一项", async t => {
  const folder = await mkdtemp(join(tmpdir(), "space-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const { rooms, photos: [shot], ...rest } = space, wide = { ...shot, marks: [[400, 300, 0, 0, 1.2]], from: [250, 250], look: [0, 0], base: true };
  delete wide.camera; delete wide.gain;
  await writeFile(join(folder, "draft.mjs"), `const draft = ${JSON.stringify({ ...rest, unknown: { W: [300, 1] } })};
draft.photos = ${JSON.stringify([wide, { ...wide, gains: { floor: [2, 2, 2] } }])};
draft.layout = k => ({ rooms: ${JSON.stringify(rooms)}, furniture: [{ kind: "bed", size: [1, 1.95, 0.45], at: [k.W - 250.04, 150], turn: 0 }] });
export default draft;`);
  await writeFile(join(folder, "gains.json"), JSON.stringify({ [`${SHOT} a`]: { gain: [1.1, 1, 0.9], gains: { floor: [1.5, 1, 1], box: [0.8, 1, 1] } } }));
  const { space: done } = finishSpace(await loadDraft(join(folder, "draft.mjs")));
  assert.deepEqual(done.furniture[0].at, [50, 150]);
  assert.deepEqual(done.photos.map(photo => [photo.gain, photo.gains]), [[[1.1, 1, 0.9], { floor: [1.5, 1, 1], box: [0.8, 1, 1] }], [[1.1, 1, 0.9], { floor: [2, 2, 2], box: [0.8, 1, 1] }]]);
  assert.ok(done.photos.every(photo => !("base" in photo || "from" in photo)));
  const files = [PLAN, SHOT];
  assert.deepEqual([faults(done, files), faults({ ...done, boxes: [space.boxes[0], { ...space.boxes[1], to: "H" }] }, files), faults({ ...done, rooms: [rooms[0], { ...rooms[1], wall: "白" }] }, files)], [[], ["设备 梁"], ["房间 右间"]]);
});
