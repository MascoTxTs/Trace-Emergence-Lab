/* 星图动态与电影感转场协调（零依赖原生 JS）：
   - 参数（牵引/阻尼/静止 + 电影转场参数）只存 localStorage 显示偏好，不写研究数据；
   - 纯物理引擎（锚点弹簧 + 邻接增量牵引 + 软排斥 + 阻尼），与 DOM 分离，可在 Node 标 Node 基准；
     牵引传播被拖节点的“偏移”（dx,dy），保留原相对布局；零偏移不聚拢；
     牵引/阻尼活读 params，滑杆即时生效；dt 上限 + 子步防爆炸；
   - 电影感转场（新审美：深空/克制/有体积感）：
     进入 ≈1800ms 三段重叠（①镜头推进 0–900：世界层以被点星为原点 scale→2.2、按距离分层
     视差/模糊/淡出；②黑洞扩张 600–1400：纯黑圆覆盖可视区，边缘吸积盘琥珀→玫红→靛紫细亮
     光环慢转渐隐，星场轻微向心拉伸/微旋是视觉近似非物理模拟；③详情浮现 1300–1800：
     黑场退去、共享星落左上槽位、详情层级 60ms 错开浮现）。
     退出 ≈1400ms 真正反向同一路径，精确还原源视图（seed/beta/t/筛选/zoom/拖动布局/滚动）。
   - 减少动态（首次与运行时变化）降级为 300ms 淡入淡出，不缩放/模糊/旋转/呼吸/粒子；
   - 转场性能采样（进入+退出真实阶段 rAF 记录）；防重入有限状态、generation 统一取消、
     Esc/浏览器返回、inert + Tab 约束；文本不进镜头模糊滤镜。 */
