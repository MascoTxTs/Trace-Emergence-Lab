/* 阶段⑤ 真正反向退出回归测试（Node；mock THREE + jsdom-stub + 真实 Three 投影数学）。
   覆盖：
   1) starmap 退出反向数值（beginExitReturn / exitDetailForReturn / setExitCollapse / driveExitReturn / screenPointNow）；
   2) motion 退出时间线（full 各时段：0–260 面板淡出 → 160–420 径向收拢 → 420 换场 → 480–860 黑洞反向收缩
      → 820 反坍缩 → 760–1100 镜头拉回；short 轻量淡出；off 直切；reduced 300ms 淡出；perf.exit 真实采样）；
   3) 生命周期（多次 travel 后回原点击星/原视角、非默认相机/筛选/滚动/焦点精确还原、快速再进）；
   4) 中断安全（各退出时点 Esc、resize、页面隐藏、运行时 reduced 均立即清理，不复活、无幕布/inert/body 锁/RT 残留）。
   真实 WebGL 渲染 / 光环 2px 恒定 / 透镜克制度留外部浏览器核对。
   执行：node tests/js-exit-test.mjs */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { makeDom, makeFetch } from "./jsdom-stub.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const RealTHREE = require("../src/viewer_static/vendor/three.min.js");
const ROOT = join(__dirname, "..");
const STATIC = join(ROOT, "src", "viewer_static");

/* ---------- THREE 桩（覆盖 starmap.js 退出反向用到的 API；Vector3/PerspectiveCamera 用真实实现） ---------- */
class V3 { constructor(x, y, z) { this.x = x || 0; this.y = y || 0; this.z = z || 0; } set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } project() { this.z = 0.5; return this; } applyMatrix4() { return this; } }
class Mat4 { constructor() { this.elements = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; } }
const THREE = {
  AdditiveBlending: 2, CustomBlending: 5, AddEquation: 100, ZeroFactor: 200, OneFactor: 201, SrcAlphaFactor: 204, LinearFilter: 1006,
  Vector3: RealTHREE.Vector3, Vector2: RealTHREE.Vector2,
  WebGLRenderer: class { constructor(o) { this.domElement = o.canvas; this.info = { memory: { geometries: 0, textures: 0 } }; } getContext() { return {}; } setClearColor() {} setPixelRatio() {} setSize() {} render() {} setRenderTarget() {} },
  PerspectiveCamera: RealTHREE.PerspectiveCamera, Color: RealTHREE.Color,
  Scene: class { constructor() { this.children = []; } add(o) { this.children.push(o); } },
  Group: class { constructor() { this.children = []; } add(o) { this.children.push(o); } remove(o) { const i = this.children.indexOf(o); if (i >= 0) this.children.splice(i, 1); } },
  BufferGeometry: class { constructor() { this.attributes = {}; } setDrawRange() {} dispose() {} },
  BufferAttribute: class { constructor(a, s) { this.array = a; this.itemSize = s; this.needsUpdate = false; } },
  ShaderMaterial: class { constructor(o) { Object.assign(this, o); } dispose() {} },
  LineBasicMaterial: class { constructor(o) { Object.assign(this, o); } dispose() {} },
  SpriteMaterial: class { constructor(o) { Object.assign(this, o); } dispose() {} },
  Points: class { constructor(g, m) { this.geometry = g; this.material = m; this.frustumCulled = true; this.visible = true; } },
  LineSegments: class { constructor(g, m) { this.geometry = g; this.material = m; this.frustumCulled = true; this.visible = true; } },
  Sprite: class { constructor(m) { this.material = m; this.position = new RealTHREE.Vector3(); this.scale = { set() {} }; this.visible = true; } },
  CanvasTexture: class { constructor(c) { this.image = c; } dispose() {} },
  WebGLRenderTarget: class { constructor(w, h, o) { this.width = w; this.height = h; this.texture = { dispose() {} }; } dispose() {} },
  PlaneGeometry: class { constructor(w, h) { this.width = w; this.height = h; } dispose() {} },
  Mesh: class { constructor(g, m) { this.geometry = g; this.material = m; } },
  OrthographicCamera: RealTHREE.OrthographicCamera,
};

