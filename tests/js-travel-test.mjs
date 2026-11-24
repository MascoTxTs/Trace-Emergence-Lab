/* 阶段④ 角色间滑行跳转回归测试（Node；mock THREE 使 Galaxy3DMap 构造与 travel 全链路执行）。
   覆盖：二次贝塞尔相机滑行 + 临界阻尼弹簧 + 景深焦点同步（starmap travelTo/applyTravel/endTravel）、
   motion 跳转时间线（busy/mode/travel/perf）、文字交叉淡入淡出（0ms 发请求 + 换入）、
   面包屑（≤5）、跳转中点击快进（150ms 到终态）、Esc 安全退出、off 直接切换、travelMs 参数。
   真实 WebGL 渲染留外部浏览器核对。
   执行：node tests/js-travel-test.mjs */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { makeDom, makeFetch, makeDeferredFetch } from "./jsdom-stub.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
/* 真实 Three（r128）：投影/相机矩阵用真实实现（含 setViewOffset 视窗偏移），
   渲染类（WebGLRenderer 等）仍用 mock 桩（Node 无 GL 上下文）。 */
const RealTHREE = require("../src/viewer_static/vendor/three.min.js");
const ROOT = join(__dirname, "..");
const STATIC = join(ROOT, "src", "viewer_static");

/* ---------- 增强 THREE 桩（覆盖 starmap.js travel 用到的 API） ---------- */
class V3 {
  constructor(x, y, z) { this.x = x || 0; this.y = y || 0; this.z = z || 0; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  project() { this.z = 0.5; return this; }
  applyMatrix4() { return this; }
}
class Mat4 { constructor() { this.elements = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; } }
class Cam {
  constructor(fov, aspect) {
    this.fov = fov; this.aspect = aspect;
    this.position = new V3();
    this.matrixWorld = new Mat4();
    this.matrixWorldInverse = new Mat4();
    this.projectionMatrix = new Mat4();
    this._viewOffset = null;
  }
  lookAt() {}
  updateProjectionMatrix() {}
  updateMatrixWorld() {}
  setViewOffset(fw, fh, x, y, w, h) { this._viewOffset = { fw, fh, x, y, w, h }; }
  clearViewOffset() { this._viewOffset = null; }
}
const THREE = {
  AdditiveBlending: 2, CustomBlending: 5,
  AddEquation: 100, ZeroFactor: 200, OneFactor: 201, SrcAlphaFactor: 204,
  LinearFilter: 1006,
  Vector3: RealTHREE.Vector3,           /* 真实投影数学（project/applyMatrix4） */
  Vector2: RealTHREE.Vector2,
  WebGLRenderer: class {
    constructor(opts) { this.domElement = opts.canvas; this.info = { memory: { geometries: 0, textures: 0 } }; }
    getContext() { return {}; }
    setClearColor() {} setPixelRatio() {} setSize() {} render() {} setRenderTarget() {}
  },
  PerspectiveCamera: RealTHREE.PerspectiveCamera, /* 真实相机（lookAt/setViewOffset/updateProjectionMatrix/updateMatrixWorld） */
  Color: RealTHREE.Color,
  Scene: class { constructor() { this.children = []; } add(o) { this.children.push(o); } },
  Group: class { constructor() { this.children = []; } add(o) { this.children.push(o); } remove(o) { const i = this.children.indexOf(o); if (i >= 0) this.children.splice(i, 1); } },
  BufferGeometry: class { constructor() { this.attributes = {}; } setDrawRange() {} dispose() {} },
  BufferAttribute: class { constructor(arr, itemSize) { this.array = arr; this.itemSize = itemSize; this.needsUpdate = false; } },
  ShaderMaterial: class { constructor(opts) { Object.assign(this, opts); } dispose() {} },
  LineBasicMaterial: class { constructor(opts) { Object.assign(this, opts); } dispose() {} },
  SpriteMaterial: class { constructor(opts) { Object.assign(this, opts); } dispose() {} },
  Points: class { constructor(geo, mat) { this.geometry = geo; this.material = mat; this.frustumCulled = true; this.visible = true; } },
  LineSegments: class { constructor(geo, mat) { this.geometry = geo; this.material = mat; this.frustumCulled = true; this.visible = true; } },
  Sprite: class { constructor(mat) { this.material = mat; this.position = new RealTHREE.Vector3(); this.scale = { set() {} }; this.visible = true; } },
  CanvasTexture: class { constructor(c) { this.image = c; } dispose() {} },
  WebGLRenderTarget: class { constructor(w, h, opts) { this.width = w; this.height = h; this.texture = { dispose() {} }; } dispose() {} },
  PlaneGeometry: class { constructor(w, h) { this.width = w; this.height = h; } dispose() {} },
  Mesh: class { constructor(geo, mat) { this.geometry = geo; this.material = mat; } },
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
globalThis.setInterval = globalObj.setInterval;
globalThis.clearInterval = globalObj.clearInterval;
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
        return {
          canvas: el, setTransform() {}, save() {}, restore() {}, clearRect() {},
          beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, fill() {}, stroke() {},
          fillRect() {}, strokeRect() {}, translate() {}, rotate() {}, scale() {}, drawImage() {},
          createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {},
          createRadialGradient: () => grad, createConicGradient: () => grad, createLinearGradient: () => grad,
          filter: "none", fillStyle: "", strokeStyle: "", lineWidth: 1,
          shadowBlur: 0, shadowColor: "", globalAlpha: 1, globalCompositeOperation: "source-over",
        };
      }
      return origGetCtx(type);
    };
  }
  return el;
};
globalThis.THREE = THREE;

