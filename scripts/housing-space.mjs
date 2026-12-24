// 按照片和户型图的对应点，算出每张照片是在哪里拍的，搭成能走进去的房间。
// 用法：node scripts/housing-space.mjs 编号          只算，列出每个点差多少
//       node scripts/housing-space.mjs 编号 --write  算完存好，页面上出现「进屋走走」
//
// 招租照片来自几家中介，角度跳得大，自动建模认不出彼此的关系。
// 所以由人（或看得懂图的 AI）指出「照片上这个墙角是户型图上的哪里」，这里只负责解方程。
// 草稿是 .json，或默认导出同样内容的 .mjs。怎么写见 .agents/skills/housing-walk/references/draft.md。

import { readdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { HOUSING_PATH, readRentals } from "../lib/housing.ts";
import { project, validSpace } from "../lib/housing-space.ts";
import { mergeListings, updateNote } from "./housing-add.mjs";
import { VAULT } from "./vault-lib.mjs";

/** 每套一个文件夹，名字是找房页上 # 后面的编号：草稿 draft、调色 gains.json、给页面读的 model.json。看房量了尺寸，改草稿再算一次就行。 */
const SPACES = "80_AI分析/_找房3D";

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

/** 个别点看错时不该把整张照片带歪，所以大误差只按平方根计。 */
const robust = (values) => values.map((v) => Math.sign(v) * Math.sqrt(2 * (Math.sqrt(1 + v * v) - 1)));
const cost = (values) => values.reduce((sum, v) => sum + v * v, 0);

/** 阻尼最小二乘。 */
export function leastSquares(residuals, start, rounds = 200) {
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
  const camera = ([x, y, h, yaw, pitch, roll, focal]) => ({ at: [x * scale, y * scale, h], turn: [yaw, pitch, roll], focal: Math.exp(focal) });
  const reader = (values) => (v) => {
    if (typeof v === "number") return v;
    const at = names.indexOf(v);
    if (at < 0) throw new Error(`没有给出 ${v} 的估计值`);
    return values[at];
  };
  const misses = (lens, { marks, size }, value) => marks.map(([u, v, px, py, h]) => {
    const hit = project(camera(lens), size, scale, value(px), value(py), value(h));
    // 跑到镜头后面时仍要给出方向，否则求解会卡住。
    return hit.depth > 0.05 ? [hit.u - u, hit.v - v] : [900 - hit.depth * 300, 900 - hit.depth * 300];
  });
  const residuals = (lens, photo, value) => {
    const { focal = 0.55, height = 1.2, size } = photo, c = camera(lens);
    return [
      ...misses(lens, photo, value).flat().map((v) => v / (size[0] / 160)),
      // 手机横竖拍一般不歪，镜头多在胸口到头顶，焦距在广角一侧。
      c.turn[2] / 0.05, c.turn[1] / 0.5, (Math.log(c.focal) - Math.log(focal)) / 0.25, (c.at[2] - height) / 0.5,
    ];
  };
  const guess = names.map((name) => unknown[name][0]);
  // 俯拍的照片从平视起步，会卡在错的地方出不来。先用估计值单独算每张，从几个俯角和焦距各试一次，取最合的，再一起算。
  const alone = photos.map((photo) => {
    const { from, look, height = 1.2, focal = 0.55 } = photo, fit = (lens) => residuals(lens, photo, reader(guess));
    const tries = [0, -0.5, -1].flatMap((pitch) => [1, 1.7].map((zoom) => leastSquares(fit,
      [from[0] / scale, from[1] / scale, height, Math.atan2(-(look[0] - from[0]), -(look[1] - from[1])), pitch, 0, Math.log(focal * zoom)])));
    return tries.reduce((best, lens) => cost(robust(fit(lens))) < cost(robust(fit(best))) ? lens : best);
  });
  const lensOf = (x, i) => x.slice(names.length + i * 7, names.length + i * 7 + 7);
  const solved = leastSquares((x) => [
    ...photos.flatMap((photo, i) => residuals(lensOf(x, i), photo, reader(x))),
    ...names.map((name, i) => (x[i] - unknown[name][0]) / unknown[name][1]),
  ], [...guess, ...alone.flat()]);
  return {
    known: Object.fromEntries(names.map((name, i) => [name, round(solved[i], 3)])),
    cameras: photos.map((_, i) => {
      const c = camera(lensOf(solved, i));
      return { at: [round(c.at[0], 1), round(c.at[1], 1), round(c.at[2], 3)], turn: c.turn.map((v) => round(v, 4)), focal: round(c.focal, 4) };
    }),
    misses: photos.map((photo, i) => misses(lensOf(solved, i), photo, reader(solved)).map(([du, dv]) => Math.hypot(du, dv))),
  };
}

/** 只帮求解和调色的几项，页面用不着。 */
const HINTS = ["marks", "from", "look", "height", "focal", "base", "solo"];

/**
 * 墙、门窗和设备也可以用名字引用算出来的数，不用抄一遍。
 * 要在这些数上再加减的（隔墙另一面、靠墙放的家具），把它们写成 layout(k)，k 就是算出来的数。
 */
export function finishSpace({ unknown, photos, layout, ...rest }) {
  const { known, cameras, misses } = solveCameras({ scale: rest.scale, photos, unknown });
  const space = { ...rest, ...layout?.(known) };
  const fill = (value) => typeof value === "string" && value in known ? known[value] : Array.isArray(value) ? value.map(fill) : value;
  // 户型图上 0.1 像素不到 2 毫米，再细只会让笔记变长。
  const flat = (value) => Array.isArray(value) ? value.map(flat) : round(fill(value), 1);
  const high = (value) => round(fill(value), 3);
  const measured = (list) => list.map((item) => ({ ...item, rect: flat(item.rect), from: high(item.from), to: high(item.to) }));
  return {
    known, misses, marks: photos.map((photo) => photo.marks.map(fill)),
    space: {
      ...space, ceiling: high(space.ceiling), rooms: space.rooms.map((room) => ({ ...room, outline: flat(room.outline), ..."ceiling" in room && { ceiling: high(room.ceiling) } })),
      openings: measured(space.openings), boxes: measured(space.boxes),
      ...space.furniture && { furniture: space.furniture.map((item) => ({ ...item, at: flat(item.at) })) },
      photos: photos.map((photo, i) => {
        const kept = Object.fromEntries(Object.entries(photo).filter(([key]) => !HINTS.includes(key)));
        return { ...kept, camera: cameras[i] };
      }),
    },
  };
}

/** 给编号就去那套的文件夹里找，也可以直接给草稿的路径。 */
export async function draftPath(input) {
  if (!/^\d+$/.test(input)) return resolve(input);
  const folder = join(VAULT, SPACES, input), name = (await readdir(folder).catch(() => [])).find((file) => /^draft\.(mjs|json)$/.test(file));
  if (!name) throw new Error(`没有草稿：${join(folder, "draft.mjs")}`);
  return join(folder, name);
}

/** 没写 gain 的照片，用草稿旁边 gains.json 里算好的。还没调过色就原样。同一张照片可以贴两间房，所以按文件名加房间找。 */
export async function loadDraft(input) {
  const path = await draftPath(input);
  const draft = path.endsWith(".mjs") ? (await import(pathToFileURL(path).href)).default : JSON.parse(await readFile(path, "utf8"));
  const gains = JSON.parse(await readFile(join(dirname(path), "gains.json"), "utf8").catch(() => "{}"));
  return { ...draft, photos: draft.photos.map((photo) => {
    const auto = gains[`${photo.file} ${photo.room}`] ?? { gain: [1, 1, 1] };
    return { ...auto, ...photo, ...(auto.gains || photo.gains) && { gains: { ...auto.gains, ...photo.gains } } };
  }) };
}

/** 说清楚是哪一项写错了，免得对着整份草稿找。 */
export function faults(space, files) {
  const alone = (part) => validSpace({ ...space, openings: [], boxes: [], photos: [], furniture: [], ...part }, files);
  if (!alone({})) {
    const rooms = space.rooms.filter((room) => !alone({ rooms: [room] })).map((room) => `房间 ${room.name}`);
    return rooms.length ? rooms : ["scale、ceiling、start、margin 或 plan"];
  }
  const found = [
    ...space.openings.flatMap((item, i) => alone({ openings: [item] }) ? [] : [`第 ${i + 1} 个门窗`]),
    ...space.boxes.flatMap((item) => alone({ boxes: [item] }) ? [] : [`设备 ${item.name}`]),
    ...space.photos.flatMap((item) => alone({ photos: [item] }) ? [] : [`照片 ${item.file}`]),
    ...(space.furniture ?? []).flatMap((item, i) => alone({ furniture: [item] }) ? [] : [`第 ${i + 1} 件家具`]),
  ];
  return found.length || validSpace(space, files) ? found : ["有间房同一种面贴了超过 8 张照片"];
}

/** 先存房间数据，再在笔记里记下日期：笔记里有日期的，页面一定读得到数据。 */
export async function saveSpace(rank, space, vault = VAULT) {
  const note = join(vault, HOUSING_PATH);
  const row = readRentals(await readFile(note, "utf8")).listings.find((item) => item.rank === rank);
  if (!row) throw new Error(`找房页上没有 #${rank}`);
  const wrong = faults(space, (row.photos ?? []).map((photo) => photo.file));
  if (wrong.length) throw new Error(`没写入。草稿有缺项，或用了这套房里没有的照片：${wrong.join("、")}`);
  const file = join(vault, SPACES, String(rank), "model.json");
  const content = JSON.stringify(space) + "\n";
  if (row.space && await readFile(file, "utf8").catch(error => {
    if (error.code !== "ENOENT") throw error;
  }) === content) return row;
  await writeFile(file, content);
  await updateNote(note, markdown => {
    const now = new Date();
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(now);
    return mergeListings(markdown, [{ url: row.url, space: today }], now, { modelChanged: true });
  });
  return row;
}

async function main(input, write) {
  if (!input) throw new Error("请给出房源编号：node scripts/housing-space.mjs 编号 [--write]");
  const draft = await loadDraft(input);
  const { known, misses, space } = finishSpace(draft);
  console.log("一起求出的数", Object.entries(known).map(([name, value]) => `${name} ${value}`).join("，"));
  // 跑出允许范围，多半是标的点有错，也可能是户型图没按比例画。两种都要人看一眼。
  const far = Object.entries(draft.unknown ?? {}).filter(([name, [guess, slack]]) => Math.abs(known[name] - guess) > slack * 1.5);
  if (far.length) console.log(`偏得比允许的多：${far.map(([name, [guess, slack]]) => `${name} 估 ${guess}±${slack}，算出 ${known[name]}`).join("；")}`);
  space.photos.forEach((photo, i) => {
    const sorted = [...misses[i]].sort((a, b) => a - b);
    console.log(`${photo.file.slice(0, 6)} ${photo.room} 站在 ${photo.camera.at.join(", ")} 焦距 ${photo.camera.focal} 差 ${sorted[sorted.length >> 1].toFixed(1)} 像素，最多 ${sorted.at(-1).toFixed(1)}（图宽 ${photo.size[0]}）`);
    misses[i].forEach((miss, k) => { if (miss > photo.size[0] * 0.012) console.log(`   ${JSON.stringify(draft.photos[i].marks[k])} 差 ${miss.toFixed(1)}`); });
  });
  // 不写入时也查一遍，免得到写的那步才知道草稿有错。
  const wrong = faults(space, [space.plan, ...space.photos.map((photo) => photo.file)]);
  if (wrong.length) throw new Error(`草稿有缺项，或有名字没换成数字：${wrong.join("、")}${wrong[0].startsWith("房间") ? "。outline 要顺时针，每条边只能横或竖；层高写 1 到 4 米，没有顶写 0" : ""}`);
  if (!write) return;
  // 有一张照片站错了地方，那间房就会贴花，还会带歪大家共用的数。
  const lost = space.photos.filter((photo, i) => Math.max(...misses[i]) > photo.size[0] * 0.03);
  if (lost.length) throw new Error(`没写入。这几张照片没对上，先改标的点：${lost.map((photo) => photo.file.slice(0, 6)).join("、")}`);
  const rank = basename(dirname(await draftPath(input)));
  if (!/^\d+$/.test(rank)) throw new Error(`没写入。草稿要放在 ${SPACES}/编号/ 里，看房后才找得回来`);
  const row = await saveSpace(Number(rank), space);
  console.log(`已写入 #${rank} ${row.name}，${(JSON.stringify(space).length / 1024).toFixed(1)} KB`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv[2], process.argv.includes("--write")).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
