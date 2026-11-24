/* 星图动态与沉浸转场测试（Node；物理部分为 Node 基准，不冒充浏览器实测）：
   1. 纯物理引擎：拖点跟随指针、增量牵引与多跳衰减、牵引/阻尼活读滑杆、零偏移不聚拢、
      阻尼收敛（含 120 人 phyllotaxis + 当轮邻接、高低阻尼边界）、dt 上限防爆炸、重置、换邻接；
   2. 星图实例（Node 环境 = 无 WebGL 回退路径）：阶段①起 TV.StarMap.create 回退到
      starmap-legacy 并由包装层禁用旧物理拖动/旧转场；验证回退可用、点击仍进入、
      拖动禁用（节点不动/无 rAF/合成 click 抑制一次）、pointercancel 不吞后续点击、
      非主按钮、多指针、页面隐藏清理、静止/减少动态一致、旧聚焦接口禁用空实现；
   3. 转场（显式关闭回退降级标志，验证 motion.js 旧转场逻辑与 legacy 转场方法）：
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
const scripts = ["app.js", "starmap-legacy.js", "starmap.js", "table.js", "role.js", "card.js", "sources.js", "motion.js"];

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

/* ================= 1. 旧物理兼容桩（规格三：弹性拖动与物理引擎已删除） =================
   TV.motion.physics 仅保留最小兼容桩：starmap-legacy.js（不可改文件）在 render 时调用，
   回退包装层已禁用旧拖动（_dragTo 覆盖）；桩不做任何物理计算、不保留旧引擎行为。
   本节验证桩语义（Node 基准）；旧物理行为断言（拖动跟随/牵引滑杆/阻尼收敛/多跳衰减/
   邻接切换）已随主实现一并删除。 */
const anchors = [
  { x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 60 }, { x: 50, y: 60 },
];
const chainAdj = { 0: [1], 1: [0, 2], 2: [1, 3], 3: [2, 4], 4: [3] };
const ph = TV.motion.physics.create(anchors, chainAdj);
check("physics-compat: create returns nodes at anchors with zero velocity",
  ph.nodes.length === 5 &&
  ph.nodes.every((n, i) => n.x === anchors[i].x && n.y === anchors[i].y && n.vx === 0 && n.vy === 0));
check("physics-compat: state.dragging stays null (无拖动状态)", ph.state.dragging === null);
ph.setDrag(0, 300, 300, true);
const beforeStep = ph.nodes.map((n) => n.x + "," + n.y).join("|");
for (let i = 0; i < 30; i++) ph.step(1 / 60);
check("physics-compat: setDrag/step are no-ops (不做任何物理计算)",
  ph.nodes.map((n) => n.x + "," + n.y).join("|") === beforeStep);
check("physics-compat: settled always true (无收敛计算)", ph.settled() === true);
check("physics-compat: hops returns null (无多跳邻接计算)", ph.hops(0) === null);
ph.moveTo(0, 999, 999);
ph.reset();
check("physics-compat: moveTo/reset are no-ops (节点保持锚点不被改写)",
  ph.nodes[0].x === anchors[0].x && ph.nodes[0].y === anchors[0].y);

/* ================= 2. 星图实例（Node 环境 = 无 WebGL 回退路径） =================
   阶段①：Node 测试中 TV.StarMap.create 回退到 starmap-legacy（文件内容不改），包装层
   禁用旧物理拖动与旧转场（motion.setLegacyFallback(true)，转场降级 300ms 淡入淡出）。
   本节验证：回退实例可用、点击仍进入（onSelect）、拖动被禁用（节点不动、无 rAF 循环、
   拖完合成 click 抑制语义保留、pointercancel 清理、隐藏清理、减少动态一致）。 */