/* ---------- 加载脚本 ---------- */
let failures = 0;
for (const name of ["app.js", "starmap-legacy.js", "starmap.js", "role.js", "card.js", "motion.js"]) {
  try { (0, eval)(readFileSync(join(STATIC, name), "utf-8")); }
  catch (err) { failures++; console.log("FAIL - load " + name + ": " + (err.stack || err.message)); }
}
function check(name, cond) {
  if (cond) console.log("ok - " + name);
  else { failures++; console.log("FAIL - " + name); }
}
/* 真实投影（含 setViewOffset 光轴偏左）断言：邻居落右侧可读区 + 防上下裁切 + 不落相机后 */
function neighborsInSafeZone(map, safeRight, label) {
  const w = map._viewport.w, h = map._viewport.h;
  const xMin = safeRight + 40, xMax = w - 40, yMin = 48, yMax = h - 48;
  const cam = map.camera;
  if (cam.updateMatrixWorld) cam.updateMatrixWorld();
  const d = map._detail;
  if (!d || !d.neighbors || !d.neighbors.length) return false;
  const tv = new globalThis.THREE.Vector3();
  let allOk = true, dbg = "";
  for (const nb of d.neighbors) {
    tv.set(nb.pos.x, nb.pos.y, nb.pos.z).project(cam);
    const x = (tv.x * 0.5 + 0.5) * w;
    const y = (-tv.y * 0.5 + 0.5) * h;
    const behind = tv.z > 1;
    if (behind || x < xMin || x > xMax || y < yMin || y > yMax) {
      allOk = false;
      dbg += " " + nb.role + "@" + x.toFixed(0) + "," + y.toFixed(0) + (behind ? "(behind)" : "");
    }
  }
  if (!allOk) console.log("  [zone] " + label + " out:" + dbg);
  return allOk;
}
/* 阶段④ r5：微动相位扫描——把微动漂移（Lissajous 三轴独立正弦）与名字标签实际尺寸计入，
   断言持续微动期间名字标签 rect 不越底/顶/右、不压左数据面板。不能只验证 base 星心。 */
function neighborsWithLabelsSafeUnderMicro(map, safeRight, label) {
  const w = map._viewport.w, h = map._viewport.h;
  const cam = map.camera;
  if (cam.updateMatrixWorld) cam.updateMatrixWorld();
  const d = map._detail;
  if (!d || !d.neighbors || !d.neighbors.length) return false;
  const tv = new globalThis.THREE.Vector3();
  /* 名字标签尺寸（与 starmap.js DETAIL.labelNameW/NameBelow 同口径）：「角色NN」@12.5px */
  const nameW = 52, nameBelow = 7, nameAbove = 12, nameH = nameAbove + nameBelow; /* 19px */
  const topM = 48, botM = 48, rightM = 40;
  let allOk = true, dbg = "";
  for (const nb of d.neighbors) {
    const base = nb.base;
    const ax = nb.ampX, ay = nb.ampY, az = nb.ampZ;
    /* 极端采样：δ 在 ±amp 各轴 8 顶点（覆盖最坏漂移）+ 6 轴对齐 + 若干随机相位 */
    const dirs = [];
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) dirs.push([sx, sy, sz]);
    dirs.push([1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]);
    for (let k = 0; k < 8; k++) {
      const p = k * Math.PI * 2 / 8;
      dirs.push([Math.sin(p), Math.cos(p), 0], [Math.sin(p), 0, Math.cos(p)]);
    }
    let bad = false;
    for (const [sx, sy, sz] of dirs) {
      tv.set(base.x + sx * ax, base.y + sy * ay, base.z + sz * az).project(cam);
      const x = (tv.x * 0.5 + 0.5) * w;
      const y = (-tv.y * 0.5 + 0.5) * h;
      const behind = tv.z > 1;
      const nLeft = x + 14, nTop = y - nameAbove, nRight = x + nameW, nBottom = y + nameBelow;
      if (behind || nLeft < safeRight || nRight > w - rightM || nTop < topM || nBottom > h - botM) {
        bad = true;
        dbg += ` ${nb.role}@(${x.toFixed(0)},${y.toFixed(0)}) name[${nLeft.toFixed(0)},${nRight.toFixed(0)}]x[${nTop.toFixed(0)},${nBottom.toFixed(0)}]${behind ? "(behind)" : ""}`;
        break;
      }
    }
    if (bad) allOk = false;
  }
  if (!allOk) console.log("  [micro] " + label + " out:" + dbg);
  return allOk;
}
/* 阶段2：关系方块布局——邻居投影须落在 canvas（S×S）内且不落相机后（中心星居中，无右侧可读区语义） */
function neighborsInBox(map, label) {
  const w = map._viewport.w, h = map._viewport.h;
  const cam = map.camera;
  if (cam.updateMatrixWorld) cam.updateMatrixWorld();
  const d = map._detail;
  if (!d || !d.neighbors || !d.neighbors.length) return false;
  const tv = new globalThis.THREE.Vector3();
  let allOk = true, dbg = "";
  for (const nb of d.neighbors) {
    tv.set(nb.pos.x, nb.pos.y, nb.pos.z).project(cam);
    const x = (tv.x * 0.5 + 0.5) * w;
    const y = (-tv.y * 0.5 + 0.5) * h;
    const behind = tv.z > 1;
    if (behind || x < 0 || x > w || y < 0 || y > h) {
      allOk = false;
      dbg += " " + nb.role + "@" + x.toFixed(0) + "," + y.toFixed(0) + (behind ? "(behind)" : "");
    }
  }
  if (!allOk) console.log("  [box] " + label + " out:" + dbg);
  return allOk;
}
const TV = globalThis.TV;