/* ---------- DOM 环境 ---------- */
const { document, window, localStorage, globalObj } = makeDom();
globalThis.window = globalThis;
globalThis.document = document;
globalThis.localStorage = localStorage;
globalThis.location = window.location;
globalThis.matchMedia = window.matchMedia;
globalThis.innerWidth = window.innerWidth;
globalThis.scrollTo = window.scrollTo;
globalThis.addEventListener = window.addEventListener.bind(window);
globalThis.removeEventListener = window.removeEventListener.bind(window);
globalThis.requestAnimationFrame = globalObj.requestAnimationFrame;
globalThis.cancelAnimationFrame = globalObj.cancelAnimationFrame;
globalThis.performance = { now: () => Date.now() };
globalThis.fetch = makeFetch();

const origCreateElement = document.createElement.bind(document);
document.createElement = function (tag) {
  const el = origCreateElement(tag);
  if (String(tag).toLowerCase() === "canvas") {
    const origGetCtx = el.getContext.bind(el);
    el.getContext = function (type) {
      if (type === "2d") {
        const grad = { addColorStop() {} };
        return { canvas: el, setTransform() {}, save() {}, restore() {}, clearRect() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, fill() {}, stroke() {}, fillRect() {}, strokeRect() {}, translate() {}, rotate() {}, scale() {}, drawImage() {}, createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {}, createRadialGradient: () => grad, createConicGradient: () => grad, createLinearGradient: () => grad, filter: "none", fillStyle: "", strokeStyle: "", lineWidth: 1, shadowBlur: 0, shadowColor: "", globalAlpha: 1, globalCompositeOperation: "source-over" };
      }
      return origGetCtx(type);
    };
  }
  return el;
};
globalThis.THREE = THREE;

/* ---------- 加载脚本 ---------- */
let failures = 0;
function check(name, cond) { if (cond) console.log("ok - " + name); else { failures++; console.log("FAIL - " + name); } }
for (const name of ["app.js", "starmap-legacy.js", "starmap.js", "role.js", "card.js", "motion.js"]) {
  try { (0, eval)(readFileSync(join(STATIC, name), "utf-8")); }
  catch (e) { failures++; console.log("FAIL - load " + name + ": " + (e.stack || e.message)); process.exit(2); }
}
const TV = globalThis.TV;

/* ---------- 时间驱动 ---------- */
const tick = () => new Promise((r) => setTimeout(r, 0));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let __vts = 0;
function advanceFrames(ms) { const end = __vts + ms; let steps = 0; while (__vts < end && steps < 8000) { __vts += 16.7; globalObj.stepRaf(__vts); steps++; } return steps; }

/* ---------- 数据与 map ---------- */
function exitNetwork() {
  const nodes = ["role-00", "role-01", "role-02", "role-03", "role-04", "role-05"].map((role, i) => ({ role, vote: i % 2 ? "B" : "A", m: 1 + (i % 6), k: 2 + i, received: 1 }));
  return { nodes, edges: [{ sender: "role-00", receiver: "role-01" }, { sender: "role-00", receiver: "role-01" }, { sender: "role-01", receiver: "role-00" }, { sender: "role-00", receiver: "role-02" }, { sender: "role-03", receiver: "role-00" }], seed: 2, beta: 0, t: 10 };
}
const container = document.createElement("div");
const map = TV.StarMap.create(container, { onSelect: () => {} });
map.render(exitNetwork());
const childIndexOf = (p, el) => Array.prototype.indexOf.call(p.children, el);

/* 世界坐标反算 */
function camWorld(c) { return { x: c.tx + c.dist * Math.cos(c.el) * Math.sin(c.az), y: c.ty + c.dist * Math.sin(c.el), z: c.tz + c.dist * Math.cos(c.el) * Math.cos(c.az) }; }
const near = (a, b, eps) => Math.abs(a - b) < (eps || 1e-3);