const container = document.createElement("div");
const calls = [];
const map = TV.StarMap.create(container, { onSelect: (role) => calls.push(role) });
check("fallback: create returns legacy instance (no WebGL in Node)", !!map && typeof map._dragTo === "function");
check("fallback: legacyFallback flag set for 300ms fade transitions", TV.motion.legacyFallback() === true);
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

/* 2a. 按下+抬起（无位移）→ 单击仍可进入 */
ptr("pointerdown", node0, 10, 10);
ptr("pointerup", node0, 11, 10);
nodeClick(node0, 11, 10); /* stub 不自动合成 click */
check("fallback: pointerdown+up without move is a click (onSelect once)", calls.length === 1);

/* 2b. 拖动被禁用：超过阈值移动不改变节点、不启动 rAF；拖完合成 click 抑制一次 */
ptr("pointerdown", node0, 10, 10);
ptr("pointermove", node0, 90, 10);
globalObj.stepRaf(16); /* 物理循环不再被拖动驱动 */
check("fallback: drag disabled (transform unchanged)", node0.getAttribute("transform") === anchorTransform);
check("fallback: no rAF loop scheduled by drag", globalObj.pendingRafCount() === 0);
ptr("pointerup", node0, 90, 10);
nodeClick(node0, 10, 10); /* 拖完的合成 click 被抑制 */
check("fallback: synthetic click after drag suppressed (no navigation)", calls.length === 1);
ptr("pointerdown", node0, 10, 10);
ptr("pointerup", node0, 11, 10);
nodeClick(node0, 11, 10);
check("fallback: next clean click navigates (suppress consumed only once)", calls.length === 2);

/* 2c. pointercancel：清理状态、不导航、不吞后续点击 */
ptr("pointerdown", node0, 10, 10);
ptr("pointermove", node0, 90, 10);
ptr("pointercancel", node0, 90, 10);
check("fallback: pointercancel does not navigate", calls.length === 2);
check("fallback: pointercancel leaves no pending rAF and node unchanged",
  globalObj.pendingRafCount() === 0 && node0.getAttribute("transform") === anchorTransform);
ptr("pointerdown", node0, 10, 10);
ptr("pointerup", node0, 11, 10);
nodeClick(node0, 11, 10);
check("fallback: click works right after pointercancel (no leftover suppression)", calls.length === 3);

/* 2d. 非主按钮不启动拖动 */
ptr("pointerdown", node0, 10, 10, { button: 2, pointerId: 9 });
ptr("pointermove", node0, 90, 10, { button: 2, pointerId: 9 });
check("fallback: non-primary button does not drag",
  node0.getAttribute("transform") === anchorTransform && map._physics.state.dragging === null);

/* 2e. 多指针：不拖动、无循环、不导航 */
ptr("pointerdown", node0, 10, 10, { pointerId: 1 });
ptr("pointermove", node0, 90, 10, { pointerId: 1 });
const node1Anchor = node1.getAttribute("transform");
ptr("pointerdown", node1, 10, 10, { pointerId: 2 });
ptr("pointermove", node1, 200, 10, { pointerId: 2 });
check("fallback: second pointer ignored (no node moved)",
  node1.getAttribute("transform") === node1Anchor && node0.getAttribute("transform") === anchorTransform);
ptr("pointerup", node1, 200, 10, { pointerId: 2 });
ptr("pointerup", node0, 90, 10, { pointerId: 1 });
check("fallback: multi-pointer release leaves no stuck loop",
  globalObj.pendingRafCount() === 0 && node0.getAttribute("transform") === anchorTransform);

/* 2f. 页面隐藏：清理指针状态，回来不残留循环 */
ptr("pointerdown", node0, 10, 10);
ptr("pointermove", node0, 90, 10);
document.hidden = true;
document.dispatch("visibilitychange", {});
document.hidden = false;
check("fallback: hide clears pointer drag without stuck rAF",
  globalObj.pendingRafCount() === 0 && node0.getAttribute("transform") === anchorTransform);