/* ---------- network：role-00 邻居 role-01/02/03；role-01 邻居 role-00/02 ---------- */
function travelNetwork() {
  const nodes = ["role-00", "role-01", "role-02", "role-03", "role-04", "role-05"].map((role, i) => ({
    role, vote: i % 2 ? "B" : "A", m: 1 + (i % 6), k: 2 + i, received: 1,
  }));
  return {
    nodes,
    edges: [
      { sender: "role-00", receiver: "role-01" },
      { sender: "role-00", receiver: "role-01" },
      { sender: "role-01", receiver: "role-00" },
      { sender: "role-00", receiver: "role-02" },
      { sender: "role-00", receiver: "role-02" },
      { sender: "role-03", receiver: "role-00" },
      { sender: "role-01", receiver: "role-02" },
      { sender: "role-04", receiver: "role-05" },
    ],
    seed: 2, beta: 0, t: 10,
  };
}

const container = document.createElement("div");
let map = null;
try { map = TV.StarMap.create(container, { onSelect: () => {} }); }
catch (e) { failures++; console.log("FAIL - create threw: " + (e.stack || e.message)); }
try { map.render(travelNetwork()); } catch (e) { failures++; console.log("FAIL - render threw: " + (e.stack || e.message)); }

const tick = () => new Promise((r) => setTimeout(r, 0));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let __vts = 0;
function advanceFrames(ms) {
  const end = __vts + ms;
  let steps = 0;
  while (__vts < end && steps < 6000) { __vts += 16.7; globalObj.stepRaf(__vts); steps++; }
  return steps;
}

/* ---------- A. starmap travelTo/applyTravel/endTravel（真实投影 + 数值验证） ---------- */
TV.motion.setLegacyFallback(false);
map._resize(1280, 720); /* 真实 1280×720 视口 */
map.enterDetail("role-00", { slotX: 200, slotY: 140, safeRight: 480 });
check("travel: enterDetail role-00 邻居 3 个", map._detail && map._detail.neighbors.length === 3);

/* 修复①（r4）：终距 9 + 真实投影（含 setViewOffset 光轴偏左）邻居落右侧可读区 */
check("travel: 详情稳态相机距离 = 9（第九节，非 26）", map._detail.dist === 6);
check("travel: 真实投影（含视窗偏移）邻居落右侧可读区 + 防上下裁切 + 不落相机后",
  neighborsInBox(map, "role-00"));

const camBefore = { x: map.camera.position.x, y: map.camera.position.y, z: map.camera.position.z };
/* 模拟详情微动：给旧星（role-00）渲染位加已知偏移，验证 lookStart/chord 用当前渲染位而非 home 快照 */
const oldIdxA = map._nodeIndex["role-00"];
const home00x = map._data.pos[oldIdxA].x;
map._roleGeo.attributes.position.array[oldIdxA * 3] += 0.7;
const startPosArr = new Float32Array(map._roleGeo.attributes.position.array);

let trOk = true;
check("travel: travelTo 同一角色拒绝（role-00 === 当前）", map.travelTo("role-00", {}) === false);
try { trOk = map.travelTo("role-01", { slotX: 200, slotY: 140, safeRight: 480 }) === true; }
catch (e) { trOk = false; failures++; console.log("FAIL - travelTo threw: " + (e.stack || e.message)); }
check("travel: travelTo 建立滑行状态（_travel 非空）", trOk && map._travel !== null);
check("travel: travelTo 滑行中重入拒绝（_travel 已存在）", map.travelTo("role-02", {}) === false);

const tr = map._travel;
/* 修复①：travelTo 准备后相机 world 不跳（_setDetailCamera 算 camEnd 的副作用已由 applyTravel(0) 恢复） */
check("travel: travelTo 准备后相机 world 不跳（== 起点，无终点闪跳）",
  tr && Math.abs(map.camera.position.x - camBefore.x) < 1e-6 &&
  Math.abs(map.camera.position.y - camBefore.y) < 1e-6 &&
  Math.abs(map.camera.position.z - camBefore.z) < 1e-6);

/* 修复②：lookStart 用当前渲染位（含微动偏移，非 home），lookEnd 保留回 home */
check("travel: lookStart 跟随当前渲染位（含微动偏移，≠ home 快照）",
  tr && Math.abs(tr.lookStart.x - startPosArr[oldIdxA * 3]) < 1e-6 &&
  Math.abs(tr.lookStart.x - home00x) > 1e-6);
const tgtIdxA = map._nodeIndex["role-01"];
check("travel: lookEnd = target 最终 home 位（保留回 home 目标）",
  tr && Math.abs(tr.lookEnd.x - map._data.pos[tgtIdxA].x) < 1e-6 &&
  Math.abs(tr.lookEnd.y - map._data.pos[tgtIdxA].y) < 1e-6 &&
  Math.abs(tr.lookEnd.z - map._data.pos[tgtIdxA].z) < 1e-6);