(function () {
  "use strict";
  if (!window.TV) return;

  /* ---------- 电影转场集中参数（审美可调入口；调色/ease/blur 上限/时长全部集中在此） ---------- */
  var CINEMA = {
    enterMs: 1800, exitMs: 1400, pressMs: 150, breathMs: 100, reducedMs: 300,
    easePush: [0.22, 1, 0.36, 1], easeHole: [0.65, 0, 0.35, 1],
    bgFrom: "#05060f", bgTo: "#0b0d1f",
    ringColors: ["#ffb25b", "#ff5f8f", "#6a5cff"],
    ringThickMax: 12, ringThickMin: 4,
    starGrow: 1.7, worldScale: 2.2, pushBlurCap: 6, pushRotateDeg: 4,
    holeTiltDeg: 3, dustBase: 80,
    /* 阶段占进入时长的比例（1800ms 基准：①0–900 ②600–1400 ③1300–1800，重叠而非硬拼） */
    phases: {
      pressEnd: 150 / 1800, pushEnd: 0.5, holeStart: 600 / 1800, holeEnd: 1400 / 1800,
      emergeStart: 1300 / 1800, breathStart: 0.75, breathEnd: 5 / 6,
      contentStart: 1400 / 1800, starFlyStart: 1400 / 1800, starFlyEnd: 1750 / 1800,
      staggerMs: 60,
    },
  };

  /* ---------- 显示偏好参数（localStorage；有合理范围与默认；读写容错） ---------- */
  var KEY = {
    pull: "tv.motionPull", damping: "tv.motionDamping", staticLayout: "tv.motionStatic",
    enterMs: "tv.cinemaEnter", exitMs: "tv.cinemaExit", ring: "tv.cinemaRing",
    dust: "tv.cinemaDust", tier: "tv.cinemaTier",
  };
  var DEFAULTS = {
    pull: 0.5, damping: 0.86, staticLayout: false,
    enterMs: CINEMA.enterMs, exitMs: CINEMA.exitMs, ring: 1, dust: 1, tier: "auto",
  };
  /* 滑杆面向使用者的范围；setParam 接受更宽的测试/调试范围（不覆盖新默认） */
  var RANGES = {
    pull: [0, 1], damping: [0.1, 0.95], staticLayout: null,
    enterMs: [120, 3000], exitMs: [120, 3000], ring: [0, 1], dust: [0, 1], tier: null,
  };
  var UI_RANGES = {
    enterMs: [800, 2600], exitMs: [600, 2200],
  };
  function lsGet(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  function lsSet(key, value) {
    try { localStorage.setItem(key, value); } catch (e) { /* 存储被禁用不崩页 */ }
  }
  function readNum(key, d) {
    var v = parseFloat(lsGet(key));
    return isFinite(v) ? v : d;
  }
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function clamp01(v) { return clamp(v, 0, 1); }
  function num(v, d) { var n = parseFloat(v); return isFinite(n) ? n : d; }
  function lerp(a, b, t) { return a + (b - a) * t; }

  var params = {
    pull: clamp(readNum(KEY.pull, DEFAULTS.pull), 0, 1),
    damping: clamp(readNum(KEY.damping, DEFAULTS.damping), 0.1, 0.95),
    staticLayout: lsGet(KEY.staticLayout) === "1",
    /* 旧 tv.motionMs（360ms 等）不再读取：旧偏好不悄悄覆盖新电影默认 */
    enterMs: Math.round(clamp(readNum(KEY.enterMs, DEFAULTS.enterMs), RANGES.enterMs[0], RANGES.enterMs[1])),
    exitMs: Math.round(clamp(readNum(KEY.exitMs, DEFAULTS.exitMs), RANGES.exitMs[0], RANGES.exitMs[1])),
    ring: clamp(readNum(KEY.ring, DEFAULTS.ring), 0, 1),
    dust: clamp(readNum(KEY.dust, DEFAULTS.dust), 0, 1),
    tier: (function () {
      var t = lsGet(KEY.tier);
      return t === "low" || t === "high" ? t : "auto";
    })(),
  };

  var reduced = false;
  (function initReduced() {
    var mq = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)");
    reduced = !!(mq && mq.matches);
    if (mq && mq.addEventListener) {
      mq.addEventListener("change", function (ev) {
        if (reduced === !!ev.matches) return;
        reduced = !!ev.matches;
        applyReduced();
      });
    }
  })();

  function staticNow() { return params.staticLayout || reduced; }

  /* ---------- 设备质量分档（按能力降 blur/粒子/呼吸；低档保留三阶段语义） ---------- */
  /* 自动档初始保守（冷启动低档，不先高档卡顿再降），按真实转场 rAF 实测逐级升降：
     好（p95≤16.7 且 >32ms=0 且 >16.7ms≤3 帧）升一档；差（p95>24ms 或 >32ms≥3 帧）降一档；
     中断或样本不足不调；不略采样/不缩短时长/不平滑统计；只降负载，保留三阶段语义与暖色吸积盘 */
  var autoTier = "low";
  function effTier() {
    if (params.tier === "high" || params.tier === "low") return params.tier;
    return autoTier || "low";
  }
  function adaptAutoTier(summary) {
    if (params.tier !== "auto") return null;
    if (!summary || summary.aborted || summary.sample_count < 8) return null;
    var order = ["low", "mid", "high"];
    var cur = order.indexOf(effTier());
    if (cur < 0) return null;
    var good = summary.p95 <= 16.7 && summary.frames_over_32ms === 0 && summary.frames_over_16_7ms <= 3;
    var bad = summary.p95 > 24 || summary.frames_over_32ms >= 3;
    var next = cur;
    if (good && cur < order.length - 1) next = cur + 1;
    else if (bad && cur > 0) next = cur - 1;
    autoTier = order[next];
    summary.auto_adjusted = next > cur ? "up" : next < cur ? "down" : null;
    summary.auto_next = autoTier;
    return autoTier;
  }
  function resetAutoTier() { autoTier = "low"; }
  function tierCaps() {
    var t = effTier();
    return {
      blur: t === "high" ? CINEMA.pushBlurCap : t === "mid" ? 4 : 0,
      dustFactor: t === "high" ? 1 : t === "mid" ? 0.7 : 0.35,
      ringSpin: true, /* 吸积盘为预绘纹理，旋转是合成器变换，各档保留 */
      breathe: t !== "low",
    };
  }

  /* ---------- 两条集中 ease（cubic-bezier 解算，驱动 rAF 时间线） ---------- */
  function bezierEase(x1, y1, x2, y2) {
    var LUT = [];
    var N = 64;
    for (var i = 0; i <= N; i++) {
      var t = i / N;
      var a = 1 - t;
      LUT.push({
        x: 3 * a * a * t * x1 + 3 * a * t * t * x2 + t * t * t,
        y: 3 * a * a * t * y1 + 3 * a * t * t * y2 + t * t * t,
      });
    }
    return function (x) {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      var lo = 0, hi = N;
      while (hi - lo > 1) {
        var mid = (lo + hi) >> 1;
        if (LUT[mid].x < x) lo = mid; else hi = mid;
      }
      var A = LUT[lo], B = LUT[hi];
      var k = B.x === A.x ? 0 : (x - A.x) / (B.x - A.x);
      return A.y + (B.y - A.y) * k;
    };
  }
  var easePush = bezierEase(CINEMA.easePush[0], CINEMA.easePush[1], CINEMA.easePush[2], CINEMA.easePush[3]);
  var easeHole = bezierEase(CINEMA.easeHole[0], CINEMA.easeHole[1], CINEMA.easeHole[2], CINEMA.easeHole[3]);

  /* ---------- 纯物理引擎（Node 可测；不改任何 network 数据） ---------- */
  var ANCHOR_K = 26;
  var PULL_K = 45.5;
  var DECAY = 0.45;
  var REP_R = 16;
  var REP_K = 30;
  var VMAX = 500;
  var DT_MAX = 0.032;
  var SUBSTEPS = 2;
  var STOP_V = 0.02;

  function createPhysics(anchors, adj) {
    var nodes = anchors.map(function (a) {
      return { ax: a.x, ay: a.y, x: a.x, y: a.y, vx: 0, vy: 0 };
    });
    var state = { dragging: null, dragX: 0, dragY: 0 };
    var hops = null;

    function bfs(src) {
      var h = [];
      for (var i = 0; i < nodes.length; i++) h[i] = -1;
      h[src] = 0;
      var q = [src];
      while (q.length) {
        var cur = q.shift();
        var nb = adj[cur] || [];
        for (var j = 0; j < nb.length; j++) {
          if (h[nb[j]] < 0) { h[nb[j]] = h[cur] + 1; q.push(nb[j]); }
        }
      }
      return h;
    }

    function setDrag(idx, x, y, on) {
      if (on) {
        state.dragging = idx; state.dragX = x; state.dragY = y;
        hops = bfs(idx);
      } else {
        state.dragging = null; hops = null;
      }
    }

    function moveTo(idx, x, y, vx, vy) {
      var n = nodes[idx];
      if (!n) return;
      n.x = x; n.y = y;
      var sp = Math.sqrt(vx * vx + vy * vy);
      if (sp > VMAX) { vx = vx / sp * VMAX; vy = vy / sp * VMAX; }
      n.vx = vx; n.vy = vy;
    }

    function substep(h) {
      var i, j;
      var fx = new Array(nodes.length), fy = new Array(nodes.length);
      for (i = 0; i < nodes.length; i++) { fx[i] = 0; fy[i] = 0; }
      var pullK = PULL_K * params.pull;
      var dampRate = 3 + params.damping * 14;
      var dxOff = 0, dyOff = 0;
      if (state.dragging !== null) {
        var dn = nodes[state.dragging];
        dxOff = dn.x - dn.ax;
        dyOff = dn.y - dn.ay;
      }
      for (i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        fx[i] += (n.ax - n.x) * ANCHOR_K;
        fy[i] += (n.ay - n.y) * ANCHOR_K;
        if (state.dragging !== null && state.dragging !== i && hops && hops[i] > 0) {
          var w = Math.pow(DECAY, hops[i] - 1);
          var tx = n.ax + dxOff * w;
          var ty = n.ay + dyOff * w;
          fx[i] += (tx - n.x) * pullK;
          fy[i] += (ty - n.y) * pullK;
        }
      }
      for (i = 0; i < nodes.length; i++) {
        for (j = i + 1; j < nodes.length; j++) {
          var a = nodes[i], b = nodes[j];
          var dx = a.x - b.x, dy = a.y - b.y;
          var d2 = dx * dx + dy * dy;
          if (d2 < REP_R * REP_R && d2 > 1e-6) {
            var d = Math.sqrt(d2);
            var f = REP_K * (1 - d / REP_R);
            var ux = dx / d, uy = dy / d;
            fx[i] += ux * f; fy[i] += uy * f;
            fx[j] -= ux * f; fy[j] -= uy * f;
          }
        }
      }
      for (i = 0; i < nodes.length; i++) {
        var m = nodes[i];
        if (state.dragging === i) {
          var pvx = m.x, pvy = m.y;
          m.x = state.dragX; m.y = state.dragY;
          var dvx = (m.x - pvx) / h, dvy = (m.y - pvy) / h;
          var sp = Math.sqrt(dvx * dvx + dvy * dvy);
          if (sp > VMAX) { dvx = dvx / sp * VMAX; dvy = dvy / sp * VMAX; }
          m.vx = dvx; m.vy = dvy;
        } else {
          m.vx = (m.vx + fx[i] * h) * Math.exp(-dampRate * h);
          m.vy = (m.vy + fy[i] * h) * Math.exp(-dampRate * h);
          var s2 = Math.sqrt(m.vx * m.vx + m.vy * m.vy);
          if (s2 > VMAX) { m.vx = m.vx / s2 * VMAX; m.vy = m.vy / s2 * VMAX; }
          m.x += m.vx * h;
          m.y += m.vy * h;
          if (!isFinite(m.x) || !isFinite(m.y)) { m.x = m.ax; m.y = m.ay; m.vx = 0; m.vy = 0; }
        }
      }
    }

    function step(dt) {
      dt = Math.min(Math.max(dt, 0), DT_MAX);
      for (var s = 0; s < SUBSTEPS; s++) substep(dt / SUBSTEPS);
      var maxV = 0, i, n;
      for (i = 0; i < nodes.length; i++) {
        n = nodes[i];
        var v = Math.sqrt(n.vx * n.vx + n.vy * n.vy);
        if (v > maxV) maxV = v;
      }
      return { maxSpeed: maxV };
    }

    function settled() {
      var r = step(0);
      return state.dragging === null && r.maxSpeed < STOP_V;
    }

    function reset() {
      state.dragging = null; hops = null;
      nodes.forEach(function (n) { n.x = n.ax; n.y = n.ay; n.vx = 0; n.vy = 0; });
    }

    return {
      nodes: nodes, state: state, step: step, setDrag: setDrag,
      moveTo: moveTo, reset: reset, settled: settled,
      dampRate: function () { return 3 + params.damping * 14; },
      hops: function () { return hops; },
    };
  }

  /* ---------- 转场有限状态 + generation 统一取消 ---------- */
  var gen = 0;
  var busy = false, active = false, exiting = false;
  var token = 0;
  var origin = null;
  var lastCinema = null; /* 重播转场用：最近一次成功退出的 { map, role } */
  var overlay = null, overlayContent = null, exitBtn = null, starFly = null, starLot = null;
  var bgEl = null, stardustEl = null, holeEl = null, ringEl = null, ringTailEl = null;
  var headEl = null;
  var heroEl = null, heroDesc = null, heroCompare = null, heroTitleEl = null;
  var starSize = 18;
  var maskPt = null;
  var HOLE_MAX = 0; /* 黑洞最大直径：进入/resize 各测一次（窗口对角线+边距），不再每帧写 width/height/left/top */
  var RING_BASE = 640; /* 吸积盘预绘制有限纹理尺寸（px）：每帧只合成缩放/旋转，不重绘巨渐变 */
  var lotRect = null; /* 星点槽位目标：进入/resize 各测一次 */
  var exitStarFrom = null; /* 退出起点：退出开始测一次 */
  var exitStarBaseSet = false;
  var starScreen0 = null; /* 被点星进入前的实际屏幕位置（点击时测一次） */
  var camEl = null, camBands = null; /* 转场画布图层（预栅格化星点/微光；结束随 overlay 移除） */
  var prepping = false;
  var prepStartReal = -1;
  var CANVAS_OK = (function () {
    try {
      var c = document.createElement("canvas");
      return !!(c && c.getContext && c.getContext("2d"));
    } catch (e) { return false; }
  })();
  var histPushed = false;
  var escBound = false;
  var inerted = [];
  var registeredLoops = [];
  var ovCtx = null; /* overlay 专用数据通道：同页同会话，不废源页生命周期 */
  var contentShown = false;
  var starSnapped = false;
  var titleFocused = false;

  var raf = window.requestAnimationFrame || function (fn) { return setTimeout(fn, 16); };
  var caf = window.cancelAnimationFrame || clearTimeout;

  function later(fn, ms) {
    var g = gen;
    return setTimeout(function () { if (g === gen) fn(); }, ms);
  }

  function wrapCtx(base) {
    var t = token;
    return {
      session: base.session,
      channels: base.channels,
      api: function (path, key, expect, ok, fail) {
        return base.api(path, key, expect,
          ok && function (data) { if (t === token) ok(data); },
          fail && function (err) { if (t === token) fail(err); });
      },
    };
  }

  function ensureOvCtx() {
    if (!ovCtx || ovCtx.closed) {
      ovCtx = TV.newContext(TV.sessionNow ? TV.sessionNow() : undefined);
    }
    return ovCtx;
  }
  function closeOvCtx() {
    if (!ovCtx) return;
    try { if (TV.closeContext) TV.closeContext(ovCtx); else ovCtx.closed = true; } catch (e) { ovCtx.closed = true; }
    ovCtx = null;
  }

  /* ---------- 时间线（rAF 驱动；阶段重叠；tests 用 stepRaf 虚拟时间驱动） ---------- */
  var tl = {
    running: false, mode: null, t0: -1, t: 0, total: 0, rot: 0,
  };

  function tlStart(mode, totalMs, prepMs) {
    tl.running = true; tl.mode = mode; tl.t0 = -1; tl.t = 0; tl.total = Math.max(120, totalMs);
    tl.rot = 0;
    perf.transitionBegin(mode, tl.total, prepMs);
    raf(tlTick);
  }
  function tlTick(ts) {
    if (!tl.running || tl.mode === null) return;
    if (!(typeof ts === "number" && isFinite(ts) && ts >= 0)) ts = Date.now();
    if (tl.t0 < 0) tl.t0 = ts;
    var t = Math.max(0, Math.min(ts - tl.t0, tl.total));
    tl.t = t;
    perf.transitionFrame(ts); /* 采样用真实未截断 rAF 时间戳：尾帧不被 clamp 到 total 缩短 */
    if (tl.mode === "enter") driveEnter(t);
    else driveExit(t);
    if (t >= tl.total) { tlFinish(); return; }
    raf(tlTick);
  }
  function tlReset() {
    tl.running = false;
    tl.mode = null;
    tl.t0 = -1;
    tl.t = 0;
  }
  function tlAbort() {
    /* 中断/取消（Esc、切页、隐藏、运行时减少动态）：标为 interrupted */
    if (!tl.running) return;
    tlReset();
    perf.transitionEnd(true);
  }
  function tlFinish() {
    /* 正常完成：不得标为中断（此前误走 tlAbort 把完成误记 interrupted） */
    tlReset();
    perf.transitionEnd(false);
    if (exiting) {
      removeOverlay();
      finishExit(0);
    } else {
      /* 详情 shown 终态：隐藏整个 camera/栅格层（三层 Canvas 仍 1/.55/.3 会盖详情文字），
         退出开始时再恢复至正确反向状态 */
      if (camEl) camEl.style.display = "none";
      busy = false;
      var t = titleFocusedTarget();
      if (t && t.focus) t.focus();
    }
  }

  function titleFocusedTarget() {
    var t = overlay ? overlay.querySelector(".imm-title") : null;
    return t || null;
  }

  /* ---------- 吸积盘预绘纹理（一次性烘焙有限 640px 材质；动画期每帧只合成旋转/缩放） ---------- */
  function ringColorAt(frac) {
    /* 琥珀→玫红→靛紫 渐隐环（与旧 conic-gradient 观感一致，一次性烘焙，不依赖 conic API） */
    var stops = [
      [0.175, [255, 178, 91, 0.95]],
      [0.35, [255, 95, 143, 0.8]],
      [0.57, [106, 92, 255, 0.6]],
      [0.82, [106, 92, 255, 0]],
    ];
    var i = 0;
    while (i < stops.length - 1 && frac > stops[i + 1][0]) i++;
    var a = stops[i], b = stops[Math.min(i + 1, stops.length - 1)];
    var t = a[0] === b[0] ? 1 : Math.max(0, Math.min(1, (frac - a[0]) / (b[0] - a[0])));
    var c = [];
    for (var k = 0; k < 4; k++) c.push(Math.round(a[1][k] + (b[1][k] - a[1][k]) * t));
    return c;
  }
  function drawRingTexture(canvas) {
    var W = RING_BASE, cx = W / 2, cy = W / 2;
    canvas.width = W;
    canvas.height = W;
    var ctx = canvas.getContext ? canvas.getContext("2d") : null;
    if (!ctx) return;
    var SEGS = 96;
    function wedge(r0, r1, frac0, frac1, alphaMul) {
      for (var i = 0; i < SEGS; i++) {
        var f0 = frac0 + (frac1 - frac0) * (i / SEGS);
        var f1 = frac0 + (frac1 - frac0) * ((i + 1) / SEGS);
        var mid = (f0 + f1) / 2;
        var col = ringColorAt(mid);
        var a0 = f0 * Math.PI * 2, a1 = f1 * Math.PI * 2;
        ctx.fillStyle = "rgba(" + col[0] + "," + col[1] + "," + col[2] + "," + (col[3] * alphaMul).toFixed(3) + ")";
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, r1, a0, a1);
        ctx.arc(cx, cy, r0, a1, a0, true);
        ctx.closePath();
        ctx.fill();
      }
    }
    ctx.clearRect(0, 0, W, W);
    ctx.save();
    ctx.shadowColor = "rgba(255,160,120,0.5)";
    ctx.shadowBlur = 22;
    wedge(300, 318, 0, 0.92, 1);       /* 主环（细亮，中段最亮，两端渐隐） */
    wedge(290, 298, 0.22, 0.8, 0.32);  /* 彗尾（更暗的外弧，烘焙进同一纹理） */
    ctx.restore();
  }

  /* ---------- 覆盖层构建（深空场景 + 黑洞 + 吸积盘纹理 + 头部/hero/内容） ---------- */
  function makeStardust(el, count) {
    /* 静态程序星尘（box-shadow 点，vw/vh 定位：resize 自适应，零资源/外网依赖） */
    var seed = 20261115;
    function rnd() {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    }
    var parts = [];
    for (var i = 0; i < count; i++) {
      var x = Math.round(rnd() * 10000) / 100;
      var y = Math.round(rnd() * 10000) / 100;
      var s = rnd() < 0.82 ? 1 : 2;
      var o = Math.round((0.14 + rnd() * 0.5) * 100) / 100;
      parts.push(x + "vw " + y + "vh 0 " + (s === 2 ? "1px " : "0 ") + "rgba(200,214,240," + o + ")");
    }
    el.style.boxShadow = parts.join(", ");
  }

  function starVoteColor(map, role) {
    try {
      var g = map && map._nodes ? map._nodes[role] : null;
      if (g) {
        var c = g.querySelector ? g.querySelector("circle.core") : null;
        if (!c && g.querySelector) c = g.querySelector("circle");
        if (c && c.getAttribute("fill")) return c.getAttribute("fill");
      }
    } catch (e) { /* 忽略 */ }
    return "var(--star-node-b)";
  }

  function makeStarFly(rect) {
    var s = TV.el("div", "imm-star");
    starSize = rect && rect.width ? Math.max(12, Math.min(30, rect.width * 1.15)) : 18;
    s.style.background = starVoteColor(origin.map, origin.role);
    /* 固定基准尺寸/位置（被点星实际屏幕位置，进入时测一次）；飞行只写 transform（translate/scale） */
    var bx = starScreen0 ? starScreen0.x : (maskPt ? maskPt.x : 0);
    var by = starScreen0 ? starScreen0.y : (maskPt ? maskPt.y : 0);
    s.style.left = Math.round(bx - starSize / 2) + "px";
    s.style.top = Math.round(by - starSize / 2) + "px";
    s.style.width = starSize + "px";
    s.style.height = starSize + "px";
    s.style.transform = "translate(0px, 0px) scale(1)";
    s.style.willChange = "transform";
    s.style.visibility = "hidden"; /* 按压阶段由 SVG 选星承担；画布图层就绪交换后显示 */
    if (tierCaps().breathe && !reduced) s.classList.add("breathe");
    return s;
  }

  function groupText(group) {
    return {
      lost: "流失（β0 B → β1 A）",
      gained: "补入（β0 A → β1 B）",
      stable_B: "两组 B",
      stable_A: "两组 A",
    }[group] || (group || "—");
  }

  function buildHero() {
    heroEl = TV.el("div", "imm-hero");
    heroDesc = TV.el("div", "imm-hero-desc", "加载中…");
    heroCompare = TV.el("div", "imm-hero-compare");
    heroEl.appendChild(heroDesc);
    heroEl.appendChild(heroCompare);
    /* 数据未到前的现有事实（当前轮/条件），不补造 */
    try {
      var net = origin.map.network || {};
      var nodes = net.nodes || [];
      for (var i = 0; i < nodes.length; i++) {
        if (nodes[i].role === origin.role) {
          var n = nodes[i];
          heroDesc.textContent = "当前 t" + net.t + " · " + TV.label("beta" + net.beta) +
            "：m " + n.m + " · 票 " + n.vote + " · 当轮收件 " + n.received;
          break;
        }
      }
    } catch (e) { /* 忽略 */ }
    return heroEl;
  }

  function fillHero(roleData) {
    if (!heroDesc || !heroCompare) return;
    var rc = roleData && roleData.comparison;
    if (!rc) return;
    heroDesc.textContent = "群组：" + groupText(rc.group) + "（末轮比较）。";
    TV.clear(heroCompare);
    /* 首屏一行克制关键对照（不再叠三张小框）；详细表在内容区展开 */
    var line = TV.el("span", "cmp-line");
    line.appendChild(TV.el("span", null, TV.label("m") + " "));
    line.appendChild(TV.el("b", null, String(rc.m_beta0) + " → " + String(rc.m_beta1)));
    line.appendChild(TV.el("span", null, " · 票 "));
    line.appendChild(TV.el("b", null, String(rc.vote_beta0) + " → " + String(rc.vote_beta1)));
    line.appendChild(TV.el("span", null, " · 收件 "));
    line.appendChild(TV.el("b", null, String(rc.received_beta0) + "/" + String(rc.received_beta1)));
    heroCompare.appendChild(line);
  }

  function onRoleLoaded(data) {
    if (!active || exiting) return;
    fillHero(data);
  }

  function onRoleError(message) {
    /* 沉浸模式去重了内容区标题/群组行：加载失败改在 hero 显示错误，失败仍可退 */
    if (!heroDesc) return;
    TV.clear(heroDesc);
    heroDesc.appendChild(TV.el("div", "error-line", message));
  }

  function buildOverlay(nodeRect) {
    overlay = TV.el("div", "imm-overlay");
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "沉浸式角色详情");

    bgEl = TV.el("div", "imm-bg");
    stardustEl = TV.el("div", "imm-stardust");
    makeStardust(stardustEl, Math.round(CINEMA.dustBase * tierCaps().dustFactor * params.dust));
    bgEl.appendChild(stardustEl);
    bgEl.style.opacity = "0";

    holeEl = TV.el("div", "imm-hole");
    if (CANVAS_OK) {
      /* 吸积盘预绘为有限 Canvas 纹理（一次性烘焙），动画期只 transform 旋转/缩放 */
      ringEl = document.createElement("canvas");
      ringEl.className = "imm-ring";
      ringTailEl = null;
      drawRingTexture(ringEl);
    } else {
      /* 无画布能力回退：conic-gradient div（功能不丢，渲染成本更高） */
      ringEl = TV.el("div", "imm-ring");
      ringTailEl = TV.el("div", "imm-ring-tail");
      holeEl.appendChild(ringTailEl);
    }
    holeEl.appendChild(ringEl);
    /* 黑洞/吸积盘几何预计算（进入测一次）：固定尺寸 + transform-only 动画，不每帧 layout 读写 */
    holeGeometry();
    holeEl.style.width = HOLE_MAX + "px";
    holeEl.style.height = HOLE_MAX + "px";
    holeEl.style.left = Math.round(maskPt.x - HOLE_MAX / 2) + "px";
    holeEl.style.top = Math.round(maskPt.y - HOLE_MAX / 2) + "px";
    holeEl.style.transform = "scale(0)";
    holeEl.style.willChange = "transform, opacity";
    ringEl.style.width = RING_BASE + "px";
    ringEl.style.height = RING_BASE + "px";
    ringEl.style.left = Math.round(maskPt.x - RING_BASE / 2) + "px";
    ringEl.style.top = Math.round(maskPt.y - RING_BASE / 2) + "px";
    ringEl.style.willChange = "transform, opacity";
    if (ringTailEl) {
      ringTailEl.style.width = RING_BASE + "px";
      ringTailEl.style.height = RING_BASE + "px";
      ringTailEl.style.left = Math.round(maskPt.x - RING_BASE / 2) + "px";
      ringTailEl.style.top = Math.round(maskPt.y - RING_BASE / 2) + "px";
      ringTailEl.style.willChange = "transform, opacity";
    }
    hideHole();

    var head = TV.el("div", "imm-head");
    headEl = head;
    exitBtn = TV.el("button", "imm-exit", "← 返回星图");
    exitBtn.type = "button";
    exitBtn.addEventListener("click", function () { exit(false); });
    starFly = makeStarFly(nodeRect);
    starLot = TV.el("span", "imm-star-lot");
    head.appendChild(exitBtn);
    head.appendChild(starLot); /* 星点专用槽位：标题始终为其预留空间，窄屏不重叠不溢出 */
    head.appendChild(starFly);
    var titleHeading = TV.el("h2", "imm-title",
      TV.roleTitle(origin.role) + " · 种子 " + origin.seed);
    titleHeading.setAttribute("tabindex", "-1"); /* 语义 heading + 进入完成焦点目标 */
    head.appendChild(titleHeading);
    head.style.opacity = "0";

    overlay.appendChild(bgEl);
    overlay.appendChild(holeEl);
    overlay.appendChild(head);
    overlay.appendChild(buildHero());
    overlayContent = TV.el("div", "imm-content");
    overlayContent.setAttribute("aria-live", "polite");
    overlay.appendChild(overlayContent);
    document.body.appendChild(overlay);
    measureLot(); /* 星点槽位目标：进入测一次（布局就绪后） */
    window.addEventListener("resize", onResize);
  }

  function holeGeometry() {
    var w = typeof window.innerWidth === "number" ? window.innerWidth : 800;
    var h = typeof window.innerHeight === "number" ? window.innerHeight : 600;
    HOLE_MAX = Math.ceil(Math.sqrt(w * w + h * h)) + 8; /* 真实对角线，resize 安全 */
    return HOLE_MAX;
  }

  function measureLot() {
    lotRect = starLot && starLot.getBoundingClientRect ? starLot.getBoundingClientRect() : null;
  }

  function onResize() {
    /* 转场中 resize：几何/槽位各测一次（不逐帧读写 layout） */
    if (!overlay || !active) return;
    if (holeEl) {
      holeGeometry();
      var cx = maskPt.x, cy = maskPt.y;
      if (origin && origin.map) {
        var m = canvasCenter(origin.map);
        cx = m.x; cy = m.y; maskPt = m;
      }
      holeEl.style.width = HOLE_MAX + "px";
      holeEl.style.height = HOLE_MAX + "px";
      holeEl.style.left = Math.round(cx - HOLE_MAX / 2) + "px";
      holeEl.style.top = Math.round(cy - HOLE_MAX / 2) + "px";
      ringEl.style.left = Math.round(cx - RING_BASE / 2) + "px";
      ringEl.style.top = Math.round(cy - RING_BASE / 2) + "px";
      if (ringTailEl) {
        ringTailEl.style.left = Math.round(cx - RING_BASE / 2) + "px";
        ringTailEl.style.top = Math.round(cy - RING_BASE / 2) + "px";
      }
    }
    measureLot();
  }

  function hideHole() {
    if (!holeEl) return;
    holeEl.style.transform = "scale(0)";
    holeEl.style.opacity = "0";
    if (ringEl) { ringEl.style.opacity = "0"; ringEl.style.transform = "rotate(0deg) scale(0)"; }
    if (ringTailEl) { ringTailEl.style.opacity = "0"; ringTailEl.style.transform = "rotate(0deg) scale(0)"; }
  }

  function holeRadius() {
    /* 保留语义半径（= 预计算最大半径）：实际绘制由 transform scale 承担，不再写尺寸 */
    return HOLE_MAX / 2;
  }

  function setHole(r, opacity, th, spinDeg) {
    if (!holeEl) return;
    var half = HOLE_MAX / 2;
    var s = half > 0 ? r / half : 0;
    holeEl.style.transform = "scale(" + s.toFixed(4) + ")";
    holeEl.style.opacity = String(opacity);
    if (ringEl) {
      /* 吸积盘：预绘制有限尺寸（RING_BASE）圆盘，每帧只合成 rotate/scale（不重绘巨渐变）；
         rel 随扩张略变小 = 光环相对厚度渐薄（保持原“略变薄”观感，纯 transform 实现） */
      var rel = 1 - 0.25 * (1 - Math.max(0, Math.min(1, th)));
      var rs = (r * rel) / (RING_BASE / 2);
      var rot = tierCaps().ringSpin ? Math.round(spinDeg * 100) / 100 : 0;
      ringEl.style.transform = "rotate(" + rot + "deg) scale(" + rs.toFixed(4) + ")";
      if (ringTailEl) ringTailEl.style.transform = "rotate(" + (-rot * 0.6).toFixed(2) + "deg) scale(" + (rs * 0.96).toFixed(4) + ")";
    }
  }

  function setRingOpacity(v) {
    if (ringEl) ringEl.style.opacity = String(v);
    if (ringTailEl) ringTailEl.style.opacity = String(Math.round(v * 0.4 * 100) / 100);
  }

  /* ---------- 覆盖层内容（role 视图复用；层级错开浮现） ---------- */
  function renderRoleInto() {
    if (!overlayContent || !origin) return;
    token++;
    var t = token;
    TV.clear(overlayContent);
    TV.views.role.render(overlayContent, wrapCtx(ensureOvCtx()),
      { seed: origin.seed, role: origin.role, t: origin.t, imm: true });
    overlayContent.classList.remove("shown");
    contentShown = false;
    staggerChildren(overlayContent);
    /* 进入时间线未完成：浮现由时间线在 contentStart 触发；已完成/减少动态：立即显示 */
    if (!busy) {
      overlayContent.classList.add("shown");
      contentShown = true;
    }
  }

  function staggerChildren(container) {
    var kids = container.children;
    for (var i = 0; i < kids.length; i++) {
      kids[i].style.transitionDelay = reduced ? "0ms" : (Math.min(i, 8) * CINEMA.staggerMs) + "ms";
    }
  }

  function openCard(sourceId) {
    if (!active || !overlayContent || !origin) return;
    token++;
    TV.clear(overlayContent);
    TV.views.card.render(overlayContent, wrapCtx(ensureOvCtx()),
      { seed: origin.seed, role: origin.role, card: sourceId });
    overlayContent.classList.add("shown");
    contentShown = true;
  }

  function backToRole() {
    if (active) renderRoleInto();
  }

  /* ---------- 键盘：Esc 退出；Tab 约束在沉浸详情 ---------- */
  function bindEsc() {
    if (escBound) return;
    escBound = true;
    document.addEventListener("keydown", keyHandler);
  }
  function unbindEsc() {
    if (!escBound) return;
    escBound = false;
    document.removeEventListener("keydown", keyHandler);
  }
  function focusables() {
    var out = [];
    var btns = overlay.querySelectorAll("button");
    var inputs = overlay.querySelectorAll("input");
    for (var i = 0; i < btns.length; i++) out.push(btns[i]);
    for (var j = 0; j < inputs.length; j++) out.push(inputs[j]);
    return out;
  }
  function keyHandler(ev) {
    if (!active) return;
    if (ev.key === "Escape") {
      ev.preventDefault();
      exit(false);
    } else if (ev.key === "Tab" && overlay) {
      ev.preventDefault();
      var list = focusables();
      if (!list.length) { if (exitBtn && exitBtn.focus) exitBtn.focus(); return; }
      var cur = document._lastFocus ? list.indexOf(document._lastFocus) : -1;
      var next;
      if (ev.shiftKey) {
        next = cur <= 0 ? list[list.length - 1] : list[cur - 1];
      } else {
        next = cur < 0 || cur >= list.length - 1 ? list[0] : list[cur + 1];
      }
      if (next && next.focus) next.focus();
    }
  }

  /* ---------- 背景 inert ---------- */
  function setInert(flag) {
    if (!document.body) return;
    var kids = document.body.children;
    for (var i = 0; i < kids.length; i++) {
      var c = kids[i];
      if (flag && c !== overlay) {
        if (!c.hasAttribute("inert")) {
          c.setAttribute("inert", "");
          inerted.push(c);
        }
      } else if (!flag) {
        c.removeAttribute("inert");
      }
    }
    if (!flag) inerted = [];
  }

  /* ---------- 进入（电影感三段重叠） ---------- */
  /* ---------- 转场画布图层（零依赖 Canvas 预栅格化：仅转场期间，近/中/远星点+静态微光预绘成
       少量有界图层；选星单独共享元素；动画期每帧只合成 transform/opacity，不给大量 SVG 节点
       或大面积光晕重算 filter；阶段结束清图层/纹理，恢复 SVG 与焦点） ---------- */
  var CHUNK_STARS = 40; /* 分块预绘制：每 rAF 一小块，避免一次性长任务卡首帧 */

  function hexToRgba(hex, a) {
    var m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ""));
    if (!m) return "rgba(200,214,240," + a + ")";
    var v = parseInt(m[1], 16);
    return "rgba(" + ((v >> 16) & 255) + "," + ((v >> 8) & 255) + "," + (v & 255) + "," + a + ")";
  }

  function drawStar(ctx, st) {
    if (!ctx) return;
    var g = ctx.createRadialGradient(st.x, st.y, 0, st.x, st.y, st.haloR);
    g.addColorStop(0, hexToRgba(st.halo, 0.42));
    g.addColorStop(0.55, hexToRgba(st.halo, 0.12));
    g.addColorStop(1, hexToRgba(st.halo, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(st.x, st.y, st.haloR, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = hexToRgba(st.color, 0.95);
    ctx.beginPath();
    ctx.arc(st.x, st.y, st.r, 0, Math.PI * 2);
    ctx.fill();
  }

  function buildCinemaLayers(cin, mapRect) {
    camEl = TV.el("div", "imm-cam");
    camEl.style.left = Math.round(mapRect.left) + "px";
    camEl.style.top = Math.round(mapRect.top) + "px";
    camEl.style.width = Math.round(mapRect.width) + "px";
    camEl.style.height = Math.round(mapRect.height) + "px";
    var dpr = (typeof window.devicePixelRatio === "number" && isFinite(window.devicePixelRatio))
      ? Math.min(window.devicePixelRatio, 1.5) : 1;
    camBands = {};
    ["near", "mid", "far"].forEach(function (name) {
      var cv = document.createElement("canvas");
      cv.className = "imm-band " + name;
      cv.width = Math.max(1, Math.round(mapRect.width * dpr));
      cv.height = Math.max(1, Math.round(mapRect.height * dpr));
      cv.style.width = Math.round(mapRect.width) + "px";
      cv.style.height = Math.round(mapRect.height) + "px";
      cv.style.transformOrigin = "0 0";
      cv.style.willChange = "transform, opacity";
      var ctx = cv.getContext ? cv.getContext("2d") : null;
      if (ctx && ctx.setTransform) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      camBands[name] = { canvas: cv, ctx: ctx };
      camEl.appendChild(cv);
    });
    overlay.insertBefore(camEl, holeEl);
    cin.cam = { near: camBands.near.canvas, mid: camBands.mid.canvas, far: camBands.far.canvas };
    var cap = tierCaps();
    var blur = { near: 0, mid: cap.blur * 0.5, far: cap.blur }; /* 景深模糊预绘制时一次性烘焙 */
    var queue = [];
    ["near", "mid", "far"].forEach(function (name) {
      (cin.bandStars[name] || []).forEach(function (st) { queue.push({ name: name, st: st }); });
    });
    var qi = 0;
    var g = gen;
    function chunk() {
      if (g !== gen || !overlay || !camEl || camEl.parentNode !== overlay) return; /* 已被清理/作废 */
      var curName = null, ctx0 = null, n = 0;
      while (qi < queue.length && n < CHUNK_STARS) {
        var job = queue[qi];
        if (job.name !== curName) {
          curName = job.name;
          ctx0 = camBands[curName] && camBands[curName].ctx;
          if (ctx0 && typeof ctx0.filter === "string") {
            ctx0.filter = blur[curName] > 0.05 ? "blur(" + blur[curName] + "px)" : "none";
          }
        }
        drawStar(ctx0, job.st);
        qi++; n++;
      }
      if (ctx0 && typeof ctx0.filter === "string") ctx0.filter = "none";
      if (qi >= queue.length) {
        cin.camReady = true;
        if (camEl) camEl.style.willChange = "transform";
      } else {
        raf(chunk);
      }
    }
    if (queue.length) raf(chunk);
    else cin.camReady = true; /* 无星点可预绘（极端情况）：直接就绪 */
  }

  function beginEnterPrep() {
    prepping = true;
    prepStartReal = (window.performance && performance.now) ? performance.now() : -1;
    var g = gen;
    var cin = origin && origin.map ? origin.map._cin : null;
    if (CANVAS_OK && cin && cin.bandStars) {
      var mr = null;
      try { mr = origin.map.canvas.getBoundingClientRect(); } catch (e) { mr = null; }
      if (mr && mr.width > 0 && mr.height > 0) buildCinemaLayers(cin, mr);
      else if (cin) cin.legacy = true;
    } else if (cin) {
      cin.legacy = true;
    }
    var pressT0 = -1;
    function pressLoop(ts) {
      if (g !== gen || !active) { prepping = false; return; }
      if (!(typeof ts === "number" && isFinite(ts) && ts >= 0)) ts = Date.now();
      if (pressT0 < 0) pressT0 = ts;
      var pressF = Math.min(1, (ts - pressT0) / CINEMA.pressMs);
      /* 按压阶段由 SVG 选星承担（兼容路径：p=0 无滤镜重算） */
      if (origin.map.applyCinematic) origin.map.applyCinematic(0, 0, pressF);
      var ready = cin ? (cin.camReady || cin.legacy) : true;
      if (pressF >= 1 && ready) {
        prepping = false;
        if (cin && cin.cam && cin.camReady && origin.map.layer) {
          origin.map.layer.style.display = "none"; /* 转场期间节点层让位给预栅格化图层，结束恢复 */
        }
        if (starFly) starFly.style.visibility = "visible";
        var prepMs = prepStartReal >= 0 && (window.performance && performance.now)
          ? Math.max(0, performance.now() - prepStartReal) : 0;
        tlStart("enter", params.enterMs, prepMs);
        return;
      }
      raf(pressLoop);
    }
    raf(pressLoop);
  }

  function enter(map, role) {
    if (busy || active || exiting) return; /* 连续点击只导航一次 */
    if (!map || !map._nodes || !map._nodes[role]) return;
    busy = true;
    active = true;
    gen++;
    var net = map.network || {};
    origin = {
      map: map, role: role, nodeEl: map._nodes[role],
      seed: net.seed, beta: net.beta, t: net.t, zoom: map.zoom,
    };
    if (window.history && history.pushState) {
      try { history.pushState({ imm: 1 }, "", location.href); histPushed = true; } catch (e) { histPushed = false; }
    }
    if (TV.stopPlayback) TV.stopPlayback(); /* 沉浸期间不播放轮次 */
    try {
      var srcView = (TV.views && TV.state) ? TV.views[TV.state.view] : null;
      if (srcView && srcView.ctx && TV.invalidateCtxChannels) TV.invalidateCtxChannels(srcView.ctx);
    } catch (e) { /* 忽略 */ }
    map.setSelected(role);
    bindEsc(); /* Esc 在任何阶段都可取消 */
    maskPt = canvasCenter(map);
    var nodeRect = null;
    try {
      if (origin.nodeEl.getBoundingClientRect) nodeRect = origin.nodeEl.getBoundingClientRect();
    } catch (e) { /* 忽略 */ }
    starScreen0 = nodeRect && nodeRect.width
      ? { x: nodeRect.left + nodeRect.width / 2, y: nodeRect.top + nodeRect.height / 2 }
      : { x: maskPt.x, y: maskPt.y }; /* 被点星实际屏幕位置（进入测一次） */

    buildOverlay(nodeRect);
    document.body.classList.add("imm-lock");
    setInert(true);
    if (exitBtn && exitBtn.focus) exitBtn.focus();

    /* 镜头从被点星实际屏幕位置连续开始（world 矩阵起点＝当前 zoom 矩阵），不跳锚点 */
    map.prepareCinematic(role);
    renderRoleInto();

    if (reduced) {
      /* 减少动态：300ms 淡入淡出，不缩放/模糊/旋转/呼吸/粒子 */
      overlay.classList.add("cin-reduced");
      bgEl.style.opacity = "1";
      headEl.style.opacity = "1";
      if (heroEl) heroEl.style.opacity = "1";
      snapStarIntoLot();
      overlayContent.classList.add("shown");
      contentShown = true;
      raf(function () {
        raf(function () {
          if (overlay) overlay.classList.add("cin-on");
        });
      });
      later(function () {
        if (!active || exiting) return;
        busy = false;
        var t = titleFocusedTarget();
        if (t && t.focus) t.focus();
      }, CINEMA.reducedMs);
      return;
    }
    beginEnterPrep(); /* 按压反馈 + 图层分块预绘制，就绪后启动转场时间线（prep_ms 计入采样条件） */
  }

  function canvasCenter(map) {
    try {
      var r = map.canvas && map.canvas.getBoundingClientRect ? map.canvas.getBoundingClientRect() : null;
      if (r && r.width) return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    } catch (e) { /* 忽略 */ }
    return {
      x: Math.round((typeof window.innerWidth === "number" ? window.innerWidth : 800) / 2),
      y: Math.round((typeof window.innerHeight === "number" ? window.innerHeight : 600) / 2),
    };
  }

  function driveEnter(t) {
    var T = tl.total;
    /* ① 按压 + 镜头推进（0–900ms） */
    var pressF = clamp01(t / Math.max(1, CINEMA.pressMs));
    var pushP = clamp01(t / (CINEMA.phases.pushEnd * T));
    pushP = easePush(pushP);
    /* ② 黑洞扩张（600–1400ms） */
    var holeP = clamp01((t - CINEMA.phases.holeStart * T) / ((CINEMA.phases.holeEnd - CINEMA.phases.holeStart) * T));
    holeP = easeHole(holeP);
    /* ③ 黑场退去 + 详情浮现（1300–1800ms） */
    var emergeP = clamp01((t - CINEMA.phases.breathEnd * T) / ((1 - CINEMA.phases.breathEnd) * T));
    emergeP = easePush(emergeP);

    /* 世界层 + 分层视差（地图内部：画布图层预栅格化后只合成 transform/opacity） */
    if (origin.map.applyCinematic) origin.map.applyCinematic(pushP, holeP, pressF);

    /* 选星共享元素：镜头推进期间跟随星点实际屏幕位置（变换仅 translate/scale/brightness）；
       收进槽位后（starSnapped）锁定终态，本帧及后续帧不再写 transform（避免 latch 后尾帧回写） */
    if (starFly && starScreen0 && !starSnapped) {
      var sxNow = starScreen0.x + (maskPt.x - starScreen0.x) * pushP;
      var syNow = starScreen0.y + (maskPt.y - starScreen0.y) * pushP;
      var pressS = 0.92 + 0.08 * Math.min(1, pressF);
      var stScale = pressS * (1 + 0.7 * pushP);
      starFly.style.transform = "translate(" + (sxNow - starScreen0.x).toFixed(2) + "px, " +
        (syNow - starScreen0.y).toFixed(2) + "px) scale(" + stScale.toFixed(4) + ")";
      starFly.style.filter = pushP > 0.001 ? "brightness(" + (1 + 0.45 * pushP).toFixed(4) + ")" : "";
    }

    /* 黑洞圆与吸积盘 */
    var R = holeRadius();
    var r = Math.max(0, R * holeP);
    var covered = holeP >= 1;
    var holeOpacity = 1;
    if (holeP > 0) {
      setHole(r, holeOpacity, 1 - 0.5 * holeP, tl.rot);
      var ringV = params.ring * Math.pow(Math.sin(Math.PI * holeP), 0.85) * (r > 2 && !covered ? 1 : 0);
      setRingOpacity(ringV);
      tl.rot = (t - CINEMA.phases.holeStart * T) * 0.012; /* 慢转（≈43°/s 峰值感），非剧烈旋转 */
    } else {
      hideHole();
    }
    /* 呼吸点：黑洞全覆盖后全黑 ≈100ms，再退去 */
    if (t >= CINEMA.phases.breathStart * T && covered) {
      holeEl.style.opacity = "1";
    }
    if (t >= CINEMA.phases.breathEnd * T) {
      holeEl.style.opacity = String(Math.max(0, 1 - emergeP));
      bgEl.style.opacity = String(emergeP);
      if (headEl) headEl.style.opacity = String(emergeP);
      if (heroEl) heroEl.style.opacity = String(emergeP);
    } else {
      bgEl.style.opacity = "0";
    }
    /* 共享星：从中心移动/缩到左上固定槽位 */
    var flyP = clamp01((t - CINEMA.phases.starFlyStart * T) /
      ((CINEMA.phases.starFlyEnd - CINEMA.phases.starFlyStart) * T));
    flyP = easePush(flyP);
    flyStarTowardLot(flyP);
    /* 详情层级错开浮现 */
    if (t >= CINEMA.phases.contentStart * T && !contentShown) {
      contentShown = true;
      overlayContent.classList.add("shown");
    }
  }

  function flyStarTowardLot(p) {
    if (!starFly || !overlay || p <= 0) return;
    if (starSnapped) return; /* 已收进槽位：终态锁定，不再写 transform（同一尾帧不得回写飞行值） */
    /* 槽位目标在进入/resize 各测一次；飞行只写 transform（translate/scale），不写 left/top/width/height。
       基准=被点星原屏幕位置；起点=镜头推进结束态（屏幕中心，1.7×）→ 槽位（26px），连续不跳变 */
    var lotCx = lotRect ? lotRect.left + (lotRect.width ? lotRect.width / 2 : 13) : maskPt.x;
    var lotCy = lotRect ? lotRect.top + (lotRect.height ? lotRect.height / 2 : 13) : maskPt.y;
    var bx = starScreen0 ? starScreen0.x : maskPt.x;
    var by = starScreen0 ? starScreen0.y : maskPt.y;
    var fromScale = 1 + 0.7; /* 镜头推进结束时的选星放大（press=1） */
    var toScale = 26 / starSize;
    var dx = lerp(maskPt.x - bx, lotCx - bx, p);
    var dy = lerp(maskPt.y - by, lotCy - by, p);
    var sc = lerp(fromScale, toScale, p);
    starFly.style.transform = "translate(" + dx.toFixed(2) + "px, " + dy.toFixed(2) + "px) scale(" +
      sc.toFixed(4) + ")";
    if (p >= 1) snapStarIntoLot();
  }

  function snapStarIntoLot() {
    if (!starFly || !starLot || starFly.parentNode === starLot) return;
    starSnapped = true;
    /* 收进槽位只发生一次：清 transform/filter 后改布局定位，后续不再动 */
    starFly.style.transform = "";
    starFly.style.filter = "";
    starFly.style.visibility = "visible";
    starFly.style.willChange = "";
    starFly.style.position = "relative";
    starFly.style.left = "0px";
    starFly.style.top = "0px";
    starFly.style.width = "26px";
    starFly.style.height = "26px";
    starLot.appendChild(starFly);
  }

  /* ---------- 退出（真正反向同一路径 ≈1400ms） ---------- */
  function exit(fromNav) {
    if (exiting) return;
    if (!active) return;
    exiting = true;
    gen++; /* 未执行的定时步骤全部作废 */
    unbindEsc();
    /* 预绘制/按压阶段取消：立即清理（遮罩/inert/地图还原），不进入反向时间线 */
    if (prepping) {
      prepping = false;
      removeOverlay();
      finishExit(0);
      return;
    }
    /* 进入中途取消：立即清理（遮罩/inert/时间线/地图还原），不锁页、不闪黑 */
    if (tl.running && tl.mode === "enter") {
      tlAbort();
      removeOverlay();
      finishExit(0);
      return;
    }
    if (reduced) {
      /* 减少动态：300ms 淡出 */
      if (overlay) overlay.classList.add("cin-fade-out");
      later(function () {
        removeOverlay();
        finishExit(0);
      }, CINEMA.reducedMs);
    } else if (overlay) {
      /* 退出起点（星点当前屏幕位置）只在退出开始测一次 */
      exitStarFrom = starFly && starFly.getBoundingClientRect ? starFly.getBoundingClientRect() : null;
      exitStarBaseSet = false;
      if (camEl) camEl.style.display = ""; /* 反向状态恢复：camera/栅格层回到进入终态（p=1），首帧即被 driveExit 驱动 */
      tlStart("exit", params.exitMs);
      overlay.classList.add("cin-exiting");
      if (overlayContent) { overlayContent.classList.remove("shown"); }
      contentShown = false;
    } else {
      removeOverlay();
      finishExit(0);
    }
    if (!fromNav && histPushed && window.history && history.back) {
      later(function () { histPushed = false; try { history.back(); } catch (e) { /* 忽略 */ } }, 10);
    }
  }

  function driveExit(t) {
    var T = tl.total;
    /* 头部/hero 先淡出（0–400ms）；详情层级淡出由 .shown 移除触发（CSS 过渡） */
    var outP = easePush(clamp01(t / 400));
    if (headEl) headEl.style.opacity = String(Math.max(0, 1 - outP));
    if (heroEl) heroEl.style.opacity = String(Math.max(0, 1 - outP));
    /* 星点回原屏幕位置（0–500ms 飞回中心；900ms 后跟随镜头反向回到被点星原位置） */
    var backP = clamp01(t / 500);
    backP = easePush(backP);
    var pullP = clamp01((t - 900) / (T - 900));
    pullP = easePush(pullP);
    flyStarBack(backP, pullP);
    /* 黑洞收缩 + 吸积盘反转（350–1050ms） */
    var hP = clamp01((t - 350) / (1050 - 350));
    hP = easeHole(hP);
    var holeP = 1 - hP;
    var R = holeRadius();
    if (hP > 0) {
      setHole(Math.max(0, R * holeP), Math.min(1, hP * 1.2), 1 - 0.5 * holeP, -tl.rot);
      setRingOpacity(params.ring * Math.pow(Math.sin(Math.PI * holeP), 0.85) * (holeP > 0.02 ? 1 : 0));
      tl.rot = t * 0.012;
    } else {
      hideHole();
    }
    if (bgEl) bgEl.style.opacity = String(Math.max(0, 1 - clamp01((t - 250) / 700)));
    /* 镜头拉远：画布图层反向回到恒等（结束由 finishCinematic 恢复 SVG） */
    if (origin.map.applyCinematic) origin.map.applyCinematic(1 - pullP, Math.max(0, holeP), 1);
  }

  function flyStarBack(p, pullP) {
    if (!starFly || !overlay || !maskPt) return;
    var fromW = exitStarFrom && exitStarFrom.width ? exitStarFrom.width : 26;
    var fromH = exitStarFrom && exitStarFrom.height ? exitStarFrom.height : 26;
    var cx0 = exitStarFrom ? exitStarFrom.left + fromW / 2 : maskPt.x;
    var cy0 = exitStarFrom ? exitStarFrom.top + fromH / 2 : maskPt.y;
    /* 退出起点只在退出开始测一次；此后飞行只写 transform（translate/scale）。
       目标：0–900ms 回到屏幕中心，900–1400ms 跟随镜头反向回到被点星原屏幕位置（与 SVG 恢复无缝） */
    if (!exitStarBaseSet && exitStarFrom) {
      exitStarBaseSet = true;
      starFly.style.position = "fixed";
      starFly.style.left = Math.round(exitStarFrom.left) + "px";
      starFly.style.top = Math.round(exitStarFrom.top) + "px";
      starFly.style.width = Math.round(fromW) + "px";
      starFly.style.height = Math.round(fromH) + "px";
      starFly.style.transform = "";
      starFly.style.filter = "";
      starFly.style.willChange = "transform";
    }
    var tx = maskPt.x + ((starScreen0 ? starScreen0.x : maskPt.x) - maskPt.x) * (pullP || 0);
    var ty = maskPt.y + ((starScreen0 ? starScreen0.y : maskPt.y) - maskPt.y) * (pullP || 0);
    var s = lerp(fromW, starSize, Math.min(1, p));
    var dx = (tx - cx0) * Math.min(1, p);
    var dy = (ty - cy0) * Math.min(1, p);
    starFly.style.transform = "translate(" + dx.toFixed(2) + "px, " + dy.toFixed(2) + "px) scale(" +
      (s / fromW).toFixed(4) + ")";
  }

  /* ---------- 清理与还原 ---------- */
  function removeOverlay() {
    window.removeEventListener("resize", onResize);
    if (overlay) {
      try { overlay.remove(); } catch (e) { /* 忽略 */ }
      overlay = null; overlayContent = null; exitBtn = null; starFly = null; starLot = null;
      bgEl = null; stardustEl = null; holeEl = null; ringEl = null; ringTailEl = null;
      headEl = null;
      heroEl = null; heroDesc = null; heroCompare = null;
    }
    camEl = null; camBands = null; /* 画布图层/纹理随 overlay 移除；句柄同步清空 */
    prepping = false;
    starScreen0 = null;
    contentShown = false;
    starSnapped = false;
    HOLE_MAX = 0;
    lotRect = null;
    exitStarFrom = null;
    exitStarBaseSet = false;
    closeOvCtx(); /* overlay 在途回覆全部作廢（源页 ctx 不受影响） */
    setInert(false);
    if (document.body) document.body.classList.remove("imm-lock");
    token++; /* 旧 overlay 在途响应全部作废 */
  }

  function finishExit(ms) {
    token++;
    if (origin) {
      var o = origin;
      origin = null;
      lastCinema = { map: o.map, role: o.role };
      var done = function () {
        if (o.map.finishCinematic) { try { o.map.finishCinematic(); } catch (e) { /* 忽略 */ } }
        if (o.nodeEl && o.nodeEl.focus) { try { o.nodeEl.focus(); } catch (e) { /* 忽略 */ } }
        active = false; busy = false; exiting = false;
      };
      if (ms > 0 && !reduced && o.map.endFocus) {
        /* 反向镜头拉远由时间线已驱动到 p=0；此处只做 DOM 收尾与焦点还原 */
        done();
      } else {
        done();
      }
    } else {
      active = false; busy = false; exiting = false;
    }
  }

  /* 浏览器返回：沉浸期间任何 popstate 都退出，不跳走来源页 */
  window.addEventListener("popstate", function () {
    if (active && !exiting) exit(true);
  });

  /* ---------- 性能采样（真实浏览器 rAF；转场进入+退出分阶段自动记录） ---------- */
  var perf = {
    state: "idle",
    results: null,
    start: 0, end: 0, _last: 0,
    frames: [], steps: [], conditions: null,
    onDone: null,
    /* 转场采样：覆盖“进入+退出”真实阶段（真实 rAF 时间戳；完成/中断与首帧间隔分开记录） */
    transition: { mode: null, frames: [], last: -1, total: 0, conditions: null, t0: -1, firstDelay: null, startReal: -1 },
    transitionResults: { enter: null, exit: null },
    begin: function (seconds, conditions) {
      if (perf.state === "running") return false;
      if (!window.performance || !performance.now) return false;
      perf.frames = []; perf.steps = [];
      perf.conditions = conditions || {};
      perf.state = "running";
      perf.start = performance.now();
      perf.end = perf.start + seconds * 1000;
      perf._last = perf.start;
      raf(perf._raf);
      return true;
    },
    _raf: function () {
      if (perf.state !== "running") return;
      var now = performance.now();
      perf.frames.push(now - perf._last);
      perf._last = now;
      if (now < perf.end) { raf(perf._raf); }
      else { perf.state = "idle"; perf.results = perf._summarize(); if (perf.onDone) perf.onDone(perf.results); }
    },
    stop: function () {
      if (perf.state === "running") {
        perf.state = "idle";
        perf.results = perf._summarize();
        if (perf.onDone) perf.onDone(perf.results);
      }
    },
    feedStep: function (ms) { if (perf.state === "running" && isFinite(ms)) perf.steps.push(ms); },
    transitionBegin: function (mode, totalMs, prepMs) {
      var f = perf.transition;
      f.mode = mode;
      f.frames = [];
      f.last = -1;
      f.total = totalMs;
      f.t0 = -1;
      f.firstDelay = null;
      f.startReal = (window.performance && performance.now) ? performance.now() : -1;
      var nodeCount = null;
      try {
        var net = origin && origin.map ? origin.map.network : null;
        nodeCount = net && net.nodes ? net.nodes.length : null;
      } catch (e) { nodeCount = null; }
      f.conditions = {
        mode: mode,
        durationMs: Math.round(totalMs),
        viewport: (typeof window.innerWidth === "number" ? window.innerWidth : "?") +
          "x" + (typeof window.innerHeight === "number" ? window.innerHeight : "?"),
        nodes: nodeCount,
        tier: effTier(),
        reduced: reduced,
        zoom: origin && origin.map ? Math.round(origin.map.zoom * 100) / 100 : null,
        device: (window.navigator && navigator.platform) || "unknown",
        prep_ms: isFinite(prepMs) ? Math.round(prepMs) : null, /* 点击→时间线开始（按压反馈+图层预绘制） */
        renderer: CANVAS_OK ? "canvas-layers" : "svg-legacy",
      };
    },
    transitionFrame: function (ts) {
      /* ts 为真实 rAF 时间戳（未被 total clamp）；首帧记录“调度→首帧”间隔，不并入帧间隔。
         同帧派发时 rAF 时间戳可能早于调度瞬间捕获的 wall-clock，负间隔无物理意义按 0 记
         （纠正测量定义/时间基准，不 clamp 后续帧间隔，不丢弃样本） */
      var f = perf.transition;
      if (f.mode === null) return;
      if (f.last < 0) {
        f.t0 = ts;
        f.firstDelay = (f.startReal >= 0 && typeof ts === "number" && isFinite(ts))
          ? Math.max(0, Math.round((ts - f.startReal) * 100) / 100) : null;
        f.last = ts;
        return;
      }
      f.frames.push(Math.round((ts - f.last) * 100) / 100);
      f.last = ts;
    },
    transitionEnd: function (aborted) {
      var f = perf.transition;
      if (!f.mode) return;
      var mode = f.mode;
      var frames = f.frames.slice();
      var total = f.total;
      var conditions = f.conditions;
      var firstDelay = f.firstDelay;
      f.mode = null; f.last = -1; f.t0 = -1; f.firstDelay = null; f.startReal = -1;
      if (frames.length) {
        var sorted = frames.slice().sort(function (a, b) { return a - b; });
        var pct = function (p) { return Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] * 100) / 100; };
        var over16 = 0, over32 = 0, i;
        for (i = 0; i < frames.length; i++) {
          if (frames[i] > 16.7) over16++;
          if (frames[i] > 32) over32++;
        }
        var summary = {
          mode: mode,
          durationMs: Math.round(total),
          finished: !aborted,
          aborted: !!aborted,
          first_frame_ms: firstDelay, /* 调度→首帧（真实时间戳；≥0：同帧派发记 0；固定视口复测与完成/中断分开核对） */
          p50: pct(0.5), p95: pct(0.95),
          max: Math.round(sorted[sorted.length - 1] * 100) / 100,
          frames_over_16_7ms: over16,
          frames_over_32ms: over32,
          sample_count: frames.length,
          conditions: conditions,
          note: "转场真实 rAF 采样（进入+退出阶段；真实时间戳，不 clamp 尾帧、不略采样、不平滑统计）；Node/stub 仅逻辑基准，不算浏览器 60fps 证据。",
        };
        adaptAutoTier(summary);
        perf.transitionResults[mode] = summary;
      }
      if (perf.onDone) perf.onDone(null);
    },
    _summarize: function () {
      var f = perf.frames.slice();
      if (!f.length) return null;
      f.sort(function (a, b) { return a - b; });
      var pct = function (p) { return Math.round(f[Math.min(f.length - 1, Math.floor(f.length * p))] * 100) / 100; };
      var s = perf.steps.slice();
      s.sort(function (a, b) { return a - b; });
      var spct = function (p) {
        return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(s.length * p))] * 100) / 100 : 0;
      };
      return {
        p50: pct(0.5), p95: pct(0.95), max: Math.round(f[f.length - 1] * 100) / 100,
        frames_over_32ms: f.filter(function (x) { return x > 32; }).length,
        sample_count: f.length,
        layout_ms_p50: spct(0.5), layout_ms_p95: spct(0.95),
        layout_ms_max: s.length ? Math.round(s[s.length - 1] * 100) / 100 : 0,
        step_samples: s.length,
        conditions: perf.conditions,
        note: "浏览器实测（真实页面 rAF 采样）；布局单帧耗时含 physics 与 DOM 节点/边更新；Node 物理基准仅标 Node。",
      };
    },
  };

  /* ---------- 循环登记与清理（切页/隐藏销毁 rAF 与监听） ---------- */
  function registerLoop(map) { if (registeredLoops.indexOf(map) < 0) registeredLoops.push(map); }
  function unregisterLoop(map) {
    var i = registeredLoops.indexOf(map);
    if (i >= 0) registeredLoops.splice(i, 1);
  }
  function cancelAllLoops() {
    registeredLoops.slice().forEach(function (m) { if (m.cancelLoop) m.cancelLoop(); });
    registeredLoops = [];
  }

  function jumpToEnd() {
    /* 减少动态运行时开启 / 页面隐藏：立即落到稳定终态，不锁页 */
    gen++; /* 作废未执行的按压预绘制/时间线步骤 */
    prepping = false;
    tlAbort();
    if (active && overlay) {
      if (bgEl) bgEl.style.opacity = "1";
      if (headEl) headEl.style.opacity = "1";
      if (heroEl) heroEl.style.opacity = "1";
      if (holeEl) { hideHole(); holeEl.style.opacity = "0"; }
      if (camEl) camEl.style.display = "none"; /* 终态：camera/栅格层隐藏，不盖详情文字 */
      if (starFly && !starSnapped) snapStarIntoLot();
      if (overlayContent && !contentShown) { overlayContent.classList.add("shown"); contentShown = true; }
      if (!exiting) {
        busy = false;
        var t = titleFocusedTarget();
        if (t && t.focus) t.focus();
      }
    }
    if (exiting) {
      removeOverlay();
      finishExit(0);
    }
  }

  function cleanup() {
    gen++;
    cancelAllLoops();
    tlAbort();
    if (overlay) removeOverlay();
    if (origin) {
      try { if (origin.map.finishCinematic) origin.map.finishCinematic(); } catch (e) { /* 忽略 */ }
      origin = null;
    }
    busy = false; active = false; exiting = false;
    token++;
    unbindEsc();
    setInert(false);
    if (document.body) document.body.classList.remove("imm-lock");
    perf.stop();
    perf.onDone = null;
  }

  document.addEventListener("visibilitychange", function () {
    if (document.hidden) {
      cancelAllLoops();
      if (active) jumpToEnd();
    }
  });

  /* ---------- 参数写入（显示偏好；钳位；容错） ---------- */
  function setParam(key, value) {
    if (!(key in RANGES)) return null;
    var v;
    if (RANGES[key]) v = clamp(num(value, DEFAULTS[key]), RANGES[key][0], RANGES[key][1]);
    else if (key === "tier") v = value === "low" || value === "high" ? value : "auto";
    else v = !!value;
    if (key === "enterMs" || key === "exitMs") v = Math.round(v);
    params[key] = v;
    var storageKey = KEY[key];
    lsSet(storageKey, key === "staticLayout" ? (v ? "1" : "0") : String(v));
    return v;
  }
  function resetParams() {
    ["pull", "damping"].forEach(function (k) { setParam(k, DEFAULTS[k]); });
    ["enterMs", "exitMs", "ring", "dust", "tier"].forEach(function (k) { setParam(k, DEFAULTS[k]); });
    setParam("staticLayout", false);
  }
  function applyReduced() {
    cancelAllLoops();
    if (active) jumpToEnd();
  }
  function replay() {
    if (!lastCinema || !lastCinema.map || lastCinema.map._alive === false) return false;
    if (busy || active || exiting) return false;
    enter(lastCinema.map, lastCinema.role);
    return true;
  }

  TV.motion = {
    params: params,
    setParam: setParam,
    resetParams: resetParams,
    enter: enter,
    exit: exit,
    replay: replay,
    onRoleLoaded: onRoleLoaded,
    onRoleError: onRoleError,
    active: function () { return active; },
    busy: function () { return busy; },
    openCard: openCard,
    backToRole: backToRole,
    cleanup: cleanup,
    registerLoop: registerLoop,
    unregisterLoop: unregisterLoop,
    reduced: function () { return reduced; },
    applyReduced: applyReduced,
    staticNow: staticNow,
    physics: { create: createPhysics },
    perf: perf,
    cinema: CINEMA,
    uiRanges: UI_RANGES,
    effTier: effTier,
    autoTier: function () { return autoTier; },
    resetAutoTier: resetAutoTier, /* 测试/预览：session 自动档重置回保守低档 */
  };
})();