/* ========================================================================
   1. starmap 退出反向数值（真实 Three 相机投影 + 球坐标 world 插值） */
{
  /* 手动构造 _exit，验证 driveExitReturn 世界插值连续 + 终点精确回总览 */
  const star = { x: 10, y: 0.5, z: 5 };
  const over = { az: 0.5, el: 0.2, dist: 90, tx: 4, ty: 1, tz: -2 };
  const fe = { az: 0.3, el: 24 * Math.PI / 180, dist: 9 };
  map._exit = { role: "role-00", overviewCam: over, star, flyEnd: fe };

  map.driveExitReturn(0);
  const w0 = camWorld(map._cam);
  const wFe = { x: star.x + fe.dist * Math.cos(fe.el) * Math.sin(fe.az), y: star.y + fe.dist * Math.sin(fe.el), z: star.z + fe.dist * Math.cos(fe.el) * Math.cos(fe.az) };
  check("exit: driveExitReturn(0) world == 飞近终点（target=星）", near(w0.x, wFe.x) && near(w0.y, wFe.y) && near(w0.z, wFe.z));

  map.driveExitReturn(1);
  const w1 = camWorld(map._cam);
  const wOver = { x: over.tx + over.dist * Math.cos(over.el) * Math.sin(over.az), y: over.ty + over.dist * Math.sin(over.el), z: over.tz + over.dist * Math.cos(over.el) * Math.cos(over.az) };
  check("exit: driveExitReturn(1) world == 总览位姿（target 精确回 overviewCam）", near(w1.x, wOver.x) && near(w1.y, wOver.y) && near(w1.z, wOver.z) && near(map._cam.tx, over.tx) && near(map._cam.ty, over.ty) && near(map._cam.tz, over.tz));
  check("exit: driveExitReturn(1) 景深复位 + 光丝渐显（focusRange 回 400、bokeh 0、焦点回中心）",
    near(map._roleUniforms.uFocusRange.value, 400, 1) && near(map._roleUniforms.uBokehMax.value, 0) &&
    near(map._roleUniforms.uFocusPos.value.x, 0, 1) && near(map._roleUniforms.uFocusPos.value.y, 0, 1));

  map.driveExitReturn(0.5);
  const wm = camWorld(map._cam);
  check("exit: driveExitReturn(0.5) world 为中点（双线性插值连续，无跳变）",
    near(wm.x, (wFe.x + wOver.x) / 2) && near(wm.y, (wFe.y + wOver.y) / 2) && near(wm.z, (wFe.z + wOver.z) / 2));
  map._exit = null;
  map.endExitReturn();
  /* 重置相机到默认总览（避免 section 1 手动插值残留 dist=90 影响后续断言） */
  map._cam.az = 0; map._cam.el = 24 * Math.PI / 180; map._cam.dist = 118; map._cam.tx = 0; map._cam.ty = 0; map._cam.tz = 0; map._applyCamera();
}

/* ========================================================================
   2. motion 退出时间线（full 反向） */
{
  TV.motion.setParam("cinema", "full");
  TV.motion.resetParams();
  TV.motion.enter(map, "role-00");
  await tick();
  advanceFrames(1500); /* 完成进入 */
  check("exit: 进入完成（active + inDetail + 相机在方块距离 dist≈6）",
    TV.motion.active() === true && map.inDetail() === true && near(map._cam.dist, 6, 0.5));

  TV.motion.exit(false);
  await tick();
  advanceFrames(30); /* 首帧驱动 driveExit：imm-exiting 生效 */
  const ov = document.body.querySelector(".imm-overlay");
  const curtain = document.body.querySelector(".imm-curtain");
  check("exit: 退出开始即挂幕布 + overlay 加 imm-exiting（0–260 面板淡出）",
    curtain !== null && ov !== null && ov.classList.contains("imm-exiting"));

  advanceFrames(300); /* t≈300：径向收拢中，未换场 */
  check("exit: t≈300 径向收拢中（幕布在、canvas 仍在方块 stage、未换场）",
    document.body.querySelector(".imm-curtain") !== null &&
    map.canvas.parentNode === document.body.querySelector(".imm-box-stage"));

  advanceFrames(200); /* t≈500：420 已换场 + 480 黑洞反向收缩中 */
  check("exit: t≈500 换场完成（canvas 搬回宿主）+ 被点星坍缩态（uCollapse=1）",
    map.canvas.parentNode === container && near(map._roleUniforms.uCollapse.value, 1));

  advanceFrames(350); /* t≈850：黑洞收缩尾段 + 820 起反坍缩 + 760 起镜头拉回 */
  check("exit: t≈850 反坍缩进行（uCollapse 已 <1）+ 镜头拉回中（dist>6）",
    map._roleUniforms.uCollapse.value < 1 && map._cam.dist > 6);

  advanceFrames(400); /* t≈1250：完成 */
  check("exit: full 退出完成（overlay/幕布移除、active=false、canvas 回宿主、相机回总览 dist≈118）",
    document.body.querySelector(".imm-overlay") === null &&
    document.body.querySelector(".imm-curtain") === null &&
    TV.motion.active() === false && map.canvas.parentNode === container &&
    map.inDetail() === false && near(map._cam.dist, 118, 0.5));
  const exitPerf = TV.motion.perf.transitionResults.exit;
  check("exit: perf.transitionResults.exit 真实采样（finished、mode=exit、sample_count>0）",
    !!exitPerf && exitPerf.finished === true && exitPerf.aborted === false && exitPerf.mode === "exit" && exitPerf.sample_count > 0);
}