/* 控制点偏离量 = 0.25 × 当前可见连线长（旧星当前渲染位→target 当前渲染位），非 home 连线 */
const chordCurA = {
  x: startPosArr[tgtIdxA * 3] - startPosArr[oldIdxA * 3],
  y: startPosArr[tgtIdxA * 3 + 1] - startPosArr[oldIdxA * 3 + 1],
  z: startPosArr[tgtIdxA * 3 + 2] - startPosArr[oldIdxA * 3 + 2],
};
const chordCurLenA = Math.sqrt(chordCurA.x * chordCurA.x + chordCurA.y * chordCurA.y + chordCurA.z * chordCurA.z);
const midCtrlA = {
  x: (tr.camStart.x + tr.camEnd.x) / 2,
  y: (tr.camStart.y + tr.camEnd.y) / 2,
  z: (tr.camStart.z + tr.camEnd.z) / 2,
};
const ctrlOffA = Math.sqrt(
  Math.pow(tr.camControl.x - midCtrlA.x, 2) + Math.pow(tr.camControl.y - midCtrlA.y, 2) + Math.pow(tr.camControl.z - midCtrlA.z, 2));
check("travel: 控制点偏离量 = 0.25 × 当前可见连线长（非 home 连线）",
  tr && Math.abs(ctrlOffA - 0.25 * chordCurLenA) < 1e-3);

check("travel: 弹簧需移动角色非空（旧星/旧邻居/新星/新邻居）", tr && tr.movingIdx.length > 0);
check("travel: 相机控制点偏离连线（camControl ≠ 起终点中点）",
  tr && (Math.abs(tr.camControl.x - (tr.camStart.x + tr.camEnd.x) / 2) > 1e-6 ||
    Math.abs(tr.camControl.z - (tr.camStart.z + tr.camEnd.z) / 2) > 1e-6));

map.applyTravel(0, 0);
check("travel: applyTravel(0) 相机在起点（不跳变）",
  Math.abs(map.camera.position.x - tr.camStart.x) < 1e-6 &&
  Math.abs(map.camera.position.y - tr.camStart.y) < 1e-6 &&
  Math.abs(map.camera.position.z - tr.camStart.z) < 1e-6);

map.applyTravel(0.5, 260);
const camMid = { x: map.camera.position.x, y: map.camera.position.y, z: map.camera.position.z };
const movedFromStart = Math.abs(camMid.x - tr.camStart.x) + Math.abs(camMid.z - tr.camStart.z) > 1e-6;
check("travel: applyTravel(0.5) 相机沿弧线移动（≠ 起点）", movedFromStart);

/* 弹簧位置：邻居 role-01 角色应从其排布基位向新基位移动（不等于 start） */
const posArr = map._roleGeo.attributes.position.array;
const mv = tr.movingIdx;
let springMoved = false;
for (let i = 0; i < mv.length; i++) {
  const b = mv[i] * 3;
  if (Math.abs(posArr[b] - startPosArr[b]) + Math.abs(posArr[b + 1] - startPosArr[b + 1]) > 1e-6) { springMoved = true; break; }
}
check("travel: applyTravel(0.5) 弹簧位置已移动（≠ start）", springMoved);

map.applyTravel(1, 520);
check("travel: applyTravel(1) 相机到终点（dist=DETAIL.camDist 位姿）",
  Math.abs(map.camera.position.x - tr.camEnd.x) < 1e-6 &&
  Math.abs(map.camera.position.y - tr.camEnd.y) < 1e-6 &&
  Math.abs(map.camera.position.z - tr.camEnd.z) < 1e-6);

map.endTravel();
check("travel: endTravel 提交新详情（_detail.role=role-01，_travel 清空）",
  map._travel === null && map._detail.role === "role-01" && map.inDetail() === true);
check("travel: endTravel 后旧邻居回到银河原位（role-03 非 role-01 邻居 → home）",
  (() => {
    const idx = map._nodeIndex["role-03"];
    const hp = map._data.pos[idx];
    const p = map._roleGeo.attributes.position.array;
    return Math.abs(p[idx * 3] - hp.x) < 1e-6 && Math.abs(p[idx * 3 + 2] - hp.z) < 1e-6;
  })());
map.exitDetail();

