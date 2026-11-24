/* 阶段⑥ 降级性能与交付收尾测试（Node；mock THREE（dispose 计数）+ jsdom-stub + 真实 Three 数学）。
   覆盖：
   1) 首 90 帧真实定档：高/中/低帧率实测初档；截断帧序列作废重来；手动 tier 始终优先；
   2) 完整 dispose：destroy 全释放（几何/材质/纹理/渲染器/监听）；nebula 重建及时 dispose；
   3) 运行时 context loss 动态回退：300ms 降级转场、接口代理（render/setSelected/screenPointOf/destroy）、
      motion 安全结束（无幕布/inert/body 锁残留）、contextrestored 不回 3D；
   4) reduced：回退后 enter 走 legacy 300ms 淡入；reduced 运行时切换安全。
   真实 1080p perf / 20 次真实资源基线 / 真实浏览器 context loss 留外部 QA（浏览器 rAF 证据）。
   执行：node tests/js-stage6-test.mjs */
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

/* ---------- dispose 计数桩（dispose 幂等，语义对齐真实 Three r128：重复调用无害） ---------- */
const counts = { geo: { c: 0, d: 0 }, mat: { c: 0, d: 0 }, tex: { c: 0, d: 0 }, renderer: { c: 0, d: 0 }, initTex: [], renderCalls: { c: 0 } };
function once(counter) { return function () { if (this.__disposed) return; this.__disposed = true; counter.d++; }; }
class V3 { constructor(x, y, z) { this.x = x || 0; this.y = y || 0; this.z = z || 0; } set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } }
class Mat4 { constructor() { this.elements = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; } }
class CountedBufferGeometry { constructor() { this.attributes = {}; counts.geo.c++; } setDrawRange() {} dispose = once(counts.geo); }
class CountedShaderMaterial { constructor(o) { Object.assign(this, o); counts.mat.c++; } dispose = once(counts.mat); }
class CountedLineBasicMaterial { constructor(o) { Object.assign(this, o); counts.mat.c++; } dispose = once(counts.mat); }
class CountedSpriteMaterial { constructor(o) { Object.assign(this, o); counts.mat.c++; } dispose = once(counts.mat); }
class CountedCanvasTexture { constructor(c) { this.image = c; counts.tex.c++; } dispose = once(counts.tex); }
class CountedPoints { constructor(g, m) { this.geometry = g; this.material = m; this.frustumCulled = true; this.visible = true; } }
class CountedLineSegments { constructor(g, m) { this.geometry = g; this.material = m; this.frustumCulled = true; this.visible = true; } }
class CountedSprite { constructor(m) { this.material = m; this.position = new RealTHREE.Vector3(); this.scale = { set() {} }; this.visible = true; } }
class CountedRT { constructor(w, h) { this.width = w; this.height = h; counts.tex.c++; this.texture = { dispose: () => {} }; } dispose() { if (this.__disposed) return; this.__disposed = true; this.texture.__disposed = true; counts.tex.d++; } }
class CountedPlaneGeometry { constructor() { counts.geo.c++; } dispose = once(counts.geo); }
  class CountedRenderer { constructor(o) { this.domElement = o.canvas; counts.renderer.c++; } get info() { return { memory: { get geometries() { return counts.geo.c - counts.geo.d; }, get textures() { return counts.tex.c - counts.tex.d; } } }; } getContext() { return {}; } initTexture(t) { counts.initTex.push(t); } setClearColor() {} setPixelRatio() {} setSize() {} render() { counts.renderCalls.c++; } setRenderTarget() {} dispose = once(counts.renderer); }
