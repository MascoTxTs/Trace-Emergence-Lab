import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const engine = require("../docs/assets/engine.js");

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log("PASS:", name);
}

// 1. 确定性与 SHA-256 对齐
test("hashU is deterministic and strictly in [0, 1)", () => {
  const a = engine.hashU(2, "receiver", 1, "role-00");
  const b = engine.hashU(2, "receiver", 1, "role-00");
  assert.equal(a, b);
  assert.ok(a >= 0 && a < 1);
});

// 2. 与冻结核心 seed=2, q=1.0, N=120, rounds=10 的权威归档结果逐人对齐！
test("seed=2 q=1.0 matches frozen Python core exactly (B: 64 -> 56, lost 21, gained 13)", () => {
  const cmp = engine.runComparison({ N: 120, rounds: 10, seed: 2, beta: 1.0, q: 1.0, topology: "all_to_all" });
  assert.equal(cmp.baseline.final.bVotes, 64);
  assert.equal(cmp.baseline.final.choice, "B");
  assert.equal(cmp.current.final.bVotes, 56);
  assert.equal(cmp.current.final.choice, "A");
  assert.equal(cmp.lostRoles.length, 21);
  assert.equal(cmp.gainedRoles.length, 13);
  assert.equal(cmp.diff.bVotes, -8);
  assert.ok(cmp.diff.giniK > 0, "beta=1 should increase information inequality (giniK)");
});

// 3. seed=19, q=1.0 同样逐人对齐冻结核心归档：63 -> 58，流失 23、补入 18
test("seed=19 q=1.0 matches frozen Python core exactly (B: 63 -> 58, lost 23, gained 18)", () => {
  const cmp = engine.runComparison({ N: 120, rounds: 10, seed: 19, beta: 1.0, q: 1.0, topology: "all_to_all" });
  assert.equal(cmp.baseline.final.bVotes, 63);
  assert.equal(cmp.baseline.final.choice, "B");
  assert.equal(cmp.current.final.bVotes, 58);
  assert.equal(cmp.current.final.choice, "A");
  assert.equal(cmp.lostRoles.length, 23);
  assert.equal(cmp.gainedRoles.length, 18);
});

// 4. 初始 t=0 状态：120 人全投 A，每人 k=4, m=1
test("t=0 state has all 120 roles voting A with k=4 and m=1", () => {
  const sim = engine.runSimulation({ N: 120, rounds: 10, seed: 2, beta: 0, q: 1.0 });
  const t0 = sim.snapshots[0];
  assert.equal(t0.aVotes, 120);
  assert.equal(t0.bVotes, 0);
  assert.equal(t0.giniK, 0);
  for (const r of t0.roles) {
    assert.equal(r.k, 4);
    assert.equal(r.m, 1);
    assert.equal(r.vote, "A");
  }
});

// 5. 角色诊断：被拖偏角色必然在基准投 B、集中投 A，且至少错过 1 条关键 B 线索
test("diagnoseRole explains missed private clues for lost_B roles", () => {
  const cmp = engine.runComparison({ N: 120, rounds: 10, seed: 2, beta: 1.0, q: 1.0 });
  const lostIdx = cmp.lostRoles[0];
  const diag = engine.diagnoseRole(cmp, lostIdx);
  assert.equal(diag.status, "lost_B");
  assert.equal(diag.baseline.vote, "B");
  assert.equal(diag.current.vote, "A");
  assert.ok(diag.baseline.m >= 4);
  assert.ok(diag.current.m < 4);
  assert.ok(diag.missedClues.length >= 1);
  assert.ok(diag.missedClues[0].roundInBaseline >= 1 && diag.missedClues[0].roundInBaseline <= 10);
});

// 6. 小圈子拓扑连通性与桥接数单调性
test("small_world topologies are connected and have fewer bridges at lower ratio", () => {
  const med = engine.buildTopology(120, 2, "small_world_medium");
  const low = engine.buildTopology(120, 2, "small_world_low");
  assert.equal(med.clusterSize, 4);
  assert.equal(med.nClusters, 30);
  assert.ok(med.nBridgeEdges > low.nBridgeEdges);
  assert.ok(low.nBridgeEdges > 0);
  const simLow = engine.runSimulation({ N: 120, rounds: 10, seed: 2, beta: 1.0, q: 0.9, topology: "small_world_low" });
  assert.equal(simLow.snapshots.length, 11);
  assert.equal(simLow.bVotesSeries.length, 10);
});