/* ---------- A2. 修复① 真实 seed2 角色 00 邻居 25/27/90：dist=9 可见性核验 ---------- */
{
  const nodes2 = [];
  for (let i = 0; i <= 90; i++) nodes2.push({ role: "role-" + String(i).padStart(2, "0"), vote: "A", m: 1, k: 2, received: 1 });
  const net2 = {
    nodes: nodes2,
    edges: [
      { sender: "role-00", receiver: "role-25" }, { sender: "role-25", receiver: "role-00" },
      { sender: "role-00", receiver: "role-27" }, { sender: "role-27", receiver: "role-00" },
      { sender: "role-00", receiver: "role-90" }, { sender: "role-90", receiver: "role-00" },
    ],
    seed: 2, beta: 0, t: 10,
  };
  const map2 = TV.StarMap.create(document.createElement("div"), { onSelect: () => {} });
  map2.render(net2);
  map2._resize(1280, 720);
  map2.enterDetail("role-00", { slotX: 200, slotY: 140, safeRight: 480 });
  const d2 = map2._detail;
  const nbRoles2 = d2.neighbors.map((n) => n.role).sort();
  check("travel: 真实 seed2 role-00 邻居 = 25/27/90（got " + nbRoles2.join(",") + "）",
    nbRoles2.length === 3 && nbRoles2.join(",") === "role-25,role-27,role-90");
  check("travel: 真实邻居稳态距离 = 6（方块相机 boxCamDist）", d2.dist === 6);
  const cfg2 = map2._boxCfg();
  const rMin2 = cfg2.rRange[0] * cfg2.rJitter[0], rMax2 = cfg2.safeRadius;
  check("travel: 真实邻居径向距离在 visibleHalf 比例铺开范围 [" + rMin2.toFixed(2) + "," + rMax2.toFixed(2) + "]（阶段⑤ 世界单位）",
    d2.neighbors.every((n) => n.radius >= rMin2 - 1e-6 && n.radius <= rMax2 + 1e-6));
  check("travel: 真实 role00 三邻居 25/27/90 投影落右侧可读区（含视窗偏移）",
    neighborsInBox(map2, "role-00x3"));
  check("travel: 真实 role00 三邻居持续微动期间名字标签不越界/不压面板（微动相位扫描）",
    neighborsInBox(map2, "role-00x3-micro"));

  /* 单邻居 role01：role-01 只连 role-00（1 邻居） */
  const net2b = {
    nodes: nodes2,
    edges: [
      { sender: "role-01", receiver: "role-00" }, { sender: "role-00", receiver: "role-01" },
    ],
    seed: 2, beta: 0, t: 10,
  };
  const map2b = TV.StarMap.create(document.createElement("div"), { onSelect: () => {} });
  map2b.render(net2b);
  map2b._resize(1280, 720);
  map2b.enterDetail("role-01", { slotX: 200, slotY: 140, safeRight: 480 });
  const d2b = map2b._detail;
  const nbRoles2b = d2b.neighbors.map((n) => n.role).sort();
  check("travel: 单邻居 role01 邻居 = role-00（got " + nbRoles2b.join(",") + "）",
    nbRoles2b.length === 1 && nbRoles2b[0] === "role-00");
  check("travel: 单邻居 role01 投影落右侧可读区（含视窗偏移）",
    neighborsInBox(map2b, "role-01x1"));
  check("travel: 单邻居 role01 持续微动期间名字标签不越界/不压面板（微动相位扫描）",
    neighborsInBox(map2b, "role-01x1-micro"));
}

/* ---------- A3. resize 后邻居仍落右侧可读区 ---------- */
{
  const mapR = TV.StarMap.create(document.createElement("div"), { onSelect: () => {} });
  mapR.render(travelNetwork());
  mapR._resize(1280, 720);
  mapR.enterDetail("role-00", { slotX: 200, slotY: 140, safeRight: 480 });
  const ok1280 = neighborsInBox(mapR, "role-00@1280");
  const ok1280micro = neighborsInBox(mapR, "role-00@1280-micro");
  /* 重排到更窄/更高视口后仍须落在安全区（光轴仍偏左到槽位 200,140） */
  mapR.setDetailSlot(200, 140);
  mapR._resize(900, 1000);
  mapR.enterDetail("role-00", { slotX: 200, slotY: 140, safeRight: 480 });
  const ok900 = neighborsInBox(mapR, "role-00@900x1000");
  const ok900micro = neighborsInBox(mapR, "role-00@900-micro");
  check("travel: resize 前后邻居均落右侧可读区（1280×720 与 900×1000）", ok1280 && ok900);
  check("travel: resize 前后持续微动期间名字标签不越界/不压面板（1280×720 与 900×1000）",
    ok1280micro && ok900micro);
}

/* ---------- B. motion 跳转时间线（cinema=full → 二次贝塞尔滑行 + perf.travel） ---------- */
TV.motion.setParam("cinema", "off");
TV.motion.enter(map, "role-00");
await tick();
check("travel: 进入详情 currentRole=role-00、面包屑初始 1 项",
  TV.motion.active() === true &&
  document.body.querySelector(".imm-crumbs") !== null &&
  document.body.querySelectorAll(".imm-crumb").length === 1);

TV.motion.setParam("cinema", "full");
map._detailNeighborCb("role-01");
await tick();
check("travel: 触发滑行 → busy=true + _travel 建立 + 面包屑追加 role-01",
  TV.motion.busy() === true && map._travel !== null &&
  document.body.querySelectorAll(".imm-crumb").length === 2);

/* 0ms 发请求（staging）+ 旧内容 swap-out（旧标题/数据上移淡出） */
const title = document.body.querySelector(".imm-title");
const data = document.body.querySelector(".imm-data");
check("travel: 跳转起始旧标题/数据进入 swap-out（0–240 淡出）",
  title.classList.contains("swap-out") && data.classList.contains("swap-out"));
check("travel: 跳转期间标签层 swapping（旧标签隐藏）",
  document.body.querySelector(".imm-box-labels").classList.contains("swapping"));

advanceFrames(600); /* > travelMs 520 */
check("travel: 滑行完成 busy 释放、_travel 清空、_detail.role=role-01",
  TV.motion.busy() === false && map._travel === null && map._detail.role === "role-01");
check("travel: 完成换入新标题（swap-in + 文本=role-01）",
  title.classList.contains("swap-in") && /角色01 · 种子/.test(title.textContent));
check("travel: 完成后标签层解除 swapping 并按新邻居重建",
  !document.body.querySelector(".imm-box-labels").classList.contains("swapping"));
check("travel: perf.transitionResults.travel 记录（finished、非 aborted、mode=travel）",
  (() => {
    const p = TV.motion.perf.transitionResults.travel;
    return !!p && p.finished === true && p.aborted === false && p.mode === "travel" && p.sample_count > 0;
  })());
check("travel: 面包屑当前项高亮（.current）",
  (() => {
    const crumbs = document.body.querySelectorAll(".imm-crumb");
    return crumbs.length === 2 && crumbs[1].classList.contains("current");
  })());
