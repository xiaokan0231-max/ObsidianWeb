// 给卡片上的「进屋走走」大按钮拍一张房间的斜俯视小图，存成 _找房3D/编号/doll.webp。
// 用法：node scripts/housing-doll.mjs           补拍所有缺的，和房间改过之后还没重拍的
//       node scripts/housing-doll.mjs 编号 …    只拍这几套
// 先开着 npm run dev。
//
// 房间是网页里的三维画面现算出来的，不打开就看不到。卡片一次要显示几十套，不能每套都算一遍，
// 所以事先拍好。脚本自己开一个临时的无界面 Chrome，拍完就关，不碰本人的浏览器。

import { spawn } from "node:child_process";
import { mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VAULT } from "./vault-lib.mjs";

const SPACES = join(VAULT, "80_AI分析/_找房3D");
const PAGE = process.env.HOUSING_URL ?? "http://localhost:3000/housing";
const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

/** 在网页里跑：打开这套，转到斜角。 */
async function pose(rank) {
  const wait = async (find, what) => {
    for (let i = 0; i < 300; i++) {
      const found = find();
      if (found) return found;
      await new Promise((done) => setTimeout(done, 100));
    }
    throw new Error(`#${rank}：等不到${what}`);
  };
  const button = (text) => [...document.querySelectorAll("dialog[open] button")].find((b) => b.textContent.trim() === text);
  (await wait(() => document.querySelector(`.rent-card[data-rank="${rank}"] .rent-walk`), "「进屋走走」按钮")).click();
  const canvas = await wait(() => document.querySelector("dialog[open] canvas"), "三维画面");
  (await wait(() => button("俯视"), "「俯视」")).click();
  const marks = button("标出照片来源");
  if (marks.getAttribute("aria-pressed") === "true") marks.click();
  // 斜着看才像一间小房子。拉远一点，长条形的房间也不会出框。
  const box = canvas.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2;
  canvas.setPointerCapture = () => {};
  for (const [type, dx, dy] of [["pointerdown", 0, 0], ["pointermove", 118, -40], ["pointerup", 118, -40]]) {
    canvas.dispatchEvent(new PointerEvent(type, { clientX: x + dx, clientY: y + dy, pointerId: 1, bubbles: true }));
  }
}

/** 在网页里跑：抠掉四周的空白，交回一张透明底的图。 */
async function portrait(rank) {
  const canvas = document.querySelector("dialog[open] canvas");
  const copy = Object.assign(document.createElement("canvas"), { width: canvas.width, height: canvas.height }), pen = copy.getContext("2d");
  /** 画布只在刚画完那一刻读得到内容，滚轮会让它当场重画。 */
  const shoot = (zoom) => {
    canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: zoom, bubbles: true, cancelable: true }));
    pen.clearRect(0, 0, copy.width, copy.height);
    pen.drawImage(canvas, 0, 0);
    return pen.getImageData(0, 0, copy.width, copy.height).data;
  };
  // 照片是一张张贴上去的，连着两秒没有变化才算贴完。
  let last = shoot(240), still = 0;
  for (let i = 0; i < 40 && still < 4; i++) {
    await new Promise((done) => setTimeout(done, 500));
    const next = shoot(0);
    still = next.every((value, at) => value === last[at]) ? still + 1 : 0;
    last = next;
  }
  const edge = { left: copy.width, top: copy.height, right: 0, bottom: 0 };
  for (let i = 3; i < last.length; i += 4) {
    if (!last[i]) continue;
    const at = (i - 3) / 4, px = at % copy.width, py = Math.floor(at / copy.width);
    edge.left = Math.min(edge.left, px); edge.right = Math.max(edge.right, px); edge.top = Math.min(edge.top, py); edge.bottom = Math.max(edge.bottom, py);
  }
  const wide = edge.right - edge.left + 1, high = edge.bottom - edge.top + 1;
  if (!(wide > 200) || !edge.left || !edge.top || edge.right === copy.width - 1 || edge.bottom === copy.height - 1) throw new Error(`#${rank}：房间没拍全`);
  const scale = Math.min(1, 720 / Math.max(wide, high));
  const out = Object.assign(document.createElement("canvas"), { width: Math.round(wide * scale), height: Math.round(high * scale) }), ink = out.getContext("2d");
  ink.imageSmoothingQuality = "high";
  ink.drawImage(copy, edge.left, edge.top, wide, high, 0, 0, out.width, out.height);
  return { data: out.toDataURL("image/webp", 0.88).split(",")[1], size: `${out.width}×${out.height}` };
}