// 7. 性能检查：单次 120 人 10 轮对比耗时应远低于 200ms
test("comparison performance is well under 200ms", () => {
  const t0 = performance.now();
  engine.runComparison({ N: 120, rounds: 10, seed: 2, beta: 1.5, q: 0.85, topology: "small_world_medium" });
  const elapsed = performance.now() - t0;
  assert.ok(elapsed < 200, `expected <200ms, got ${elapsed.toFixed(1)}ms`);
  console.log(`  (120-person comparison ran in ${elapsed.toFixed(1)}ms)`);
});

// ---- UI & Visuals 回归测试（P0 / P1 / P2 修复验证） ----
function loadVisualsSandbox({ width = 320, height = 255, reducedMotion = false } = {}) {
  let nextRafId = 1;
  const rafCallbacks = new Map();
  let nowMs = 1000;

  const sandbox = {
    Math,
    Number,
    Array,
    Set,
    Object,
    performance: { now: () => nowMs },
    window: {
      devicePixelRatio: 2,
      matchMedia: () => ({ matches: reducedMotion }),
    },
    requestAnimationFrame: (cb) => {
      const id = nextRafId++;
      rafCallbacks.set(id, cb);
      return id;
    },
    cancelAnimationFrame: (id) => {
      rafCallbacks.delete(id);
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const visualsSrc = fs.readFileSync(path.join(ROOT, "docs/assets/visuals.js"), "utf8");
  vm.runInContext(visualsSrc, sandbox);

  const listeners = {};
  const noopCtx = {
    setTransform() {}, clearRect() {}, save() {}, restore() {},
    beginPath() {}, ellipse() {}, moveTo() {}, lineTo() {},
    stroke() {}, arc() {}, fill() {}, quadraticCurveTo() {},
  };
  const canvas = {
    width: 0,
    height: 0,
    style: { cursor: "default" },
    parentElement: { clientWidth: width, clientHeight: height },
    getContext: () => noopCtx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height }),
    addEventListener: (type, fn) => { listeners[type] = fn; },
  };

  function stepRaf(dtMs) {
    nowMs += dtMs;
    const pending = Array.from(rafCallbacks.entries());
    rafCallbacks.clear();
    for (const [, fn] of pending) fn(nowMs);
  }

  return {
    Visuals: sandbox.TraceEssayVisuals,
    canvas,
    listeners,
    rafCallbacks,
    stepRaf,
  };
}

// 8. P0-1: 静态 setState 显式取消在途 rAF 脉冲动画
test("P0-1: setState with animatePulse=false cancels in-flight rAF pulse", () => {
  const { Visuals, canvas, rafCallbacks } = loadVisualsSandbox();
  const sim = engine.runSimulation({ N: 120, rounds: 10, seed: 2, beta: 0, q: 1.0 });
  const obs = new Visuals.ObservatoryCanvas(canvas, { layoutMode: "galaxy" });

  obs.setState(sim.snapshots[1], { animatePulse: true });
  assert.equal(rafCallbacks.size, 1, "pulse rAF should be scheduled");

  obs.setState(sim.snapshots[10], { animatePulse: false });
  assert.equal(rafCallbacks.size, 0, "static setState must cancel pending pulse rAF");
  assert.equal(obs.rafId, null);
  assert.equal(obs.pulseProgress, 1);
});