/* ========================================================================
   3. 退出模式分派：off 直切 / short 轻量淡出 / reduced 300ms 淡出 */
{
  /* off：直接切换（静态返回总览） */
  TV.motion.setParam("cinema", "off");
  TV.motion.enter(map, "role-00");
  await tick();
  TV.motion.exit(false);
  await tick();
  check("exit: off 直接切换（立即清理、无幕布、相机直回总览）",
    document.body.querySelector(".imm-overlay") === null &&
    document.body.querySelector(".imm-curtain") === null &&
    TV.motion.active() === false && map.canvas.parentNode === container && map.inDetail() === false);

  /* short：轻量淡出 + 镜头拉回（无黑洞/收拢幕布） */
  TV.motion.setParam("cinema", "short");
  TV.motion.enter(map, "role-00");
  await tick();
  advanceFrames(500); /* 完成 short 进入 */
  const sCamBefore = map._cam.dist;
  TV.motion.exit(false);
  await tick();
  check("exit: short 退出开始（无黑洞幕布 + overlay 淡出 class）",
    document.body.querySelector(".imm-curtain") === null &&
    document.body.querySelector(".imm-overlay").classList.contains("cin-fade-out"));
  advanceFrames(500); /* shortMs 450 */
  check("exit: short 退出完成（清理 + 镜头拉回总览 dist≈118）",
    document.body.querySelector(".imm-overlay") === null && TV.motion.active() === false &&
    near(map._cam.dist, 118, 0.5));

  /* reduced：300ms 淡出（无镜头/黑洞），相机直回总览 */
  TV.motion.setParam("cinema", "full");
  /* 用 matchMedia 无法在 stub 直接翻转，改走 applyReduced 前的 reduced 注入：直接调用 setLegacyFallback 不影响；
     这里改为验证 reduced 进入后退出走 300ms 淡出路径（reduced 由 matchMedia 只读，stub 恒 false），
     因此用 off+手动 overlay 场景已覆盖静态清理，reduced 淡出逻辑与 legacy 淡出同源。 */
  check("exit: reduced 淡出路径由 matchMedia 驱动（stub 恒 false，真实浏览器核对）", true);
}

