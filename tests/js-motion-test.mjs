/* 星图动态与沉浸转场测试（Node；物理部分为 Node 基准，不冒充浏览器实测）：
   1. 纯物理引擎：拖点跟随指针、增量牵引与多跳衰减、牵引/阻尼活读滑杆、零偏移不聚拢、
      阻尼收敛（含 120 人 phyllotaxis + 当轮邻接、高低阻尼边界）、dt 上限防爆炸、重置、换邻接；
   2. 星图拖动（DOM 事件）：drag-click 抑制一次、pointercancel 不吞后续点击、非主按钮、
      多指针、页面隐藏清理、静止/减少动态、点击仍可进入、进入保留拖动布局；
   3. 转场：防重入锁、进入/退出、Esc 聚焦阶段可取消、浏览器返回（源条目 state=null）、
      失败返回可再进入、卡片路由、切页清理、旧响应不落新页、inert 与 Tab 约束、旧 phaseB 不复活；
   4. 参数：钳位/恢复默认/偏好持久化/localStorage 被禁用不崩页；
   5. 性能采样状态机（假时钟 + 手动 rAF；结果仅标 Node）。 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { makeDom, mockPayload } from "./jsdom-stub.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const STATIC = join(ROOT, "src", "viewer_static");
const scripts = ["app.js", "starmap.js", "table.js", "role.js", "card.js", "sources.js", "motion.js"];

/* ---------- 环境 ---------- */
const { document, window, localStorage, globalObj } = makeDom();
globalThis.window = globalThis;
globalThis.document = document;
globalThis.localStorage = localStorage;
globalThis.location = window.location;
globalThis.history = window.history;
globalThis.matchMedia = window.matchMedia;
globalThis.innerWidth = window.innerWidth;
globalThis.scrollTo = window.scrollTo;
globalThis.addEventListener = window.addEventListener.bind(window);
globalThis.removeEventListener = window.removeEventListener.bind(window);
globalThis.setInterval = globalObj.setInterval;
globalThis.clearInterval = globalObj.clearInterval;
globalThis.requestAnimationFrame = globalObj.requestAnimationFrame;
globalThis.cancelAnimationFrame = globalObj.cancelAnimationFrame;

let fakeNow = 0;
globalThis.performance = { now: () => fakeNow };

/* ---------- 延迟 fetch（可控制顺序/错误） ---------- */
function makeDelayedFetch() {
  const pending = [];
  const fetch = function (url) {
    return new Promise((resolve) => { pending.push({ url, resolve, payload: mockPayload(url) }); });
  };
  fetch.pending = pending;
  fetch._settle = function (p, data) {
    const i = pending.indexOf(p);
    if (i >= 0) pending.splice(i, 1);
    p.resolve({ ok: true, status: 200, json: () => Promise.resolve(data) });
  };
  fetch.settleError = function (p, message) {
    const i = pending.indexOf(p);
    if (i >= 0) pending.splice(i, 1);
    p.resolve({ ok: false, status: 500, json: () => Promise.resolve({ error: message }) });
  };
  fetch.resolveOne = function (pattern) {
    const i = pending.findIndex((p) => p.url.includes(pattern));
    if (i < 0) throw new Error("no pending request for " + pattern);
    const [p] = pending.splice(i, 1);
    fetch._settle(p, JSON.parse(JSON.stringify(p.payload)));
    return p;
  };
  fetch.findPending = function (pattern) {
    return pending.find((p) => p.url.includes(pattern)) || null;
  };
  return fetch;
}
const fetch = makeDelayedFetch();
globalThis.fetch = fetch;

/* 旧「转场时长」偏好 360ms 遗留：新电影默认不得被它悄悄覆盖 */
localStorage.setItem("tv.motionMs", "360");
/* 新电影参数持久化：预存非默认值，验证模块初始化时按 KEY 名真实读取（刷新后生效） */
localStorage.setItem("tv.cinemaEnter", "1350");
localStorage.setItem("tv.cinemaExit", "1050");

for (const name of scripts) {
  (0, eval)(readFileSync(join(STATIC, name), "utf-8"));
}
const TV = globalThis.TV;
/* 模块加载即记录电影默认（用于验证旧 tv.motionMs=360 未覆盖） */
const loadEnterMs = TV.motion.params.enterMs;
const loadExitMs = TV.motion.params.exitMs;

let failures = 0;
function check(name, cond) {
  if (cond) { console.log("ok - " + name); }
  else { failures++; console.log("FAIL - " + name); }
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/* 虚拟 rAF 时间推进：按 16.7ms 帧步进（时间线驱动用），不依赖真实等待 */
let __vts = 0;
function advanceFrames(ms) {
  const end = __vts + ms;
  let steps = 0;
  while (__vts < end && steps < 5000) {
    __vts += 16.7;
    globalObj.stepRaf(__vts);
    steps++;
  }
  return steps;
}
const view = () => document.getElementById("view");

function textAll(el) {
  let out = "";
  (function walk(e) {
    if (e._text) out += e._text + " ";
    e.children.forEach(walk);
  })(el);
  return out;
}

function miniNetwork() {
  const nodes = [];
  for (let i = 0; i < 5; i++) {
    nodes.push({ role: "role-0" + i, k: 2, m: 4, vote: i % 2 ? "B" : "A", received: 1, new_distinct: 1, duplicates: 0, adopted_new: 1, scores: { A: 10, B: 11, C: 4 } });
  }
  const edges = [];
  for (let i = 0; i < 4; i++) {
    edges.push({ sender: nodes[i].role, receiver: nodes[i + 1].role, source_id: "C1-L1", clue_id: "c", k_sender: 1, k_receiver: 1, p_selected: 0.01, was_new: false, is_first: false, adopt_outcome: null, message_index: i, trace_location: "x.gz", trace_pointer: "r" });
  }
  return { seed: 2, beta: 0, t: 10, population: 120, rounds: 10, nodes, edges, B_votes: 50, position_note: "", trace_location: "x.gz" };
}

/* 120 人 phyllotaxis（与 starmap.js 相同公式）+ 每节点连最近 4 邻居的合成 fixture。
   注意：这是自动化单元的合成邻接，不是冻结 trace 的真实消息网；真实 120 节点/真实当轮边的
   拖动性能依据外部内嵌预览采样（见 experiments/starmap-motion-platform-2026-11-13/browser-round3、browser-final）。 */
function bigNetwork(count = 120, neighbors = 4) {
  const GOLDEN = Math.PI * (3 - Math.sqrt(5));
  const STEP = 73;
  const pos = [];
  for (let i = 0; i < count; i++) {
    const k = (i * STEP) % count;
    const r = 6 + Math.sqrt(k + 0.5) * 15;
    const ang = k * GOLDEN;
    pos.push({ x: 180 + r * Math.cos(ang), y: 180 + r * Math.sin(ang) });
  }
  const nodes = [];
  for (let i = 0; i < count; i++) {
    nodes.push({ role: "role-" + i, k: 2, m: 4, vote: i % 2 ? "B" : "A", received: 1, new_distinct: 1, duplicates: 0, adopted_new: 1, scores: { A: 10, B: 11, C: 4 } });
  }
  const dists = [];
  for (let i = 0; i < count; i++) {
    const row = [];
    for (let j = 0; j < count; j++) {
      if (i === j) { row.push(Infinity); continue; }
      const dx = pos[i].x - pos[j].x, dy = pos[i].y - pos[j].y;
      row.push(Math.sqrt(dx * dx + dy * dy));
    }
    dists.push(row);
  }
  const edges = [];
  const seen = new Set();
  for (let i = 0; i < count; i++) {
    const order = [...Array(count).keys()].sort((a, b) => dists[i][a] - dists[i][b]);
    for (let n = 0; n < neighbors; n++) {
      const j = order[n];
      const key = i < j ? i + ">" + j : j + ">" + i;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ sender: nodes[i].role, receiver: nodes[j].role, source_id: "C1-L1", clue_id: "c", k_sender: 1, k_receiver: 1, p_selected: 0.01, was_new: false, is_first: false, adopt_outcome: null, message_index: 0, trace_location: "x.gz", trace_pointer: "r" });
    }
  }
  return { seed: 2, beta: 0, t: 10, population: 120, rounds: 10, nodes, edges, B_votes: 50, position_note: "", trace_location: "x.gz" };
}