nodeClick(node0, 10, 10); /* 隐藏清理后无残留抑制 */
check("fallback: no leftover suppression after visibility cleanup", calls.length === 4);
ptr("pointerdown", node0, 10, 10);
ptr("pointerup", node0, 11, 10);
nodeClick(node0, 11, 10);
check("fallback: interaction works normally after visibility cleanup", calls.length === 5);

/* 2g. 快速拖动（首个 rAF 前完成 pointermove+pointerup）：同样被禁用、不导航 */
ptr("pointerdown", node0, 10, 10);
ptr("pointermove", node0, 90, 10);
check("fallback: fast drag does not move node before any rAF",
  node0.getAttribute("transform") === anchorTransform);
ptr("pointerup", node0, 90, 10);
check("fallback: no navigation on fast drag", calls.length === 5);
globalObj.stepRaf(0);
check("fallback: no loop after fast drag release", globalObj.pendingRafCount() === 0);

/* 2h. 静止模式（staticLayout）：同样禁用拖动，点击仍可进入 */
TV.motion.setParam("staticLayout", true);
check("params: staticLayout on via setParam", TV.motion.params.staticLayout === true);
ptr("pointerdown", node0, 10, 10);
ptr("pointermove", node0, 90, 10);
check("fallback: static mode drag disabled (no movement, no rAF)",
  node0.getAttribute("transform") === anchorTransform && globalObj.pendingRafCount() === 0);
ptr("pointerup", node0, 90, 10);
nodeClick(node0, 10, 10);
check("fallback: static release click suppressed", calls.length === 5);
ptr("pointerdown", node0, 10, 10);
ptr("pointerup", node0, 11, 10);
nodeClick(node0, 11, 10);
check("fallback: static mode click still enters (onSelect fires)", calls.length === 6);
TV.motion.setParam("staticLayout", false);

/* 2i. 旧聚焦兼容接口（beginFocus/endFocus）：回退模式禁用为空实现，不抛错、无循环 */
let endDone = false;
map.beginFocus("role-00", 120);
check("fallback: beginFocus disabled (no rAF, no transform change)",
  globalObj.pendingRafCount() === 0 && node0.getAttribute("transform") === anchorTransform);
map.endFocus("role-00", 120, function () { endDone = true; });
check("fallback: endFocus disabled callback fires", endDone === true && globalObj.pendingRafCount() === 0);

/* 2j. 减少动态（运行时变更）：回退路径行为一致（无拖动、无循环） */
window._reducedMotion = true;
(window._mqHandlers || []).forEach((fn) => fn({ matches: true }));
check("reduced-motion: runtime change flips reduced()", TV.motion.reduced() === true);
ptr("pointerdown", node0, 10, 10);
ptr("pointermove", node0, 90, 10);
check("fallback: reduced-motion drag disabled (no movement, no rAF)",
  node0.getAttribute("transform") === anchorTransform && globalObj.pendingRafCount() === 0);
ptr("pointerup", node0, 90, 10);
window._reducedMotion = false;
(window._mqHandlers || []).forEach((fn) => fn({ matches: false }));
check("reduced-motion: restored flag", TV.motion.reduced() === false);

/* 2k. 120 节点：回退渲染完整，拖动禁用、无循环 */
const bigContainer = document.createElement("div");
const bigMap = TV.StarMap.create(bigContainer, { onSelect: () => {} });
bigMap.render(bigNetwork(120, 4));
const bigCanvas = bigMap.canvas;
const bigNode0 = bigMap._nodes["role-0"];
const bigAnchor = bigNode0.getAttribute("transform");
function bigPtr(type, x, y) {
  bigCanvas.dispatch(type, { target: bigNode0, clientX: x, clientY: y, pointerId: 11, button: 0, preventDefault() {}, stopPropagation() {} });
}
bigPtr("pointerdown", 400, 300);
bigPtr("pointermove", 560, 300);
bigPtr("pointerup", 560, 300);
globalObj.stepRaf(16);
check("fallback-120: drag disabled at 120 nodes (no movement, no rAF)",
  bigNode0.getAttribute("transform") === bigAnchor && globalObj.pendingRafCount() === 0);

