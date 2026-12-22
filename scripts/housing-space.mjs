// 按照片和户型图的对应点，算出每张照片是在哪里拍的，把房间漫游写进找房笔记。
// 用法：node scripts/housing-space.mjs 草稿.json          只算，列出每个点差多少
//       node scripts/housing-space.mjs 草稿.json --write  算完写进笔记
//
// 招租照片来自几家中介，角度跳得大，自动建模认不出彼此的关系。
// 所以由人（或看得懂图的 AI）指出「照片上这个墙角是户型图上的哪里」，这里只负责解方程。
// 草稿里每张照片多写两项：from 大概站在哪、look 大概朝哪，都用户型图像素。

import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { HOUSING_PATH } from "../lib/housing.ts";
import { project, validSpace } from "../lib/housing-space.ts";
import { mergeListings } from "./housing-add.mjs";
import { VAULT } from "./vault-lib.mjs";

/** 高斯消元，解阻尼后的正规方程。 */
function solveLinear(matrix, vector) {
  const n = vector.length, a = matrix.map((row, i) => [...row, vector[i]]);
  for (let i = 0; i < n; i++) {
    let best = i;
    for (let k = i + 1; k < n; k++) if (Math.abs(a[k][i]) > Math.abs(a[best][i])) best = k;
    [a[i], a[best]] = [a[best], a[i]];
    if (Math.abs(a[i][i]) < 1e-14) return null;
    for (let k = i + 1; k < n; k++) {
      const ratio = a[k][i] / a[i][i];
      if (ratio) for (let j = i; j <= n; j++) a[k][j] -= ratio * a[i][j];
    }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) x[i] = (a[i][n] - a[i].slice(i + 1, n).reduce((sum, v, j) => sum + v * x[i + 1 + j], 0)) / a[i][i];
  return x;
}

/** 阻尼最小二乘。个别点看错时不该把整张照片带歪，所以大误差只按平方根计。 */
export function leastSquares(residuals, start, rounds = 200) {
  const robust = (values) => values.map((v) => Math.sign(v) * Math.sqrt(2 * (Math.sqrt(1 + v * v) - 1)));
  const cost = (values) => values.reduce((sum, v) => sum + v * v, 0);
  let x = [...start], r = robust(residuals(x)), damping = 1e-2;
  for (let round = 0; round < rounds; round++) {
    const columns = x.map((value, i) => {
      const step = 1e-6 * Math.max(1, Math.abs(value)), moved = [...x];
      moved[i] += step;
      return robust(residuals(moved)).map((v, k) => (v - r[k]) / step);
    });
    const normal = columns.map((a) => columns.map((b) => a.reduce((sum, v, k) => sum + v * b[k], 0)));
    const slope = columns.map((a) => -a.reduce((sum, v, k) => sum + v * r[k], 0));
    let improved = false;
    for (let attempt = 0; attempt < 12 && !improved; attempt++) {
      const step = solveLinear(normal.map((row, i) => row.map((v, j) => i === j ? v * (1 + damping) + 1e-12 : v)), slope);
      const next = step && x.map((v, i) => v + step[i]);
      const tried = next && robust(residuals(next));
      if (tried && cost(tried) < cost(r)) {
        improved = cost(r) - cost(tried) > 1e-10 * cost(r);
        x = next; r = tried; damping = Math.max(damping / 4, 1e-9);
        if (!improved) return x;
      } else damping *= 4;
    }
    if (!improved) return x;
  }
  return x;
}

const round = (value, digits) => Number(value.toFixed(digits));

/**
 * 所有照片一起算：门高、层高这类量不出的数，由拍到它的几张共同决定。
 * unknown 写每个名字的估计值和允许偏多少，免得只有一张拍到时飘走。
 */