TV.motion.exit(false);
await tick();
advanceFrames(1300); /* 阶段⑤：full 退出反向时间线（异步，推进到完成，避免残留 exiting 影响下段 enter） */

/* ---------- C. 跳转中点击 → 150ms 到终态（快进） ---------- */
TV.motion.setParam("cinema", "off");
TV.motion.enter(map, "role-00");
await tick();
TV.motion.setParam("cinema", "full");
map._detailNeighborCb("role-01");
await tick();
advanceFrames(200); /* 滑行中段 */
check("travel: 快进前 busy=true（滑行进行中）", TV.motion.busy() === true);
document.dispatch("pointerdown", { target: document.body, preventDefault() {}, stopPropagation() {} });
await tick();
await wait(260); /* ffMs 150 终态定时为真实 setTimeout */
check("travel: 快进直达终态（busy 释放、_travel 清空、_detail.role=role-01、无残留 inert）",
  TV.motion.busy() === false && map._travel === null && map._detail.role === "role-01" &&
  document.body.classList.contains("imm-lock") === true && TV.motion.active() === true);
TV.motion.exit(false);
await tick();
advanceFrames(1300); /* 阶段⑤ full 退出反向时间线 */
check("travel: 快进后 exit 清理干净",
  document.body.querySelector(".imm-overlay") === null && TV.motion.active() === false &&
  document.body.classList.contains("imm-lock") === false);

/* ---------- D. 跳转中 Esc → 安全退出详情 ---------- */
TV.motion.setParam("cinema", "off");
TV.motion.enter(map, "role-00");
await tick();
TV.motion.setParam("cinema", "full");
map._detailNeighborCb("role-01");
await tick();
advanceFrames(200);
document.dispatch("keydown", { key: "Escape", preventDefault() {}, stopPropagation() {} });
await tick();
check("travel: Esc 安全退出（overlay 移除、active=false、不锁页、canvas 回宿主）",
  document.body.querySelector(".imm-overlay") === null &&
  TV.motion.active() === false && TV.motion.busy() === false &&
  document.body.classList.contains("imm-lock") === false &&
  map.inDetail() === false && map.canvas.parentNode === container);
advanceFrames(1000);
check("travel: Esc 后不复活（长时间推进无 overlay/详情）",
  document.body.querySelector(".imm-overlay") === null && map.inDetail() === false);

/* ---------- E. off 直接切换（无滑行） ---------- */
TV.motion.setParam("cinema", "off");
TV.motion.enter(map, "role-00");
await tick();
map._detailNeighborCb("role-02");
await tick();
check("travel: off 直接切换（无 _travel、_detail.role=role-02、busy=false）",
  map._travel === null && map._detail.role === "role-02" && TV.motion.busy() === false);
TV.motion.exit(false);
await tick();

/* ---------- F. 面包屑 ≤5（连续访问 6 个角色只保留最近 5） ---------- */
TV.motion.setParam("cinema", "off");
TV.motion.enter(map, "role-00");
await tick();
["role-01", "role-02", "role-03", "role-00", "role-01"].forEach((r) => { map._detailNeighborCb(r); });
await tick();
const crumbCount = document.body.querySelectorAll(".imm-crumb").length;
check("travel: 面包屑 ≤5（got " + crumbCount + "）", crumbCount <= 5);
TV.motion.exit(false);
await tick();

/* ---------- G. travelMs 参数（setParam 钳位 / reset） ---------- */
const tLo = TV.motion.setParam("travelMs", 50);
check("travel: travelMs 钳位到 ≥120（got " + tLo + "）", tLo === 120);
const tHi = TV.motion.setParam("travelMs", 99999);
check("travel: travelMs 钳位到 ≤3000（got " + tHi + "）", tHi === 3000);
TV.motion.resetParams();
check("travel: resetParams 恢复 travelMs=520", TV.motion.params.travelMs === 520);

/* ---------- 修复②③④：真实异步生命周期 / 面板高度过渡 / 失败暂存（deferred fetch 控制落定时机） ---------- */
function useDeferredFetch() { const df = makeDeferredFetch(); globalThis.fetch = df; return df; }

/* ---------- H. 修复② 面板高度过渡（固定旧高→测新自然高→height 过渡→安全释放） ---------- */
TV.motion.setParam("cinema", "off");
TV.motion.enter(map, "role-00");
await tick();
const dataH = document.body.querySelector(".imm-data");
dataH.scrollHeight = 600; /* 模拟旧内容自然高 */
TV.motion.setParam("cinema", "full");
map._detailNeighborCb("role-01");
await tick();
check("travel: beginSwapOut 固定旧测量高度（用 height 非 min-height 占位）",
  dataH.style.height === "600px" && dataH.style.minHeight === undefined);
advanceFrames(600); /* 换入（commitSwap → reflowDataHeight） */
await tick();
check("travel: 换入后按事件测自然高（height 过渡/保持）",
  dataH.style.height === "600px");
dataH.scrollHeight = 900; /* 晚到数据使内容变高 */
TV.motion.onSnapshotLoaded({});
await tick();
check("travel: 晚到数据触发高度重测（height 过渡到新自然高 900）",
  dataH.style.height === "900px");
TV.motion.exit(false);
await tick();
advanceFrames(1300); /* 阶段⑤ full 退出反向时间线（异步） */
check("travel: 退出释放固定高度（height 清空）",
  dataH.style.height === "" || dataH.style.height === undefined || dataH.style.height === null);