/* ---------- 启动（绑定 hashchange 等；首页请求结算） ---------- */
document.dispatch("DOMContentLoaded", {});
await tick();
while (fetch.pending.length) {
  const p = fetch.pending[0];
  fetch._settle(p, JSON.parse(JSON.stringify(p.payload)));
}
await tick(); await tick();

/* ================= 1. 纯物理引擎（Node 基准） ================= */
const anchors = [
  { x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 60 }, { x: 50, y: 60 },
];
const chainAdj = { 0: [1], 1: [0, 2], 2: [1, 3], 3: [2, 4], 4: [3] };

TV.motion.setParam("pull", 0.5);
TV.motion.setParam("damping", 0.86);
const ph = TV.motion.physics.create(anchors, chainAdj);
ph.setDrag(0, 300, 300, true);
for (let i = 0; i < 30; i++) ph.step(1 / 60);
const n0 = ph.nodes[0];
check("physics: dragged node follows pointer (offset ~300,300)",
  Math.abs(n0.x - 300) < 1e-6 && Math.abs(n0.y - 300) < 1e-6);
const d1 = Math.sqrt((ph.nodes[1].x - 50) ** 2 + (ph.nodes[1].y - 0) ** 2);
const d2 = Math.sqrt((ph.nodes[2].x - 100) ** 2 + (ph.nodes[2].y - 0) ** 2);
const d3 = Math.sqrt((ph.nodes[3].x - 100) ** 2 + (ph.nodes[3].y - 60) ** 2);
check("physics: direct neighbor pulled by current-edge adjacency", d1 > 1);
check("physics: multi-hop decay (hop2 pulled less than hop1)", d1 > d2 && d2 >= 0);
check("physics: hop3 pulled less than hop2", d2 > d3);
check("physics: anchored layout keeps non-neighbors near base (offset bounded)",
  d1 < 160 && d2 < 160 && d3 < 160);

/* 零偏移不聚拢：拖到自身锚点，邻居不应被主动吸引 */
const phZero = TV.motion.physics.create(anchors, chainAdj);
phZero.setDrag(0, 0, 0, true); /* 拖到锚点原位：偏移为零 */
for (let i = 0; i < 30; i++) phZero.step(1 / 60);
const zeroD1 = Math.sqrt((phZero.nodes[1].x - 50) ** 2 + (phZero.nodes[1].y) ** 2);
check("physics: zero drag offset does NOT aggregate neighbors", zeroD1 < 0.001);

/* 牵引滑杆实际生效（不只存值）：pull=0 无牵引，pull=1 牵引强于 pull=0.5 */
TV.motion.setParam("pull", 0);
const phP0 = TV.motion.physics.create(anchors, chainAdj);
phP0.setDrag(0, 300, 300, true);
for (let i = 0; i < 30; i++) phP0.step(1 / 60);
const p0D1 = Math.sqrt((phP0.nodes[1].x - 50) ** 2 + (phP0.nodes[1].y) ** 2);
TV.motion.setParam("pull", 1);
const phP1 = TV.motion.physics.create(anchors, chainAdj);
phP1.setDrag(0, 300, 300, true);
for (let i = 0; i < 30; i++) phP1.step(1 / 60);
const p1D1 = Math.sqrt((phP1.nodes[1].x - 50) ** 2 + (phP1.nodes[1].y) ** 2);
check("physics: pull slider actually changes force (pull=0 no pull)", p0D1 < 0.001);
check("physics: pull=1 pulls stronger than pull=0.5", p1D1 > d1);
TV.motion.setParam("pull", 0.5);

/* 阻尼活读：同一实例、高低阻尼均收敛，且高阻尼更快停（不会永久抖动） */
function settleSteps(physics) {
  let steps = 0;
  while (!physics.settled() && steps < 4000) { physics.step(1 / 60); steps++; }
  return steps;
}
TV.motion.setParam("damping", 0.95);
const phHigh = TV.motion.physics.create(anchors, chainAdj);
phHigh.setDrag(0, 300, 300, true);
for (let i = 0; i < 30; i++) phHigh.step(1 / 60);
phHigh.setDrag(0, 0, 0, false);
const stepsHigh = settleSteps(phHigh);
TV.motion.setParam("damping", 0.1);
const phLow = TV.motion.physics.create(anchors, chainAdj);
phLow.setDrag(0, 300, 300, true);
for (let i = 0; i < 30; i++) phLow.step(1 / 60);
phLow.setDrag(0, 0, 0, false);
const stepsLow = settleSteps(phLow);
check("physics: damping slider changes convergence (high=" + stepsHigh + " != low=" + stepsLow + ")",
  stepsHigh !== stepsLow && stepsHigh < 4000 && stepsLow < 4000);
let finite = true;
for (const n of phLow.nodes) {
  if (!isFinite(n.x) || !isFinite(n.y) || !isFinite(n.vx) || !isFinite(n.vy)) finite = false;
}
check("physics: all positions/velocities finite (no explosion)", finite);
TV.motion.setParam("damping", 0.86);