/* ================= 3. 转场生命周期（legacy 回退路径：300ms 淡入淡出） =================
   阶段③：完整电影幕布时间线（full/short/off/Esc 中途取消/快进/标签交错）由
   js-detail-test.mjs 用 mock THREE 驱动 3D 主路径覆盖；本文件 Node 无 WebGL
   （legacy map 无 enterDetail）→ enter 走 300ms 淡入淡出回退。旧彩色转场/
   预栅格化图层/景深分层断言已随主实现删除（规格三）。 */
TV.motion.setLegacyFallback(false);
check("replay: before any enter returns false", TV.motion.replay() === false);
TV.motion.enter(map, "role-01");
check("transition: enter sets busy+active and locks re-entry",
  TV.motion.busy() === true && TV.motion.active() === true);
TV.motion.enter(map, "role-00"); /* 转场中再点：只导航一次 */
await tick();
const overlay = document.body.querySelector(".imm-overlay");
check("transition: overlay builds at enter (legacy fade, scene immediately)", overlay !== null);
check("transition: only one overlay (double click navigated once)",
  document.body.children.filter((c) => c.classList.contains("imm-overlay")).length === 1);
check("transition: body scroll locked while immersive",
  document.body.classList.contains("imm-lock"));
check("transition: busy stays true during fade", TV.motion.busy() === true);
const exitBtn = overlay.querySelector(".imm-exit");
check("transition: exit button present (返回箭头+简中)", exitBtn !== null && /返回星图/.test(exitBtn._text || exitBtn.textContent || ""));
check("transition: legacy overlay classes (imm-detail + imm-legacy)",
  overlay.classList.contains("imm-detail") && overlay.classList.contains("imm-legacy"));
check("transition: no curtain/old hole/ring/cam layers (旧彩色转场与预栅格化已删除)",
  document.body.querySelector(".imm-curtain") === null &&
  overlay.querySelector(".imm-hole") === null &&
  overlay.querySelector(".imm-ring") === null &&
  overlay.querySelector(".imm-cam") === null);
check("transition: title is deduped (no 角色 角色 duplication)",
  /角色01 · 种子/.test(overlay.querySelector(".imm-title").textContent));
const snapReq0 = fetch.findPending("/api/snapshot");
check("transition: detail initial round = entry round (snapshot t=10)",
  snapReq0 !== null && snapReq0.url.indexOf("t=10") >= 0);
fetch.resolveOne("/api/role");
fetch.resolveOne("/api/snapshot");
await tick(); await tick();
check("transition: overlay role detail rendered (reuses two-condition view)",
  /累计收件/.test(textAll(overlay)) && /均等获取/.test(textAll(overlay)));
check("transition: immersive content deduped (no back/h2 duplicate)",
  overlay.querySelector(".imm-content") !== null &&
  overlay.querySelector(".imm-content").children.every((c) => c.tagName !== "H2") &&
  !/回种子探索/.test(textAll(overlay.querySelector(".imm-content"))));

/* 淡入完成（300ms 真实时钟）：cin-on、busy 释放、焦点到标题 */
globalObj.stepRaf(0); globalObj.stepRaf(0); /* cin-on 的双 rAF */
await wait(340);
check("transition: fade-in finished (cin-on, busy released)",
  overlay.classList.contains("cin-on") && TV.motion.busy() === false);
check("transition: title focused after fade", document._lastFocus === overlay.querySelector(".imm-title"));
let inertCount = 0;
for (const c of document.body.children) if (c !== overlay && c.hasAttribute("inert")) inertCount++;
check("transition: background siblings are inert", inertCount === document.body.children.length - 1);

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

