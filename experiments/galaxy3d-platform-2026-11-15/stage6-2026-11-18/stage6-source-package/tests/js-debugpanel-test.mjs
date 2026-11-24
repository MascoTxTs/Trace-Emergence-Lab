/* 阶段③ 调试验收面板测试（Node 逻辑基准）。
   覆盖（对齐 A–F 修复后语义）：
   - 场景 A：无 URL 参数默认不创建面板 + 源码守卫（点径钳制单位/坍缩只 aFocus/core 升序/冻结/focus 语义）；
   - 场景 B：?imm-debug=cinema 显式开启 → 面板存在、进入即冻结、逐 ms 推进复用真实 driveEnter、
     时间只前进（回拨被拒）、940 换场、1400 详情终态清理冻结（非移除 overlay）、Tab 环回遍历、
     setInert 面板例外、白/深底切换、Esc 取消。
   真实浏览器视觉逐帧截图留外部核对；调试采样不作性能结果。
   执行：node tests/js-debugpanel-test.mjs */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { makeDom, makeFetch } from "./jsdom-stub.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const STATIC = join(ROOT, "src", "viewer_static");

let failures = 0;
function check(name, cond) {
  if (cond) console.log("ok - " + name);
  else { failures++; console.log("FAIL - " + name); }
}