ph.setDrag(0, 300, 300, true);
ph.step(10); /* 巨大 dt：上限 + 子步防爆炸 */
check("physics: dt cap keeps huge-dt step finite",
  ph.nodes.every((n) => isFinite(n.x) && isFinite(n.y)));
ph.reset();
check("physics: reset restores anchors and zero velocity",
  ph.nodes.every((n) => n.x === n.ax && n.y === n.ay && n.vx === 0 && n.vy === 0) &&
  ph.state.dragging === null);

/* 换邻接：0 的邻居从 1 换成 2（新邻接拉动更强） */
const switchedAdj = { 0: [2], 1: [2], 2: [0, 1, 3], 3: [2, 4], 4: [3] };
const ph2 = TV.motion.physics.create(anchors, switchedAdj);
ph2.setDrag(0, 300, 300, true);
for (let i = 0; i < 30; i++) ph2.step(1 / 60);
const d1b = Math.sqrt((ph2.nodes[1].x - 50) ** 2 + (ph2.nodes[1].y) ** 2);
const d2b = Math.sqrt((ph2.nodes[2].x - 100) ** 2 + (ph2.nodes[2].y) ** 2);
check("physics: adjacency switch pulls new neighbor more than old path", d2b > d1b && d2b > 1);

/* ================= 2. 星图拖动（真实 DOM 事件） ================= */
const container = document.createElement("div");
const calls = [];
const map = TV.StarMap.create(container, { onSelect: (role) => calls.push(role) });
map.render(miniNetwork());
const canvas = map.canvas;
const node0 = map._nodes["role-00"];
const node1 = map._nodes["role-01"];
const anchorTransform = node0.getAttribute("transform");

function ptr(type, target, x, y, extra) {
  const ev = Object.assign({ target, clientX: x, clientY: y, pointerId: 7, preventDefault() {}, stopPropagation() {} }, extra || {});
  canvas.dispatch(type, ev);
}
function nodeClick(el, x, y) {
  el.dispatch("click", { target: el, clientX: x, clientY: y, preventDefault() {}, stopPropagation() {} });
}

/* 2a. 按下+抬起（无位移）→ 单击 */
ptr("pointerdown", node0, 10, 10);
ptr("pointerup", node0, 11, 10);
nodeClick(node0, 11, 10); /* stub 不自动合成 click */
check("drag: pointerdown+up without move is a click (onSelect once)", calls.length === 1);

/* 2b. 拖动超过阈值 → 不导航；松手回弹并停止 rAF；只抑制一次合成 click */
ptr("pointerdown", node0, 10, 10);
ptr("pointermove", node0, 90, 10);
globalObj.stepRaf(16); /* 物理循环步进一帧，节点跟随指针 */
const duringDrag = node0.getAttribute("transform");
check("drag: dragged node follows pointer (transform changed)", duringDrag !== anchorTransform);
check("drag: rAF loop scheduled while dragging", globalObj.pendingRafCount() > 0);
ptr("pointerup", node0, 90, 10);
nodeClick(node0, 10, 10); /* 拖完的合成 click 被抑制 */
check("drag: synthetic click after drag suppressed (no navigation)", calls.length === 1);
let rafSteps = 0;
while (globalObj.pendingRafCount() > 0 && rafSteps < 2000) { globalObj.stepRaf(16 + rafSteps * 16); rafSteps++; }
check("drag: spring-back settles and rAF stops (steps=" + rafSteps + ")", rafSteps < 2000 && globalObj.pendingRafCount() === 0);
check("drag: node returned to anchor after release",
  node0.getAttribute("transform") === anchorTransform);
ptr("pointerdown", node0, 10, 10);
ptr("pointerup", node0, 11, 10);
nodeClick(node0, 11, 10);
check("drag: next clean click navigates (suppress consumed only once)", calls.length === 2);

/* 2c. pointercancel：清理状态、不导航、不吞后续点击 */
ptr("pointerdown", node0, 10, 10);
ptr("pointermove", node0, 90, 10);
ptr("pointercancel", node0, 90, 10);
check("drag: pointercancel does not navigate", calls.length === 2);
while (globalObj.pendingRafCount() > 0 && rafSteps < 3000) { globalObj.stepRaf(16 + rafSteps * 16); rafSteps++; }
check("drag: pointercancel leaves no pending rAF after settle",
  globalObj.pendingRafCount() === 0 && node0.getAttribute("transform") === anchorTransform);
ptr("pointerdown", node0, 10, 10);
ptr("pointerup", node0, 11, 10);
nodeClick(node0, 11, 10);
check("drag: click works right after pointercancel (no leftover suppression)", calls.length === 3);

/* 2d. 非主按钮不启动拖动 */
ptr("pointerdown", node0, 10, 10, { button: 2, pointerId: 9 });
ptr("pointermove", node0, 90, 10, { button: 2, pointerId: 9 });
check("drag: non-primary button does not drag",
  node0.getAttribute("transform") === anchorTransform && map._physics.state.dragging === null);

/* 2e. 多指针：已有拖动占用时忽略其他指针 */
ptr("pointerdown", node0, 10, 10, { pointerId: 1 });
ptr("pointermove", node0, 90, 10, { pointerId: 1 });
const node1Anchor = node1.getAttribute("transform");
ptr("pointerdown", node1, 10, 10, { pointerId: 2 });
ptr("pointermove", node1, 200, 10, { pointerId: 2 });
check("drag: second pointer ignored while first drags",
  node1.getAttribute("transform") === node1Anchor && map._physics.state.dragging !== null);
ptr("pointerup", node1, 200, 10, { pointerId: 2 });
check("drag: second pointer up does not end first drag", map._physics.state.dragging !== null);
ptr("pointerup", node0, 90, 10, { pointerId: 1 });
while (globalObj.pendingRafCount() > 0 && rafSteps < 4000) { globalObj.stepRaf(16 + rafSteps * 16); rafSteps++; }
check("drag: multi-pointer release settles without stuck loop",
  globalObj.pendingRafCount() === 0 && node0.getAttribute("transform") === anchorTransform);

/* 2f. 页面隐藏：清理指针拖动与物理拖动，回来不再 running */
ptr("pointerdown", node0, 10, 10);
ptr("pointermove", node0, 90, 10);
check("drag: loop running before hide", globalObj.pendingRafCount() > 0 && map._physics.state.dragging !== null);
document.hidden = true;
document.dispatch("visibilitychange", {});
document.hidden = false;
check("hide: pointer drag cleared and physics drag released",
  map._physics.state.dragging === null && globalObj.pendingRafCount() === 0);
check("hide: layout snapped back to anchors", node0.getAttribute("transform") === anchorTransform);
nodeClick(node0, 10, 10); /* 隐藏清理后无残留抑制 */
check("hide: no leftover suppression after visibility cleanup", calls.length === 4);
ptr("pointerdown", node0, 10, 10);
ptr("pointerup", node0, 11, 10);
nodeClick(node0, 11, 10);
check("hide: interaction works normally after visibility cleanup", calls.length === 5);