/** 用 Chrome 自带的调试接口操作网页，不另装依赖。 */
async function openChrome() {
  const home = await mkdtemp(join(tmpdir(), "housing-doll-"));
  const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${home}`, "--no-first-run", "--no-default-browser-check", "--disable-sync", "--disable-extensions", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  const address = await new Promise((done, fail) => {
    let text = "";
    chrome.on("error", fail);
    chrome.stderr.on("data", (part) => { text += part; const found = /ws:\/\/\S+/.exec(text); if (found) done(found[0]); });
  });
  const socket = new WebSocket(address), waiting = new Map(), listeners = new Map();
  await new Promise((done) => { socket.onopen = done; });
  socket.onmessage = ({ data }) => {
    const { id, result, error, method, params, sessionId } = JSON.parse(data), call = waiting.get(id);
    if (method) return listeners.get(sessionId)?.(method, params);
    waiting.delete(id);
    if (error) call?.fail(new Error(error.message)); else call?.done(result);
  };
  let count = 0;
  const send = (method, params, sessionId) => new Promise((done, fail) => { waiting.set(++count, { done, fail }); socket.send(JSON.stringify({ id: count, method, params, sessionId })); });
  const close = async () => {
    const gone = new Promise((done) => chrome.once("exit", done));
    chrome.kill();
    await gone;
    await rm(home, { recursive: true, force: true, maxRetries: 5 });
  };
  return { send, close, listeners };
}

async function shootOne({ send, listeners }, rank) {
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  await send("Page.enable", {}, sessionId);
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false }, sessionId);
  // 三维画面自己铺了一层底色。让它铺成透明，边缘才不会留一圈蓝灰。
  await send("Page.addScriptToEvaluateOnNewDocument", { source: "{ const clear = WebGL2RenderingContext.prototype.clearColor; WebGL2RenderingContext.prototype.clearColor = function () { clear.call(this, 0, 0, 0, 0); }; }" }, sessionId);
  const loading = new Set();
  listeners.set(sessionId, (method, { requestId }) => {
    if (method === "Network.requestWillBeSent") loading.add(requestId);
    if (method === "Network.loadingFinished" || method === "Network.loadingFailed") loading.delete(requestId);
  });
  await send("Network.enable", {}, sessionId);
  const run = async (job) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", { expression: `(${job})(${rank})`, awaitPromise: true, returnByValue: true }, sessionId);
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  try {
    await send("Page.navigate", { url: PAGE }, sessionId);
    await run(pose);
    // 电脑忙的时候照片好几秒读不完，画面却一直不动，只看画面会拍到光秃秃的墙。先等文件都读完。
    for (let i = 0; loading.size; i++) {
      if (i > 300) throw new Error(`#${rank}：照片一直没读完`);
      await new Promise((done) => setTimeout(done, 200));
    }
    const { data, size } = await run(portrait), image = Buffer.from(data, "base64");
    await writeFile(join(SPACES, rank, "doll.webp"), image);
    console.log(`#${rank} ${size}，${Math.round(image.length / 1024)} KB`);
  } finally {
    listeners.delete(sessionId);
    await send("Target.closeTarget", { targetId });
  }
}

/** 房间算过之后还没拍的。看房后常会改尺寸重算，旧图留着就和走进去看到的不一样。 */
async function outdated() {
  const time = (rank, file) => stat(join(SPACES, rank, file)).then((info) => info.mtimeMs, () => 0);
  const ranks = (await readdir(SPACES)).filter((name) => /^[1-9]\d{0,4}$/.test(name)).sort((a, b) => a - b);
  const old = await Promise.all(ranks.map(async (rank) => await time(rank, "model.json") > await time(rank, "doll.webp")));
  return ranks.filter((_, i) => old[i]);
}

const given = process.argv.slice(2);
if (!given.every((rank) => /^[1-9]\d{0,4}$/.test(rank))) throw new Error("编号只写数字：node scripts/housing-doll.mjs 58 43");
const ranks = given.length ? given : await outdated();
if (!ranks.length) console.log("俯视小图都是最新的");
else {
  const chrome = await openChrome();
  try {
    // 一套拍不成不耽误别的，最后一起报。
    const failed = [];
    for (const rank of ranks) await shootOne(chrome, rank).catch((error) => failed.push(error.message));
    if (failed.length) throw new Error(failed.join("\n"));
  } finally {
    await chrome.close();
  }
}