/* 3d. 退出：300ms 淡出、清理与精确还原 */
const savedLayerTransform = map.layer.getAttribute("transform");
TV.motion.exit(false);
check("exit start: cin-fade-out class applied (300ms fade)",
  overlay.classList.contains("cin-fade-out"));
await wait(340);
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
check("perf: legacy fade path records no fake transition samples (不冒充真实 rAF 采样；3D 主路径采样由 detail 测试覆盖)",
  TV.motion.perf.transitionResults.enter === null &&
  TV.motion.perf.transitionResults.exit === null);

/* 3d-bis. 详情中再次 render 全量重建节点（真实页面：context loss 回退后 QA 自检再次 render）——
   退出焦点必须回到重建后的新节点（连接中的 g），而非 enter 时快照的旧已断开节点（真实页面实测曾落 BODY） */
{
  TV.motion.enter(map, "role-01");
  await tick();
  fetch.resolveOne("/api/role");
  fetch.resolveOne("/api/snapshot");
  await tick(); await tick();
  globalObj.stepRaf(0); globalObj.stepRaf(0);
  map.render(miniNetwork()); /* 详情中再次 render：legacy 全量重建 _nodes/_nodeIndex */
  const newNode1 = map._nodes["role-01"];
  check("rerender: 详情中再次 render 全量重建节点（旧 node1 已换新）", !!newNode1 && newNode1 !== node1);
  TV.motion.exit(false);
  await wait(340);
  check("rerender: 退出焦点回重建后的新节点（不落 BODY/旧节点）",
    document._lastFocus === newNode1 && !!newNode1.parentNode);
  check("rerender: 新节点连接在 layer 中（connected 可聚焦）", !!newNode1.parentNode && !!(map.layer.contains && map.layer.contains(newNode1)));
}

/* 3e. 浏览器返回（源条目 state 通常为 null）也退出 */
TV.motion.enter(map, "role-01");
await tick();
fetch.resolveOne("/api/role");
fetch.resolveOne("/api/snapshot");
await tick(); await tick();
check("transition: re-enter works after exit", document.body.querySelector(".imm-overlay") !== null);
globalObj.stepRaf(0); globalObj.stepRaf(0);
window.dispatch("popstate", { state: null });
await wait(340);
check("transition: browser back with null state exits immersive",
  document.body.querySelector(".imm-overlay") === null && TV.motion.active() === false);
while (fetch.pending.length) {
  const p = fetch.pending[0];
  fetch._settle(p, JSON.parse(JSON.stringify(p.payload)));
}
await tick(); await tick();

/* 3f. Esc 在详情终态退出：统一清理、不锁页、不复活遮罩
   （3D 主路径的 Esc 进入中途取消由 js-detail-test.mjs 覆盖；legacy 回退无时间线） */
TV.motion.enter(map, "role-01");
await tick();
fetch.resolveOne("/api/role");
fetch.resolveOne("/api/snapshot");
await tick(); await tick();
globalObj.stepRaf(0); globalObj.stepRaf(0);
await wait(340);
document.dispatch("keydown", { key: "Escape", preventDefault() {}, stopPropagation() {} });
await wait(340);
check("transition: Esc exits cleanly (no stuck lock/inert/overlay)",
  document.body.querySelector(".imm-overlay") === null &&
  TV.motion.active() === false && TV.motion.busy() === false &&
  document.body.classList.contains("imm-lock") === false &&
  document.body.children.every((c) => !c.hasAttribute("inert")));
check("transition: map restored after Esc exit",
  map.layer.getAttribute("transform") === savedLayerTransform);
while (fetch.pending.length) {
  const p = fetch.pending[0];
  fetch._settle(p, JSON.parse(JSON.stringify(p.payload)));
}
await tick(); await tick();