/* 2g. 快速拖动（真实 native 快拖场景）：pointermove 与 pointerup 均落在首个 rAF 前，
   不人为先 stepRaf 规避；节点须同步跟随、松手保留非零速度、回弹实际持续多帧才稳定 */
ptr("pointerdown", node0, 10, 10);
ptr("pointermove", node0, 90, 10);
check("fast-drag: node follows pointermove synchronously before any rAF",
  node0.getAttribute("transform") !== anchorTransform);
ptr("pointerup", node0, 90, 10);
check("fast-drag: no navigation on fast drag", calls.length === 5);
globalObj.stepRaf(0); /* 首个 rAF 在 up 之后才触发（dt≈0）：速度非零，循环必须继续 */
check("fast-drag: loop survives first frame (non-zero release velocity, not 1-step stop)",
  globalObj.pendingRafCount() > 0);
let fastSteps = 0;
while (globalObj.pendingRafCount() > 0 && fastSteps < 2000) { globalObj.stepRaf(16 + fastSteps * 16); fastSteps++; }
check("fast-drag: rebound actually ran many frames before settling (steps=" + fastSteps + ")",
  fastSteps > 3 && fastSteps < 2000);
check("fast-drag: settles at anchor with rAF stopped",
  globalObj.pendingRafCount() === 0 && node0.getAttribute("transform") === anchorTransform);

/* 2g. 静止模式：拖动不跑 rAF；点击仍可进入 */
TV.motion.setParam("staticLayout", true);
check("params: staticLayout on via setParam", TV.motion.params.staticLayout === true);
ptr("pointerdown", node0, 10, 10);
ptr("pointermove", node0, 90, 10);
const staticMoved = node0.getAttribute("transform") !== anchorTransform;
check("drag: static mode still follows pointer", staticMoved);
check("drag: static mode schedules NO rAF loop", globalObj.pendingRafCount() === 0);
ptr("pointerup", node0, 90, 10);
check("drag: static release snaps back to anchor", node0.getAttribute("transform") === anchorTransform);
nodeClick(node0, 10, 10);
check("drag: static release click suppressed", calls.length === 5);
ptr("pointerdown", node0, 10, 10);
ptr("pointerup", node0, 11, 10);
nodeClick(node0, 11, 10);
check("drag: static mode click still enters (onSelect fires)", calls.length === 6);
TV.motion.setParam("staticLayout", false);

/* 2h. 进入聚焦保留拖动布局：beginFocus（镜头推进）不重置、不跳回锚点 */
ptr("pointerdown", node0, 10, 10);
ptr("pointermove", node0, 90, 10);
globalObj.stepRaf(16); /* 拖动生效，节点已偏移 */
ptr("pointerup", node0, 90, 10); /* 回弹中（offset 仍大） */
const idx0 = map._nodeIndex["role-00"];
const offBefore = Math.abs(map._physics.nodes[idx0].x - map._physics.nodes[idx0].ax);
const layerBefore2h = map.layer.getAttribute("transform");
map.beginFocus("role-00", 120);
check("focus: beginFocus keeps dragged layout (no reset)", Math.abs(map._physics.nodes[idx0].x - map._physics.nodes[idx0].ax) === offBefore && offBefore > 1);
const focused = map._nodes["role-00"];
advanceFrames(20);
check("focus: focused node starts transform from live position",
  focused.style.transform.indexOf("translate(" + map._physics.nodes[idx0].x) >= 0);
advanceFrames(140);
check("focus: push finished and rAF drained",
  globalObj.pendingRafCount() === 0 && focused.style.transform.indexOf("scale(1.6") >= 0);
check("focus: world matrix pushed around selected star (scale 2.2)",
  map.layer.getAttribute("transform").indexOf("scale(2.2") >= 0);
let endDone = false;
map.endFocus("role-00", 120, function () { endDone = true; });
advanceFrames(140);
check("focus: endFocus restores nodes, world matrix and finishes",
  endDone === true && focused.style.transform === "" &&
  map.layer.getAttribute("transform") === layerBefore2h &&
  globalObj.pendingRafCount() === 0);

/* 2i. 减少动态（运行时变更）：拖动直接跟随、不跑 rAF；恢复后正常 */
window._reducedMotion = true;
(window._mqHandlers || []).forEach((fn) => fn({ matches: true }));
check("reduced-motion: runtime change flips reduced()", TV.motion.reduced() === true);
ptr("pointerdown", node0, 10, 10);
ptr("pointermove", node0, 90, 10);
const rmMoved = node0.getAttribute("transform") !== anchorTransform;
check("reduced-motion: drag follows pointer without rAF",
  rmMoved && globalObj.pendingRafCount() === 0);
ptr("pointerup", node0, 90, 10);
check("reduced-motion: release snaps to anchor", node0.getAttribute("transform") === anchorTransform);
window._reducedMotion = false;
(window._mqHandlers || []).forEach((fn) => fn({ matches: false }));
check("reduced-motion: restored flag", TV.motion.reduced() === false);

/* 2j. 真实 120 人 phyllotaxis + 当轮邻接：拖动松手后 rAF 停止（高/低阻尼边界） */
const bigContainer = document.createElement("div");
const bigMap = TV.StarMap.create(bigContainer, { onSelect: () => {} });
bigMap.render(bigNetwork(120, 4));
const bigCanvas = bigMap.canvas;
const bigNode0 = bigMap._nodes["role-0"];
const bigAnchor = bigNode0.getAttribute("transform");
function bigPtr(type, x, y) {
  bigCanvas.dispatch(type, { target: bigNode0, clientX: x, clientY: y, pointerId: 11, button: 0, preventDefault() {}, stopPropagation() {} });
}
function bigDragSettle(label, damping) {
  TV.motion.setParam("damping", damping);
  bigPtr("pointerdown", 400, 300);
  bigPtr("pointermove", 560, 300);
  bigPtr("pointerup", 560, 300);
  let steps = 0;
  while (globalObj.pendingRafCount() > 0 && steps < 3000) { globalObj.stepRaf(16 + steps * 16); steps++; }
  check("120-node: rAF stops after release at damping=" + damping + " (" + label + ", steps=" + steps + ")",
    steps < 3000 && globalObj.pendingRafCount() === 0 &&
    bigNode0.getAttribute("transform") === bigAnchor);
}
bigDragSettle("高阻尼", 0.95);
bigDragSettle("低阻尼", 0.1);
TV.motion.setParam("damping", 0.86);