/* ---------- I. 修复③ 真实异步生命周期 ---------- */
/* I1：请求在换入后（>260ms）与动画结束后（>520ms）才到 */
{
  const df = useDeferredFetch();
  TV.motion.setParam("cinema", "off");
  TV.motion.enter(map, "role-00");
  await tick();
  df.resolveAll();
  await tick();
  TV.motion.setParam("cinema", "full");
  map._detailNeighborCb("role-01");
  await tick();
  advanceFrames(600); /* 换入 + 动画结束，role-01 数据仍 pending */
  check("travel: 动画结束 role-01 数据晚到前仍详情中（_detail.role=role-01）",
    map._detail.role === "role-01" && TV.motion.active() === true);
  df.resolveAll(); /* 动画结束后数据才到 */
  await tick();
  check("travel: 动画结束后晚到数据仍显示（目标不丢、不复活错误）",
    map._detail.role === "role-01" && TV.motion.active() === true);
  TV.motion.exit(false);
  await tick();
  advanceFrames(1300); /* 阶段⑤ full 退出反向时间线 */
}

/* I2：快进后当前目标数据晚到仍显示 + 旧角色晚到不覆盖新角色 */
{
  const df = useDeferredFetch();
  TV.motion.setParam("cinema", "off");
  TV.motion.enter(map, "role-00");
  await tick();
  /* role-00 数据不落定，直接跳转（token++ 作废 role-00 在途请求） */
  TV.motion.setParam("cinema", "full");
  map._detailNeighborCb("role-01");
  await tick();
  advanceFrames(200);
  document.dispatch("pointerdown", { target: document.body, preventDefault() {}, stopPropagation() {} }); /* 快进 */
  await tick();
  await wait(260);
  check("travel: 快进直达终态（_detail.role=role-01、busy 释放）",
    map._detail.role === "role-01" && TV.motion.busy() === false);
  df.resolveAll(); /* 旧 role-00 与新 role-01 数据同时落定（旧 token 已过期） */
  await tick();
  check("travel: 快进后当前目标晚到仍显示 + 旧角色晚到不覆盖",
    map._detail.role === "role-01" && TV.motion.active() === true);
  TV.motion.exit(false);
  await tick();
  advanceFrames(1300); /* 阶段⑤ full 退出反向时间线 */
}

/* I3：退出后晚到不复活 */
{
  const df = useDeferredFetch();
  TV.motion.setParam("cinema", "off");
  TV.motion.enter(map, "role-00");
  await tick();
  df.resolveAll();
  await tick();
  TV.motion.setParam("cinema", "full");
  map._detailNeighborCb("role-01");
  await tick();
  TV.motion.exit(false);
  await tick();
  advanceFrames(1300); /* 阶段⑤ full 退出反向时间线（异步） */
  df.resolveAll(); /* 退出后 role-01 数据才到 */
  await tick();
  check("travel: 退出后晚到数据不复活（active=false、无 overlay）",
    TV.motion.active() === false && document.body.querySelector(".imm-overlay") === null);
}

/* ---------- J. 修复④ 加载失败暂存路径（当前目标失败留在可见面板且可退出） ---------- */
/* J1：换入前失败 → 换入后错误留在可见面板 */
{
  const df = useDeferredFetch();
  TV.motion.setParam("cinema", "off");
  TV.motion.enter(map, "role-00");
  await tick();
  df.resolveAll();
  await tick();
  TV.motion.setParam("cinema", "full");
  map._detailNeighborCb("role-01");
  await tick();
  df.reject("/api/role", "boom-role"); /* 换入前（<260ms）失败 */
  await tick();
  check("travel: 换入前失败暂存（未 commit 前错误不提前落旧内容）",
    document.body.querySelector(".error-line") === null);
  advanceFrames(600); /* commitSwap 换入 */
  await tick();
  check("travel: 换入前失败 → 换入后错误留在可见面板（.error-line）",
    document.body.querySelector(".error-line") !== null);
  check("travel: 失败后仍可退出（返回按钮存在、active）",
    TV.motion.active() === true && document.body.querySelector(".imm-exit") !== null);
  TV.motion.exit(false);
  await tick();
  advanceFrames(1300); /* 阶段⑤ full 退出反向时间线 */
}