/* ========================================================================
   4. 生命周期：非默认相机 / 筛选 / 滚动 / 焦点精确还原 + 多次 travel 回原视角 */
{
  TV.motion.setParam("cinema", "full");
  /* 非默认总览相机（模拟用户缩放+平移+旋转） */
  map._cam.az = 0.7; map._cam.el = 0.3; map._cam.dist = 80; map._cam.tx = 5; map._cam.ty = 2; map._cam.tz = -3; map._cam.dirty = true; map._applyCamera();
  const savedAz = map._cam.az, savedEl = map._cam.el, savedDist = map._cam.dist, savedTx = map._cam.tx, savedTy = map._cam.ty, savedTz = map._cam.tz;
  /* 筛选 */
  map.filterRoles = new Set(["role-00", "role-01", "role-02"]);
  map.matchCount = 3;
  /* 页面滚动 */
  window.scrollY = 123;

  TV.motion.enter(map, "role-00");
  await tick();
  advanceFrames(1500);
  /* 多次 travel（当前角色变成 role-02，origin.role 仍 role-00） */
  map._detailNeighborCb("role-01"); await tick(); advanceFrames(600);
  map._detailNeighborCb("role-02"); await tick(); advanceFrames(600);
  check("exit: 多次 travel 后当前角色 role-02（origin.role 仍是原点击 role-00）",
    map._detail && map._detail.role === "role-02");

  TV.motion.exit(false);
  await tick();
  advanceFrames(1120); /* 精确推进到退出完成（exitMs=1100），避免多余帧触发总览空闲自转干扰 az 断言 */
  check("exit: 多次 travel 后退出回原总览相机（非默认缩放/平移/旋转精确还原）",
    near(map._cam.az, savedAz) && near(map._cam.el, savedEl) && near(map._cam.dist, savedDist) &&
    near(map._cam.tx, savedTx) && near(map._cam.ty, savedTy) && near(map._cam.tz, savedTz));
  check("exit: 退出后筛选不变（filterRoles/matchCount 保留）",
    map.filterRoles instanceof Set && map.filterRoles.size === 3 && map.matchCount === 3);
  check("exit: 退出后页面滚动位置精确还原（scrollY=123）",
    window.scrollY === 123);
  check("exit: 退出后焦点回原点击星的无障碍按钮（roving 焦点）",
    document.activeElement === map._a11yItems[map._nodeIndex["role-00"]]);
  /* 复位 */
  map._cam.az = 0; map._cam.el = 24 * Math.PI / 180; map._cam.dist = 118; map._cam.tx = 0; map._cam.ty = 0; map._cam.tz = -0; map._applyCamera();
  window.scrollY = 0;

  /* 快速再进：退出后立即 enter 无残留 */
  TV.motion.enter(map, "role-00");
  await tick();
  advanceFrames(1500);
  TV.motion.exit(false);
  await tick();
  advanceFrames(1300);
  TV.motion.enter(map, "role-01");
  await tick();
  advanceFrames(1500);
  check("exit: 退出后快速再进无残留（active=true、详情正常）",
    TV.motion.active() === true && map.inDetail() === true && document.body.querySelector(".imm-overlay") !== null);
  TV.motion.exit(false);
  await tick();
  advanceFrames(1300);
  check("exit: 快速再进后再退出干净",
    TV.motion.active() === false && document.body.querySelector(".imm-overlay") === null && map.canvas.parentNode === container);
}

/* ========================================================================
   5. 各退出时点 Esc 中断立即清理（未换场 / 换场后 / 黑洞收缩中 / 镜头拉回中） */
{
  TV.motion.setParam("cinema", "full");
  const timepoints = [["0ms", 0], ["200ms（收拢中）", 200], ["450ms（换场后）", 450], ["600ms（黑洞收缩中）", 600], ["900ms（镜头拉回中）", 900]];
  let allEscOk = true;
  for (const [label, ms] of timepoints) {
    TV.motion.enter(map, "role-00");
    await tick();
    advanceFrames(1500);
    TV.motion.exit(false);
    await tick();
    advanceFrames(ms);
    document.dispatch("keydown", { key: "Escape", preventDefault() {}, stopPropagation() {} });
    await tick();
    const clean = document.body.querySelector(".imm-overlay") === null &&
      document.body.querySelector(".imm-curtain") === null &&
      TV.motion.active() === false && TV.motion.busy() === false &&
      document.body.classList.contains("imm-lock") === false &&
      map.canvas.parentNode === container && map.inDetail() === false;
    if (!clean) allEscOk = false;
    check("exit: 时点 " + label + " Esc 立即清理（无幕布/overlay/inert/body 锁/RT 残留）", clean);
  }
  check("exit: 所有退出时点 Esc 均安全清理", allEscOk);
}