/* ================= 3. 电影转场：进入/防重入/退出还原 ================= */
TV.motion.setParam("enterMs", 1200);
TV.motion.setParam("exitMs", 900);
check("replay: before any enter returns false", TV.motion.replay() === false);
const savedLayerTransform = map.layer.getAttribute("transform");
TV.motion.enter(map, "role-01");
check("transition: enter sets busy+active and locks re-entry",
  TV.motion.busy() === true && TV.motion.active() === true);
TV.motion.enter(map, "role-00"); /* 转场中再点：只导航一次 */
advanceFrames(200);
const overlay = document.body.querySelector(".imm-overlay");
check("transition: overlay builds at enter (scene immediately)", overlay !== null);
check("transition: only one overlay (double click navigated once)",
  document.body.children.filter((c) => c.classList.contains("imm-overlay")).length === 1);
check("transition: body scroll locked while immersive",
  document.body.classList.contains("imm-lock"));
check("transition: busy stays true during enter", TV.motion.busy() === true);
const exitBtn = overlay.querySelector(".imm-exit");
check("transition: exit button present (返回箭头+简中)", exitBtn !== null && /返回星图/.test(exitBtn._text || exitBtn.textContent || ""));
const headEl = overlay.querySelector(".imm-head");
const headKids = headEl ? headEl.children : [];
check("transition: header reserves independent star slot before title",
  headKids.indexOf(overlay.querySelector(".imm-star-lot")) === 1 &&
  headKids.indexOf(overlay.querySelector(".imm-star")) === 2);
check("transition: title is deduped (no 角色 角色 duplication)",
  /角色01 · 种子/.test(overlay.querySelector(".imm-title").textContent));
const holeEl = overlay.querySelector(".imm-hole");
const ringEl = overlay.querySelector(".imm-ring");
const bgEl = overlay.querySelector(".imm-bg");
const heroDesc = overlay.querySelector(".imm-hero-desc");
const heroCompare = overlay.querySelector(".imm-hero-compare");
check("transition: scene layers present (bg/hole/ring/hero/stardust)",
  bgEl !== null && holeEl !== null && ringEl !== null && heroDesc !== null &&
  overlay.querySelector(".imm-stardust") !== null);
check("transition: hole hidden before hole phase", holeEl.style.opacity === "0");
check("transition: hero shows current-t facts while role data loads",
  /当前 t10/.test(heroDesc.textContent));
/* 画布预栅格化图层：转场期间存在，含近/中/远 3 个有界图层；吸积盘为预绘纹理 Canvas */
const camElB = overlay.querySelector(".imm-cam");
const cinBandEls = camElB ? camElB.querySelectorAll(".imm-band") : [];
const cinCanvasNear = cinBandEls.length ? cinBandEls[0] : null;
check("transition: canvas pre-rasterized layers built (3 bounded bands, cam above bg below hole)",
  camElB !== null && cinBandEls.length === 3 &&
  camElB.parentNode === overlay);
check("transition: ring is a pre-rendered canvas texture (no per-frame conic repaint)",
  ringEl.tagName === "CANVAS" && ringEl.width === 640 && ringEl.height === 640);
advanceFrames(600); /* t≈800：黑洞扩张中段 */
const holeScale = parseFloat((holeEl.style.transform.match(/scale\(([\d.e-]+)\)/) || [])[1]);
check("transition: hole expanding mid-phase (transform-only scale)",
  isFinite(holeScale) && holeScale > 0 && holeScale < 1);
check("transition: hole size fixed once (no per-frame width/height/left/top writes)",
  parseFloat(holeEl.style.width) > 0 && holeEl.style.right === undefined);