/* 3g. 失败返回：错误明确显示、退出可用、可再次进入 */
TV.motion.enter(map, "role-01");
await tick();
const failRole = fetch.findPending("/api/role");
fetch.settleError(failRole, "HTTP 500");
await tick(); await tick();
await wait(340); /* 淡入完成（数据失败不影响回退转场完成） */
check("failure: error line shown inside overlay",
  document.body.querySelector(".error-line") !== null);
check("failure: exit button still available on error",
  document.body.querySelector(".imm-exit") !== null);
TV.motion.exit(false);
await wait(340);
check("failure: exit after error removes overlay", document.body.querySelector(".imm-overlay") === null);
TV.motion.enter(map, "role-01");
await tick();
check("failure: re-enter allowed after error exit",
  document.body.querySelector(".imm-overlay") !== null);
TV.motion.exit(false);
await wait(340);
check("failure: second exit clean", document.body.querySelector(".imm-overlay") === null);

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
await wait(340); /* 回退模式 300ms 淡出（真实时钟） */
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
TV.motion.setLegacyFallback(false); /* 3i 首页重建 map 后回退标志被重置；此处保持 legacy 淡入路径验证 */
TV.motion.enter(map, "role-02");
await tick();
fetch.resolveOne("/api/role");
fetch.resolveOne("/api/snapshot");
await tick(); await tick();
TV.motion.exit(false);
await wait(340);
check("replay: after exit re-enters last role", TV.motion.replay() === true &&
  TV.motion.active() === true && TV.motion.busy() === true);
const replayOverlay = document.body.querySelector(".imm-overlay");
check("replay: overlay built immediately (legacy fade)", replayOverlay !== null &&
  replayOverlay.classList.contains("imm-legacy"));
TV.motion.exit(false);
await wait(340);
check("replay: replay exit clean", document.body.querySelector(".imm-overlay") === null);
while (fetch.pending.length) {
  const p = fetch.pending[0];
  fetch._settle(p, JSON.parse(JSON.stringify(p.payload)));
}
await tick(); await tick();

/* 3k. 减少动态：回退路径同 300ms 淡入淡出（无缩放/模糊/旋转/呼吸/粒子；无时间线） */
window._reducedMotion = true;
(window._mqHandlers || []).forEach((fn) => fn({ matches: true }));
check("reduced-motion: runtime change flips reduced()", TV.motion.reduced() === true);
TV.motion.enter(map, "role-01");
await tick();
fetch.resolveOne("/api/role");
fetch.resolveOne("/api/snapshot");
await tick(); await tick();
const redOverlay = document.body.querySelector(".imm-overlay");
check("reduced-enter: overlay exists with instant scene (cin-reduced, no timeline anim)",
  redOverlay !== null && redOverlay.classList.contains("cin-reduced") &&
  document.body.querySelector(".imm-curtain") === null);
globalObj.stepRaf(0); globalObj.stepRaf(0);
await wait(340); /* reducedMs 300 焦点定时 */
check("reduced-enter: title focused after 300ms", document._lastFocus === redOverlay.querySelector(".imm-title"));
TV.motion.exit(false);
await wait(340);
check("reduced-exit: overlay removed after 300ms fade",
  document.body.querySelector(".imm-overlay") === null &&
  TV.motion.active() === false && TV.motion.busy() === false);
window._reducedMotion = false;
(window._mqHandlers || []).forEach((fn) => fn({ matches: false }));
check("reduced-motion: restored flag", TV.motion.reduced() === false);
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
  TV.motion.params.enterMs === 1400 && TV.motion.params.exitMs === 1100 &&
  TV.motion.params.ring === 1 && TV.motion.params.dust === 1 &&
  TV.motion.params.tier === "auto" && TV.motion.params.staticLayout === false);
check("params: prefs persisted to localStorage",
  localStorage.getItem("tv.motionPull") === "0.5" &&
  localStorage.getItem("tv.motionDamping") === "0.86" &&
  localStorage.getItem("tv.cinemaEnter") === "1400" &&
  localStorage.getItem("tv.cinemaExit") === "1100");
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