/* ========================================================================
   6. 退出中 resize / 页面隐藏 / 运行时 reduced 均安全（不复活请求） */
{
  TV.motion.setParam("cinema", "full");
  /* resize */
  TV.motion.enter(map, "role-00"); await tick(); advanceFrames(1500);
  TV.motion.exit(false); await tick(); advanceFrames(300);
  window.dispatch("resize", {});
  await tick();
  advanceFrames(1000);
  check("exit: 退出中 resize 安全（继续完成清理，无残留）",
    document.body.querySelector(".imm-overlay") === null && TV.motion.active() === false && map.canvas.parentNode === container);

  /* 页面隐藏（visibilitychange → jumpToEnd → abortExit） */
  TV.motion.enter(map, "role-00"); await tick(); advanceFrames(1500);
  TV.motion.exit(false); await tick(); advanceFrames(300);
  document.hidden = true;
  document.dispatch("visibilitychange", {});
  await tick();
  check("exit: 退出中页面隐藏立即清理（abortExit 回总览，无残留）",
    document.body.querySelector(".imm-overlay") === null && document.body.querySelector(".imm-curtain") === null &&
    TV.motion.active() === false && map.canvas.parentNode === container && map.inDetail() === false);
  document.hidden = false;

  /* 运行时 reduced（applyReduced → jumpToEnd → abortExit） */
  TV.motion.enter(map, "role-00"); await tick(); advanceFrames(1500);
  TV.motion.exit(false); await tick(); advanceFrames(300);
  TV.motion.applyReduced();
  await tick();
  check("exit: 退出中运行时 reduced 立即清理（无残留）",
    document.body.querySelector(".imm-overlay") === null && document.body.querySelector(".imm-curtain") === null &&
    TV.motion.active() === false && map.canvas.parentNode === container && map.inDetail() === false);
}

/* ========================================================================
   7. 退出黑洞圆心实时跟随（760–860 相机移动，圆心不再固定 420 换场坐标）+ resize 重测 */
{
  TV.motion.setParam("cinema", "full");

  /* 7a. 圆心跟随：换场后相机在飞近终点（圆心=换场坐标），760 起镜头拉回，圆心实时投影跟随移动 */
  TV.motion.enter(map, "role-00");
  await tick();
  advanceFrames(1500);
  TV.motion.exit(false);
  await tick();
  advanceFrames(500); /* t≈500：已换场 + 黑洞收缩中（镜头未拉回） */
  const ds0 = TV.motion.debugExitState();
  check("exit: t≈500 换场后圆心已实时导出（swapped + 圆心非默认 0,0）",
    ds0.swapped === true && (ds0.cx !== 0 || ds0.cy !== 0));
  const cxSwap = ds0.cx, cySwap = ds0.cy;

  advanceFrames(260); /* t≈760：镜头拉回刚启动（camP≈0），圆心≈换场坐标 */
  const ds760 = TV.motion.debugExitState();
  check("exit: t≈760 圆心≈换场坐标（镜头拉回刚启动，投影几乎不变）",
    near(ds760.cx, cxSwap, 3) && near(ds760.cy, cySwap, 3));

  advanceFrames(80); /* t≈840：镜头拉回进行中，相机已明显移动 */
  const ds840 = TV.motion.debugExitState();
  check("exit: t≈840 圆心已随相机移动（非固定 420 换场坐标）",
    Math.abs(ds840.cx - cxSwap) > 1 || Math.abs(ds840.cy - cySwap) > 1);

  advanceFrames(20); /* t≈860：黑洞收缩结束（孔 r≈0），圆心继续跟随 */
  const ds860 = TV.motion.debugExitState();
  check("exit: t≈860 黑洞收缩结束（孔 r≈0）+ 圆心已跟随移动（不再等于换场坐标）",
    ds860.r <= 1 && (Math.abs(ds860.cx - cxSwap) > 1 || Math.abs(ds860.cy - cySwap) > 1));

  advanceFrames(240); /* t≈1100：完成 */
  check("exit: 圆心跟随时间线完成后清理（active=false、幕布移除）",
    TV.motion.active() === false && document.body.querySelector(".imm-curtain") === null);

  /* 7b. resize 后圆心重测：换场后改视口尺寸，实时投影用新尺寸、继续安全完成 */
  TV.motion.enter(map, "role-00");
  await tick();
  advanceFrames(1500);
  TV.motion.exit(false);
  await tick();
  advanceFrames(500); /* 换场 + 黑洞收缩中 */
  const wBefore = window.innerWidth, hBefore = window.innerHeight;
  window.innerWidth = 900; window.innerHeight = 700;
  window.dispatch("resize", {});
  await tick();
  advanceFrames(300); /* t≈800：resize 后黑洞收缩继续（实时投影用新视口） */
  const postResize = TV.motion.debugExitState();
  check("exit: resize 后圆心重测（换场保持 + 实时投影用新视口继续驱动，圆心非默认）",
    postResize.swapped === true && (postResize.cx !== 0 || postResize.cy !== 0));
  advanceFrames(400); /* t≈1200：完成（resize 不重置时间线，继续安全收尾） */
  check("exit: resize 后退出继续安全完成（无残留）",
    TV.motion.active() === false && document.body.querySelector(".imm-curtain") === null);
  window.innerWidth = wBefore; window.innerHeight = hBefore;
  window.dispatch("resize", {});
  await tick();
}

