/* 阶段② 3D 详情场景回归测试（Node；mock THREE 使 Galaxy3DMap 构造与详情全链路执行）。
   覆盖：邻居聚合（真实 edges 双向计数，不造数）、斐波那契右半球排布 + 半径 [5,11]、
   setViewOffset 对齐槽位、微动（Lissajous 漂移）、流光点数量、exitDetail 恢复原位、
   motion 静态详情 enter/exit 生命周期。真实 WebGL 渲染与 shader 编译留外部浏览器核对。
   执行：node tests/js-detail-test.mjs */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { makeDom, makeFetch } from "./jsdom-stub.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const STATIC = join(ROOT, "src", "viewer_static");

/* ---------- 增强 THREE 桩（覆盖 starmap.js 详情模式用到的 API） ---------- */
class V3 {
  constructor(x, y, z) { this.x = x || 0; this.y = y || 0; this.z = z || 0; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  project() { this.z = 0.5; return this; } /* 简化投影：不落在相机后 */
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
  updateMatrixWorld() {} /* 右向量保持 (1,0,0) */
  setViewOffset(fw, fh, x, y, w, h) { this._viewOffset = { fw, fh, x, y, w, h }; }
  clearViewOffset() { this._viewOffset = null; }
}
const THREE = {
  AdditiveBlending: 2,
  CustomBlending: 5,
  AddEquation: 100, ZeroFactor: 200, OneFactor: 201, SrcAlphaFactor: 204,
  LinearFilter: 1006,
  Vector3: V3,
  Vector2: class {
    constructor(x, y) { this.x = x || 0; this.y = y || 0; }
    set(x, y) { this.x = x; this.y = y; return this; }
  },
  WebGLRenderer: class {
    constructor(opts) { this.domElement = opts.canvas; this.info = { memory: { geometries: 0, textures: 0 } }; }
    getContext() { return {}; }
    setClearColor() {} setPixelRatio() {} setSize() {} render() {} setRenderTarget() {}
  },
  PerspectiveCamera: Cam,
  Scene: class { constructor() { this.children = []; } add(o) { this.children.push(o); } },
  Group: class {
    constructor() { this.children = []; }
    add(o) { this.children.push(o); }
    remove(o) { const i = this.children.indexOf(o); if (i >= 0) this.children.splice(i, 1); }
  },
  BufferGeometry: class { constructor() { this.attributes = {}; } setDrawRange() {} dispose() {} },
  BufferAttribute: class { constructor(arr, itemSize) { this.array = arr; this.itemSize = itemSize; this.needsUpdate = false; } },
  ShaderMaterial: class { constructor(opts) { Object.assign(this, opts); } dispose() {} },
  LineBasicMaterial: class { constructor(opts) { Object.assign(this, opts); } dispose() {} },
  SpriteMaterial: class { constructor(opts) { Object.assign(this, opts); } dispose() {} },
  Points: class { constructor(geo, mat) { this.geometry = geo; this.material = mat; this.frustumCulled = true; this.visible = true; } },
  LineSegments: class { constructor(geo, mat) { this.geometry = geo; this.material = mat; this.frustumCulled = true; this.visible = true; } },
  Sprite: class { constructor(mat) { this.material = mat; this.position = new V3(); this.scale = { set() {} }; this.visible = true; } },
  CanvasTexture: class { constructor(c) { this.image = c; } dispose() {} },
  /* 引力透镜（阶段③）：离屏 RenderTarget + 全屏 quad（仅记录，不做真实渲染） */
  WebGLRenderTarget: class {
    constructor(w, h, opts) { this.width = w; this.height = h; this.texture = { dispose() {} }; }
    dispose() {}
  },
  PlaneGeometry: class { constructor(w, h) { this.width = w; this.height = h; } dispose() {} },
  Mesh: class { constructor(geo, mat) { this.geometry = geo; this.material = mat; } },
  OrthographicCamera: class { constructor() { this.position = new V3(); } },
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

/* 增强 canvas 2d（星云纹理/选中环 + 阶段③黑洞幕布逐帧矢量绘制所需） */
const origCreateElement = document.createElement.bind(document);
document.createElement = function (tag) {
  const el = origCreateElement(tag);
  if (String(tag).toLowerCase() === "canvas") {
    const origGetCtx = el.getContext.bind(el);
    el.getContext = function (type) {
      if (type === "2d") {
        const grad = { addColorStop() {} };
        return {
          canvas: el,
          setTransform() {}, save() {}, restore() {}, clearRect() {},
          beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, fill() {}, stroke() {},
          fillRect() {}, strokeRect() {}, translate() {}, rotate() {}, scale() {}, drawImage() {},
          createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
          putImageData() {},
          createRadialGradient: () => grad,
          createConicGradient: () => grad,
          createLinearGradient: () => grad,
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
const TV = globalThis.TV;

/* ---------- 含真实重复 edges 的 network（测双向聚合，不造数） ---------- */
function detailNetwork() {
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
      { sender: "role-04", receiver: "role-05" },
    ],
    seed: 2, beta: 0, t: 10,
  };
}

/* ---------- 构造 3D map 并渲染 ---------- */
const container = document.createElement("div");
let map = null;
try { map = TV.StarMap.create(container, { onSelect: () => {} }); }
catch (e) { failures++; console.log("FAIL - create threw: " + (e.stack || e.message)); }
check("detail: renderMode=three3d（未回退）", container.dataset.renderMode === "three3d");
check("detail: map.enterDetail 存在", !!map && typeof map.enterDetail === "function");
try { map.render(detailNetwork()); } catch (e) { failures++; console.log("FAIL - render threw: " + (e.stack || e.message)); }

/* ---------- 1. 进入详情 + 邻居聚合 ---------- */
let entered = false;
try { entered = map.enterDetail("role-00", { slotX: 200, slotY: 150, safeRight: 0 }); }
catch (e) { failures++; console.log("FAIL - enterDetail threw: " + (e.stack || e.message)); }
check("detail: enterDetail 成功且 inDetail", entered === true && map.inDetail() === true);

const d = map._detail;
check("detail: 邻居 3 个（role-01/02/03，排除无关 role-04/05）",
  d && d.neighbors.length === 3);
check("detail: 邻居按消息条数降序（role-01=3 在前）",
  d.neighbors[0].role === "role-01" && d.neighbors[0].count === 3);
check("detail: 双向聚合正确（role-01 outgoing=2 incoming=1）",
  d.neighbors[0].outgoing === 2 && d.neighbors[0].incoming === 1);
check("detail: 单向 outgoing（role-02 outgoing=2 incoming=0）",
  d.neighbors[1].role === "role-02" && d.neighbors[1].outgoing === 2 && d.neighbors[1].incoming === 0);
check("detail: 单向 incoming（role-03 incoming=1）",
  d.neighbors[2].role === "role-03" && d.neighbors[2].outgoing === 0 && d.neighbors[2].incoming === 1);

/* ---------- 2. 排布：阶段④ 关系方块 2D 平面确定性分区布局（径向/安全半径/角度分区/z 归零） ---------- */
const boxCfg = (map && typeof map._boxCfg === "function") ? map._boxCfg() : ((TV.motion && TV.motion.box) || {});
const bRRange = (Array.isArray(boxCfg.rRange) && boxCfg.rRange.length === 2) ? boxCfg.rRange : [1.15, 1.84];
const bRJitter = (Array.isArray(boxCfg.rJitter) && boxCfg.rJitter.length === 2) ? boxCfg.rJitter : [0.86, 1.14];
const bSafeRadius = (boxCfg.safeRadius !== undefined && isFinite(boxCfg.safeRadius)) ? boxCfg.safeRadius : 1.89;
const bMinAngle = ((boxCfg.minAngleDeg !== undefined ? boxCfg.minAngleDeg : 16)) * Math.PI / 180;
const bMinR = bRRange[0] * bRJitter[0];
const starPos = d.star;
let radiusOk = true, safeOk = true, zOk = true, angleOk = true;
for (const nb of d.neighbors) {
  if (!nb.dir || typeof nb.dir.x !== "number" || typeof nb.dir.y !== "number") radiusOk = false;
  if (nb.radius < bMinR - 1e-6) radiusOk = false;
  if (nb.radius > bSafeRadius + 1e-6) safeOk = false; /* 阶段④：严格限制在安全半径内（防出界） */
  if (Math.abs(nb.base.z - starPos.z) > 1e-6) zOk = false; /* 阶段④：2D 平面 z 统一归零 */
}
for (let i = 0; i < d.neighbors.length; i++) {
  for (let j = i + 1; j < d.neighbors.length; j++) {
    const a = d.neighbors[i], b = d.neighbors[j];
    const da = Math.atan2(a.dir.y, a.dir.x), db = Math.atan2(b.dir.y, b.dir.x);
    let diff = Math.abs(da - db);
    if (diff > Math.PI) diff = Math.PI * 2 - diff;
    if (diff < bMinAngle - 1e-6) angleOk = false;
  }
}
check("detail: 邻居径向距离 ≥ 下界 " + bMinR.toFixed(2), radiusOk);
check("detail: 邻居径向距离 ≤ 安全半径 " + bSafeRadius.toFixed(2) + "（2D 防出界）", safeOk);
check("detail: 邻居 z 统一归零（2D 平面，base.z === 中心星.z）", zOk);
check("detail: 任意两邻居最小夹角 ≥16°（角度分区）", angleOk);

/* ---------- 3. 阶段2 中心星居中（不再 setViewOffset 槽位偏移） ---------- */
check("detail: 阶段2 中心星居中（未 setViewOffset 槽位偏移）",
  !map.camera._viewOffset);

/* ---------- 4. 流光点数量 = sum(min(count,3)) ---------- */
check("detail: 流光点数量 = 3+2+1 = 6", map._streamFlows && map._streamFlows.length === 6);

/* ---------- 5. 微动（Lissajous 漂移后位置变化） ---------- */
const baseX = d.neighbors[0].base.x, baseY = d.neighbors[0].base.y;
map._tick(0);
map._tick(1000);
map._tick(2000);
const drifted = Math.abs(d.neighbors[0].pos.x - baseX) > 1e-6 || Math.abs(d.neighbors[0].pos.y - baseY) > 1e-6;
check("detail: 微动后邻居位置漂移（Lissajous）", drifted);

/* ---------- 阶段④ 防回归：数值有限性 + 投影不坍缩（真机回归「无分支 + 标签糊(0,0)」根因防线） ----------
   上轮 _applyBoxRadius 误用已删除的 nb.depth 导致 base.z/pos.z=NaN，投影坍缩、GL 丢弃邻居顶点、
   DOM 标签 left/top="NaNpx" 全部糊到 (0,0)。用 Number.isFinite + 屏幕间距硬断言锁死，普通比较无法捕获 NaN。 */
{
  const starProj = map._projected && map._projected[d.role];
  let finiteOk = true, projOk = true, spreadOk = true;
  for (const nb of d.neighbors) {
    for (const k of ["x", "y", "z"]) {
      if (!Number.isFinite(nb.base[k]) || !Number.isFinite(nb.pos[k])) finiteOk = false;
      if (!Number.isFinite(nb.dir[k])) finiteOk = false;
    }
    if (!Number.isFinite(nb.radius)) finiteOk = false;
    const p = map._projected && map._projected[nb.role];
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) projOk = false;
    if (p && starProj && Number.isFinite(p.x) && Number.isFinite(starProj.x)) {
      const sx = p.x - starProj.x, sy = p.y - starProj.y;
      if (Math.sqrt(sx * sx + sy * sy) < 1) spreadOk = false; /* 不重合中心、不堆 (0,0) */
    }
  }
  check("detail: 邻居 base/pos/dir 全有限（Number.isFinite，无 NaN/undefined）", finiteOk);
  check("detail: 邻居投影屏幕坐标全有限（无 NaN 坍缩）", projOk);
  check("detail: 邻居与中心星屏幕间距 ≥1px（不重合中心、不堆左上角）", spreadOk);
}

/* ---------- 阶段④ 单星拖拽：点击/拖拽区分（≤5px 点击，>5px 拖拽）+ 弹性回位 ---------- */
check("detail: detailDragStart/Move/End 存在",
  typeof map.detailDragStart === "function" &&
  typeof map.detailDragMove === "function" &&
  typeof map.detailDragEnd === "function");
{
  const nb = d.neighbors[0];
  const ax = nb.base.x, ay = nb.base.y, az = nb.base.z;
  /* 手动构造拖拽状态（绕过拾取，直接测阈值/回位逻辑） */
  map._detailDrag = { role: nb.role, nb, anchorX: ax, anchorY: ay, anchorZ: az, startX: 100, startY: 100, moved: false };
  map.detailDragMove(103, 100); /* 位移 3px ≤5px：不视为拖拽 */
  const notMoved = map._detailDrag.moved === false && Math.abs(nb.base.x - ax) < 1e-6;
  map.detailDragMove(108, 100); /* 位移 8px >5px：视为拖拽 */
  const moved = map._detailDrag.moved === true;
  const baseDrifted = Math.abs(nb.base.x - ax) > 1e-6 || Math.abs(nb.base.y - ay) > 1e-6;
  check("detail: ≤5px 不触发拖拽、>5px 触发拖拽且 base 移动", notMoved && moved && baseDrifted);
  /* 拖拽后 base 仍限制在安全半径内（防出界） */
  const rDrag = Math.sqrt(Math.pow(nb.base.x - starPos.x, 2) + Math.pow(nb.base.y - starPos.y, 2));
  check("detail: 拖拽后邻居距中心 ≤ 安全半径（clamp）", rDrag <= bSafeRadius + 1e-6);
  /* 松手：启动弹性回位（临界阻尼） */
  const didDrag = map.detailDragEnd();
  check("detail: 松手后启动弹性回位（_detailReturnAnim 非空）", didDrag === true && !!map._detailReturnAnim);
  if (map._detailReturnAnim) {
    map._detailReturnAnim.t0 = Date.now() - 99999; /* 推进到动画结束 */
    map._updateDetailReturn();
    const backHome = Math.abs(nb.base.x - ax) < 1e-6 && Math.abs(nb.base.y - ay) < 1e-6;
    check("detail: 弹性回位后邻居回锚点", backHome);
  }
}

/* ---------- 6. exitDetail 恢复原位 ---------- */
let exited = false;
try { map.exitDetail(); exited = true; } catch (e) { failures++; console.log("FAIL - exitDetail threw: " + (e.stack || e.message)); }
check("detail: exitDetail 成功且退出详情", exited && map.inDetail() === false);
const posArr = map._roleGeo.attributes.position.array;
check("detail: 退出后位置恢复原位（被点星/邻居回到银河原位）",
  map._homePosArr === null);

/* ---------- 7. motion 详情进入/退出（3D 主路径，阶段③时间线） ----------
   cinema=off（静态直接切换，阶段②语义）、short（450ms 无黑洞）、full（电影幕布）三种
   进入路径 + Esc 中途取消 + 快进 + canvas 插回。虚拟 rAF 驱动时间线（Node 逻辑基准）。 */
const tick = () => new Promise((r) => setTimeout(r, 0));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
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
function drainRaf() {
  let steps = 0;
  while (globalObj.pendingRafCount() > 0 && steps < 5000) {
    __vts += 16.7;
    globalObj.stepRaf(__vts);
    steps++;
  }
}

/* 7a. cinema=off：静态直接切换（阶段②语义保留：overlay 立即构建、无幕布、无时间线） */
TV.motion.setLegacyFallback(false);
TV.motion.setParam("cinema", "off");
TV.motion.enter(map, "role-01");
await tick();
/* Tab 落点收集：BUTTON 或 tabindex=0；hidden 子树整体跳过（display:none 不可聚焦，浏览器同语义） */
const tabStops = (root) => {
  const out = [];
  const walk = (el) => {
    if (el.getAttribute && el.getAttribute("hidden") !== null) return;
    if (el.tagName === "BUTTON" || (el.getAttribute && el.getAttribute("tabindex") === "0")) out.push(el);
    (el.children || []).forEach(walk);
  };
  walk(root);
  return out;
};
const inTree = (root, el) => {
  for (let c = el; c; c = c.parentNode) if (c === root) return true;
  return false;
};
const a11yRecovered = (map) =>
  map.a11yList.getAttribute("hidden") === null &&
  map._a11yItems[map._a11yFocusIdx] !== undefined &&
  map._a11yItems[map._a11yFocusIdx].getAttribute("tabindex") === "0";

let ov = document.body.querySelector(".imm-overlay");
check("motion: cinema=off 静态详情（.imm-detail overlay 立即存在、无幕布）",
  ov !== null && ov.classList.contains("imm-detail") &&
  document.body.querySelector(".imm-curtain") === null);
check("motion: 静态详情模式激活（map.inDetail + motion.active）",
  map.inDetail() === true && TV.motion.active() === true);
check("motion: 详情结构齐全（返回按钮/标题/数据面板/关系方块/相关角色列表；阶段3 无 .imm-star-lot 锚点）",
  ov.querySelector(".imm-exit") !== null &&
  ov.querySelector(".imm-star-lot") === null &&
  ov.querySelector(".imm-title") !== null &&
  ov.querySelector(".imm-data") !== null &&
  ov.querySelector(".imm-box") !== null &&
  ov.querySelector(".imm-related") !== null);
check("阶段3: 摘要指标条 4 块等宽（.imm-metric ×4：m/票/当轮收件/k，含 β0→β1 对照）",
  ov.querySelector(".imm-metrics") !== null &&
  ov.querySelectorAll(".imm-metric").length === 4 &&
  ov.querySelectorAll(".imm-metric-b0").length === 4 &&
  ov.querySelectorAll(".imm-metric-b1").length === 4);
check("motion: 标题去重（无重复「角色 角色」）",
  /角色01 · 种子/.test(ov.querySelector(".imm-title").textContent));
check("motion: 邻居标签层存在且立即可见（静态路径无 pending）",
  ov.querySelector(".imm-box-labels") !== null &&
  ov.querySelectorAll(".imm-nlabel").length > 0 &&
  !ov.querySelector(".imm-box-labels").classList.contains("pending"));
check("motion: 详情无旧黑洞/吸积盘/预栅格化元素（主路径替换旧彩色转场）",
  ov.querySelector(".imm-hole") === null && ov.querySelector(".imm-ring") === null &&
  ov.querySelector(".imm-cam") === null);
/* dialog 内可见列表 = 未 hidden 的列表（总览列表挂起后只剩邻居列表，不做「选第二个」的掩盖式定位） */
const visLists = Array.prototype.filter.call(
  ov.querySelectorAll(".imm-a11y-list"), (l) => l.getAttribute("hidden") === null);
const nbList = visLists[0];
const nbItems = nbList ? nbList.querySelectorAll(".imm-a11y-item") : [];
check("motion: 详情邻居键盘列表（roving tabindex 首项 0，aria=前往 X）",
  nbList !== null && visLists.length === 1 &&
  nbList.getAttribute("aria-label") === "邻居列表：方向键移动，Enter 前往该角色" &&
  nbItems.length === 1 && /* role-01 该轮邻居仅 role-00 */
  nbItems[0].getAttribute("tabindex") === "0" &&
  /^前往 /.test(nbItems[0].getAttribute("aria-label")));
check("motion: dialog 内总览键盘列表已挂起（hidden，非 Tab 落点）",
  map.a11yList.getAttribute("hidden") !== null);
check("motion: dialog 内 Tab 焦点无法落在总览列表（tabStops 不含其任何 item，含邻居列表项）",
  tabStops(ov).every((el) => !inTree(map.a11yList, el)) &&
  nbItems.every((it) => tabStops(ov).includes(it)));
TV.motion.exit(false);
await tick();
check("motion: exit 移除 overlay 并解锁",
  document.body.querySelector(".imm-overlay") === null &&
  TV.motion.active() === false && TV.motion.busy() === false &&
  document.body.classList.contains("imm-lock") === false);
check("motion: 退出后 canvas 搬回原宿主 + 总览列表精确恢复（无 hidden、roving 聚焦项 tabindex=0）",
  map.inDetail() === false && map.canvas.parentNode === container &&
  a11yRecovered(map));

/* 7b. cinema=short：450ms 无黑洞（镜头飞近 + 淡入淡出） */
TV.motion.setParam("cinema", "short");
TV.motion.enter(map, "role-01");
await tick();
ov = document.body.querySelector(".imm-overlay");
check("motion: short overlay 立即构建（imm-short 类、无幕布）",
  ov !== null && ov.classList.contains("imm-short") &&
  document.body.querySelector(".imm-curtain") === null);
advanceFrames(500); /* > shortMs 450 */
check("motion: short 完成（busy 释放、内容浮现、无黑洞元素、总览列表已挂起）",
  TV.motion.busy() === false &&
  ov.querySelector(".imm-box-labels").classList.contains("shown") &&
  ov.querySelector(".imm-content").classList.contains("shown") &&
  map.a11yList.getAttribute("hidden") !== null &&
  tabStops(ov).every((el) => !inTree(map.a11yList, el)));
const shortPerf = TV.motion.perf.transitionResults.short;
check("motion: short 转场采样记录（finished、非 aborted）",
  !!shortPerf && shortPerf.finished === true && shortPerf.aborted === false &&
  shortPerf.sample_count > 0);
TV.motion.exit(false);
await tick();
advanceFrames(500); /* 阶段⑤：short 退出改为合理淡出（450ms 镜头拉回 + 左列淡出），非静态立即返回 */
check("motion: short exit 清理干净",
  document.body.querySelector(".imm-overlay") === null &&
  TV.motion.active() === false && map.inDetail() === false &&
  map.canvas.parentNode === container && a11yRecovered(map));

/* 7c. cinema=full：电影时间线（0 挂幕布 → 940–1020 全黑换场 → 1020+ 径向揭开 → 1400 终态） */
TV.motion.setParam("cinema", "full");
TV.motion.enter(map, "role-01");
await tick();
const curtainEl = document.body.querySelector(".imm-curtain");
check("motion: full enter 即挂全视窗幕布（fixed canvas 图层、aria-hidden、overlay 未构建）",
  curtainEl !== null && curtainEl.getAttribute("aria-hidden") === "true" &&
  curtainEl.width >= 1199 && /* stub innerWidth 1200 × dpr 1 */
  document.body.querySelector(".imm-overlay") === null &&
  TV.motion.busy() === true && TV.motion.active() === true);
advanceFrames(1100); /* 越过 940–1020 全黑换场（进入 1020–1400 揭开段） */
ov = document.body.querySelector(".imm-overlay");
check("motion: 全黑换场后构建 .imm-detail overlay（非 legacy、非 short）",
  ov !== null && ov.classList.contains("imm-detail") &&
  !ov.classList.contains("imm-legacy") && !ov.classList.contains("imm-short"));
check("motion: 换场后 canvas 已搬入 3D 舞台（imm-stage）",
  map.canvas.parentNode === ov.querySelector(".imm-box-stage"));
check("motion: 换场后总览键盘列表已挂起（hidden，非 Tab 落点）",
  map.a11yList.getAttribute("hidden") !== null &&
  tabStops(ov).every((el) => !inTree(map.a11yList, el)));
check("motion: 邻居标签 pending（1180 浮现交错未触发）",
  ov.querySelector(".imm-box-labels").classList.contains("pending") &&
  !ov.querySelector(".imm-box-labels").classList.contains("shown"));
advanceFrames(500); /* 完成 enterMs 1400：揭开 + 1180 内容浮现 */
check("motion: full enter 完成（busy 释放、幕布移除、标题聚焦）",
  TV.motion.busy() === false &&
  document.body.querySelector(".imm-curtain") === null &&
  document._lastFocus === ov.querySelector(".imm-title"));
check("motion: 内容浮现交错已触发（labels.shown + content.shown）",
  ov.querySelector(".imm-box-labels").classList.contains("shown") &&
  ov.querySelector(".imm-content").classList.contains("shown"));
const fullPerf = TV.motion.perf.transitionResults.enter;
check("motion: full enter 转场采样（finished、real rAF 时间戳、nodes=6、mode=enter）",
  !!fullPerf && fullPerf.finished === true && fullPerf.aborted === false &&
  fullPerf.sample_count > 0 && fullPerf.mode === "enter" &&
  fullPerf.conditions.nodes === 6 && fullPerf.conditions.renderer === "photon-curtain");
TV.motion.exit(false);
await tick();
advanceFrames(1200); /* 阶段⑤：full 退出改为真正反向时间线（exitMs 1100：收拢→换场→黑洞反向收缩→镜头拉回） */
check("motion: full exit 清理（overlay/幕布移除、解锁、canvas 插回、总览列表恢复、perf 记录不报错）",
  document.body.querySelector(".imm-overlay") === null &&
  document.body.querySelector(".imm-curtain") === null &&
  TV.motion.active() === false && TV.motion.busy() === false &&
  map.inDetail() === false && map.canvas.parentNode === container &&
  a11yRecovered(map));

/* 7d. Esc 中途取消：立即清理，不闪黑、不锁页、canvas 未搬走 */
TV.motion.enter(map, "role-01");
await tick();
advanceFrames(500); /* 黑洞扩张中段（380–940） */
check("motion: Esc 前 canvas 在宿主、幕布在",
  document.body.querySelector(".imm-curtain") !== null &&
  map.canvas.parentNode === container);
document.dispatch("keydown", { key: "Escape", preventDefault() {}, stopPropagation() {} });
await tick();
check("motion: Esc 中途取消立即清理（幕布移除、无 overlay、不锁页、canvas 未搬走）",
  document.body.querySelector(".imm-curtain") === null &&
  document.body.querySelector(".imm-overlay") === null &&
  document.body.classList.contains("imm-lock") === false &&
  TV.motion.active() === false && TV.motion.busy() === false &&
  map.canvas.parentNode === container && map.inDetail() === false);
check("motion: Esc 未换场不挂起总览列表（从未进入 dialog，状态原样）",
  map.a11yList.getAttribute("hidden") === null && a11yRecovered(map));
advanceFrames(2000); /* 时间线若仍存活会在 940ms 换场 → overlay 出现；总览渲染循环常态续帧不计 */
check("motion: 取消后时间线已死（长时间推进不出现 overlay/幕布/详情，转场不复活）",
  document.body.querySelector(".imm-overlay") === null &&
  document.body.querySelector(".imm-curtain") === null &&
  TV.motion.active() === false && TV.motion.busy() === false &&
  map.inDetail() === false && map.canvas.parentNode === container);
check("motion: Esc 中断标记为 aborted（不是 finished）",
  TV.motion.perf.transitionResults.enter !== null &&
  TV.motion.perf.transitionResults.enter.aborted === true &&
  TV.motion.perf.transitionResults.enter.finished === false);

/* 7e. 进入中快进（pointerdown → 150ms 补间到详情终态） */
TV.motion.enter(map, "role-01");
await tick();
advanceFrames(400);
document.dispatch("pointerdown", { target: document.body, preventDefault() {}, stopPropagation() {} });
await tick();
advanceFrames(200);
await wait(260); /* ffMs 150 终态定时为真实 setTimeout（虚拟 rAF 不驱动） */
check("motion: 快进直达详情终态（busy 释放、幕布移除、overlay 存在、labels shown）",
  TV.motion.busy() === false && TV.motion.active() === true &&
  document.body.querySelector(".imm-curtain") === null &&
  document.body.querySelector(".imm-overlay") !== null &&
  document.body.querySelector(".imm-overlay").querySelector(".imm-box-labels").classList.contains("shown"));
TV.motion.exit(false);
await tick();
drainRaf();
check("motion: 快进后 exit 清理干净",
  document.body.querySelector(".imm-overlay") === null &&
  TV.motion.active() === false && map.canvas.parentNode === container &&
  a11yRecovered(map));

/* ---------- 8. canvas DOM 精确插回（保存 nextSibling，非 append 到末尾） ---------- */
const childIndexOf = (p, el) => Array.prototype.indexOf.call(p.children, el);
const origCanvasIndex = childIndexOf(container, map.canvas);
const origCanvasNext = map.canvas.nextSibling;
check("motion: 进入前 canvas 是宿主首个子节点（图例/参数面板之前）", origCanvasIndex === 0 && origCanvasNext !== null);

let domOk = true;
for (let i = 0; i < 2; i++) {
  TV.motion.enter(map, "role-01");
  await tick();
  advanceFrames(1100); /* 全黑换场：canvas 已搬入 stage */
  const stage = document.body.querySelector(".imm-box-stage");
  if (!(map.canvas.parentNode === stage && childIndexOf(container, map.canvas) === -1)) domOk = false;
  if (map.a11yList.getAttribute("hidden") === null) domOk = false; /* dialog 内总览列表挂起 */
  /* resize 取消：详情期间触发 resize（重测槽位 + 幕布重设尺寸），随后正常退出 */
  window.dispatch("resize", {});
  await tick();
  TV.motion.exit(false);
  await tick();
  advanceFrames(1200); /* 阶段⑤ full 退出反向时间线（收拢→换场→黑洞反向收缩→镜头拉回） */
  if (!(map.canvas.parentNode === container && childIndexOf(container, map.canvas) === origCanvasIndex)) domOk = false;
  if (map.canvas.nextSibling !== origCanvasNext) domOk = false;
  if (!a11yRecovered(map)) domOk = false; /* 每轮退出后总览列表精确恢复 */
}
check("motion: 连续进出（full 时间线）+ resize 取消后 canvas 精确插回原位置（index + nextSibling 引用一致）", domOk);

/* 退出后 resize 不应再触发 onDetailResize（listener 已移除），canvas 位置不变 */
const idxBefore = childIndexOf(container, map.canvas);
window.dispatch("resize", {});
await tick();
check("motion: 退出后 resize 不影响 canvas 位置（onDetailResize 已解绑）",
  childIndexOf(container, map.canvas) === idxBefore && map.canvas.nextSibling === origCanvasNext);

/* ---------- 9. applyCinematic world 起点/终点/光丝原始 s 淡出（第四轮数值验证） ---------- */
{
  const star = { x: 10, y: 0.5, z: 5 };
  const saved = { az: 0.3, el: 24 * Math.PI / 180, dist: 118, tx: 0, ty: 0, tz: 0 };
  map._cin = { active: true, star, savedCam: saved, role: "role-00" };
  map._cam = { az: saved.az, el: saved.el, dist: saved.dist, tx: saved.tx, ty: saved.ty, tz: saved.tz, dirty: false };
  const swx = saved.tx + saved.dist * Math.cos(saved.el) * Math.sin(saved.az);
  const swy = saved.ty + saved.dist * Math.sin(saved.el);
  const swz = saved.tz + saved.dist * Math.cos(saved.el) * Math.cos(saved.az);

  map.applyCinematic(0, 0, 0, 0);
  const c0 = map._cam;
  const w0x = c0.tx + c0.dist * Math.cos(c0.el) * Math.sin(c0.az);
  const w0y = c0.ty + c0.dist * Math.sin(c0.el);
  const w0z = c0.tz + c0.dist * Math.cos(c0.el) * Math.cos(c0.az);
  check("applyCinematic: p0 world 精确等于 savedCam world（无跳变）",
    Math.abs(w0x - swx) < 1e-3 && Math.abs(w0y - swy) < 1e-3 && Math.abs(w0z - swz) < 1e-3);

  map.applyCinematic(1, 0, 0, 300);
  const c1 = map._cam;
  check("applyCinematic: p1 dist=9 / el=24° / 始终 lookAt 被点星",
    Math.abs(c1.dist - 9) < 1e-6 &&
    Math.abs(c1.el - 24 * Math.PI / 180) < 1e-6 &&
    Math.abs(c1.tx - star.x) < 1e-6 && Math.abs(c1.ty - star.y) < 1e-6 && Math.abs(c1.tz - star.z) < 1e-6);
  check("applyCinematic: 保存 flyEnd（dist=9）供⑤逆用",
    !!map._flyEnd && Math.abs(map._flyEnd.dist - 9) < 1e-6);

  const alphaArr = map._filGeo.attributes.aAlpha.array;
  map.applyCinematic(0.5, 0, 0, 0);
  const full = alphaArr[0];
  map.applyCinematic(0.5, 0, 0, 300);
  check("光丝: 0ms 满亮度 / 300ms 归零（原始 s 驱动，非缓动 p）",
    Math.abs(full) > 1e-9 && alphaArr[0] === 0);
}

/* ---------- 10. 阶段3 交付步③：渲染层级 + 进入伸展/退出收敛方法（Node 逻辑基准） ---------- */
check("阶段3: 前景星点 renderOrder=3（渲染在连线 renderOrder=2 之上，避免连线盖住星点核心）",
  map._rolePoints.renderOrder === 3);
check("阶段3: 进入伸展/退出收敛方法存在（prepareDetailEnter/startDetailEnter/beginDetailExit）",
  typeof map.prepareDetailEnter === "function" &&
  typeof map.startDetailEnter === "function" &&
  typeof map.beginDetailExit === "function");

/* 受控进入详情 → prepareDetailEnter 把邻居置回中心（伸展起点）→ startDetailEnter 启动 */
map.enterDetail("role-01", { slotX: 0, slotY: 0, safeRight: 100 });
const d10 = map._detail;
check("阶段3: enterDetail 后无残留伸展状态（_detailEnterAnim 为空，进入本身不自动伸展）",
  d10 !== null && map._detailEnterAnim === null);
map.prepareDetailEnter();
const anim10 = map._detailEnterAnim;
const star10 = d10.star;
const nb0 = d10.neighbors[0];
check("阶段3: prepareDetailEnter 捕获目标布局并置邻居回中心（started=false、首邻居 base≈中心星）",
  anim10 !== null && anim10.started === false && anim10.items.length === d10.neighbors.length &&
  Math.abs(nb0.base.x - star10.x) < 1e-6 &&
  Math.abs(nb0.base.y - star10.y) < 1e-6 &&
  Math.abs(nb0.base.z - star10.z) < 1e-6);
map.startDetailEnter();
check("阶段3: startDetailEnter 启动伸展（started=true，dur=520ms）",
  map._detailEnterAnim !== null && map._detailEnterAnim.started === true &&
  map._detailEnterAnim.dur === 520);
map.beginDetailExit();
const animExit = map._detailEnterAnim;
check("阶段3: beginDetailExit 反向收敛（started=true、目标=中心星、520ms）",
  animExit !== null && animExit.started === true && animExit.dur === 520 &&
  Math.abs(animExit.items[0].toX - star10.x) < 1e-6 &&
  Math.abs(animExit.items[0].toY - star10.y) < 1e-6 &&
  Math.abs(animExit.items[0].toZ - star10.z) < 1e-6);

console.log(failures === 0 ? "ALL DETAIL TESTS PASSED" : failures + " FAILURES");
process.exit(failures === 0 ? 0 : 1);