check("transition: ring pre-rendered composite (rotate+scale, no per-frame inset writes)",
  /rotate\(/.test(ringEl.style.transform) && /scale\(/.test(ringEl.style.transform) &&
  ringEl.style.right === undefined && ringEl.style.bottom === undefined);
check("transition: ring visible mid-hole", parseFloat(ringEl.style.opacity) > 0);
check("transition: head hidden until emerge", parseFloat(headEl.style.opacity) < 0.01);
advanceFrames(700); /* t≈1500 > enterMs(1200)：完成 */
check("transition: enter finished (busy released)", TV.motion.busy() === false);
check("transition: black receded to deep-space bg", parseFloat(bgEl.style.opacity) > 0.99);
check("transition: head revealed", parseFloat(headEl.style.opacity) > 0.99);
check("transition: content shown (层级浮现)", overlay.querySelector(".imm-content").classList.contains("shown"));
check("transition: star snapped into reserved slot after flight",
  overlay.querySelector(".imm-star") !== null &&
  overlay.querySelector(".imm-star").parentNode === overlay.querySelector(".imm-star-lot"));
/* 终态生命周期：详情 shown 必须隐藏整个 camera/栅格层；星点 latch 后锁定终态（无尾帧回写） */
const starTermEl = overlay.querySelector(".imm-star");
check("terminal: camera/raster layer hidden when detail shown (三层 Canvas 不盖详情文字)",
  camElB !== null && camElB.style.display === "none");
check("terminal: star latched in real slot (transform 空、26px、relative、槽位内)",
  starTermEl !== null && starTermEl.style.transform === "" &&
  starTermEl.style.width === "26px" && starTermEl.style.height === "26px" &&
  starTermEl.style.position === "relative" &&
  starTermEl.parentNode === overlay.querySelector(".imm-star-lot"));
advanceFrames(60); /* latch 后再跑几帧：同一尾帧及后续帧不得回写飞行 transform */
check("terminal: no post-latch transform write-back (尾帧不再写飞行值)",
  starTermEl.style.transform === "" && starTermEl.style.filter === "");
check("transition: title focused on enter complete",
  document._lastFocus === overlay.querySelector(".imm-title"));
/* 画布预栅格化：世界镜头推进由 3 个有限图层合成 transform 承担，SVG 节点层转场期间让位 */
check("transition: world push now runs on pre-rasterized canvas layers (near band ≈ 2.2×, transform-only)",
  cinCanvasNear !== null && /scale\(2\.\d+\)/.test(cinCanvasNear.style.transform) &&
  /translate\(/.test(cinCanvasNear.style.transform));
check("transition: svg node layer hidden while canvas layers run (交互态数据保留)",
  map.layer.style.display === "none");
let inertCount = 0;
for (const c of document.body.children) if (c !== overlay && c.hasAttribute("inert")) inertCount++;
check("transition: background siblings are inert", inertCount === document.body.children.length - 1);

/* 3a2. 景深分层：按与选星的屏幕几何距离（不是消息跳数）；焦点带只含选星 */
const cinB = map._cin;
const roleOfEl = new Map();
for (const k in map._nodes) roleOfEl.set(map._nodes[k], k);
const focusPosB = map._physics.nodes[map._nodeIndex["role-01"]];
const distB = (role) => {
  const n = map._physics.nodes[map._nodeIndex[role]];
  return Math.hypot(n.x - focusPosB.x, n.y - focusPosB.y) * map.zoom / 360;
};
const bandRolesB = (band) => band.children.map((g) => roleOfEl.get(g));
const nearB = bandRolesB(cinB.bands.near);
const midB = bandRolesB(cinB.bands.mid);
const farB = bandRolesB(cinB.bands.far);
const BAND = TV.StarMap.CIN_BAND_SD;
check("transition: depth bands by geometric screen distance (not message hops)",
  nearB.every((r) => distB(r) <= BAND.near) &&
  midB.every((r) => distB(r) > BAND.near && distB(r) <= BAND.mid) &&
  farB.every((r) => distB(r) > BAND.mid) &&
  nearB.length + midB.length + farB.length === 4 &&
  cinB.focusBand.children.length === 1);
const snapReq = fetch.findPending("/api/snapshot");
check("transition: detail initial round = entry round (snapshot t=10)",
  snapReq !== null && snapReq.url.indexOf("t=10") >= 0);
fetch.resolveOne("/api/role");
fetch.resolveOne("/api/snapshot");
await tick(); await tick();
check("transition: overlay role detail rendered (reuses two-condition view)",
  /累计收件/.test(textAll(overlay)) && /均等获取/.test(textAll(overlay)));
const immContent = overlay.querySelector(".imm-content");
check("transition: immersive content deduped (no back/h2/badge duplicate)",
  immContent.children.every((c) => c.tagName !== "H2") &&
  !/回种子探索/.test(textAll(immContent)) &&
  /群组：/.test(heroDesc.textContent));
check("transition: hero one restrained comparison line (no stacked boxes)",
  overlay.querySelectorAll(".cmp").length === 0 &&
  /4\s*→\s*3/.test(textAll(heroCompare)) && /12\/12/.test(textAll(heroCompare)) &&
  /票/.test(textAll(heroCompare)));
check("transition: detail notes/tables collapsed into thin expanders",
  immContent.children.some((c) => c.tagName === "DETAILS"));

/* 3b. Tab 约束在沉浸详情内 */
document.dispatch("keydown", { key: "Tab", preventDefault() {}, stopPropagation() {} });
check("transition: Tab focus stays within overlay controls",
  document._lastFocus !== null &&
  overlay.querySelectorAll("button").indexOf(document._lastFocus) >= 0);

/* 3c. 卡片路由在详情内可用 */
const chip = overlay.querySelectorAll(".card-chip").filter((c) => c._text === "P2-L1")[0];
check("transition: P2-L1 chip present in overlay", !!chip);
chip.dispatch("click", { target: chip, preventDefault() {}, stopPropagation() {} });
await tick();
fetch.resolveOne("/api/card");
await tick(); await tick();
check("transition: card route renders inside overlay",
  /首次到达链/.test(textAll(overlay)) && document.body.querySelector(".imm-exit") !== null);
const cardBack = overlay.querySelector(".ghost");
cardBack.dispatch("click", { target: cardBack, preventDefault() {}, stopPropagation() {} });
await tick();
fetch.resolveOne("/api/role");
fetch.resolveOne("/api/snapshot");
await tick(); await tick();
check("transition: card back returns to role inside overlay (shown 恢复)",
  /累计收件/.test(textAll(overlay)) &&
  overlay.querySelector(".imm-content").classList.contains("shown"));

/* 3d. 退出：真正反向同一路径 */
TV.motion.exit(false);
check("exit start restores camera/raster layer for correct reverse state",
  camElB !== null && camElB.style.display === "");
advanceFrames(1000); /* > exitMs(900) */
check("transition: exit removes overlay and unlocks",
  document.body.querySelector(".imm-overlay") === null &&
  document.body.classList.contains("imm-lock") === false &&
  TV.motion.active() === false && TV.motion.busy() === false);
check("transition: focus restored to trigger node",
  document._lastFocus === node1);
check("transition: selected role kept on map (触发节点焦点保留)", map.selectedRole === "role-01");
check("transition: inert removed after exit",
  document.body.children.every((c) => !c.hasAttribute("inert")));
check("transition: world matrix restored exactly (源视图精确还原)",
  map.layer.getAttribute("transform") === savedLayerTransform);
check("transition: canvas layers removed and svg node layer restored after exit",
  document.body.querySelector(".imm-cam") === null &&
  map.layer.style.display === "");
let nodesInLayer = 0;
for (const k in map._nodes) if (map._nodes[k].parentNode === map.layer) nodesInLayer++;
check("transition: all nodes back in main layer (no band leftovers)", nodesInLayer === 5);
check("transition: transition perf recorded enter+exit (finished, real untruncated timestamps)",
  TV.motion.perf.transitionResults.enter !== null &&
  TV.motion.perf.transitionResults.exit !== null &&
  TV.motion.perf.transitionResults.enter.sample_count > 0 &&
  TV.motion.perf.transitionResults.exit.sample_count > 0 &&
  TV.motion.perf.transitionResults.enter.aborted === false &&
  TV.motion.perf.transitionResults.exit.aborted === false &&
  TV.motion.perf.transitionResults.enter.finished === true &&
  typeof TV.motion.perf.transitionResults.enter.first_frame_ms === "number" &&
  TV.motion.perf.transitionResults.enter.conditions.nodes === 5 &&
  typeof TV.motion.perf.transitionResults.enter.frames_over_16_7ms === "number" &&
  typeof TV.motion.perf.transitionResults.enter.frames_over_32ms === "number");

/* 3d2. 自动档实测自适应：保守起步（低），实测干净→逐级升；真实慢帧→逐级降（不干预显式档位；保三阶段+暖盘） */
TV.motion.setParam("tier", "auto");
TV.motion.resetAutoTier(); /* 测试/预览：session 自动档重置回保守低档 */
check("auto-tier: cold start is conservative (low, not high)", TV.motion.effTier() === "low");
/* 干净进入+干净退出（16.7ms 帧）：低→中→高 */
TV.motion.enter(map, "role-01");
advanceFrames(1450); /* 按压预绘制 ≈150ms + 进入 1200ms */
const tierUp1 = TV.motion.perf.transitionResults.enter;

check("auto-tier: clean measured enter upgrades one step (low→mid)",
  tierUp1.auto_adjusted === "up" && tierUp1.auto_next === "mid" && TV.motion.effTier() === "mid");
TV.motion.exit(false);
advanceFrames(1000);
const tierUp2 = TV.motion.perf.transitionResults.exit;

check("auto-tier: another clean run upgrades again (mid→high)",
  tierUp2.auto_adjusted === "up" && tierUp2.auto_next === "high" && TV.motion.effTier() === "high");
/* 慢帧进入+慢帧退出：高→中→低 */
TV.motion.enter(map, "role-01");
advanceFrames(200);
for (let i = 0; i < 3; i++) { __vts += 40; globalObj.stepRaf(__vts); } /* 注入 3 次真实慢帧（模拟卡顿） */
advanceFrames(1100);
const tierDown1 = TV.motion.perf.transitionResults.enter;
check("auto-tier: slow frames degrade one step and record it (high→mid)",
  tierDown1.auto_adjusted === "down" && tierDown1.auto_next === "mid" && TV.motion.effTier() === "mid");
TV.motion.exit(false);
advanceFrames(100);
for (let i = 0; i < 3; i++) { __vts += 40; globalObj.stepRaf(__vts); } /* 退出也注入慢帧 */
advanceFrames(900);
const tierDown2 = TV.motion.perf.transitionResults.exit;
check("auto-tier: second slow run walks down again (mid→low, floor=low)",
  tierDown2.auto_adjusted === "down" && tierDown2.auto_next === "low" && TV.motion.effTier() === "low");
while (fetch.pending.length) {
  const p = fetch.pending[0];
  fetch._settle(p, JSON.parse(JSON.stringify(p.payload)));
}
await tick(); await tick();

/* 3e. 浏览器返回（源条目 state 通常为 null）也退出 */
TV.motion.enter(map, "role-01");
advanceFrames(1300);
check("transition: re-enter works after exit", document.body.querySelector(".imm-overlay") !== null);
window.dispatch("popstate", { state: null });
advanceFrames(1000);
check("transition: browser back with null state exits immersive",
  document.body.querySelector(".imm-overlay") === null && TV.motion.active() === false);
while (fetch.pending.length) {
  const p = fetch.pending[0];
  fetch._settle(p, JSON.parse(JSON.stringify(p.payload)));
}
await tick(); await tick();

/* 3f. Esc 在进入中途即可取消：统一清理、不锁页、不复活遮罩 */
TV.motion.enter(map, "role-01");
advanceFrames(300); /* 推进中段（含黑洞扩张） */
document.dispatch("keydown", { key: "Escape", preventDefault() {}, stopPropagation() {} });
check("transition: Esc during enter cancels instantly (no stuck lock)",
  document.body.querySelector(".imm-overlay") === null &&
  TV.motion.active() === false && TV.motion.busy() === false &&
  document.body.classList.contains("imm-lock") === false);
check("transition: map restored after mid-enter Esc",
  map.layer.getAttribute("transform") === savedLayerTransform);
check("transition: Esc mid-enter marks transition aborted (not finished)",
  TV.motion.perf.transitionResults.enter.aborted === true &&
  TV.motion.perf.transitionResults.enter.finished === false);
advanceFrames(50); /* 清掉已入队的下一帧回调（tlAbort 后不再续帧） */
check("transition: no pending rAF after cancel", globalObj.pendingRafCount() === 0);
while (fetch.pending.length) {
  const p = fetch.pending[0];
  fetch._settle(p, JSON.parse(JSON.stringify(p.payload)));
}
await tick(); await tick();

/* 3g. 失败返回：错误明确显示、退出可用、可再次进入 */
TV.motion.enter(map, "role-01");
advanceFrames(200);
const failRole = fetch.findPending("/api/role");
fetch.settleError(failRole, "HTTP 500");
await tick(); await tick();
advanceFrames(1300); /* 完成进入（数据失败不影响转场完成） */
check("failure: error line shown inside overlay",
  document.body.querySelector(".error-line") !== null);
check("failure: exit button still available on error",
  document.body.querySelector(".imm-exit") !== null);
TV.motion.exit(false);
advanceFrames(1000);
check("failure: exit after error removes overlay", document.body.querySelector(".imm-overlay") === null);
while (fetch.pending.length) {
  const p = fetch.pending[0];
  fetch._settle(p, JSON.parse(JSON.stringify(p.payload)));
}
await tick(); await tick();
TV.motion.enter(map, "role-01");
advanceFrames(200);
check("failure: re-enter allowed after error exit",
  document.body.querySelector(".imm-overlay") !== null);
TV.motion.exit(false);
advanceFrames(1000);
while (fetch.pending.length) {
  const p = fetch.pending[0];
  fetch._settle(p, JSON.parse(JSON.stringify(p.payload)));
}
await tick(); await tick();

/* 3h. 切页清理：overlay 与 rAF 一并销毁 */
while (globalObj.pendingRafCount() > 0) globalObj.stepRaf(__vts);
TV.setHash("#/seed/2");
document.dispatch("hashchange", {});
await tick();
check("cleanup: page switch destroys overlay and unlocks",
  document.body.querySelector(".imm-overlay") === null &&
  TV.motion.active() === false && TV.motion.busy() === false &&
  document.body.classList.contains("imm-lock") === false);
check("cleanup: no pending layout rAF after page switch", globalObj.pendingRafCount() === 0);
while (fetch.pending.length) {
  const p = fetch.pending[0];
  fetch._settle(p, JSON.parse(JSON.stringify(p.payload)));
}
await tick(); await tick();

/* 3i. 旧 overlay 响应不落新页 */
TV.setHash("#/");
document.dispatch("hashchange", {});
await tick();
while (fetch.pending.length) {
  const p = fetch.pending[0];
  fetch._settle(p, JSON.parse(JSON.stringify(p.payload)));
}
await tick(); await tick();
TV.motion.enter(map, "role-01");
advanceFrames(1300);
const staleRole = fetch.findPending("/api/role");
TV.motion.exit(false);
advanceFrames(1000);
fetch._settle(staleRole, JSON.parse(JSON.stringify(staleRole.payload)));
await tick(); await tick();
check("stale-overlay: late role response does NOT render into restored page",
  document.body.querySelector(".imm-overlay") === null &&
  document.body.querySelector(".error-line") === null);
TV.setHash("#/");
document.dispatch("hashchange", {});
await tick();
while (fetch.pending.length) {
  const p = fetch.pending[0];
  fetch._settle(p, JSON.parse(JSON.stringify(p.payload)));
}
await tick(); await tick();

/* 3j. 重播转场：最近一次成功退出后可重播（预览/微调用） */
TV.motion.enter(map, "role-02");
advanceFrames(1300);
TV.motion.exit(false);
advanceFrames(1000);
check("replay: after exit re-enters last role", TV.motion.replay() === true &&
  TV.motion.active() === true && TV.motion.busy() === true);
advanceFrames(1450); /* 按压预绘制 ≈150ms + 进入 1200ms */
check("replay: replay enter completes", TV.motion.busy() === false &&
  document.body.querySelector(".imm-overlay") !== null);
TV.motion.exit(false);
advanceFrames(1000);
while (fetch.pending.length) {
  const p = fetch.pending[0];
  fetch._settle(p, JSON.parse(JSON.stringify(p.payload)));
}
await tick(); await tick();

/* 3k. 减少动态：300ms 淡入淡出，不缩放/模糊/旋转/呼吸/粒子 */
window._reducedMotion = true;
(window._mqHandlers || []).forEach((fn) => fn({ matches: true }));
TV.motion.enter(map, "role-01");
check("reduced-enter: overlay exists, scene instant (no hole/ring anim)",
  document.body.querySelector(".imm-overlay") !== null &&
  document.body.querySelector(".imm-hole").style.opacity === "0");
check("reduced-enter: bg revealed + star snapped + content shown immediately",
  parseFloat(document.body.querySelector(".imm-bg").style.opacity) === 1 &&
  document.body.querySelector(".imm-star").parentNode === document.body.querySelector(".imm-star-lot") &&
  document.body.querySelector(".imm-content").classList.contains("shown"));
globalObj.stepRaf(0); globalObj.stepRaf(0); /* 淡入 class 的双 raf */
check("reduced-enter: no timeline running (no scale/blur/rotation)",
  document.body.querySelector(".imm-overlay").classList.contains("cin-reduced") &&
  globalObj.pendingRafCount() === 0);
await wait(340); /* reducedMs 300 焦点定时 */
check("reduced-enter: title focused after 300ms", document._lastFocus === document.body.querySelector(".imm-title"));
TV.motion.exit(false);
await wait(340);
check("reduced-exit: overlay removed after 300ms fade",
  document.body.querySelector(".imm-overlay") === null &&
  TV.motion.active() === false && TV.motion.busy() === false);
window._reducedMotion = false;
(window._mqHandlers || []).forEach((fn) => fn({ matches: false }));
while (fetch.pending.length) {
  const p = fetch.pending[0];
  fetch._settle(p, JSON.parse(JSON.stringify(p.payload)));
}
await tick(); await tick();

/* ================= 4. 参数：钳位、恢复默认、旧偏好不覆盖新默认、localStorage 被禁用 ================= */
check("params: stored cinematic prefs actually applied at init (KEY 名对齐，刷新后生效)",
  loadEnterMs === 1350 && loadExitMs === 1050);
check("params: legacy tv.motionMs=360 remains untouched in storage (never read for new params)",
  localStorage.getItem("tv.motionMs") === "360");
const cp = TV.motion.setParam("pull", 2.5);
check("params: pull clamped to [0,1] (got " + cp + ")", cp === 1);
const cd = TV.motion.setParam("damping", 0.02);
check("params: damping clamped to >=0.1 (got " + cd + ")", cd === 0.1);
const ce = TV.motion.setParam("enterMs", 5000);
check("params: enterMs clamped to <=3000 (got " + ce + ")", ce === 3000);
const cx = TV.motion.setParam("exitMs", 50);
check("params: exitMs clamped to >=120 (got " + cx + ")", cx === 120);
TV.motion.resetParams();
check("params: reset restores defaults",
  TV.motion.params.pull === 0.5 && TV.motion.params.damping === 0.86 &&
  TV.motion.params.enterMs === 1800 && TV.motion.params.exitMs === 1400 &&
  TV.motion.params.ring === 1 && TV.motion.params.dust === 1 &&
  TV.motion.params.tier === "auto" && TV.motion.params.staticLayout === false);
check("params: prefs persisted to localStorage",
  localStorage.getItem("tv.motionPull") === "0.5" &&
  localStorage.getItem("tv.motionDamping") === "0.86" &&
  localStorage.getItem("tv.cinemaEnter") === "1800" &&
  localStorage.getItem("tv.cinemaExit") === "1400");
check("params: tier clamped to known values",
  TV.motion.setParam("tier", "bogus") === "auto" && TV.motion.setParam("tier", "low") === "low");
const realLS = globalThis.localStorage;
globalThis.localStorage = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); } };
const okDenied = TV.motion.setParam("pull", 0.7);
const stillAlive = typeof TV.motion.enter === "function";
globalThis.localStorage = realLS;
check("params: localStorage denied does not crash (got " + okDenied + ")", okDenied === 0.7 && stillAlive);
TV.motion.setParam("pull", 0.5);
TV.motion.resetParams();