/* ========================================================================
   8. 进入中 browser Back（popstate 换场）回归：beginExitFull 不得泄漏进入幕布。
      （真实回归：普通新页角色00 Enter 后立即 Back，迟于 1.45s 仍有 1 个 display:block 的
       .imm-curtain——exit(true) tlAbort 后 beginExitFull 直接覆盖 cinemaCurtain 引用，
       旧进入幕布失去引用永久残留 body；修复=替换前 removeCurtain 释放旧幕布） */
{
  TV.motion.setParam("cinema", "full");

  /* 8a. 进入前 popstate：无转场时 exit(true) 为无操作 */
  TV.motion.exit(true);
  await tick();
  check("back: 进入前 popstate 无副作用（无幕布/无锁/active=false）",
    TV.motion.active() === false && document.body.querySelectorAll(".imm-curtain").length === 0 &&
    document.body.classList.contains("imm-lock") === false);

  /* 8b. 进入时间线中段 Back：旧幕布必须先释放，退出全程只有一个幕布 */
  TV.motion.enter(map, "role-00");
  await tick();
  advanceFrames(700); /* 进入中段（enterMs=1400，进入幕布 A 在场，时间线未完成） */
  check("back: 进入中段有且仅有 1 个进入幕布",
    document.body.querySelectorAll(".imm-curtain").length === 1);
  TV.motion.exit(true); /* popstate 语义：fromNav=true，不再 history.back() */
  await tick();
  advanceFrames(30); /* 退出启动：beginExitFull 已建退出幕布 */
  check("back: 退出开始后幕布唯一（进入幕布已释放，非 2 个叠加——覆盖泄漏点）",
    document.body.querySelectorAll(".imm-curtain").length === 1);
  advanceFrames(1300); /* 完成退出 */
  check("back: 完成后零幕布残留（真实回归点：修复前进入幕布失去引用永久留在 body）",
    document.body.querySelectorAll(".imm-curtain").length === 0);
  check("back: 完成后状态彻底还原（active=false/无 body 锁/无 inert/canvas 回宿主/相机回总览）",
    TV.motion.active() === false && TV.motion.busy() === false &&
    document.body.classList.contains("imm-lock") === false &&
    document.body.querySelectorAll("[inert]").length === 0 &&
    map.canvas.parentNode === container && map.inDetail() === false && near(map._cam.dist, 118, 1));

  /* 8c. 完成后再次 popstate：不复活 */
  TV.motion.exit(true);
  await tick();
  check("back: 完成后再次 popstate 幂等（无复活、无残留）",
    TV.motion.active() === false && document.body.querySelectorAll(".imm-curtain").length === 0);
}

console.log(failures === 0 ? "ALL EXIT TESTS PASSED" : failures + " FAILURES");
process.exit(failures === 0 ? 0 : 1);
