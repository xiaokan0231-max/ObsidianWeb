// 给旁边的 overlay.py、balance.py、render.py、check.mjs 算几何。自己常用的只有最后一种：
//   node trace.mjs 编号 lines                       模型的棱线和标的点投回每张照片，落在哪个像素
//   node trace.mjs 编号 samples                     屋里同一点被哪几张照片拍到，各在哪个像素
//   node trace.mjs 编号 scene                       所有的面、照片和视角，给 render.py 画预览
//   node trace.mjs 编号 at 照片 横 纵 h=0.43 [横 纵 h=…]…  照片上的一点在户型图哪里。
//        一张照片定不出远近，所以要告诉它离地多高（h=），或在哪面墙上（x= 或 y=，户型图像素）
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { boxPanels, footprint, groundAt, OVERHEAD, project, skipped, spacePanels, throughDoor } from "../../../../lib/housing-space.ts";
import { draftPath, finishSpace, loadDraft } from "../../../../scripts/housing-space.mjs";
import { VAULT } from "../../../../scripts/vault-lib.mjs";

const image = (file) => join(VAULT, "80_AI分析/_找房图", file);
const round = (value, digits) => Number(value.toFixed(digits));

/** 模型的棱线：墙红、门窗绿、设备蓝。压在照片的墙角上，说明这一处的位置是对的。 */
function edges(space, photo) {
  const lines = [];
  const add = (a, b, color) => {
    let before;
    for (let i = 0; i <= 24; i++) {
      const at = project(photo.camera, photo.size, space.scale, ...a.map((v, k) => v + (b[k] - v) * i / 24));
      if (before?.depth > 0.08 && at.depth > 0.08) lines.push([before.u, before.v, at.u, at.v, color]);
      before = at;
    }
  };
  const room = space.rooms.find((r) => r.id === photo.room), top = room.ceiling || space.ceiling;
  room.outline.forEach((a, i) => {
    const b = room.outline[(i + 1) % room.outline.length];
    add([...a, 0], [...b, 0], "#ff2020"); add([...a, top], [...b, top], "#ff2020"); add([...a, 0], [...a, top], "#ff2020");
  });
  for (const { rect: [x0, y0, x1, y1], from, to } of space.openings) {
    // 洞的两面里，贴着这间房的那一面才画。
    const wide = x1 - x0 > y1 - y0, along = wide ? 0 : 1;
    for (const at of wide ? [y0, y1] : [x0, x1]) {
      const [low, high] = wide ? [x0, x1] : [y0, y1];
      const touches = room.outline.some((a, i) => {
        const b = room.outline[(i + 1) % room.outline.length];
        return a[1 - along] === b[1 - along] && Math.abs(a[1 - along] - at) < 0.6 && Math.min(a[along], b[along]) < high && Math.max(a[along], b[along]) > low;
      });
      if (!touches) continue;
      const corner = (v, h) => wide ? [v, at, h] : [at, v, h];
      const ring = [corner(low, from), corner(high, from), corner(high, to), corner(low, to)];
      ring.forEach((a, i) => add(a, ring[(i + 1) % 4], "#00d040"));
    }
  }
  for (const { rect: [x0, y0, x1, y1], from, to } of space.boxes.filter((box) => box.room === photo.room)) {
    const ring = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % 4];
      add([...a, from], [...b, from], "#20a0ff"); add([...a, to], [...b, to], "#20a0ff"); add([...a, from], [...a, to], "#20a0ff");
    });
  }
  return lines;
}

/** 每个面上隔十几厘米取一点，看它在哪几张照片里没被挡住。拍照时门都关着，所以只看关着时的面。 */
export function samples(space) {
  const { scale } = space;
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], sub = (a, b) => a.map((v, i) => v - b[i]);
  const panels = spacePanels(space).filter((p) => p.when !== "open").map((p) => {
    const n = cross(p.across, p.up), length = Math.hypot(...n);
    return { ...p, n: n.map((v) => v / length), aa: dot(p.across, p.across), uu: dot(p.up, p.up) };
  });
  const blocked = (room, outside, from, to) => {
    const way = sub(to, from), far = Math.hypot(...way);
    return panels.some((p) => {
      const q = dot(way, p.n);
      if (p.room !== room || q === 0 || q > 0 && !(outside && p.kind === "wall" && !p.when)) return false;
      const t = dot(sub(p.origin, from), p.n) / q;
      if (t <= 0 || t * far > far - 0.06) return false;
      const hit = sub(from.map((v, i) => v + way[i] * t), p.origin), a = dot(hit, p.across) / p.aa, b = dot(hit, p.up) / p.uu;
      return a > 0 && a < 1 && b > 0 && b < 1;
    });
  };
  return Object.fromEntries(space.rooms.map((room) => {
    const shots = space.photos.map((photo, i) => ({ photo, i, outside: throughDoor(space, photo) })).filter(({ photo }) => photo.room === room.id);
    const points = panels.filter((p) => p.room === room.id).flatMap((p) => {
      const wide = Math.max(1, Math.round(Math.sqrt(p.aa) / 0.16)), tall = Math.max(1, Math.round(Math.sqrt(p.uu) / 0.16));
      return Array.from({ length: wide * tall }, (_, k) => {
        const i = k % wide, j = Math.floor(k / wide);
        const at = p.origin.map((v, axis) => v + p.across[axis] * (i + 0.5) / wide + p.up[axis] * (j + 0.5) / tall);
        const seen = shots.flatMap(({ photo, i: index, outside }) => {
          if (photo.only && !photo.only.includes(p.kind)) return [];
          const eye = [photo.camera.at[0] / scale, photo.camera.at[2], photo.camera.at[1] / scale], [w, h] = photo.size;
          const { u, v, depth } = project(photo.camera, photo.size, scale, at[0] * scale, at[2] * scale, at[1]);
          if (depth < 0.1 || u < 0 || v < 0 || u > w || v > h) return [];
          const way = sub(at, eye);
          if (skipped(photo, u, v) || -dot(way, p.n) / Math.hypot(...way) < 0.12 || blocked(room.id, outside, eye, at)) return [];
          return [{ photo: index, u, v, stamp: (photo.stamp ?? []).some(([x0, y0, x1, y1]) => u > x0 && u < x1 && v > y0 && v < y1) }];
        });
        return { kind: p.kind, box: p.box, at: [at[0] * scale, at[2] * scale, at[1]], area: Math.sqrt(p.aa * p.uu) / (wide * tall), seen };
      });
    });
    return [room.id, points];
  }));
}