export function solveCameras({ scale, photos, unknown = {} }) {
  const names = Object.keys(unknown);
  const start = [...names.map((name) => unknown[name][0]), ...photos.flatMap(({ from, look, height = 1.2, focal = 0.55 }) =>
    [from[0] / scale, from[1] / scale, height, Math.atan2(-(look[0] - from[0]), -(look[1] - from[1])), 0, 0, Math.log(focal)])];
  const camera = (x, i) => {
    const [px, py, h, yaw, pitch, roll, focal] = x.slice(names.length + i * 7);
    return { at: [px * scale, py * scale, h], turn: [yaw, pitch, roll], focal: Math.exp(focal) };
  };
  const value = (x, v) => {
    if (typeof v === "number") return v;
    const at = names.indexOf(v);
    if (at < 0) throw new Error(`没有给出 ${v} 的估计值`);
    return x[at];
  };
  const misses = (x, i) => photos[i].marks.map(([u, v, px, py, h]) => {
    const hit = project(camera(x, i), photos[i].size, scale, value(x, px), value(x, py), value(x, h));
    // 跑到镜头后面时仍要给出方向，否则求解会卡住。
    return hit.depth > 0.05 ? [hit.u - u, hit.v - v] : [900 - hit.depth * 300, 900 - hit.depth * 300];
  });
  const solved = leastSquares((x) => [
    ...photos.flatMap((photo, i) => misses(x, i).flat().map((v) => v / (photo.size[0] / 160))),
    ...names.map((name, i) => (x[i] - unknown[name][0]) / unknown[name][1]),
    // 手机横竖拍一般不歪，镜头多在胸口到头顶，焦距在广角一侧。
    ...photos.flatMap(({ focal = 0.55, height = 1.2 }, i) => {
      const c = camera(x, i);
      return [c.turn[2] / 0.05, c.turn[1] / 0.5, (Math.log(c.focal) - Math.log(focal)) / 0.25, (c.at[2] - height) / 0.5];
    }),
  ], start);
  return {
    known: Object.fromEntries(names.map((name, i) => [name, round(solved[i], 3)])),
    cameras: photos.map((_, i) => {
      const c = camera(solved, i);
      return { at: [round(c.at[0], 1), round(c.at[1], 1), round(c.at[2], 3)], turn: c.turn.map((v) => round(v, 4)), focal: round(c.focal, 4) };
    }),
    misses: photos.map((_, i) => misses(solved, i).map(([du, dv]) => Math.hypot(du, dv))),
  };
}

/** 墙、门窗和设备也可以用名字引用算出来的数，不用抄一遍。 */
export function finishSpace({ unknown, photos, ...space }) {
  const { known, cameras, misses } = solveCameras({ scale: space.scale, photos, unknown });
  const fill = (value) => typeof value === "string" && value in known ? known[value] : Array.isArray(value) ? value.map(fill) : value;
  const measured = (list) => list.map((item) => ({ ...item, rect: fill(item.rect), from: fill(item.from), to: fill(item.to) }));
  return {
    known, misses,
    space: {
      ...space, ceiling: fill(space.ceiling), rooms: space.rooms.map((room) => ({ ...room, outline: fill(room.outline), ..."ceiling" in room && { ceiling: fill(room.ceiling) } })),
      openings: measured(space.openings), boxes: measured(space.boxes),
      photos: photos.map((photo, i) => {
        // 只帮求解起步的几项，算完就没用了。
        const kept = Object.fromEntries(Object.entries(photo).filter(([key]) => !["from", "look", "height", "focal"].includes(key)));
        return { ...kept, camera: cameras[i], marks: photo.marks.map(fill) };
      }),
    },
  };
}

async function main(input, write) {
  if (!input) throw new Error("请给出草稿：node scripts/housing-space.mjs 草稿.json [--write]");
  const { url, ...draft } = JSON.parse(await readFile(input, "utf8"));
  const { known, misses, space } = finishSpace(draft);
  console.log("一起求出的数", known);
  space.photos.forEach((photo, i) => {
    const sorted = [...misses[i]].sort((a, b) => a - b);
    console.log(`${photo.file.slice(0, 6)} ${photo.room} 站在 ${photo.camera.at.join(", ")} 焦距 ${photo.camera.focal} 差 ${sorted[sorted.length >> 1].toFixed(1)} 像素，最多 ${sorted.at(-1).toFixed(1)}（图宽 ${photo.size[0]}）`);
    misses[i].forEach((miss, k) => { if (miss > photo.size[0] * 0.012) console.log(`   ${JSON.stringify(draft.photos[i].marks[k])} 差 ${miss.toFixed(1)}`); });
  });
  // 不写入时也查一遍，免得到写的那步才知道草稿有错。
  if (!validSpace(space, [space.plan, ...space.photos.map((photo) => photo.file)])) throw new Error("草稿有缺项，或有名字没换成数字");
  if (!write) return;
  const note = join(VAULT, HOUSING_PATH);
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(new Date());
  const { markdown, updated, visible } = mergeListings(await readFile(note, "utf8"), [{ url, space }], today);
  await writeFile(note, markdown);
  console.log(`已写入 ${updated[0].name}，页面共 ${visible.length} 套`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv[2], process.argv.includes("--write")).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