// 9. P0-4: interactive=false 阻止 t<10 误点；窄屏 320x255 下 8px 偏心点击优先吸附白环节点
test("P0-4: interactive guard blocks t<10 clicks and mobile hitTest prioritizes lost_B ringed nodes", () => {
  const { Visuals, canvas, listeners } = loadVisualsSandbox({ width: 320, height: 255 });
  const cmp = engine.runComparison({ N: 120, rounds: 10, seed: 2, beta: 1.0, q: 1.0 });
  const lostSet = new Set(cmp.lostRoles);
  let picked = null;

  const obs = new Visuals.ObservatoryCanvas(canvas, {
    layoutMode: "galaxy",
    interactive: false,
    onSelectRole: (idx) => { picked = idx; },
  });

  // t=0 时 interactive=false，点击节点不触发选择
  obs.setState(cmp.current.snapshots[0], { interactive: false });
  const p01 = obs.positions[1]; // role-01
  listeners.click({ clientX: p01.x, clientY: p01.y });
  assert.equal(picked, null, "click must be ignored when interactive=false");

  // t=10 开启 interactive=true 与 highlightSet，测试 8px 朝邻近普通节点偏心点击
  obs.setState(cmp.current.snapshots[10], { interactive: true, highlightSet: lostSet });
  for (const [lostIdx, nbIdx] of [[1, 4], [31, 18], [39, 52]]) {
    const pLost = obs.positions[lostIdx];
    const pNb = obs.positions[nbIdx];
    const dx = pNb.x - pLost.x;
    const dy = pNb.y - pLost.y;
    const len = Math.hypot(dx, dy);
    const clickX = pLost.x + (dx / len) * 8;
    const clickY = pLost.y + (dy / len) * 8;
    listeners.click({ clientX: clickX, clientY: clickY });
    assert.equal(picked, lostIdx, `8px off-center click toward role-${nbIdx} should still pick ringed role-${lostIdx}`);
  }
});

// 10. P1-1: setLayoutMode 触发 300ms 平滑插值过渡并收敛到目标星团坐标
test("P1-1: setLayoutMode smoothly interpolates node positions over 300ms", () => {
  const { Visuals, canvas, rafCallbacks, stepRaf } = loadVisualsSandbox({ width: 600, height: 330 });
  const sim = engine.runSimulation({ N: 120, rounds: 10, seed: 2, beta: 1.0, q: 1.0 });
  const obs = new Visuals.ObservatoryCanvas(canvas, { layoutMode: "galaxy" });
  obs.setState(sim.snapshots[10], { animatePulse: false });

  const startX = obs.positions[0].x;
  obs.setState(sim.snapshots[10], { layoutMode: "clusters", animatePulse: false });
  assert.ok(obs.layoutTween !== null, "layoutTween should start");
  assert.equal(rafCallbacks.size, 1);

  stepRaf(150);
  const midX = obs.positions[0].x;
  assert.notEqual(midX, startX, "mid-transition coordinate should move smoothly");
  assert.ok(obs.clusterRingAlpha > 0 && obs.clusterRingAlpha < 1);

  stepRaf(200);
  assert.equal(obs.layoutTween, null, "layoutTween should complete after >=300ms");
  assert.equal(obs.clusterRingAlpha, 1);
});

// 11. P0-3: SVG 折线图门槛标签左置不撞终点，且同票/近票终点渲染同心双环
test("P0-3: renderComparisonChart left-aligns threshold label and uses concentric rings on close endpoints", () => {
  const { Visuals } = loadVisualsSandbox();
  const svgStub = {
    attrs: {},
    innerHTML: "",
    setAttribute(k, v) { this.attrs[k] = v; },
  };
  const cmpSame = engine.runComparison({ N: 120, rounds: 10, seed: 2, beta: 0.0, q: 1.0 });
  Visuals.renderComparisonChart(svgStub, cmpSame);
  assert.match(svgStub.innerHTML, /x="52"[^>]*text-anchor="start"[^>]*>多数门槛 \(60\)</);
  assert.match(svgStub.innerHTML, /r="5\.4"/, "close endpoints should render outer concentric ring r=5.4");
  assert.match(svgStub.innerHTML, /r="3\.0"/, "close endpoints should render inner solid dot r=3.0");
});

// 12. P1-2, P1-3, P2-1, P2-2: HTML 与 CSS 静态契约校验
test("P1-2/P1-3/P2-1/P2-2: HTML and CSS include mobile symmetry, seed min-width, aria-pressed, and footer fix", () => {
  const html = fs.readFileSync(path.join(ROOT, "docs/index.html"), "utf8");
  const css = fs.readFileSync(path.join(ROOT, "docs/assets/style.css"), "utf8");
  assert.ok(html.includes('aria-pressed="false"'), "poll buttons should declare initial aria-pressed");
  assert.ok(html.includes("右侧实验：集中收信（β = 1）"), "Ch2 right header should match left header length");
  assert.ok(html.includes("零后端与外部 API 依赖"), "footer copy should reflect zero backend/API dependency");
  assert.match(css, /#lab-next-seed\s*\{[\s\S]*?min-width:\s*196px/);
  assert.match(css, /grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/);
});

console.log(`ALL ${passed} ESSAY ENGINE & UI REGRESSION TESTS PASSED`);