/* ---------- 场景 A：源码守卫（无 URL 面板由场景 B 验证） ---------- */
{
  const motionSrc = readFileSync(join(STATIC, "motion.js"), "utf-8");
  const starmapSrc = readFileSync(join(STATIC, "starmap.js"), "utf-8");
  const appSrc = readFileSync(join(STATIC, "app.js"), "utf-8");
  check("guard: 调试面板仅 imm-debug=cinema 显式开启", motionSrc.includes("imm-debug=cinema"));
  /* C：点径钳制单位统一（raw=px*6.5 先钳后仅×一次 DPR；能量补偿只对离焦背景） */
  check("guard: C 点径钳制单位（raw=px*6.5 / min(raw,uMaxPointPx) / 仅×一次 DPR）",
    starmapSrc.includes("float raw = px * 6.5;") &&
    starmapSrc.includes("min(raw, uMaxPointPx)") &&
    starmapSrc.includes("gl_PointSize = clampedRaw * uPixelRatio") &&
    starmapSrc.includes("mix(1.0, energyDim, coc)"));
  /* A：坍缩/按压只作用被点星 */
  check("guard: A 坍缩/按压仅 aFocus（pressK / uCollapse * aFocus）",
    starmapSrc.includes("float pressK = mix(1.0, press, aFocus);") &&
    starmapSrc.includes("uCollapse * aFocus"));
  /* C：core 用 1-smoothstep 升序边界 */
  check("guard: C core 用 1-smoothstep 升序边界",
    starmapSrc.includes("(1.0 - smoothstep(coreR - 0.07, coreR, d))"));
  /* F：冻结真正生效（_ensureLoop cb + _tick 门禁 + renderOnce 应用 dirty 相机） */
  check("guard: F _ensureLoop cb / _tick 均检查 _frozen",
    starmapSrc.includes("if (self._frozen) { self._rafId = null; return; }") &&
    starmapSrc.includes("Galaxy3DMap.prototype._tick = function (ts) {") &&
    starmapSrc.includes("if (this._frozen) return;"));
  check("guard: F renderOnce 先应用 dirty 相机（避免冻结时位姿滞后）",
    starmapSrc.includes("if (this._cam && this._cam.dirty) this._applyCamera();"));
  /* B：焦点用 document.activeElement + 排除 hidden/inert/disabled/负 tabindex */
  check("guard: B keyHandler 用 activeElement + isTabFocusable",
    motionSrc.includes("document.activeElement") &&
    motionSrc.includes("function isTabFocusable"));
  /* D：app.js 在 map 创建后立即接线 setOverviewMap（onSelect 外） */
  check("guard: D app.js setOverviewMap 在 onSelect 外",
    appSrc.includes("setOverviewMap(this.map)") &&
    appSrc.indexOf("setOverviewMap") > appSrc.indexOf("TV.StarMap.create"));
  /* 第四轮：发光线 CustomBlending alpha 保持（RGB 加法 + alpha Zero/One，零强度既不加 RGB 也不遮底） */
  check("guard: additiveNoAlpha RGB 加法 + alpha 保持（三组线）",
    starmapSrc.includes("function additiveNoAlpha(mat)") &&
    starmapSrc.includes("mat.blendSrcAlpha = THREE.ZeroFactor") &&
    starmapSrc.includes("mat.blendDstAlpha = THREE.OneFactor") &&
    (starmapSrc.match(/additiveNoAlpha\(this\._/g) || []).length >= 3);
  /* 第四轮：applyCinematic 由 savedCam 反算 world 起点（p0 精确等于 P）+ 始终 lookAt 被点星 + 终点俯仰 24° */
  check("guard: applyCinematic world 起点反解 + 终点俯仰 24° + 固定 target",
    starmapSrc.includes("cin.flyStart") &&
    starmapSrc.includes("Math.atan2(ox, oz)") &&
    starmapSrc.includes("GALAXY.camElDeg * Math.PI / 180") &&
    starmapSrc.includes("cam.tx = star.x; cam.ty = star.y; cam.tz = star.z") &&
    starmapSrc.includes("this._flyEnd = cin.flyEnd"));
  /* 第四轮：光丝 0–300ms 按规格原始 s 独立淡出（GALAXY.filamentFadeMs，非缓动 flyP） */
  check("guard: 光丝 0–300ms 原始 s 独立淡出",
    starmapSrc.includes("filamentFadeMs: 300") &&
    starmapSrc.includes("(isFinite(sMs) ? sMs : 0) / GALAXY.filamentFadeMs"));
  /* 第四轮：debugSeek 1400 完成态 + CSS 过渡未严格锁时标注 */
  check("guard: debugSeek 1400 完成态 + CSS 过渡未锁时标注",
    motionSrc.includes("已解除冻结") && motionSrc.includes("CSS 文字过渡未严格锁时"));
}

/* ---------- 增强 THREE 桩（同 detail 测试） ---------- */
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
    this.position = new V3(); this.matrixWorld = new Mat4();
    this.matrixWorldInverse = new Mat4(); this.projectionMatrix = new Mat4();
    this._viewOffset = null;
  }
  lookAt() {} updateProjectionMatrix() {} updateMatrixWorld() {}
  setViewOffset(fw, fh, x, y, w, h) { this._viewOffset = { fw, fh, x, y, w, h }; }
  clearViewOffset() { this._viewOffset = null; }
}
function makeThree() {
  return {
    AdditiveBlending: 2, CustomBlending: 5,
    AddEquation: 100, ZeroFactor: 200, OneFactor: 201, SrcAlphaFactor: 204,
    LinearFilter: 1006, Vector3: V3,
    Vector2: class { constructor(x, y) { this.x = x || 0; this.y = y || 0; } set(x, y) { this.x = x; this.y = y; return this; } },
    WebGLRenderer: class {
      constructor(opts) { this.domElement = opts.canvas; this.info = { memory: { geometries: 0, textures: 0 } }; }
      getContext() { return {}; } setClearColor() {} setPixelRatio() {} setSize() {} render() {} setRenderTarget() {}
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
    Points: class { constructor(g, m) { this.geometry = g; this.material = m; this.frustumCulled = true; this.visible = true; } },
    LineSegments: class { constructor(g, m) { this.geometry = g; this.material = m; this.frustumCulled = true; this.visible = true; } },
    Sprite: class { constructor(m) { this.material = m; this.position = new V3(); this.scale = { set() {} }; this.visible = true; } },
    CanvasTexture: class { constructor(c) { this.image = c; } dispose() {} },
    WebGLRenderTarget: class { constructor(w, h, o) { this.width = w; this.height = h; this.texture = { dispose() {} }; } dispose() {} },
    PlaneGeometry: class { constructor(w, h) { this.width = w; this.height = h; } dispose() {} },
    Mesh: class { constructor(g, m) { this.geometry = g; this.material = m; } },
    OrthographicCamera: class { constructor() { this.position = new V3(); } },
  };
}

function setupDomEnv(search) {
  const { document, window, localStorage, globalObj } = makeDom();
  globalThis.window = globalThis;
  globalThis.document = document;
  globalThis.localStorage = localStorage;
  globalThis.location = window.location;
  if (search !== undefined) window.location.search = search;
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
  globalThis.THREE = makeThree();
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
  for (const name of ["app.js", "starmap-legacy.js", "starmap.js", "role.js", "card.js", "motion.js"]) {
    try { (0, eval)(readFileSync(join(STATIC, name), "utf-8")); }
    catch (err) { failures++; console.log("FAIL - load " + name + ": " + (err.stack || err.message)); }
  }
  return { document, window, globalObj };
}

/* 场景 A：无参数加载 → 无面板 */
{
  const { document } = setupDomEnv(undefined);
  check("panel: 默认（无 URL 参数）不创建验收面板",
    document.body.querySelector(".tv-imm-debug") === null);
}

/* 场景 B：?imm-debug=cinema → 完整链路 */
{
  const { document, globalObj } = setupDomEnv("?imm-debug=cinema");
  const TV = globalThis.TV;

  const tick = () => new Promise((r) => setTimeout(r, 0));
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

  function detailNetwork() {
    const nodes = ["role-00", "role-01", "role-02", "role-03", "role-04", "role-05"].map((role, i) => ({
      role, vote: i % 2 ? "B" : "A", m: 1 + (i % 6), k: 2 + i, received: 1,
    }));
    return {
      nodes,
      edges: [
        { sender: "role-00", receiver: "role-01" },
        { sender: "role-01", receiver: "role-00" },
        { sender: "role-00", receiver: "role-02" },
        { sender: "role-03", receiver: "role-00" },
      ],
      seed: 2, beta: 0, t: 10,
    };
  }

  const container = document.createElement("div");
  document.body.appendChild(container);
  const map = TV.StarMap.create(container, { onSelect: () => {} });
  map.render(detailNetwork());
  TV.motion.setLegacyFallback(false);
  TV.motion.setParam("cinema", "full");
  TV.motion.setOverviewMap(map); /* app.js 接线方式 */

  const panel = document.body.querySelector(".tv-imm-debug");
  check("panel: 显式 URL 创建验收面板（data-debug-panel=cinema）",
    panel !== null && panel.getAttribute("data-debug-panel") === "cinema");
  const msRow = panel.querySelector('[data-role="debug-ms"]');
  const msBtns = [];
  for (const c of msRow.children) if (c.tagName === "BUTTON") msBtns.push(c);
  const msVals = msBtns.map((b) => b.getAttribute("data-ms"));
  check("panel: 规格时间点按钮 0/200/400/600/800/940/980/1020/1200/1400",
    msVals.join(",") === "0,200,400,600,800,940,980,1020,1200,1400");
  check("panel: 状态行与底色按钮存在",
    panel.querySelector('[data-role="debug-status"]') !== null &&
    panel.querySelector('[data-role="debug-bg-light"]') !== null &&
    panel.querySelector('[data-role="debug-bg-dark"]') !== null &&
    panel.querySelector('[data-role="debug-bg-restore"]') !== null);

  const click = (el) => el.dispatch("click", { target: el, preventDefault() {}, stopPropagation() {} });
  const status = () => panel.querySelector('[data-role="debug-status"]').textContent;
  const byMs = (ms) => msBtns[msVals.indexOf(String(ms))];

  /* 进入转场 → 立即冻结（真实 enter + 自动暂停） */
  click(panel.querySelector('[data-role="debug-enter"]'));
  await tick();
  check("panel: 进入转场后 active/busy 且自动暂停",
    TV.motion.active() === true && TV.motion.busy() === true && status().includes("已暂停"));
  check("panel: 冻结期间星空渲染循环停排（setFrozen→_rafId=null）", map._rafId === null);
  check("panel: 进入即挂全视窗幕布（enterCinema3D 同步建立）",
    document.body.querySelector(".imm-curtain") !== null);
  advanceFrames(600);
  check("panel: 暂停期间真实转场不推进（canvas 未搬入舞台、s=0）",
    map.canvas.parentNode === container && status().includes("s=0ms"));

  /* 逐 ms 推进（真实 driveEnter 状态机 + 单帧渲染） */
  click(byMs(400));
  await tick();
  check("panel: seek 400 → 被点星坍缩进行中（uCollapse>0，真实着色器 uniform）",
    map._roleUniforms.uCollapse.value > 0 && status().includes("s=400ms") && status().includes("未换场"));
  click(byMs(600));
  await tick();
  check("panel: seek 600 → 黑洞幕布扩张（uCollapse=1、未换场）",
    map._roleUniforms.uCollapse.value === 1 && status().includes("s=600ms") && status().includes("未换场"));
  click(byMs(800));
  await tick();
  check("panel: seek 800 → 幕布继续扩张且仍单环阶段", status().includes("s=800ms") && status().includes("未换场"));

  /* F：时间只前进，回拨被拒（seek 800 后再 seek 400 不生效） */
  click(byMs(400));
  await tick();
  check("panel: 回拨被拒（seek 400 后仍停留在 s=800ms）", status().includes("s=800ms"));

  click(byMs(940));
  await tick();
  const ov = document.body.querySelector(".imm-overlay");
  const stage = ov ? ov.querySelector(".imm-stage") : null;
  check("panel: seek 940 → 黑场换场完成（canvas 已搬入舞台、a11y 总览列表挂起、已换场）",
    stage !== null && map.canvas.parentNode === stage &&
    map.a11yList.getAttribute("hidden") !== null && status().includes("已换场"));
  click(byMs(980));
  await tick();
  check("panel: seek 980 → 全黑停顿（幕布存在、已换场保持）",
    document.body.querySelector(".imm-curtain") !== null && status().includes("已换场"));
  click(byMs(1200));
  await tick();
  check("panel: seek 1200 → 揭开阶段（内容浮现、幕布仍在、总览列表仍挂起）",
    document.body.querySelector(".imm-curtain") !== null &&
    map.a11yList.getAttribute("hidden") !== null);

  /* 暂停期间面板可点击（setInert 例外） */
  check("panel: 暂停期间面板不被 inert（dialog 外可点）",
    panel.getAttribute("inert") === null);

  /* 白/深页面底切换（验收 5：幕布全视窗覆盖检查） */
  click(panel.querySelector('[data-role="debug-bg-light"]'));
  check("panel: 白底切换生效", document.body.style.background === "#ffffff");
  click(panel.querySelector('[data-role="debug-bg-dark"]'));
  check("panel: 深底切换生效", document.body.style.background === "#111111");
  click(panel.querySelector('[data-role="debug-bg-restore"]'));
  check("panel: 底色还原", document.body.style.background === "");

  /* 1400 → 先驱动真实终帧，再正常完成（详情终态，非移除 overlay） */
  click(byMs(1400));
  await tick();
  check("panel: seek 1400 → 详情终态（幕布移除、非 busy、仍 active、overlay 保留）",
    document.body.querySelector(".imm-curtain") === null &&
    TV.motion.busy() === false && TV.motion.active() === true &&
    document.body.querySelector(".imm-overlay") !== null);
  check("panel: 完成后总览列表仍挂起（详情内不可 Tab）+ 解除冻结（渲染循环恢复）",
    map.a11yList.getAttribute("hidden") !== null && map._rafId !== null);
  check("panel: seek 1400 状态行显示完成态（1400 完成/已解除冻结，非残留已暂停）",
    status().includes("s=1400ms") && status().includes("已完成") && status().includes("已解除冻结"));

  /* B：Tab 环回遍历（非始终停在返回按钮；hidden 总览列表已由 seek 940 断言挂起） */
  const ov2 = document.body.querySelector(".imm-overlay");
  const allBtns = ov2.querySelectorAll("button");
  const tabReachable = [];
  for (const b of allBtns) if (b.getAttribute("tabindex") !== "-1") tabReachable.push(b);
  check("B: 详情可 Tab 控件≥2（不止返回按钮）", tabReachable.length >= 2);
  const tabStart = document.activeElement;
  document.dispatch("keydown", { key: "Tab", preventDefault() {}, stopPropagation() {} });
  const t1 = document.activeElement;
  check("B: Tab 前进（焦点从标题/body 移到可聚焦控件，非始终返回按钮）",
    t1 !== null && t1 !== tabStart && t1.tagName === "BUTTON");
  /* 环回：连续 Tab，直到焦点重复（说明遍历闭环），上限 50 步 */
  const seen = new Set();
  let cursor = t1;
  let steps = 0;
  let wrapped = false;
  while (steps < 50 && !wrapped) {
    document.dispatch("keydown", { key: "Tab", preventDefault() {}, stopPropagation() {} });
    cursor = document.activeElement;
    steps++;
    if (seen.has(cursor)) { wrapped = true; break; }
    seen.add(cursor);
  }
  check("B: Tab 遍历环回（前进后焦点重复出现，闭环）", wrapped && steps < 50);

  /* Esc 在详情终态退出清理 */
  document.dispatch("keydown", { key: "Escape", preventDefault() {}, stopPropagation() {} });
  await tick();
  advanceFrames(1300); /* 阶段⑤ full 退出反向时间线（异步） */
  check("panel: Esc 退出清理（overlay/幕布移除、非 active、canvas 搬回、a11y 恢复、面板保留）",
    document.body.querySelector(".imm-overlay") === null &&
    document.body.querySelector(".imm-curtain") === null &&
    TV.motion.active() === false && map.canvas.parentNode === container &&
    map.a11yList.getAttribute("hidden") === null && panel !== null);

  /* 阶段⑤ 退出反向定位控件：复用真正 tl/driveExit，从已完成详情启动冻结退出，
     单调定位 0/200/420/450/600/760/800/840/860/1100，1100 真实完成解冻 */
  click(panel.querySelector('[data-role="debug-enter"]'));
  await tick();
  click(byMs(1400)); /* 完成进入（真实完成 + 解冻） */
  await tick();
  check("exit-panel: 重新进入并完成详情（active + 非 busy）",
    TV.motion.active() === true && TV.motion.busy() === false);

  const exitMsRow = panel.querySelector('[data-role="debug-exit-ms"]');
  const exitBtns = [];
  for (const c of exitMsRow.children) if (c.tagName === "BUTTON") exitBtns.push(c);
  const exitVals = exitBtns.map((b) => b.getAttribute("data-exit-ms"));
  check("exit-panel: 退出定位按钮 0/200/420/450/600/760/800/840/860/1100",
    exitVals.join(",") === "0,200,420,450,600,760,800,840,860,1100");
  const byExitMs = (ms) => exitBtns[exitVals.indexOf(String(ms))];

  click(panel.querySelector('[data-role="debug-exit"]'));
  await tick();
  check("exit-panel: 退出转场启动即冻结（幕布挂起 + 已暂停）",
    document.body.querySelector(".imm-curtain") !== null && status().includes("已暂停"));

  click(byExitMs(420));
  await tick();
  check("exit-panel: seek 420 → 换场完成（canvas 搬回宿主 + 已换场）",
    map.canvas.parentNode === container && status().includes("退出") &&
    status().includes("s=420ms") && status().includes("已换场"));

  click(byExitMs(200));
  await tick();
  check("exit-panel: 回拨 200 拒绝（仍停留 s=420ms）", status().includes("s=420ms"));

  click(byExitMs(760));
  await tick();
  check("exit-panel: seek 760 → 镜头拉回启动（圆心实时导出可见）",
    status().includes("s=760ms") && status().includes("圆心"));

  click(byExitMs(840));
  await tick();
  check("exit-panel: seek 840 → 圆心跟随继续导出", status().includes("s=840ms") && status().includes("圆心"));

  click(byExitMs(860));
  await tick();
  check("exit-panel: seek 860 → 黑洞收缩尾段（孔 r 显示）", status().includes("s=860ms") && status().includes("孔r"));

  click(byExitMs(1100));
  await tick();
  check("exit-panel: seek 1100 → 真实完成 + 解冻（active=false、幕布移除）",
    TV.motion.active() === false && document.body.querySelector(".imm-curtain") === null);
  /* 完成态状态行文字：必须保持「退出 s=1100ms」（不得因 tl.mode 被清而变回 s=1400ms） */
  check("exit-panel: 1100 完成态状态行文字 = 「退出 s=1100ms | 已完成 | 已解除冻结」",
    status() === "退出 s=1100ms | 已完成 | 已解除冻结");
}

console.log(failures === 0 ? "ALL DEBUG PANEL TESTS PASSED" : `${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
