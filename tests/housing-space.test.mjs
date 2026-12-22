import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import test from "node:test";
import * as THREE from "three";
import { boxPanels, canStand, conflicts, footprint, project, roomAt, slabs, spacePanels, validSpace } from "../lib/housing-space.ts";
import { priceRental, readRentals } from "../lib/housing.ts";
import { mergeListings } from "../scripts/housing-add.mjs";
import { finishSpace, solveCameras } from "../scripts/housing-space.mjs";
import { loadAppModule } from "./helpers/render-tsx.mjs";

const PLAN = "a".repeat(24) + ".png", SHOT = "b".repeat(24) + ".jpg";
// 虚构的两间房，100 像素一米：左边 3×3 米，右边是缺一角的 L 形，中间隔墙 10 像素厚，开一道门。
const space = {
  on: "2025-01-04", plan: PLAN, planSize: [700, 400], scale: 100, margin: "误差约一成", ceiling: 2.4, start: [150, 200, 0],
  rooms: [
    { id: "a", name: "左间", outline: [[0, 0], [300, 0], [300, 300], [0, 300]], view: [150, 200, 0], wall: "#ffffff", floor: "#aa8866" },
    { id: "b", name: "右间", outline: [[310, 0], [610, 0], [610, 200], [510, 200], [510, 300], [310, 300]], wall: "#ffffff", floor: "#aa8866" },
  ],
  openings: [{ rect: [300, 100, 310, 180], from: 0, to: 2, open: true }],
  boxes: [{ room: "a", name: "灶台", rect: [0, 0, 100, 60], from: 0, to: 0.8, color: "#cccccc" }, { room: "a", name: "梁", rect: [0, 280, 300, 300], from: 2.1, to: 2.4, color: "#cccccc" }],
  photos: [{ file: SHOT, room: "a", size: [800, 600], camera: { at: [250, 250, 1.4], turn: [0.7, -0.1, 0.02], focal: 0.5 }, marks: [], gain: [1, 1, 1] }],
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
    box: { ...space, boxes: [{ ...space.boxes[0], room: "没有" }] }, hide: shot({ hide: [[0, 0, 1, 1], [0, 0, 1, 1], [0, 0, 1, 1]] }), gain: shot({ gain: [1, 1] }),
    many: { ...space, photos: Array(8).fill(space.photos[0]) }, furniture: { ...space, furniture: [{ kind: "没有", size: [1, 1, 1], at: [0, 0], turn: 0 }] },
    start: { ...space, start: [1, 2] }, low: room({ low: [4] }), ceiling: { ...space, ceiling: 1.2 }, only: shot({ only: ["门"] }), stray: shot({ room: "没有" }),
    at: shot({ camera: { ...space.photos[0].camera, at: [1, 2] } }), focal: shot({ camera: { ...space.photos[0].camera, focal: 0 } }), unsolved: { ...space, boxes: [{ ...space.boxes[0], to: "H" }] }, missing: undefined,
  })) assert.equal(Boolean(validSpace(wrong, files)), false, name);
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
  const { known: { H, X }, space: done } = finishSpace(draft);
  assert.equal(X, 306, "没有照片拍到的数留在估计值");
  assert.deepEqual([done.ceiling, done.boxes[0].to, done.boxes[0].rect[2], done.openings[0].to, done.openings[0].rect[0], done.rooms[1].ceiling, done.rooms[1].outline[0][0]], [H, H, X, H, X, H, X]);
  assert.ok(done.photos.every(photo => photo.marks.flat().every(Number.isFinite)));
  assert.equal(validSpace(done, [PLAN, SHOT]), true);
  assert.deepEqual(Object.keys(done.photos[0]).filter(key => ["from", "look"].includes(key)), []);
  assert.throws(() => solveCameras({ scale: 100, photos, unknown: {} }), /没有给出 H/);
});

test("搭过房间的房源才有「进屋走走」；数据坏了读取时就报错，不会打开后才发现", async () => {
  const empty = "\x60\x60\x60json\n" + JSON.stringify({ asOf: "2025-01-01", workLabel: "工作", friendLabel: "朋友", moveIn: "未定", moveOut: "未定", listings: [],
    defaults: { budget: 80000, internet: 3000, brokerPercent: 100, guaranteePercent: 50, insurance: 14000, renewal: 10000 } }) + "\n\x60\x60\x60\n";
  const flat = { name: "虚构公寓 301", address: "测试街 3", station: "测试站3分", walk: 3, area: 22, rent: 80000, url: "https://example.org/rooms/301",
    office: 17, work: 26, friend: { mode: "步行", min: 5, max: 8 }, photos: ["plan", "room"].map((kind, i) => ({ file: [PLAN, SHOT][i], kind, source: "https://example.org/rooms/301" })) };
  const read = extra => mergeListings(empty, [{ ...flat, ...extra }], "2025-01-05").added[0];
  assert.throws(() => read({ space: { ...space, scale: 0 } }));
  assert.throws(() => read({ space, photos: [flat.photos[0]] }));
  // 先验字段时图写成 undefined，不能把已存的图抹掉，否则这套房再也更新不了。
  const stored = mergeListings(empty, [{ ...flat, space }], "2025-01-05").markdown;
  const [again] = mergeListings(stored, [{ url: flat.url, rent: 81000, photos: undefined, addPhotos: undefined }], "2025-01-06").updated;
  assert.deepEqual([again.rent, again.photos.length, again.space.plan], [81000, 2, PLAN]);
  const { WalkButton } = await loadAppModule("app/housing-card.tsx");
  const html = row => renderToStaticMarkup(createElement(WalkButton, { row: priceRental(row, readRentals(empty).defaults), onWalk() {} }));
  assert.match(html(read({ space })), /aria-label="进屋走走 虚构公寓 301"/);
  assert.equal(html(read({})), "");
});