/** 从镜头穿过照片上这一点看出去，碰到离地 h 米的平面或某面墙时在户型图哪里。 */
export function pointAt(photo, scale, u, v, axis, value) {
  const { at, turn: [yaw, pitch, roll], focal } = photo.camera, [w, h] = photo.size;
  const a = (u - w / 2) / (focal * w), b = -(v - h / 2) / (focal * w);
  const ax = Math.cos(roll) * a - Math.sin(roll) * b, by = Math.sin(roll) * a + Math.cos(roll) * b, bz = -1;
  const up = Math.cos(pitch) * by - Math.sin(pitch) * bz, az = Math.sin(pitch) * by + Math.cos(pitch) * bz;
  const way = [(Math.cos(yaw) * ax + Math.sin(yaw) * az) * scale, (Math.cos(yaw) * az - Math.sin(yaw) * ax) * scale, up];
  const k = "xyh".indexOf(axis), t = (value - at[k]) / way[k];
  return t > 0 ? at.map((v, i) => v + way[i] * t) : undefined;
}

async function main([input, what = "lines", ...rest]) {
  if (!input) throw new Error("请给出房源编号：node trace.mjs 编号 [lines|samples|scene|at]");
  const draft = await loadDraft(input), { space, known, marks } = finishSpace(draft);
  if (what === "at") {
    const photo = space.photos.find((p) => p.file.startsWith(rest[0]));
    if (!photo) throw new Error(`草稿里没有 ${rest[0]} 开头的照片`);
    for (let i = 1; i + 2 < rest.length; i += 3) {
      const [axis, value] = rest[i + 2].split("="), hit = pointAt(photo, space.scale, +rest[i], +rest[i + 1], axis, value in known ? known[value] : +value);
      console.log(`${rest[i]}, ${rest[i + 1]} 在 ${rest[i + 2]} 时：${hit ? `户型图 ${round(hit[0], 1)}, ${round(hit[1], 1)}，离地 ${round(hit[2], 3)} 米` : "看不到"}`);
    }
  } else if (what === "samples") {
    console.log(JSON.stringify({ folder: dirname(await draftPath(input)), photos: space.photos.map(({ file, room, gain }, i) => ({ file, room, gain, path: image(file), base: Boolean(draft.photos[i].base), solo: Boolean(draft.photos[i].solo) })), rooms: samples(space), names: space.boxes.map((box) => box.name) }));
  } else if (what === "scene") {
    const { scale, start, rooms, openings, boxes, photos, furniture = [] } = space;
    const pieces = furniture.flatMap((item) => {
      const ground = groundAt(space, ...item.at);
      return boxPanels(footprint(item, scale).map((v) => v / scale), ground, ground + item.size[2]).map((face) => ({ ...face, room: "", kind: "piece", color: "#a9bccb" }));
    });
    console.log(JSON.stringify({
      scale, photos: photos.map((photo) => ({ ...photo, path: image(photo.file), outside: throughDoor(space, photo) })),
      panels: [...spacePanels(space).map((p) => ({ ...p, hidden: Boolean(p.when) && (p.when === "open") !== openings[p.opening].open, high: p.box !== undefined && boxes[p.box].from >= OVERHEAD })), ...pieces],
      // 和页面一样站着看，眼睛离脚下 1.55 米
      views: [{ name: "一进来", at: start }, ...rooms.flatMap(({ name, view }) => view ? [{ name, at: view }] : [])]
        .map(({ name, at: [x, y, turn, pitch = -0.2] }) => ({ name, at: [x, y, 1.55 + groundAt(space, x, y)], turn: [turn, pitch, 0] })),
      box: [0, 1].flatMap((axis) => { const all = rooms.flatMap((r) => r.outline.map((p) => p[axis])); return [Math.min(...all), Math.max(...all)]; }),
    }));
  } else {
    console.log(JSON.stringify(space.photos.map((photo, i) => ({
      file: photo.file, path: image(photo.file), room: photo.room, size: photo.size, lines: edges(space, photo),
      marks: marks[i].map(([u, v, x, y, h], k) => {
        const hit = project(photo.camera, photo.size, space.scale, x, y, h);
        return { u, v, hit: [hit.u, hit.v], name: draft.photos[i].marks[k].slice(2).map((value) => typeof value === "number" ? round(value, 1) : value).join(" ") };
      }),
    }))));
  }
}

if (import.meta.url === pathToFileURL(resolve(process.argv[1] ?? "")).href) {
  main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