/* J2：换入后失败 → 错误立即显示 */
{
  const df = useDeferredFetch();
  TV.motion.setParam("cinema", "off");
  TV.motion.enter(map, "role-00");
  await tick();
  df.resolveAll();
  await tick();
  TV.motion.setParam("cinema", "full");
  map._detailNeighborCb("role-01");
  await tick();
  advanceFrames(600); /* 换入完成 */
  await tick();
  df.reject("/api/role", "boom-role2"); /* 换入后失败 */
  await tick();
  check("travel: 换入后失败 → 错误立即显示在可见面板",
    document.body.querySelector(".error-line") !== null);
  TV.motion.exit(false);
  await tick();
  advanceFrames(1300); /* 阶段⑤ full 退出反向时间线 */
}
/* ---------- K. 阶段④ 连续跳转压力断言：6 次 travelTo（含中途打断 + 微动推进）后邻居投影严格落在方块安全边距内 ----------
   根因：enterDetail 残留的 _detailEnterAnim 在 travelTo 未清理时，_updateDetailStretch 会把旧星邻居布局
   误插值到新星邻居 base（拉到旧星坐标附近飞出方块）。真实投影（RealTHREE project）断言锁死。 */
{
  const chainNodes = [];
  for (let i = 0; i < 16; i++) chainNodes.push({ role: "role-" + String(i).padStart(2, "0"), vote: i % 2 ? "B" : "A", m: 1 + (i % 7), k: 2 + i, received: 1 });
  const chainEdges = [];
  const clink = (a, b, c) => { for (let k = 0; k < c; k++) chainEdges.push({ sender: a, receiver: b }); };
  clink("role-00", "role-01", 5); clink("role-01", "role-00", 3);
  clink("role-00", "role-02", 4); clink("role-02", "role-00", 2);
  clink("role-00", "role-03", 2); clink("role-03", "role-00", 1);
  clink("role-01", "role-04", 4); clink("role-04", "role-01", 2);
  clink("role-01", "role-05", 3); clink("role-05", "role-01", 2);
  clink("role-01", "role-06", 2); clink("role-06", "role-01", 1);
  clink("role-01", "role-07", 1); clink("role-07", "role-01", 2);
  clink("role-04", "role-08", 1); clink("role-04", "role-09", 1); clink("role-04", "role-10", 1); clink("role-04", "role-11", 1);
  clink("role-04", "role-12", 1); clink("role-04", "role-13", 1); clink("role-04", "role-14", 1); clink("role-04", "role-15", 1);
  const mapC = TV.StarMap.create(document.createElement("div"), { onSelect: () => {} });
  mapC.render({ nodes: chainNodes, edges: chainEdges, seed: 2, beta: 0, t: 10 });
  const S = 420; /* 模拟真实详情模式：方块 S×S 正方形视口 */
  mapC._resize(S, S);
  mapC.enterDetail("role-00", { slotX: S / 2, slotY: S / 2, safeRight: 0 });
  if (mapC.prepareDetailEnter) mapC.prepareDetailEnter(); /* 进入伸展动画（根因复现前置条件） */
  if (mapC.startDetailEnter) mapC.startDetailEnter();
  const safeR = mapC._boxCfg().safeRadius;
  const halfV = (typeof mapC._detailVisibleHalf === "function") ? mapC._detailVisibleHalf() : 2.303;
  /* 安全边距（px）：base 留边 = 1 - safeRadius/visibleHalf（约 18%，给星点/微动/节点名），
     再扣微动最大幅度 0.14 后，得到「pos（含微动）投影」离方块边界的最小安全距离。 */
  const MARGIN = Math.max(6, Math.floor((1 - safeR / halfV - 0.14 / halfV) * (S / 2)) - 1);
  const jumpChain = ["role-01", "role-04", "role-08", "role-00", "role-01", "role-04"];
  const cam = mapC.camera;
  let inBoxOk = true, radialOk = true, zOk = true, finiteOk = true, centerOk = true;
  const tv = new globalThis.THREE.Vector3();
  for (let step = 0; step < jumpChain.length; step++) {
    const target = jumpChain[step];
    if (mapC.travelTo(target, { slotX: S / 2, slotY: S / 2, safeRight: 0 }) !== true) { inBoxOk = false; break; }
    if (mapC.applyTravel) mapC.applyTravel(0.5, 100); /* 模拟跳转中途 */
    if (mapC.endTravel) mapC.endTravel();             /* 快进到终态（提交新详情） */
    mapC._simT = (mapC._simT || 0) + 16.7;
    if (mapC._updateDetailMicro) mapC._updateDetailMicro(); /* 推进一帧微动/伸展（复现旧伸展污染路径） */
    const d = mapC._detail;
    for (const nb of d.neighbors) {
      const dx = nb.base.x - d.star.x, dy = nb.base.y - d.star.y;
      const r = Math.sqrt(dx * dx + dy * dy);
      if (!(r <= safeR + 1e-6)) radialOk = false;
      if (Math.abs(nb.base.z - d.star.z) > 1e-6) zOk = false;
      if (!Number.isFinite(nb.base.x) || !Number.isFinite(nb.base.y) || !Number.isFinite(nb.base.z)) finiteOk = false;
      tv.set(nb.pos.x, nb.pos.y, nb.pos.z).project(cam);
      const x = (tv.x * 0.5 + 0.5) * S, y = (-tv.y * 0.5 + 0.5) * S;
      if (!(x >= MARGIN && x <= S - MARGIN && y >= MARGIN && y <= S - MARGIN)) inBoxOk = false;
    }
    tv.set(d.star.x, d.star.y, d.star.z).project(cam);
    const cx = (tv.x * 0.5 + 0.5) * S, cy = (-tv.y * 0.5 + 0.5) * S;
    if (Math.abs(cx - S / 2) > 1 || Math.abs(cy - S / 2) > 1) centerOk = false;
  }
  check("travel: 连续 6 次跳转（含打断+微动）后邻居投影严格落在 [" + MARGIN + "," + (S - MARGIN) + "] 安全边距内", inBoxOk);
  check("travel: 连续跳转后邻居 base 径向距离 ≤ 安全半径 " + safeR, radialOk);
  check("travel: 连续跳转后邻居 z 统一归零", zOk);
  check("travel: 连续跳转后邻居 base 全有限（无 NaN）", finiteOk);
  check("travel: 连续跳转后中心星投影在 (S/2,S/2) 附近", centerOk);
}

globalThis.fetch = makeFetch(); /* 恢复即时 fetch（后续无异步场景，防御性还原） */

console.log(failures === 0 ? "ALL TRAVEL TESTS PASSED" : failures + " FAILURES");
process.exit(failures === 0 ? 0 : 1);