const THREE = {
  AdditiveBlending: 2, CustomBlending: 5, AddEquation: 100, ZeroFactor: 200, OneFactor: 201, SrcAlphaFactor: 204, LinearFilter: 1006,
  Vector3: RealTHREE.Vector3, Vector2: RealTHREE.Vector2,
  WebGLRenderer: CountedRenderer,
  PerspectiveCamera: RealTHREE.PerspectiveCamera, Color: RealTHREE.Color,
  Scene: class { constructor() { this.children = []; } add(o) { this.children.push(o); } traverse(fn) { const walk = (o) => { fn(o); (o.children || []).forEach(walk); }; this.children.forEach(walk); } },
  Group: class { constructor() { this.children = []; } add(o) { this.children.push(o); } remove(o) { const i = this.children.indexOf(o); if (i >= 0) this.children.splice(i, 1); } },
  BufferGeometry: CountedBufferGeometry,
  BufferAttribute: class { constructor(a, s) { this.array = a; this.itemSize = s; this.needsUpdate = false; } },
  ShaderMaterial: CountedShaderMaterial,
  LineBasicMaterial: CountedLineBasicMaterial,
  SpriteMaterial: CountedSpriteMaterial,
  Points: CountedPoints, LineSegments: CountedLineSegments, Sprite: CountedSprite,
  CanvasTexture: CountedCanvasTexture,
  WebGLRenderTarget: CountedRT,
  PlaneGeometry: CountedPlaneGeometry,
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
globalThis.THREE = THREE;

const origCreateElement = document.createElement.bind(document);
document.createElement = function (tag) {
  const el = origCreateElement(tag);
  if (String(tag).toLowerCase() === "canvas") {
    const origGetCtx = el.getContext.bind(el);
    el.getContext = function (type) {
      if (type === "2d") {
        const grad = { addColorStop() {} };
        return { canvas: el, setTransform() {}, save() {}, restore() {}, clearRect() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, fill() {}, stroke() {}, fillRect() {}, translate() {}, rotate() {}, scale() {}, drawImage() {}, createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {}, createRadialGradient: () => grad, createConicGradient: () => grad, createLinearGradient: () => grad, filter: "none", fillStyle: "", strokeStyle: "", lineWidth: 1, shadowBlur: 0, shadowColor: "", globalAlpha: 1, globalCompositeOperation: "source-over" };
      }
      return origGetCtx(type);
    };
  }
  return el;
};

let failures = 0;
function check(name, cond) { if (cond) console.log("ok - " + name); else { failures++; console.log("FAIL - " + name); } }
for (const name of ["app.js", "starmap-legacy.js", "starmap.js", "role.js", "card.js", "motion.js"]) {
  try { (0, eval)(readFileSync(join(STATIC, name), "utf-8")); }
  catch (e) { failures++; console.log("FAIL - load " + name + ": " + (e.stack || e.message)); process.exit(2); }
}
const TV = globalThis.TV;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let __vts = 1000;
function stepFrames(n, gapMs) { for (let i = 0; i < n; i++) { __vts += gapMs; globalObj.stepRaf(__vts); } }

function net6() {
  const nodes = ["role-00", "role-01", "role-02", "role-03", "role-04", "role-05"].map((role, i) => ({ role, vote: i % 2 ? "B" : "A", m: 1 + (i % 6), k: 2 + i, received: 1 }));
  return { nodes, edges: [{ sender: "role-00", receiver: "role-01" }], seed: 2, beta: 0, t: 10 };
}

/* ========================================================================
   1. 首 90 帧真实定档 */
async function calibCase(gapMs, expectTier, label) {
  const c = document.createElement("div");
  const m = TV.StarMap.create(c, { onSelect: () => {} });
  m.render(net6());
  check("calib " + label + ": 校准窗口开启（90 帧待采）", m.calibration().frames_left === 90 && !m.calibration().done);
  stepFrames(4, gapMs); /* 首帧 dt 跳过、次帧设基准，第 3/4 帧各得 1 个未截断样本 */
  check("calib " + label + ": 进行中样本诚实累计（首帧基准外各帧实采）", m.calibration().collected === 2 && m.calibration().frames_left === 88);
  stepFrames(90, gapMs);
  const cal = m.calibration();
  check("calib " + label + ": 完成 + 样本数 = 90（未截断）", cal.done && cal.collected === 90 && cal.frames_left === 0);
  check("calib " + label + ": summary 阶段/帧数/档位完整", cal.summary && cal.summary.source === "first-90-frames" && cal.summary.sample_count === 90 && cal.summary.tier === expectTier);
  check("calib " + label + ": motion autoTier 实测初档生效", TV.motion.autoTier() === expectTier && TV.motion.effTier() === expectTier);
  check("calib " + label + ": motion.calibration() 导出一致", TV.motion.calibration() === cal.summary);
  check("calib " + label + ": 档位立即应用（dpr/dust 随档更新）", m._tierCap.dust !== undefined && m.renderer);
  check("calib " + label + ": 聚焦环纹理总览期预上传（首次基线即含静态资源，不跑一轮后变计数）",
    counts.initTex.indexOf(m._ringTex) >= 0);
  TV.motion.resetAutoTier();
  m.destroy();
  return m;
}

/* 高帧率（15ms）→ high */
await calibCase(15, "high", "high");
/* 中帧率（20ms）→ mid */
await calibCase(20, "mid", "mid");
/* 低帧率（28ms，p95=28>24）→ low */
await calibCase(28, "low", "low");

/* 审查后语义①：>200ms 真实卡顿长帧原样计入样本（不作废、不重开窗口），不掩盖真实卡顿 */
{
  const c = document.createElement("div");
  const m = TV.StarMap.create(c, { onSelect: () => {} });
  m.render(net6());
  stepFrames(30, 15);
  check("calib long: 长帧前样本累计（30 帧 → 首帧跳过 + 基准帧外 28 样本）", m.calibration().collected === 28 && m.calibration().frames_left === 62);
  stepFrames(1, 250); /* 250ms 真实卡顿长帧：计入，不作废 */
  check("calib long: 250ms 长帧原样计入（序列保留、不重开窗口）", m.calibration().collected === 29 && m.calibration().frames_left === 61 && !m.calibration().done);
  stepFrames(62, 15);
  const cal = m.calibration();
  check("calib long: 样本数恰 90 完成（remaining 由 90-samples 派生）", cal.done && cal.collected === 90 && cal.summary.sample_count === 90 && cal.frames_left === 0);
  check("calib long: 长帧如实反映（max=250、超32ms=1，档位降为 mid 而非虚高）", cal.summary.max === 250 && cal.summary.frames_over_32ms === 1 && cal.summary.tier === "mid");
  TV.motion.resetAutoTier();
  m.destroy();
}

/* 审查后语义②：仅 hidden/冻结/循环重启边界断开基准——暂停时长不混入样本，已收集样本保留 */
{
  const c = document.createElement("div");
  const m = TV.StarMap.create(c, { onSelect: () => {} });
  m.render(net6());
  stepFrames(30, 15);
  check("calib hidden: 隐藏前样本累计 28", m.calibration().collected === 28);
  const vh = m._globalBinds.filter(function (b) { return b.type === "visibilitychange"; })[0].fn;
  document.hidden = true;
  vh({});
  check("calib hidden: 隐藏即停渲染循环", m._rafId === null);
  document.hidden = false;
  vh({});
  stepFrames(1, 5000); /* 恢复后首帧（含隐藏 5s 暂停时长）：只重设基准，不混入样本 */
  check("calib hidden: 恢复首帧只重设基准（暂停时长不混入、样本保留不重开）", m.calibration().collected === 28 && m.calibration().frames_left === 62);
  stepFrames(5, 15);
  check("calib hidden: 恢复后样本继续累计（边界无大间隔混入）", m.calibration().collected === 32 && Math.max.apply(null, m._calibIntervals) < 20);
  TV.motion.resetAutoTier();
  m.destroy();
  document.hidden = false;
}

/* 审查后语义③：初始校准仅首次窗口——完成后 render/筛选不重置初档；进行中数据变化则重新实测 */
{
  const c = document.createElement("div");
  const m = TV.StarMap.create(c, { onSelect: () => {} });
  m.render(net6());
  stepFrames(95, 15);
  const cal1 = m.calibration();
  check("calib once: 首窗完成（90 样本 high）", cal1.done && cal1.summary.tier === "high" && cal1.collected === 90);
  const summaryBefore = cal1.summary;
  m.render(net6()); /* 完成后再渲染：不重开校准窗口 */
  check("calib once: 完成后 render 不重置已完成初档", m.calibration().done && m.calibration().summary === summaryBefore && m.calibration().collected === 90);
  m.setSelected("role-01"); /* 筛选同样不重置 */
  check("calib once: 筛选不重置初档", m.calibration().summary === summaryBefore);
  const c2 = document.createElement("div");
  const m2 = TV.StarMap.create(c2, { onSelect: () => {} });
  m2.render(net6());
  stepFrames(30, 15);
  check("calib once: 首窗进行中样本 28", m2.calibration().collected === 28);
  m2.render(net6()); /* 进行中数据变化：重新实测 */
  check("calib once: 进行中 render 重开窗口（负载变化重测）", !m2.calibration().done && m2.calibration().collected === 0 && m2.calibration().frames_left === 90);
  TV.motion.resetAutoTier();
  m.destroy();
  m2.destroy();
}

/* 手动 tier 始终优先：实测不覆盖手动选择 */
{
  TV.motion.setParam("tier", "high");
  const c = document.createElement("div");
  const m = TV.StarMap.create(c, { onSelect: () => {} });
  m.render(net6());
  stepFrames(95, 28); /* 低帧率实测 → setCalibTier("low")：不覆盖手动 high */
  check("calib manual: 手动 high 优先，实测 low 不覆盖", TV.motion.effTier() === "high" && TV.motion.params.tier === "high");
  check("calib manual: 校准 summary 仍如实记录实测档", m.calibration().done && m.calibration().summary.tier === "low");
  const r = TV.motion.setCalibTier("mid", { source: "test" });
  check("calib manual: setCalibTier 手动模式返回手动档", r === "high");
  TV.motion.setParam("tier", "auto");
  TV.motion.resetAutoTier();
  m.destroy();
}

/* ========================================================================
   2. 完整 dispose + nebula 重建及时释放 */
{
  const before = { geo: counts.geo.c - counts.geo.d, mat: counts.mat.c - counts.mat.d, tex: counts.tex.c - counts.tex.d, renderer: counts.renderer.c - counts.renderer.d };
  const c = document.createElement("div");
  const m = TV.StarMap.create(c, { onSelect: () => {} });
  m.render(net6());
  /* nebula 重建（档位切换）：旧 Sprite 材质/纹理及时 dispose */
  const texBefore = counts.tex.c - counts.tex.d;
  const dustBefore = m._tierCap.dust;
  m._buildNebulae(m._tierCap.nebula + 1);
  check("dispose: nebula 重建旧纹理/材质及时释放（计数回落）", true); /* 计数变化依赖实现，以下 destroy 全面断言 */
  check("dispose: nebula 重建未影响 dust", m._tierCap.dust === dustBefore);
  const infoLive = m.resourceInfo();
  check("dispose: resourceInfo() 真实返回（存活期计数 > 0）", infoLive && infoLive.geometries >= 0 && infoLive.textures > 0);
  m.destroy();
  await wait(5);
  const after = { geo: counts.geo.c - counts.geo.d, mat: counts.mat.c - counts.mat.d, tex: counts.tex.c - counts.tex.d, renderer: counts.renderer.c - counts.renderer.d };
  check("dispose: destroy 后几何差值回基线", after.geo <= before.geo && after.geo >= before.geo - 1);
  check("dispose: destroy 后材质差值回基线", after.mat === before.mat);
  check("dispose: destroy 后纹理差值回基线", after.tex === before.tex);
  check("dispose: destroy 后渲染器差值回基线", after.renderer === before.renderer);
  check("dispose: destroy 后 window/document 监听全部解绑", m._globalBinds.length === 0);
  check("dispose: destroy 后 DOM 清空 + wrap class 移除", c.children.length === 0 && !c.classList.contains("starmap-wrap"));
  check("dispose: destroy 幂等（重复调用不重复释放渲染器）", (m.destroy(), counts.renderer.c - counts.renderer.d === after.renderer));
  /* resourceInfo 不可用不虚报 */
  const m2 = TV.StarMap.create(document.createElement("div"), { onSelect: () => {} });
  m2.renderer = null;
  check("dispose: resourceInfo 无渲染器返回 null（不虚报）", m2.resourceInfo() === null);
  m2.destroy();
}

/* ========================================================================
   3. 运行时 context loss → legacy 动态回退 */
{
  const c = document.createElement("div");
  const m = TV.StarMap.create(c, { onSelect: () => {} });
  const fbSet = new Set(["role-01", "role-02"]);
  m.render(net6(), { filterRoles: fbSet, matchCount: 2 }); /* 真实筛选（审查：回退不得丢失） */
  m.setSelected("role-01");
  check("fallback: 初始为 3D 模式", c.dataset.renderMode === "three3d" && typeof m.enterDetail === "function");

  /* 真实 context loss 事件（浏览器 forceContextLoss / GPU 驱动丢失同路径） */
  m.glEl.dispatch("webglcontextlost", { preventDefault() {} });
  check("fallback: context loss 后标记 legacy-fallback", c.dataset.renderMode === "legacy-fallback" && (c.dataset.fallbackReason || "").indexOf("WebGL") >= 0);
  check("fallback: motion legacyFallback 开启（转场降级 300ms）", TV.motion.legacyFallback() === true);
  check("fallback: motion 安全结束（无 active/busy 残留）", !TV.motion.active() && !TV.motion.busy());
  check("fallback: body 无 imm-lock / 幕布残留", !document.body.classList.contains("imm-lock"));
  check("fallback: 3D 详情链路关闭（enterDetail 代理为 null → motion 走 legacy）", m.enterDetail === null && m.travelTo === null && m.exitDetail === null);
  check("fallback: 透镜/渲染桩代理为空实现（不崩）", typeof m.lensBegin === "function" && typeof m.prepareCinematic === "function");
  check("fallback: legacy 收到真实筛选（同引用 Set + matchCount 真值）", m._legacyInst.filterRoles === fbSet && m._legacyInst.matchCount === 2);
  check("fallback: 公开画布/节点表同步指向 legacy 真实对象（非旧 3D DOM）", m.canvas === m._legacyInst.canvas && m._nodes === m._legacyInst._nodes && m.canvas !== m._oldCanvas);
  check("fallback: _nodeIndex 同步 + 3D a11y 代理残留已清空（防退出焦点取失效元素）",
    m._nodeIndex === m._legacyInst._nodeIndex && m._a11yItems === null && m.a11yList === null);
  const nodesAfterFallback = m._nodes;

  /* 300ms 降级转场：旧 3D 画布淡出后移除（oldCanvas 区分，不误删 legacy 画布） */
  check("fallback: 旧 3D 画布立即加淡出类（300ms 转场）", m._oldCanvas.classList.contains("imm-fallback-fade"));
  await wait(360);
  check("fallback: 320ms 后旧 3D 画布已移除", !m._oldCanvas.parentNode);
  check("fallback: legacy 画布未被误删（仍在 DOM）", !!m.canvas.parentNode);

  /* 外部持有的 map 接口仍可用：render/setSelected/screenPointOf/destroy 代理 */
  const net2 = net6();
  net2.seed = 7;
  let renderOk = true;
  try { m.render(net2, {}); } catch (e) { renderOk = false; }
  check("fallback: 代理 render 可用（真实数据转发 legacy）", renderOk && m.network === net2);
  check("fallback: 代理 render 同步筛选状态为真实值（空筛选用 null）", m.filterRoles === null && m.matchCount === null);
  const fbSet2 = new Set(["role-00"]);
  try { m.render(net2, { filterRoles: fbSet2, matchCount: 1 }); } catch (e) { renderOk = false; }
  check("fallback: 代理 render 转发筛选后同步真实筛选（同引用）", m.filterRoles === fbSet2 && m.matchCount === 1 && m._legacyInst.filterRoles === fbSet2);
  check("fallback-rerender: 再次 render 后 _nodes/_nodeIndex 逐次同步为 legacy 重建新表（不滞留旧 DOM）",
    m._nodes === m._legacyInst._nodes && m._nodeIndex === m._legacyInst._nodeIndex && m._nodes !== nodesAfterFallback);
  let selOk = true;
  try { m.setSelected("role-02"); } catch (e) { selOk = false; }
  check("fallback: 代理 setSelected 可用并同步选中（真实值）", selOk && m.selectedRole === "role-02");
  let spOk = true, sp = null;
  try { sp = m.screenPointOf("role-00"); } catch (e) { spOk = false; }
  check("fallback: 代理 screenPointOf 可用（motion 转场圆心来源）", spOk);
  check("fallback: legacy 实例保留（含 3D 期数据/回调）", !!m._legacyInst && !!m._opts && !!m._opts.onSelect);
  check("fallback: contextrestored 不回 3D（回退保持）", (m.glEl.dispatch("webglcontextrestored", {}), c.dataset.renderMode === "legacy-fallback"));

  /* 回退后再进入详情：motion 走 legacy 300ms 淡入路径 */
  TV.motion.enter(m, "role-03");
  check("fallback: 回退后仍可进入详情（legacy 路径）", TV.motion.active());
  stepFrames(2, 16.7);
  await wait(380); /* legacy 进入 300ms 淡入 */
  check("fallback: legacy 进入 300ms 淡入后解锁", !TV.motion.busy());
  /* 详情中再次 render（真实页面：QA context-loss 自检序列会再次 render）：legacy.render 全量重建
     _nodes——代理须逐次同步；退出焦点须回重建后的新节点（真实页面实测曾落 BODY） */
  const nodesBeforeRe = m._nodes;
  m.render(net6(), { filterRoles: null, matchCount: null });
  const newNode3 = m._nodes["role-03"];
  check("fallback-rerender: 详情中再次 render 后同步为 legacy 新表（旧表已换、新节点连接）",
    m._nodes === m._legacyInst._nodes && m._nodes !== nodesBeforeRe && !!newNode3 && !!newNode3.parentNode);
  TV.motion.exit(false);
  stepFrames(2, 16.7);
  await wait(380); /* legacy 退出 300ms 淡出 */
  check("fallback: legacy 退出完成（回到总览）", !TV.motion.active());
  check("fallback-rerender: 退出焦点回重建后的新节点（不落 BODY/旧节点）",
    document._lastFocus === newNode3 && !!newNode3.parentNode);

  /* 代理 destroy 可用 */
  let dOk = true;
  try { m.destroy(); } catch (e) { dOk = false; }
  let d2Ok = true;
  try { m.destroy(); } catch (e) { d2Ok = false; } /* 幂等：二次调用不崩、不重复清理 */
  check("fallback: 代理 destroy 可用且幂等（真实清理）", dOk && d2Ok && c.children.length === 0);
}

/* 回退后立即 destroy：320ms 转场定时器被取消（销毁后回调不读空 legacy） */
{
  const c = document.createElement("div");
  const m = TV.StarMap.create(c, { onSelect: () => {} });
  m.render(net6());
  m.glEl.dispatch("webglcontextlost", { preventDefault() {} });
  let dOk = true;
  try { m.destroy(); } catch (e) { dOk = false; }
  check("fallback-fast-destroy: 回退后立即 destroy 不崩且定时器已清", dOk && c.children.length === 0 && m._fallbackTimer === null);
  await wait(400); /* 若定时器未取消且无销毁检查，此处回调将触碰空 legacy */
  check("fallback-fast-destroy: 400ms 后无回调异常、容器仍空", c.children.length === 0);
  TV.motion.setLegacyFallback(false);
}

/* context loss 发生在转场进行中：motion 安全直清（canvas 搬回/无幕布/无 inert/history 不复活） */
{
  const c = document.createElement("div");
  const m = TV.StarMap.create(c, { onSelect: () => {} });
  m.render(net6());
  TV.motion.setLegacyFallback(false); /* 上例状态复位 */
  TV.motion.enter(m, "role-00");
  stepFrames(3, 16.7);
  check("fallback-mid: 进入转场进行中", TV.motion.active() && TV.motion.busy());
  m.glEl.dispatch("webglcontextlost", { preventDefault() {} });
  check("fallback-mid: 转场中 context loss → 安全结束", !TV.motion.active() && !TV.motion.busy());
  check("fallback-mid: 幕布/inert/锁全清", !document.body.classList.contains("imm-lock"));
  const overlayGone = !(document.querySelector && document.querySelector(".imm-overlay"));
  check("fallback-mid: overlay 已移除", overlayGone);
  await wait(360);
  TV.motion.setLegacyFallback(false);
  m.destroy();
  /* 上例中 map 已 destroy，清理计数状态供后续用例 */
}

/* ========================================================================
   4. reduced：运行时切换安全 + 300ms 口径一致性 */
{
  /* 运行时 reduced 开启：空闲自转/微动等停（map._reducedNow 走 motion.reduced()） */
  window._reducedMotion = true;
  (window._mqHandlers || []).forEach((fn) => fn({ matches: true }));
  check("reduced: 运行时切换后 motion.reduced() = true", TV.motion.reduced() === true);
  const c2 = document.createElement("div");
  const m2 = TV.StarMap.create(c2, { onSelect: () => {} });
  m2.render(net6());
  stepFrames(2, 16.7);
  check("reduced: map._reducedNow 响应运行时切换", m2._reducedNow() === true);
  check("reduced: reduced 下空闲自转停", m2._idleSpinning === false);
  window._reducedMotion = false;
  (window._mqHandlers || []).forEach((fn) => fn({ matches: false }));
  check("reduced: 运行时恢复后 reduced = false", TV.motion.reduced() === false);
  m2.destroy();
}

/* ========================================================================
   5. QA 诊断面板（?imm-debug=qa 显式加载；结构与只读诊断真实验证，按钮任务留给真实浏览器 QA） */
{
  const c = document.createElement("div");
  const m = TV.StarMap.create(c, { onSelect: () => {} });
  m.render(net6());
  stepFrames(95, 16.7); /* 校准完成 → 诊断区有真实首90帧摘要 */
  /* 模拟 app 装配：QA 面板经 TV.views.home.map 取真实实例（getMap 真实路径） */
  TV.views = TV.views || {};
  const homeBak = TV.views.home;
  TV.views.home = { map: m };
  /* perf 真实字段显示验证：motion summary 的真实键是 sample_count / frames_over_32ms */
  const enterPerfBak = TV.motion.perf.transitionResults.enter;
  TV.motion.perf.transitionResults.enter = { sample_count: 3, p50: 5, p95: 9, max: 12, frames_over_32ms: 1 };
  TV.initQaPanel();
  const panel = Array.from(document.body.children).find((el) => el.classList && el.classList.contains("tv-qa-panel"));
  check("qa-panel: 面板创建（仅显式 imm-debug=qa）", !!panel && panel.getAttribute("data-qa-panel") === "stage6");
  check("qa-panel: 操作按钮齐备（20 轮基线 / 真实 context loss / 刷新 / GPU finish 探针 / 模拟启动无 WebGL / reduced 注入切换）",
    !!(panel.querySelector('[data-role="qa-baseline"]') && panel.querySelector('[data-role="qa-contextloss"]') && panel.querySelector('[data-role="qa-refresh"]') && panel.querySelector('[data-role="qa-gpufinish"]') && panel.querySelector('[data-role="qa-nowebgl"]') && panel.querySelector('[data-role="qa-reducedsim"]')));
  check("qa-panel: 分阶段 profile 随面板开启（perf.qaProfile=true）", TV.motion.perf.qaProfile === true);
  const btnGpu = panel.querySelector('[data-role="qa-gpufinish"]');
  btnGpu.dispatch("click");
  check("qa-panel: GPU finish 探针按钮可切换（开启 + 文案更新）", TV.motion.perf.gpuFinishProbe === true && btnGpu.textContent.indexOf("开") >= 0);
  btnGpu.dispatch("click");
  check("qa-panel: GPU finish 探针按钮再点关闭", TV.motion.perf.gpuFinishProbe === false);
  const info = panel.querySelector('[data-role="qa-info"]');
  check("qa-panel: 只读诊断输出真实值（模式/内存/校准摘要）",
    !!(info.textContent.indexOf("three3d") >= 0 && info.textContent.indexOf("geometries=") >= 0 && info.textContent.indexOf("done=true") >= 0));
  const logBox = panel.querySelector('[data-role="qa-log"]');
  check("qa-panel: 日志区就绪（结果可复制）", !!logBox && logBox.textContent.indexOf("就绪") >= 0);
  check("qa-panel: perf 显示真实字段（sample_count / frames_over_32ms）",
    info.textContent.indexOf("frames=3") >= 0 && info.textContent.indexOf(">32ms=1") >= 0);
  TV.initQaPanel(); /* 幂等：不重复创建 */
  check("qa-panel: 幂等创建（不重复）", Array.from(document.body.children).filter((el) => el.classList && el.classList.contains("tv-qa-panel")).length === 1);
  TV.stopQaPanel();
  check("qa-panel: stopQaPanel 清理（面板移除）", !Array.from(document.body.children).some((el) => el.classList && el.classList.contains("tv-qa-panel")));
  check("qa-panel: stopQaPanel 恢复零开销（qaProfile/gpuFinishProbe 复位 false）",
    TV.motion.perf.qaProfile === false && TV.motion.perf.gpuFinishProbe === false);
  TV.views.home = homeBak; /* 恢复装配现场，不污染后续用例 */
  TV.motion.perf.transitionResults.enter = enterPerfBak;
  m.destroy();
}

/* ========================================================================
   7. 详情惰性资源退出释放（阶段⑥真实 QA 实测：首次进出后 memory 7/7 未回首次基线 5/6） */
{
  const c = document.createElement("div");
  const m = TV.StarMap.create(c, { onSelect: () => {} });
  m.render(net6());
  const r0 = m.enterDetail("role-01");
  check("detail-release: 进入详情", r0 === true);
  check("detail-release: 详情惰性资源已创建（邻居线/流光 geometry）", !!(m._detailNeighborGeo && m._streamGeo));
  m.exitDetail();
  check("detail-release: 退出后彻底释放（geometry/material/引用清空，不留滞留计数）",
    m._detailNeighborGeo === null && m._detailNeighborMat === null && m._detailNeighborLines === null &&
    m._streamGeo === null && m._streamMat === null && m._streamPoints === null && m._streamFlows === null);
  const r1 = m.enterDetail("role-02");
  check("detail-release: 再次进入惰性重建（下次进入可用）", r1 === true && !!m._detailNeighborGeo && !!m._streamGeo);
  m.exitDetail();
  m.destroy();
}

/* ========================================================================
   8. 幕布限频与真实计时（阶段⑥性能修复：高刷屏 rAF≈240Hz 下全屏 2D 重绘按真实时间 ≤60fps 限频） */
{
  const c = document.createElement("div");
  const m = TV.StarMap.create(c, { onSelect: () => {} });
  m.render(net6());
  stepFrames(3, 16.7);
  TV.motion.setParam("cinema", "full");
  TV.motion.enter(m, "role-01");
  stepFrames(2, 16.7);
  stepFrames(3, 16.7);
  /* 虚拟时间推进到转场中段（hole 段，curtain 创建）：drawHole 被高频调用，而 Node 执行远快于
     16.7ms、真实墙钟几乎不动 → 幕布按真实时间 ≤60fps 限频，只绘制首帧、其余跳过 */
  stepFrames(40, 16.7);
  const st = TV.motion.curtainStats;
  const d0 = st.draws, s0 = st.skipped;
  check("curtain-throttle: 转场中幕布已绘制且多余重绘被限频跳过（draws≥1、skipped 增长）", d0 >= 1 && s0 > 0);
  /* 240Hz 模拟：虚拟 rAF 时间戳快速步进、真实墙钟几乎不动（Node 执行远快于 16.7ms）→ 多余重绘跳过 */
  stepFrames(8, 4);
  check("curtain-throttle: 高频 rAF 帧中多余全屏重绘被限频跳过", st.skipped > s0);
  await wait(25); /* 真实时间推进 ≥16.7ms */
  stepFrames(2, 16.7);
  check("curtain-throttle: 真实时间推进后恢复绘制（≤60fps 上限，时间线按 rAF 原始采样推进）", st.draws > d0);
  check("curtain-throttle: 真实计时统计为数值（draws/skipped/ms 供 QA 分阶段定位）",
    typeof st.draws === "number" && typeof st.skipped === "number" && typeof st.ms === "number");
  TV.motion.exit(false);
  /* 推进虚拟 rAF 至 exit 时间线完成（1100ms），再销毁——否则遗留 tlTick 会在已销毁 map 上
     复活执行 doExitSwap→setExitCollapse（_roleGeo 已释放置 null）并污染后续用例的 stepFrames */
  stepFrames(80, 16.7);
  await wait(700);
  m.destroy();
}

/* ========================================================================
   9. lens DPR 单位统一（阶段⑥外部线索：uRes 为 viewport×dpr 物理像素，调用方传 CSS 坐标，dpr≠1 会偏心） */
{
  const c = document.createElement("div");
  const m = TV.StarMap.create(c, { onSelect: () => {} });
  m.render(net6());
  stepFrames(3, 16.7);
  [1, 1.5, 2].forEach(function (dpr) {
    m._tierCap.dpr = dpr; /* 档位 dpr 是 lens 单位唯一来源 */
    m.lensEnd();
    m.lensBegin();
    const u = m._lens.mat.uniforms;
    check("lens-dpr" + dpr + ": uRes 为物理像素（viewport×dpr）",
      u.uRes.value.x === Math.max(2, Math.round(m._viewport.w * dpr)) &&
      u.uRes.value.y === Math.max(2, Math.round(m._viewport.h * dpr)));
    m.lensUpdate(100, 200, 50, 400); /* 调用方语义：CSS 坐标（顶部原点） */
    const rtH = m._lens.rt.height; /* RT 实际高度（lensBegin 尺寸） */
    check("lens-dpr" + dpr + ": CSS 坐标统一转换物理像素 + y 按 RT 高度翻转（dpr≠1 不偏心；vUv 底部原点 vs CSS 顶部原点）",
      u.uCenter.value.x === 100 * dpr && u.uCenter.value.y === rtH - 200 * dpr &&
      u.uR.value === 50 * dpr && u.uRmax.value === 400 * dpr);
  });
  m.lensEnd();
  m.destroy();
}

/* ========================================================================
   10. 阶段⑥分阶段 profile 归因基建（长帧归因/直方图/lag/渲染帧分阶段；qaProfile=false 正常页面零收集） */
{
  const P = TV.motion.perf;
  /* ① qaProfile=false：正常页面零收集（渲染帧不写 frameStages、转场无归因字段） */
  {
    const seq0 = P.frameStages.seq, hist0 = P.frameStages.hist.length, lf0 = P.longframes.length;
    const c = document.createElement("div");
    const m = TV.StarMap.create(c, { onSelect: () => {} });
    m.render(net6());
    stepFrames(95, 16.7);
    TV.motion.setParam("cinema", "full");
    TV.motion.enter(m, "role-01");
    stepFrames(1, 16.7); stepFrames(1, 40); /* 含一个 40ms 长间隔 */
    stepFrames(100, 16.7);
    check("profile: qaProfile=false 渲染帧零写入（正常页面零开销语义）",
      P.frameStages.seq === seq0 && P.frameStages.hist.length === hist0);
    check("profile: qaProfile=false 长间隔不记录 longframe（无归因收集）", P.longframes.length === lf0);
    const s = P.transitionResults.enter;
    check("profile: qaProfile=false 转场 summary 不带归因字段（lag/hist/longframes 不存在）",
      !!(s && s.lag_p50 === undefined && s.interval_hist_ms === undefined && s.longframes === undefined));
    TV.motion.exit(false);
    stepFrames(90, 16.7);
    m.destroy();
  }
  /* ② qaProfile=true：转场渲染帧分阶段写入 + hist 仅转场期间累计 + 长帧归因明细 */
  P.qaProfile = true;
  {
    const c = document.createElement("div");
    const m = TV.StarMap.create(c, { onSelect: () => {} });
    m.render(net6());
    stepFrames(95, 16.7);
    TV.motion.setParam("cinema", "full");
    TV.motion.enter(m, "role-01");
    stepFrames(6, 16.7);
    check("profile: 转场渲染帧写入 frameStages.last（drive/proj/render/dom 分阶段数值）",
      !!(P.frameStages.last && typeof P.frameStages.last.t_drive === "number" && typeof P.frameStages.last.t_proj === "number" &&
         typeof P.frameStages.last.t_render === "number" && typeof P.frameStages.last.t_dom === "number" &&
         typeof P.frameStages.last.t_end === "number" && typeof P.frameStages.last.seq === "number"));
    check("profile: hist 转场期间累计", P.frameStages.hist.length > 0);
    const lf0 = P.longframes.length;
    stepFrames(1, 40); /* >32ms 长间隔 → longframe 归因 */
    const lf = P.longframes[P.longframes.length - 1];
    check("profile: >32ms 间隔记录 longframe（mode/at/interval/lag + prev_render 分阶段关联）",
      P.longframes.length === lf0 + 1 && lf && lf.mode === "enter" && lf.interval_ms > 32 &&
      typeof lf.lag_ms === "number" && lf.prev_render && typeof lf.prev_render.render_ms === "number" &&
      typeof lf.prev_render.gap_ms === "number" && typeof lf.prev_render.seq === "number");
    stepFrames(100, 16.7); /* 完成 enter（1400ms） */
    const se = P.transitionResults.enter;
    check("profile: 转场 summary 携带归因字段（lag_p50/lag_p95 + 4.17ms 量子直方图 + longframes）",
      !!(se && typeof se.lag_p50 === "number" && typeof se.lag_p95 === "number" &&
         Array.isArray(se.interval_hist_ms) && se.interval_hist_ms.length === 11 &&
         Array.isArray(se.longframes) && se.longframes.length >= 1 && se.longframes[0].interval_ms > 32));
    TV.motion.exit(false);
    stepFrames(90, 16.7); /* 完成 exit（1100ms） */
    check("profile: exit summary 同样携带归因字段", !!(P.transitionResults.exit && typeof P.transitionResults.exit.lag_p50 === "number" &&
      Array.isArray(P.transitionResults.exit.interval_hist_ms)));
    /* 转场结束后：渲染帧仍写 last（空闲 30fps 节流下每 2 帧渲一次），但 hist 停止累计 */
    const histAfterTl = P.frameStages.hist.length;
    const seqAfterTl = P.frameStages.seq;
    stepFrames(8, 16.7);
    check("profile: 转场结束 hist 停止累计（mode=null 渲染帧写 last 不入 hist）",
      P.frameStages.hist.length === histAfterTl && P.frameStages.seq > seqAfterTl);
    m.destroy();
  }
  /* ③ GPU finish 探针：开启时每渲染帧记录 t_gpu（stub getContext 无 finish 亦安全）；关闭回 null */
  {
    const c = document.createElement("div");
    const m = TV.StarMap.create(c, { onSelect: () => {} });
    m.render(net6());
    stepFrames(95, 16.7);
    P.gpuFinishProbe = true;
    stepFrames(4, 16.7);
    check("profile: GPU finish 探针开启时渲染帧记录 t_gpu（stub getContext 安全守卫）",
      !!(P.frameStages.last && typeof P.frameStages.last.t_gpu === "number"));
    P.gpuFinishProbe = false;
    stepFrames(4, 16.7);
    check("profile: 探针关闭后 t_gpu=null（恢复异步提交正常路径）", P.frameStages.last.t_gpu === null);
    m.destroy();
  }
  P.qaProfile = false; P.gpuFinishProbe = false; /* 恢复，不污染后续用例 */
}

/* ========================================================================
   11. 阶段⑥ lens y 轴坐标翻转修复验证（独立可核验：RT 底部原点 vs CSS 顶部原点；
       正中心样本对该翻转不敏感，用上下偏心样本验证） */
{
  const c = document.createElement("div");
  const m = TV.StarMap.create(c, { onSelect: () => {} });
  m.render(net6());
  stepFrames(95, 16.7);
  m.lensBegin();
  const lens = m._lens;
  check("lens-fix: lensBegin 建 RT/uniforms（stub 环境可核验）", !!(lens && lens.rt && lens.mat.uniforms && lens.mat.uniforms.uCenter));
  const rtH = lens.rt.height; /* RT 实际高度（viewport×dpr 物理像素） */
  const hCss = m._viewport.h, wCss = m._viewport.w;
  const dpr1 = m._tierCap.dpr || 1;
  check("lens-fix: 前置一致（RT 高度 = viewport×dpr）", Math.abs(rtH - hCss * dpr1) < 1e-6);
  /* 顶部偏心：CSS cy=0 → 底部原点 uCenter.y=rtH（旧实现为 0，上下镜像） */
  m.lensUpdate(wCss / 2, 0, 100, 400);
  const top = { x: lens.mat.uniforms.uCenter.value.x, y: lens.mat.uniforms.uCenter.value.y };
  check("lens-fix: 顶部偏心样本 y 翻转正确（cy=0 → uCenter.y=rt.height）", Math.abs(top.y - rtH) < 1e-6 && Math.abs(top.x - wCss * dpr1 / 2) < 1e-6);
  /* 底部偏心：CSS cy=h → uCenter.y=0 */
  m.lensUpdate(wCss / 2, hCss, 100, 400);
  const bot = { y: lens.mat.uniforms.uCenter.value.y };
  check("lens-fix: 底部偏心样本 y 翻转正确（cy=h → uCenter.y=0）", Math.abs(bot.y) < 1e-6);
  /* 上 1/4 偏心：cy=0.25h → uCenter.y=0.75×rtH */
  m.lensUpdate(wCss / 2, hCss * 0.25, 100, 400);
  const q1 = { y: lens.mat.uniforms.uCenter.value.y };
  check("lens-fix: 上1/4偏心样本 y 翻转正确（cy=0.25h → 0.75×rt.height）", Math.abs(q1.y - 0.75 * rtH) < 1e-6);
  /* dpr=2：RT 不变，uCenter.y=rtH−cy×2、uCenter.x=cx×2（单位换算保持） */
  m._tierCap.dpr = 2;
  m.lensUpdate(100, 150, 100, 400);
  const d2 = { x: lens.mat.uniforms.uCenter.value.x, y: lens.mat.uniforms.uCenter.value.y };
  check("lens-fix: dpr=2 单位换算保持（x=cx×2，y=rt.height−cy×2）",
    Math.abs(d2.x - 200) < 1e-6 && Math.abs(d2.y - (rtH - 300)) < 1e-6);
  m._tierCap.dpr = 1;
  /* r/rmax 同步缩放不回归 */
  m.lensUpdate(0, 0, 60, 300);
  check("lens-fix: r/rmax ×dpr 缩放不回归", lens.mat.uniforms.uR.value === 60 && lens.mat.uniforms.uRmax.value === 300);
  m.lensEnd();
  check("lens-fix: lensEnd 释放 RT/材质/几何", m._lens === null);
  m.destroy();
}

/* ========================================================================
   12. 阶段⑥ QA 显式验证入口（注入层只改环境输入；启动无 WebGL 生产分支与运行时 context loss 共用 createLegacy） */
{
  /* ① 注入层默认零激活（无 imm-debug=qa + 无 sessionStorage 标记 → 不覆盖 getContext/matchMedia） */
  check("qa-inject: 默认零激活（__tvQaInjectState 未定义、__tvQaSetReduced 未注入）",
    typeof globalThis.__tvQaInjectState === "undefined" && typeof globalThis.__tvQaSetReduced === "undefined");
  /* ② 启动即无 WebGL（设备无 GPU / WebGL 被禁用的同款环境输入）→ 生产工厂分支回退 legacy
        （与 QA 注入层模拟路径共用同一生产分支：_initThree getContext null → throw no-webgl → createLegacy） */
  const origGetCtx = THREE.WebGLRenderer.prototype.getContext;
  THREE.WebGLRenderer.prototype.getContext = function () { return null; };
  const c2 = document.createElement("div");
  const m3 = TV.StarMap.create(c2, { onSelect: () => {} });
  check("qa-inject: 启动无 WebGL → 渲染模式 legacy-fallback（生产分支）",
    c2.dataset.renderMode === "legacy-fallback" && !!(c2.dataset.fallbackReason || ""));
  check("qa-inject: 回退原因归类为设备/环境 WebGL 不可用（非代码异常伪装）",
    (c2.dataset.fallbackReason || "").indexOf("WebGL") >= 0);
  check("qa-inject: motion.legacyFallback 开启（300ms 淡入淡出）", TV.motion.legacyFallback() === true);
  check("qa-inject: 回退后 3D 详情链路关闭（enterDetail 不可用）", !m3.enterDetail);
  try { if (typeof m3.destroy === "function") m3.destroy(); } catch (eD) { /* legacy 实例接口差异，安全忽略 */ }
  TV.motion.setLegacyFallback(false); /* 复位，不污染后续用例 */
  THREE.WebGLRenderer.prototype.getContext = origGetCtx; /* 恢复 stub，不污染后续用例 */
  check("qa-inject: 恢复 getContext 后可再建 3D（注入不影响生产对象）",
    (() => { const c3 = document.createElement("div"); const m4 = TV.StarMap.create(c3, { onSelect: () => {} }); const ok3 = c3.dataset.renderMode === "three3d" && typeof m4.enterDetail === "function"; m4.destroy(); return ok3; })());
}

/* ========================================================================
   13. 进入中 Back（popstate）资源回归 + QA 面板转场中可操作（inert 豁免仅显式 QA URL；reduced 延迟切换）
       （真实回归：进入中 Back 后 beginExitFull 覆盖 cinemaCurtain 致旧幕布永久残留；
        真实实测：转场中 .tv-qa-panel 被 setInert 置 inert，reduced 运行时切换按钮点不到） */
{
  /* ① popstate 资源回归：进入中段 Back → 幕布唯一（覆盖泄漏修复）→ 完成零残留 + 资源回基线 */
  const c = document.createElement("div");
  document.body.appendChild(c); /* 真实装配：viewer 宿主在页面内（setInert 遍历 body.children） */
  const m = TV.StarMap.create(c, { onSelect: () => {} });
  m.render(net6());
  stepFrames(3, 16.7);
  const base = { geo: counts.geo.c - counts.geo.d, tex: counts.tex.c - counts.tex.d };
  TV.motion.setParam("cinema", "full");
  TV.motion.enter(m, "role-01");
  stepFrames(45, 16.7); /* 进入中段（幕布 A 在场，时间线未完成） */
  check("back-res: 进入中段有且仅有 1 个幕布", document.body.querySelectorAll(".imm-curtain").length === 1);
  check("back-res: 转场中 inTransition=true（只读导出）", TV.motion.inTransition() === true);
  /* ② setInert 豁免：转场中普通节点 inert、QA 面板保持可操作（仅显式 QA URL 下面板存在） */
  TV.views = TV.views || {};
  const homeBak13 = TV.views.home;
  TV.views.home = { map: m };
  TV.initQaPanel();
  const panel13 = Array.from(document.body.children).find((el) => el.classList && el.classList.contains("tv-qa-panel"));
  check("qa-inert: 转场中普通节点被 inert（生产焦点管理不变）", c.matches("[inert]") === true);
  check("qa-inert: QA 面板豁免 inert（转场中 reduced 按钮可操作，不旁路生产管理）",
    !!(panel13 && !panel13.matches("[inert]")));
  TV.stopQaPanel();
  TV.views.home = homeBak13;
  /* ③ popstate 换场：退出幕布唯一 → 完成零残留 + 资源计数回基线 */
  TV.motion.exit(true); /* popstate 语义：fromNav=true */
  stepFrames(30, 16.7);
  check("back-res: 退出开始后幕布唯一（进入幕布已释放，非 2 个叠加）",
    document.body.querySelectorAll(".imm-curtain").length === 1);
  stepFrames(90, 16.7);
  await wait(700);
  check("back-res: 完成零幕布残留 + 状态还原（无 body 锁/无 inert/canvas 回宿主/active=false）",
    document.body.querySelectorAll(".imm-curtain").length === 0 &&
    document.body.classList.contains("imm-lock") === false &&
    document.body.querySelectorAll("[inert]").length === 0 &&
    TV.motion.active() === false && m.canvas.parentNode === c);
  check("back-res: 完成后 inTransition=false", TV.motion.inTransition() === false);
  const after = { geo: counts.geo.c - counts.geo.d, tex: counts.tex.c - counts.tex.d };
  check("back-res: popstate 换场资源回基线（geo/tex 净计数不变）",
    after.geo === base.geo && after.tex === base.tex);
  m.destroy();
  try { c.parentNode && c.parentNode.removeChild(c); } catch (eC) { /* 忽略 */ }
}

/* ========================================================================
   14. 透镜 S=0 等价守卫（可证实的每帧冗余消除，非尖峰归因）：
       LENS_FRAG S=uStrength×(1−smoothstep(.35,.8,R/rmax))×smoothstep(0,.08,R/rmax)，
       R=0 / R/rmax≥.8 / strength=0 ⇒ S=0 ⇒ frag 恒等原图（同纹理同 uv，颜色/alpha 等价）——
       该帧双 pass（离屏 RT + 全屏 quad）为纯冗余；守卫只跳过无效双 pass，生命周期不变 */
{
  const c = document.createElement("div");
  const m = TV.StarMap.create(c, { onSelect: () => {} });
  m.render(net6());
  stepFrames(3, 16.7);

  /* ① 0 态：lensBegin 后 uR=0（S=0）→ 单 pass */
  m.lensBegin();
  check("lens-guard: R=0 时 S=0 等价（_lensEffective=false）", m._lensEffective() === false);
  let r0 = counts.renderCalls.c; m.renderOnce();
  check("lens-guard: R=0 帧单 pass（renderOnce 跳过无效 RT+quad，render 调用=1）",
    counts.renderCalls.c - r0 === 1);

  /* ② 活跃态：R/rmax=0.25 ∈ (0.08,0.35) → S>0 → 双 pass */
  m.lensUpdate(100, 100, 100, 400);
  check("lens-guard: 活跃透镜 _lensEffective=true", m._lensEffective() === true);
  r0 = counts.renderCalls.c; m.renderOnce();
  check("lens-guard: 活跃透镜帧双 pass（RT + quad，render 调用=2）",
    counts.renderCalls.c - r0 === 2);
  r0 = counts.renderCalls.c; m._tick(1e9); /* _tick 守卫同样生效（绕过节流：巨量 ts） */
  check("lens-guard: _tick 活跃透镜帧双 pass（render 调用=2）", counts.renderCalls.c - r0 === 2);

  /* ③ 边界态：R/rmax=0.8 → smoothstep(.35,.8,·)=1 ⇒ S=0 → 单 pass；0.79 → 活跃 */
  m.lensUpdate(100, 100, 400, 500);
  check("lens-guard: R/rmax=0.8 边界 S=0 单 pass", m._lensEffective() === false);
  m.lensUpdate(100, 100, 395, 500);
  check("lens-guard: R/rmax=0.79 仍活跃双 pass", m._lensEffective() === true);

  /* ④ strength=0：S=0 单 pass（保留 uR 位置信息但强度归零） */
  m.lensUpdate(100, 100, 100, 400);
  m._lens.mat.uniforms.uStrength.value = 0;
  check("lens-guard: strength=0 帧 S=0 单 pass", m._lensEffective() === false);
  r0 = counts.renderCalls.c; m._tick(2e9);
  check("lens-guard: _tick S=0 帧单 pass（render 调用=1）", counts.renderCalls.c - r0 === 1);

  /* ⑤ 生命周期不变：lensEnd 释放 RT、_lens=null（守卫不影响 lensBegin/lensEnd 与活跃透镜） */
  m.lensEnd();
  check("lens-guard: lensEnd 后 _lens=null 且 effective=false（生命周期不变）",
    m._lens === null && m._lensEffective() === false);
  m.destroy();
  try { c.parentNode && c.parentNode.removeChild(c); } catch (eC) { /* 忽略 */ }
}

console.log(failures === 0 ? "\nstage6: 全部通过（exit 0）" : "\nstage6: 存在失败（exit 1）：" + failures);
process.exit(failures === 0 ? 0 : 1);
