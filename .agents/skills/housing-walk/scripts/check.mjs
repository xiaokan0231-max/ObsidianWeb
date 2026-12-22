// 存之前查一遍，能算出来的毛病都在这里查：照片没对上、门洞看穿、家具放不下、走不进去。
// 用法：node check.mjs 编号
import { canStand, conflicts, groundAt, OVERHEAD, roomAt, slabs, validSpace } from "../../../../lib/housing-space.ts";
import { faults, finishSpace, loadDraft } from "../../../../scripts/housing-space.mjs";
import { samples } from "./trace.mjs";

const input = process.argv[2];
if (!input) throw new Error("请给出房源编号：node check.mjs 编号");
const { space, misses } = finishSpace(await loadDraft(input)), { scale } = space, files = [space.plan, ...space.photos.map((p) => p.file)];
const problems = [], meters = (px) => `${(px / scale).toFixed(2)} 米`;
if (!validSpace(space, files)) problems.push(`草稿有错：${faults(space, files).join("、")}`);

space.photos.forEach((photo, i) => {
  const worst = Math.max(...misses[i]) / photo.size[0];
  if (worst > 0.02) problems.push(`照片 ${photo.file.slice(0, 6)} 有个点差了画面宽的 ${(worst * 100).toFixed(1)}%，多半标错了`);
});

// 洞的两面都要有房间接着，不然开着门会从缝里看到隔壁甚至屋外。
space.openings.forEach(({ rect: [x0, y0, x1, y1] }, i) => {
  const wide = x1 - x0 > y1 - y0, [low, high] = wide ? [x0, x1] : [y0, y1];
  for (const [side, at] of wide ? [["上", y0 - 1], ["下", y1 + 1]] : [["左", x0 - 1], ["右", x1 + 1]]) {
    let empty = 0;
    for (let v = low + 0.25; v < high; v += 0.5) if (!roomAt(space, wide ? v : at, wide ? at : v)) empty += 0.5;
    if (empty > 1) problems.push(`第 ${i + 1} 个门窗的${side}面有 ${meters(empty)} 没有房间接着，开着会看穿`);
  }
});
space.rooms.forEach((room, i) => space.rooms.slice(i + 1).forEach((other) => {
  const shared = slabs(room.outline).flatMap(([a, b, c, d]) => slabs(other.outline).map(([e, f, g, h]) => Math.max(0, Math.min(c, g) - Math.max(a, e)) * Math.max(0, Math.min(d, h) - Math.max(b, f)))).reduce((a, b) => a + b, 0);
  if (shared > scale * scale * 0.01) problems.push(`${room.name} 和 ${other.name} 叠在一起`);
}));

const items = space.furniture ?? [], open = space.openings.map((o) => o.open);
items.forEach((item, i) => { const hit = conflicts(space, items, i); if (hit.length) problems.push(`默认家具 ${item.kind} 碰到：${hit.join("、")}`); });
// 站不住时说出最近的能站的地方，不用一个个试。
const nearest = (x0, y0, room) => {
  let best;
  for (const [a, b, c, d] of slabs(room.outline)) for (let x = a; x <= c; x += scale * 0.05) for (let y = b; y <= d; y += scale * 0.05) {
    const far = Math.hypot(x - x0, y - y0);
    if (far < (best?.far ?? Infinity) && canStand(space, open, x, y, items)) best = { far, x, y };
  }
  return best ? `最近能站的是 ${best.x.toFixed(0)}, ${best.y.toFixed(0)}` : "整间都站不进去，多半是设备太大";
};
const stands = (name, [x, y], room) => { if (!canStand(space, open, x, y, items)) problems.push(`${name}站不住人，${room ? nearest(x, y, room) : "它不在任何一间房里"}`); };
stands("起点", space.start, roomAt(space, space.start[0], space.start[1]));
for (const room of space.rooms) if (room.view) stands(`${room.name} 的 view `, room.view, room);
// 从起点出发，隔几厘米试一步，看哪些房间走得进去。
const step = scale * 0.07, seen = new Set(), queue = [[0, 0]], reached = {};
while (queue.length) {
  const [i, j] = queue.pop(), key = `${i},${j}`, x = space.start[0] + i * step, y = space.start[1] + j * step;
  if (seen.has(key) || !canStand(space, open, x, y, items)) continue;
  seen.add(key);
  const id = roomAt(space, x, y)?.id;
  if (id) reached[id] = (reached[id] ?? 0) + 1;
  queue.push([i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]);
}
for (const room of space.rooms) if (room.view && !reached[room.id]) problems.push(`从起点走不进${room.name}`);
// 马桶盖这类架在别的设备上的不算。
const held = (box) => space.boxes.some((b) => b !== box && b.room === box.room && b.from < box.from && b.to > box.from - 0.05
  && b.rect[0] < box.rect[2] && b.rect[2] > box.rect[0] && b.rect[1] < box.rect[3] && b.rect[3] > box.rect[1]);
for (const box of space.boxes) if (box.from < OVERHEAD && box.from > 0.2 && box.to < 0.6 && !held(box)) problems.push(`${box.name}悬在膝盖以下，底下是空的，多半是高度写反了`);

const kinds = { wall: "墙", floor: "地板", ceiling: "天花板", box: "设备" };
console.log("照片贴到了多少（没拍到的在页面上是斜线）");
for (const [id, points] of Object.entries(samples(space))) {
  const share = Object.entries(kinds).flatMap(([kind, name]) => {
    const all = points.filter((p) => p.kind === kind), sum = (list) => list.reduce((total, p) => total + p.area, 0);
    return all.length ? [`${name} ${Math.round(sum(all.filter((p) => p.seen.length)) / sum(all) * 100)}%`] : [];
  });
  const room = space.rooms.find((r) => r.id === id), area = slabs(room.outline).reduce((total, [a, b, c, d]) => total + (c - a) * (d - b), 0) / scale / scale;
  console.log(`  ${room.name} ${area.toFixed(1)} 平米，层高 ${room.ceiling === 0 ? "没有顶" : (room.ceiling ?? space.ceiling)}：${share.join("，")}`);
}
console.log(`起点离地 ${groundAt(space, space.start[0], space.start[1])} 米，数据 ${(JSON.stringify(space).length / 1024).toFixed(1)} KB`);
console.log(problems.length ? `要改的 ${problems.length} 处：\n  ${problems.join("\n  ")}` : "没查出问题");
process.exitCode = problems.length ? 1 : 0;