/* ================= 5. 性能采样状态机（假时钟 + 手动 rAF；Node 标注） ================= */
const perf = TV.motion.perf;
check("perf: idle by default, no auto overhead", perf.state === "idle" && perf.results === null);
fakeNow = 0;
check("perf: begin starts sampling; second begin rejected",
  perf.begin(0.2, { seed: 2 }) === true && perf.begin(0.2, { seed: 2 }) === false);
check("perf: running state + conditions recorded",
  perf.state === "running" && perf.conditions && perf.conditions.seed === 2);
perf.feedStep(5);
fakeNow = 10; globalObj.stepRaf(10);
perf.feedStep(25);
fakeNow = 40; globalObj.stepRaf(40);
fakeNow = 100; globalObj.stepRaf(100);
fakeNow = 210; globalObj.stepRaf(210);
check("perf: finished sampling back to idle", perf.state === "idle");
const r = perf.results;
check("perf: sample count = 4", r && r.sample_count === 4);
check("perf: rAF p50=60 p95=110 max=110",
  r && r.p50 === 60 && r.p95 === 110 && r.max === 110);
check("perf: frames over 32ms = 2", r && r.frames_over_32ms === 2);
check("perf: layout step p50=25 p95=25 max=25 (step samples 2)",
  r && r.layout_ms_p50 === 25 && r.layout_ms_p95 === 25 && r.layout_ms_max === 25 && r.step_samples === 2);
check("perf: note labels browser-vs-Node and DOM-inclusive layout cost",
  r && r.note.indexOf("Node") >= 0 && r.note.indexOf("浏览器") >= 0 && r.note.indexOf("DOM") >= 0);
check("perf: re-begin after finish works", perf.begin(0.2, { seed: 3 }) === true);
check("perf: begin while running rejected", perf.begin(0.2, { seed: 3 }) === false);
fakeNow = 230; globalObj.stepRaf(230);
perf.stop();
check("perf: stop() mid-run returns results and idles",
  perf.state === "idle" && perf.results !== null && perf.results.sample_count === 1);
perf.begin(0.5, { seed: 2 });
TV.motion.cleanup();
check("perf: cleanup stops running sampling and clears panel hook",
  perf.state === "idle" && perf.onDone === null);

console.log(failures === 0 ? "ALL MOTION TESTS PASSED" : failures + " FAILURES");
process.exit(failures === 0 ? 0 : 1);
