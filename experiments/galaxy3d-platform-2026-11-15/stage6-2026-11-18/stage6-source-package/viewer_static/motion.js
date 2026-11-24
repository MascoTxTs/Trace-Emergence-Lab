/* 星图动态与电影感转场协调（零依赖原生 JS；阶段③：进入转场 + 全视窗黑洞幕布）：
   - 集中 CINEMA 参数（规格第十四节）：enterMs 1400 / exitMs 1100 / travelMs 520（阶段④）等，
     只存 localStorage 显示偏好；旧默认（1800/1400）经 tv.cinemaVer 迁移，不覆盖新默认；
   - cinema 模式 full / short(450ms 无黑洞) / off(直接切换)；reduced-motion 300ms 淡入淡出；
   - 进入时间轴（默认 enterMs=1400，时间点按比例缩放，规格第七节）：
     0–120 按压 → 0–520 弧线飞近/连续景深 → 360–480 选星坍缩 → 380–940 黑洞幕布扩张
     → 940–1020 纯 #03040a 全黑停顿（黑场下搬 canvas/resize/切详情位姿/排邻居/预建 DOM）
     → 1020–1400 从详情槽位径向揭开（不是收缩黑洞）→ 1180 起内容逐块 opacity/位移浮现
     （清晰文字优先：不给文字 blur，规格矛盾保守口径）；
   - 幕布：position:fixed 独立 Canvas 图层覆盖整个视窗（白底页面/页头/页脚全部吞没），
     逐帧矢量绘制——纯 #03040a 黑盘 + 唯一一条 2 CSS px 锐利光子环（#fff3dc、不旋转、
     不变色、16px 极淡辉光 alpha≤0.10、环内侧 40px 视界阴影、亮度包络 6% 淡入/82% 恒定
     /82% 后淡出、全程单调无尖峰、亮侧固定漂移 0≤20°/s），全黑圆内无星；不用缩放纹理；
   - 引力透镜：仅转场期间对银河画布做一次「离屏 RenderTarget + 全屏 Shader」（starmap.js
     lensBegin/lensUpdate/lensEnd），结束/取消都释放；
   - 交互：进入中点击/空格 → 快进 150ms 到详情终态；Esc 优先安全取消（不闪黑、不锁页、
     不残留遮罩/RenderTarget）；gen/token 统一作废、inert + Tab 约束、popstate/visibilitychange；
   - 退出：本轮沿用阶段②静态返回（真正反向还原属阶段⑤，交接文档标明）；角色滑行跳转待阶段④；
   - 旧彩色吸积盘 / starFly 共享元素 / 三层 Canvas 预栅格化 / 旧弹性物理主实现已删除；
     TV.motion.physics 仅保留最小兼容桩（starmap-legacy.js 不可改文件在 render 时调用，
     回退包装层已禁用旧拖动，桩不做任何物理计算）；
   - 转场性能采样（进入真实 rAF 记录）；自动质量档 adaptAutoTier 沿用。 */
(function () {
  "use strict";
  if (!window.TV) return;

  /* ---------- 电影转场集中参数（规格第十四节；禁止散落魔法数字） ---------- */
  var CINEMA = {
    enterMs: 1400, exitMs: 1100, travelMs: 520, /* travelMs 阶段④启用 */
    pressMs: 120,             /* 0–120 按压 */
    flyEndMs: 520,            /* 0–520 镜头弧线飞近（方位 +14°、距星 9 单位、focusRange 400→10） */
    collapseStartMs: 360, collapseEndMs: 480, /* 360–480 被点星坍缩（easeInCubic，亮度 ×2.2 后归零） */
    holeStartMs: 380, holeEndMs: 940,         /* 380–940 黑洞幕布扩张（cubic-bezier(0.6,0,0.2,1)） */
    holdMs: 80,               /* 940–1020 全黑停顿（黑场下完成换场） */
    revealStartMs: 1020, revealMs: 380,       /* 1020–1400 从详情槽位径向揭开（羽化 120px，无光环） */
    contentStartMs: 1180,     /* 1180 起内容浮现：左列 60ms 错开、邻居按距离 40ms 错开 */
    ringThicknessPx: 2, ringGlowPx: 16, ringGlowAlpha: 0.10, ringAsymmetry: 0.45,
    ringColor: "#fff3dc", ringGlowColor: "#ffd9a0",
    ringBrightDirDeg: -90,    /* 亮侧方向固定（漂移 0 ≤ 20°/s 规格上限内） */
    lensStrength: 0.32, swirlRad: 0.30,
    bgDeep: "#03040a", bgMid: "#0a0d22",
    approachDistance: 9, focusRange: 10, bokehMax: 1.6,
    neighborRadius: [5, 11], neighborLabelMax: 12,
    twinkleAmp: { dust: 0.15, role: 0.08 },
    idleSpinDegPerSec: 0.6, idleSpinDelayMs: 4000,
    filamentAlpha: 0.07,
    easings: { fly: [0.22, 1, 0.36, 1], hole: [0.6, 0, 0.2, 1], travel: [0.65, 0, 0.35, 1] },
    /* 阶段⑤ 退出反向时间轴（默认 exitMs=1100，时间点按 exitMs 比例缩放，规格第十节） */
    exitFadeMs: 260,          /* 0–260 面板/标签/连线/邻居/页头淡出 */
    exitCollapseStartMs: 160, exitCollapseEndMs: 420, /* 160–420 径向收拢（easeInCubic，reveal 反向，圆外黑收拢至全黑） */
    exitHoldStartMs: 420, exitHoldEndMs: 480,         /* 420–480 全黑换场（canvas 搬回星图面板，相机回飞近终点） */
    exitHoleStartMs: 480, exitHoleEndMs: 860,         /* 480–860 黑洞反向收缩（从全屏缩到被点星屏幕位置，露出星图/白底） */
    exitStarReturnMs: 820,    /* 820 起被点星反坍缩（scale 0→1、亮度回落，坍缩反向） */
    exitCameraStartMs: 760, exitCameraEndMs: 1100,    /* 760–1100 镜头拉回（回总览位姿、景深复位、光丝渐显） */
    shortMs: 450,             /* cinema=short：无黑洞，镜头飞近 + 淡入淡出 */
    reducedMs: 300,           /* reduced / legacy 回退淡入淡出 */
    ffMs: 150,                /* 进入中点击/空格快进到终态的补间时长 */
    staggerMs: 60, neighborStaggerMs: 40, revealFeatherPx: 120,
    holeCornerMargin: 1.08,   /* Rmax = 圆心到视窗最远角 × 1.08 */
  };

  /* ---------- 显示偏好参数（localStorage；有合理范围与默认；读写容错） ---------- */
  var KEY = {
    pull: "tv.motionPull", damping: "tv.motionDamping", staticLayout: "tv.motionStatic",
    enterMs: "tv.cinemaEnter", exitMs: "tv.cinemaExit", ring: "tv.cinemaRing",
    dust: "tv.cinemaDust", tier: "tv.cinemaTier",
    cinema: "tv.cinemaMode", filament: "tv.cinemaFilament",
    travelMs: "tv.cinemaTravel",
    ver: "tv.cinemaVer",
  };
  var DEFAULTS = {
    pull: 0.5, damping: 0.86, staticLayout: false,
    enterMs: CINEMA.enterMs, exitMs: CINEMA.exitMs, ring: 1, dust: 1,
    tier: "auto", cinema: "full", filament: 1,
    travelMs: CINEMA.travelMs,
  };
  /* 滑杆面向使用者的范围；setParam 接受更宽的测试/调试范围（不覆盖新默认） */
  var RANGES = {
    pull: [0, 1], damping: [0.1, 0.95], staticLayout: null,
    enterMs: [120, 3000], exitMs: [120, 3000], ring: [0, 1], dust: [0, 1],
    tier: null, cinema: null, filament: [0, 2], travelMs: [120, 3000],
  };
  var UI_RANGES = {
    enterMs: [800, 2600], exitMs: [600, 2200], travelMs: [240, 1600],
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

  /* 旧 localStorage 默认（enter 1800 / exit 1400）不得覆盖新默认（1400/1100）：
     版本标记缺失时一次性迁移（用户显式设置过的其他值原样保留），并写入版本标记。 */
  (function migrateCinemaDefaults() {
    try {
      if (lsGet(KEY.ver) === "2") return;
      var e = parseFloat(lsGet(KEY.enterMs));
      if (isFinite(e) && Math.round(e) === 1800) lsSet(KEY.enterMs, String(CINEMA.enterMs));
      var x = parseFloat(lsGet(KEY.exitMs));
      if (isFinite(x) && Math.round(x) === 1400) lsSet(KEY.exitMs, String(CINEMA.exitMs));
      lsSet(KEY.ver, "2");
    } catch (err) { /* 存储禁用不崩页 */ }
  })();

  var params = {
    pull: clamp(readNum(KEY.pull, DEFAULTS.pull), 0, 1),
    damping: clamp(readNum(KEY.damping, DEFAULTS.damping), 0.1, 0.95),
    staticLayout: lsGet(KEY.staticLayout) === "1",
    enterMs: Math.round(clamp(readNum(KEY.enterMs, DEFAULTS.enterMs), RANGES.enterMs[0], RANGES.enterMs[1])),
    exitMs: Math.round(clamp(readNum(KEY.exitMs, DEFAULTS.exitMs), RANGES.exitMs[0], RANGES.exitMs[1])),
    ring: clamp(readNum(KEY.ring, DEFAULTS.ring), 0, 1),
    dust: clamp(readNum(KEY.dust, DEFAULTS.dust), 0, 1),
    filament: clamp(readNum(KEY.filament, DEFAULTS.filament), RANGES.filament[0], RANGES.filament[1]),
    tier: (function () {
      var t = lsGet(KEY.tier);
      return t === "low" || t === "mid" || t === "high" ? t : "auto";
    })(),
    cinema: (function () {
      var c = lsGet(KEY.cinema);
      return c === "full" || c === "short" || c === "off" ? c : "full";
    })(),
    travelMs: Math.round(clamp(readNum(KEY.travelMs, DEFAULTS.travelMs), RANGES.travelMs[0], RANGES.travelMs[1])),
  };

  var reduced = false;
  /* 回退模式（WebGL 不可用 → starmap-legacy）：由 starmap.js 包装层设置；
     转场降级为 300ms 淡入淡出 */
  var legacyFallback = false;
  var calibSummary = null; /* 阶段⑥：首 90 帧实测校准结果（setCalibTier 写入，calibration() 导出） */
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

  /* ---------- 设备质量分档（阶段⑥完善首 90 帧实测定档；任何档保留三阶段语义） ---------- */
  var autoTier = "low";
  function effTier() {
    if (params.tier === "high" || params.tier === "mid" || params.tier === "low") return params.tier;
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

  /* ---------- 集中 ease（cubic-bezier 解算，驱动 rAF 时间线） ---------- */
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
  var easeFly = bezierEase(CINEMA.easings.fly[0], CINEMA.easings.fly[1], CINEMA.easings.fly[2], CINEMA.easings.fly[3]);
  var easeHole = bezierEase(CINEMA.easings.hole[0], CINEMA.easings.hole[1], CINEMA.easings.hole[2], CINEMA.easings.hole[3]);
  var easeTravel = bezierEase(CINEMA.easings.travel[0], CINEMA.easings.travel[1], CINEMA.easings.travel[2], CINEMA.easings.travel[3]);
  function easeInCubic(t) { t = clamp01(t); return t * t * t; }
  function easeOutCubic(t) { t = clamp01(t); return 1 - Math.pow(1 - t, 3); }

  /* ---------- 旧物理兼容桩（旧弹性物理主实现已删除） ----------
     starmap-legacy.js（不可改的原 SVG 文件）在 render 时调用 TV.motion.physics.create；
     回退包装层已禁用旧拖动（_dragTo/_endDrag 覆盖），此桩仅保证 legacy 渲染不崩，
     不做任何物理计算、不保留旧引擎行为。 */
  function createPhysicsCompat(anchors) {
    var nodes = (anchors || []).map(function (a) {
      return { ax: a.x, ay: a.y, x: a.x, y: a.y, vx: 0, vy: 0 };
    });
    return {
      nodes: nodes,
      state: { dragging: null, dragX: 0, dragY: 0 },
      step: function () { return { maxSpeed: 0 }; },
      setDrag: function () { /* 回退模式：不拖动 */ },
      moveTo: function () { /* 兼容空实现 */ },
      reset: function () { /* 兼容空实现 */ },
      settled: function () { return true; },
      hops: function () { return null; },
    };
  }

  /* ---------- 转场有限状态 + generation 统一取消 ---------- */
  var gen = 0;
  var busy = false, active = false, exiting = false;
  var token = 0;
  var origin = null;
  var lastCinema = null; /* 重播转场用：最近一次成功退出的 { map, role } */
  var overlay = null, overlayContent = null, exitBtn = null, starLot = null;
  var histPushed = false;
  var escBound = false;
  var ffBound = false;   /* 进入中快进（pointerdown/空格） */
  var inerted = [];
  var registeredLoops = [];
  /* ---------- 调试验收面板状态（仅显式 URL ?imm-debug=cinema 开启；默认全部不存在） ---------- */
  var debugPaused = false;      /* 转场时间冻结（tlTick 不排下一帧） */
  var debugPanel = null;        /* 面板根元素 */
  var debugBgSaved = null;      /* 页面底色原值（白/深底切换恢复用） */
  var debugOverviewMap = null;  /* 总览 map（enter 时保存；面板「进入」按钮复用真实 map/渲染链） */
  var debugHole = { s: 0, r: 0, ring: 0, swapped: false }; /* driveEnter 实时导出：时间/环半径/环强度/换场 */
  var debugExit = { s: 0, cx: 0, cy: 0, r: 0, ring: 0, swapped: false }; /* driveExit 实时导出：时间/圆心/孔半径/环强度/换场 */
  var debugLastMode = null; /* 最近一次调试定位模式（enter/exit）：tlFinish 清 tl.mode 后仍保留，供完成态状态行正确区分 */
  var ovCtx = null; /* overlay 专用数据通道：同页同会话，不废源页生命周期 */
  var contentShown = false;
  var titleFocused = false;

  /* 详情 overlay（阶段②结构沿用） */
  var detailStage = null;       /* 全屏 canvas 舞台（.imm-stage） */
  var detailLabels = null;      /* 邻居/连线标签层（.imm-labels） */
  var detailNbA11y = null;      /* 邻居隐藏键盘列表（规格第十三节） */
  var detailMap = null;         /* 进入详情的 3D map */
  var detailMapHost = null;     /* canvas 原宿主（退出搬回） */
  var detailCanvasNext = null;  /* canvas 原位置的下一兄弟节点（退出精确插回） */
  var a11yHiddenSaved = null;   /* 总览无障碍列表进入 dialog 前是否已有 hidden（退出据此精确恢复） */
  var detailSlot = { x: 0, y: 0 }; /* 槽位中心屏幕坐标（resize 重测） */
  var detailSafeRight = 480;    /* 左列右边界（UI 安全区） */
  var detailLabelPool = [];     /* 邻居标签 DOM 池（复用，不每帧重建） */
  var detailDelaysTimer = -1;   /* 揭开后清理交错 delay 的定时器句柄 */

  /* 阶段④角色间跳转状态 */
  var currentRole = null;       /* 当前详情角色（origin.role 保留进入前快照，供⑤精确返回） */
  var crumbs = [];              /* 最近访问面包屑（≤5，点击滑行回该角色） */
  var crumbEl = null;           /* 面包屑 DOM 容器（.imm-crumbs） */
  var stageEl = null;           /* 跳转文字交叉淡入淡出的暂存内容（0ms 发请求，240ms 换入） */
  var swapDone = false;         /* 交叉淡入淡出是否已换入新内容（幂等） */
  var pendingError = null;      /* 当前目标角色加载失败信息（阶段④：跟随目标，换入后仍留在可见面板） */
  var dataHeightTimer = -1;     /* 面板高度过渡释放定时器句柄（取消/退出清理） */

  /* 阶段③进入时间线状态 */
  var cinemaCurtain = null;     /* 全视窗幕布（独立 fixed canvas 图层） */
  var cinemaSwapped = false;    /* 全黑换场是否已执行 */
  var cinemaRole = null;

  /* 阶段⑤退出反向时间线状态 */
  var exitMode = null;         /* "full" 反向时间线 / "short" 轻量淡出（off/reduced 走静态） */
  var exitSwapped = false;     /* 退出全黑换场是否已执行（搬 canvas 回面板 + 相机回飞近终点） */
  var exitPanelFaded = false;  /* 面板/标签/连线/邻居/页头淡出 class 是否已加 */
  var exitStarScreen = { x: 0, y: 0 }; /* 换场后黑洞收缩圆心（被点星在星图面板的投影） */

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
    running: false, mode: null, t0: -1, t: 0, total: 0,
  };

  function tlStart(mode, totalMs) {
    tl.running = true; tl.mode = mode; tl.t0 = -1; tl.t = 0; tl.total = Math.max(120, totalMs);
    perf.transitionBegin(mode, tl.total, 0);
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
    else if (tl.mode === "short") driveShort(t);
    else if (tl.mode === "travel") driveTravel(t);
    else driveExit(t);
    if (t >= tl.total) { tlFinish(); return; }
    /* 调试验收暂停（显式 URL 面板）：真实链路已按 t 渲染本帧，冻结时间不再排下一帧；
       恢复由 debugResume 重校准 t0（无时间跳变），期间无 perf 采样（不作性能结果） */
    if (debugPaused) return;
    raf(tlTick);
  }
  function tlReset() {
    tl.running = false;
    tl.mode = null;
    tl.t0 = -1;
    tl.t = 0;
    /* 调试验收面板：时间线终止（完成/Esc/退出）即解除冻结，恢复正常动态 */
    debugPaused = false;
    if (detailMap && detailMap.setFrozen) { try { detailMap.setFrozen(false); } catch (e) { /* 忽略 */ } }
  }
  function tlAbort() {
    /* 中断/取消（Esc、快进、切页、隐藏、运行时减少动态）：标为 interrupted */
    if (!tl.running) return;
    tlReset();
    perf.transitionEnd(true);
  }
  function tlFinish() {
    /* 正常完成：不得标为中断 */
    var mode = tl.mode;
    tlReset();
    perf.transitionEnd(false);
    if (exiting) {
      /* 退出时间线正常完成：移除幕布 + overlay，回总览（镜头拉回已在 driveExit 末尾落位） */
      removeCurtain();
      removeOverlay();
      finishExit(0);
    } else if (mode === "short") {
      finishShort();
    } else if (mode === "travel") {
      finishTravel();
    } else {
      finishEnter();
    }
  }

  function titleFocusedTarget() {
    var t = overlay ? overlay.querySelector(".imm-title") : null;
    return t || null;
  }

  function clearRevealDelays() {
    /* 揭开交错完成后清 inline delay，避免影响后续 hover/显示切换 */
    if (!overlay) return;
    var els = overlay.querySelectorAll(".imm-nlabel, .imm-elabel, .imm-content > *, .imm-left > *");
    for (var i = 0; i < els.length; i++) els[i].style.transitionDelay = "";
  }

  /* ========================================================================
     全视窗黑洞幕布（阶段③核心）：position:fixed 独立 Canvas 图层，逐帧矢量绘制。
     白底页面/页头/页脚全部被吞没；不用缩放纹理；全黑圆内无星。 */
  function hexToRgba(hex, a) {
    var m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ""));
    if (!m) return "rgba(3,4,10," + a + ")";
    var v = parseInt(m[1], 16);
    return "rgba(" + ((v >> 16) & 255) + "," + ((v >> 8) & 255) + "," + (v & 255) + "," + a + ")";
  }

  /* 幕布真实计时统计（阶段⑥性能定位：QA 诊断读出，区分“幕布 2D 重绘”与“3D 渲染”耗时；不凭猜测调阈值） */
  var curtainStats = { draws: 0, skipped: 0, ms: 0 };
  var CURTAIN_FRAME_MS = 1000 / 60; /* 幕布按真实时间 ≤60fps 绘制（rAF 采样保留原始频率不丢帧数据） */

  function makeCurtain() {
    var el = document.createElement("canvas");
    el.className = "imm-curtain";
    el.setAttribute("aria-hidden", "true");
    var ctx = el.getContext ? el.getContext("2d") : null;
    var w = 0, h = 0, dpr = 1;
    function resize() {
      w = typeof window.innerWidth === "number" ? window.innerWidth : 800;
      h = typeof window.innerHeight === "number" ? window.innerHeight : 600;
      dpr = (typeof window.devicePixelRatio === "number" && isFinite(window.devicePixelRatio))
        ? Math.min(window.devicePixelRatio, 2) : 1;
      el.width = Math.max(2, Math.round(w * dpr));
      el.height = Math.max(2, Math.round(h * dpr));
      if (ctx && ctx.setTransform) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    function farthestCornerDist(cx, cy) {
      /* Rmax = 圆心到视窗最远角 × 1.08 */
      var d2 = Math.max(
        (cx * cx + cy * cy),
        ((w - cx) * (w - cx) + cy * cy),
        (cx * cx + (h - cy) * (h - cy)),
        ((w - cx) * (w - cx) + (h - cy) * (h - cy))
      );
      return Math.sqrt(d2) * CINEMA.holeCornerMargin;
    }
    function disc(cx, cy, r) {
      ctx.fillStyle = CINEMA.bgDeep;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }
    var lastDraw = -Infinity;
    function drawHole(cx, cy, r, ringA) {
      if (!ctx) return;
      /* 阶段⑥性能修复（真实计时定位后）：高刷屏 rAF≈240Hz 下此前每 tick 全屏重绘（clear+3 fill+128 stroke）
         为星图 60fps 门槛的 4 倍多余——按真实时间 ≤60fps 限频；rAF/时间线采样保持原始频率不丢 */
      var t0 = performance.now();
      if (t0 - lastDraw < CURTAIN_FRAME_MS) { curtainStats.skipped++; return; }
      lastDraw = t0;
      ctx.clearRect(0, 0, w, h);
      if (r <= 0.5) { curtainStats.draws++; curtainStats.ms += performance.now() - t0; return; }
      disc(cx, cy, r);
      /* 环内侧 40px 渐暗（视界阴影） */
      if (r > 44) {
        var g = ctx.createRadialGradient(cx, cy, Math.max(0, r - 40), cx, cy, r);
        g.addColorStop(0, "rgba(0,0,0,0)");
        g.addColorStop(1, "rgba(0,0,0,0.55)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
      }
      if (ringA > 0.004 && r > 4) {
        /* 外侧 16px 极淡辉光（alpha ≤ 0.10 × 包络，#ffd9a0） */
        var gw = CINEMA.ringGlowPx;
        var gg = ctx.createRadialGradient(cx, cy, r, cx, cy, r + gw);
        gg.addColorStop(0, hexToRgba(CINEMA.ringGlowColor, CINEMA.ringGlowAlpha * ringA));
        gg.addColorStop(1, hexToRgba(CINEMA.ringGlowColor, 0));
        ctx.fillStyle = gg;
        ctx.beginPath();
        ctx.arc(cx, cy, r + gw, 0, Math.PI * 2);
        ctx.arc(cx, cy, r, 0, Math.PI * 2, true);
        ctx.fill();
        /* 光子环：唯一一条，厚度恒定 2 CSS px，#fff3dc，不旋转、不变色；
           亮度沿圆周不对称（亮侧 1.0 → 暗侧 0.55 = .45 固定不对称，方向固定）。
           阶段⑥性能修复：128 段独立 stroke → createConicGradient 单次 stroke
           （16 stop 精确采样逐段版同一 (cos+1)/2 亮度包络；无缩小纹理放大，纯矢量；
           无 conic 支持的环境回退逐段矢量绘制，视觉语义一致） */
        var thick = CINEMA.ringThicknessPx;
        var brightDir = CINEMA.ringBrightDirDeg * Math.PI / 180;
        var asym = clamp(CINEMA.ringAsymmetry, 0, 1);
        ctx.lineWidth = thick;
        if (typeof ctx.createConicGradient === "function") {
          var cg = ctx.createConicGradient(brightDir + Math.PI, cx, cy);
          var STOPS = 16;
          for (var i = 0; i <= STOPS; i++) {
            var u = i / STOPS;
            var f = (Math.cos(Math.PI + u * Math.PI * 2) + 1) / 2; /* 与逐段版同曲线：暗→亮→暗一圈 */
            cg.addColorStop(u, hexToRgba(CINEMA.ringColor, (1 - asym + asym * f) * ringA));
          }
          ctx.strokeStyle = cg;
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.stroke();
        } else {
          var SEG = 128;
          for (var j = 0; j < SEG; j++) {
            var a0 = (j / SEG) * Math.PI * 2;
            var a1 = ((j + 1) / SEG) * Math.PI * 2;
            var f2 = (Math.cos((a0 + a1) / 2 - brightDir) + 1) / 2;
            var a2 = (1 - asym + asym * f2) * ringA;
            if (a2 < 0.004) continue;
            ctx.strokeStyle = hexToRgba(CINEMA.ringColor, a2);
            ctx.beginPath();
            ctx.arc(cx, cy, r, a0, a1);
            ctx.stroke();
          }
        }
      }
      curtainStats.draws++;
      curtainStats.ms += performance.now() - t0;
    }
    function drawReveal(cx, cy, r) {
      /* 揭开（不是收缩黑洞）：圆外黑、圆内是场景；羽化 120px；无光环 */
      if (!ctx) return;
      var t0 = performance.now();
      if (t0 - lastDraw < CURTAIN_FRAME_MS) { curtainStats.skipped++; return; } /* 与 drawHole 同一 ≤60fps 限频 */
      lastDraw = t0;
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = CINEMA.bgDeep;
      ctx.fillRect(0, 0, w, h);
      if (r <= 0.5) { curtainStats.draws++; curtainStats.ms += performance.now() - t0; return; }
      var feather = CINEMA.revealFeatherPx;
      var r0 = Math.max(0, r - feather);
      var g = ctx.createRadialGradient(cx, cy, r0, cx, cy, Math.max(r0 + 0.01, r));
      g.addColorStop(0, "rgba(0,0,0,1)");
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.globalCompositeOperation = "destination-out";
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(r, 0.01), 0, Math.PI * 2);
      ctx.fill();
      ctx.globalCompositeOperation = "source-over";
      curtainStats.draws++;
      curtainStats.ms += performance.now() - t0;
    }
    return {
      el: el, resize: resize, drawHole: drawHole, drawReveal: drawReveal,
      farthest: farthestCornerDist,
      clear: function () { if (ctx) ctx.clearRect(0, 0, w, h); },
      size: function () { return { w: w, h: h }; },
    };
  }

  /* 亮度包络：进度 0→6% 淡入，6%→82% 恒定，82%→100% 淡出。全程单调，无尖峰。 */
  function ringEnvelope(p) {
    if (p <= 0) return 0;
    if (p < 0.06) return p / 0.06;
    if (p < 0.82) return 1;
    return Math.max(0, 1 - (p - 0.82) / 0.18);
  }

  function removeCurtain() {
    if (!cinemaCurtain) return;
    try { cinemaCurtain.el.remove(); } catch (e) { /* 忽略 */ }
    cinemaCurtain = null;
  }

  function curtainFadeOut(ms) {
    if (!cinemaCurtain) return;
    var el = cinemaCurtain.el;
    el.style.transition = "opacity " + Math.round(ms) + "ms ease";
    /* 强制一帧让 transition 生效 */
    raf(function () {
      if (cinemaCurtain && cinemaCurtain.el === el) el.style.opacity = "0";
    });
  }

  /* 被点星当前屏幕坐标（投影缓存 + 缓存矩形，不每帧 getBoundingClientRect） */
  function starScreenPoint(map, role) {
    var p = map && map._projected ? map._projected[role] : null;
    var rect = map && map.canvasRect ? map.canvasRect() : null;
    if (p && rect) return { x: rect.left + p.x, y: rect.top + p.y };
    var w = typeof window.innerWidth === "number" ? window.innerWidth : 800;
    var h = typeof window.innerHeight === "number" ? window.innerHeight : 600;
    return { x: p ? p.x : w / 2, y: p ? p.y : h / 2 };
  }

  /* ========================================================================
     详情 overlay（阶段②结构沿用；阶段③在全黑下预建） */
  function buildDetailOverlay3D(role) {
    overlay = TV.el("div", "imm-overlay imm-detail");
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "沉浸式角色详情");

    detailStage = TV.el("div", "imm-stage"); /* 全屏 3D canvas 舞台 */
    overlay.appendChild(detailStage);

    detailLabels = TV.el("div", "imm-labels"); /* 邻居/连线 DOM 标签层（pointer-events none） */
    overlay.appendChild(detailLabels);

    var left = TV.el("div", "imm-left");
    exitBtn = TV.el("button", "imm-exit", "← 返回星图");
    exitBtn.type = "button";
    exitBtn.addEventListener("click", function () { exit(false); });

    var headRow = TV.el("div", "imm-detail-head");
    starLot = TV.el("span", "imm-star-lot"); /* 星点槽位：被点星投影中心对齐这里 */
    var titleHeading = TV.el("h2", "imm-title", TV.roleTitle(role) + " · 种子 " + origin.seed);
    titleHeading.setAttribute("tabindex", "-1");
    headRow.appendChild(starLot);
    headRow.appendChild(titleHeading);

    crumbEl = TV.el("nav", "imm-crumbs"); /* 最近访问面包屑（阶段④：≤5，点击滑行回该角色） */
    crumbEl.setAttribute("aria-label", "最近访问角色");

    var dataPanel = TV.el("div", "imm-data");
    overlayContent = TV.el("div", "imm-content");
    overlayContent.setAttribute("aria-live", "polite");
    dataPanel.appendChild(overlayContent);

    var legend = TV.el("div", "imm-legend");
    legend.appendChild(TV.el("span", null, "邻居按该轮消息量就近排列，仅为阅读排版；连线是该轮实际消息，不代表社交关系。"));
    legend.appendChild(TV.el("span", "faint", "拖拽/方向键轻微旋转视角，松手 1.2 秒回中。"));

    left.appendChild(exitBtn);
    left.appendChild(crumbEl);
    left.appendChild(headRow);
    left.appendChild(dataPanel);
    left.appendChild(legend);
    overlay.appendChild(left);

    detailNbA11y = TV.el("div", "tv-visually-hidden imm-a11y-list");
    detailNbA11y.setAttribute("role", "list");
    detailNbA11y.setAttribute("aria-label", "邻居列表：方向键移动，Enter 前往该角色");
    overlay.appendChild(detailNbA11y);

    document.body.appendChild(overlay);
    buildCrumbs(); /* crumbEl 已建，渲染初始面包屑（进入路径统一在此触发） */
    /* resize 监听由各进入路径绑定一次（enterCinema3D/enterShort3D/enterDetail3D） */
  }

  /* legacy SVG 回退 overlay：无 3D 舞台，仅左列（返回/标题/数据），300ms 淡入淡出 */
  function buildLegacyOverlay(role) {
    overlay = TV.el("div", "imm-overlay imm-detail imm-legacy");
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "沉浸式角色详情");

    var left = TV.el("div", "imm-left");
    exitBtn = TV.el("button", "imm-exit", "← 返回星图");
    exitBtn.type = "button";
    exitBtn.addEventListener("click", function () { exit(false); });

    var headRow = TV.el("div", "imm-detail-head");
    var titleHeading = TV.el("h2", "imm-title", TV.roleTitle(role) + " · 种子 " + origin.seed);
    titleHeading.setAttribute("tabindex", "-1");
    headRow.appendChild(titleHeading);

    var dataPanel = TV.el("div", "imm-data");
    overlayContent = TV.el("div", "imm-content");
    overlayContent.setAttribute("aria-live", "polite");
    dataPanel.appendChild(overlayContent);

    left.appendChild(exitBtn);
    left.appendChild(headRow);
    left.appendChild(dataPanel);
    overlay.appendChild(left);

    document.body.appendChild(overlay);
  }

  function suspendOverviewA11y(map) {
    if (!map || !map.a11yList || a11yHiddenSaved !== null) return;
    a11yHiddenSaved = map.a11yList.hasAttribute("hidden");
    map.a11yList.setAttribute("hidden", "");
  }

  function restoreOverviewA11y(map) {
    if (!map || !map.a11yList || a11yHiddenSaved === null) return;
    if (!a11yHiddenSaved) map.a11yList.removeAttribute("hidden");
    a11yHiddenSaved = null;
  }
  function mountDetailCanvas(map) {
    /* 总览无障碍列表随 canvas 搬入 dialog 后不可作为 Tab 落点（键盘焦点应从 dialog 自身控件开始，规格第十三节）。
       挂起 = 置 hidden（display:none 不可聚焦，比逐项改 tabindex 更稳）；保存原状态退出精确恢复；防重入。 */
    suspendOverviewA11y(map);
    detailMapHost = map.canvas.parentNode;
    detailCanvasNext = map.canvas.nextSibling; /* 进入前保存原下一兄弟，退出据此精确插回 */
    detailStage.appendChild(map.canvas);
    var w = typeof window.innerWidth === "number" ? window.innerWidth : 800;
    var h = typeof window.innerHeight === "number" ? window.innerHeight : 600;
    if (map._resize) map._resize(Math.max(2, w), Math.max(2, h));
  }

  function unmountDetailCanvas() {
    if (detailMap && detailMap.canvas && detailMapHost) {
      var ref = detailCanvasNext;
      var reinserted = false;
      /* 精确插回原位置：优先 insertBefore 到原下一兄弟前；若该兄弟已不在宿主（或原为末尾）则 append 兜底 */
      if (ref && ref.parentNode === detailMapHost) {
        try { detailMapHost.insertBefore(detailMap.canvas, ref); reinserted = true; } catch (e) { /* 忽略，走兜底 */ }
      }
      if (!reinserted) {
        try { detailMapHost.appendChild(detailMap.canvas); } catch (e) { /* 忽略 */ }
      }
      /* 搬回后 CSS 布局异步重算，延迟到下一帧再按真实矩形 resize（避免读到全屏旧尺寸） */
      var m = detailMap;
      raf(function () {
        if (m && m._resize) {
          var r = m.canvas.getBoundingClientRect();
          m._resize(Math.max(2, r.width), Math.max(2, r.height));
        }
      });
    }
    restoreOverviewA11y(detailMap);
    detailMapHost = null;
    detailCanvasNext = null;
  }

  function measureDetailSlot() {
    detailSlot.x = (typeof window.innerWidth === "number" ? window.innerWidth : 800) * 0.5;
    detailSlot.y = (typeof window.innerHeight === "number" ? window.innerHeight : 600) * 0.5;
    detailSafeRight = 480;
    if (starLot && starLot.getBoundingClientRect) {
      var r = starLot.getBoundingClientRect();
      detailSlot.x = r.left + (r.width || 26) / 2;
      detailSlot.y = r.top + (r.height || 26) / 2;
    }
    var left = overlay ? overlay.querySelector(".imm-left") : null;
    if (left && left.getBoundingClientRect) {
      detailSafeRight = left.getBoundingClientRect().right;
    }
  }

  function onCinemaResize() {
    if (cinemaCurtain) cinemaCurtain.resize();
    if (!overlay || !active || !origin || !origin.detail3d) return;
    var w = typeof window.innerWidth === "number" ? window.innerWidth : 800;
    var h = typeof window.innerHeight === "number" ? window.innerHeight : 600;
    if (detailMap && detailMap._resize) detailMap._resize(Math.max(2, w), Math.max(2, h));
    measureDetailSlot();
    if (detailMap && detailMap.setDetailSlot) detailMap.setDetailSlot(detailSlot.x, detailSlot.y);
  }

  function fillEdgeLabelText(lineEl, nb, t) {
    TV.clear(lineEl);
    var selfShort = TV.roleShort(currentRole);
    var nbShort = TV.roleShort(nb.role);
    var tStr = "t" + t;
    /* 双向两行（outgoing/incoming 均 >0），单向一行；条数来自 edges 实际聚合，不造数 */
    if (nb.outgoing > 0) {
      lineEl.appendChild(TV.el("div", null, selfShort + " → " + nbShort + " · " + tStr + " · " + nb.outgoing + " 条消息"));
    }
    if (nb.incoming > 0) {
      lineEl.appendChild(TV.el("div", null, nbShort + " → " + selfShort + " · " + tStr + " · " + nb.incoming + " 条消息"));
    }
  }

  function buildDetailLabels(map) {
    TV.clear(detailLabels);
    detailLabelPool = [];
    var neighbors = (map._detail && map._detail.neighbors) || [];
    for (var i = 0; i < neighbors.length; i++) {
      var nb = neighbors[i];
      var labeled = i < CINEMA.neighborLabelMax; /* 标签优先前 12，其余悬停才出 */
      var nameEl = TV.el("div", "imm-nlabel" + (labeled ? "" : " extra"), TV.roleShort(nb.role));
      nameEl.style.display = "none";
      detailLabels.appendChild(nameEl);
      var lineEl = null;
      if (labeled) {
        (function (nb) {
          lineEl = TV.el("div", "imm-elabel");
          /* round 字段优先（用户规格），缺失回退 network.t */
          fillEdgeLabelText(lineEl, nb, nb.round !== undefined ? nb.round : origin.t);
          lineEl.style.display = "none";
          lineEl.addEventListener("click", function () { onDetailNeighbor(nb.role); });
          detailLabels.appendChild(lineEl);
        })(nb);
      }
      detailLabelPool.push({ role: nb.role, nameEl: nameEl, lineEl: lineEl, labeled: labeled });
    }
  }

  /* 邻居隐藏键盘列表（规格第十三节）：roving tabindex，方向键移动，Enter 前往；
     aria-label 形如「前往 X，A→B 2 条消息」（双向取主方向）。 */
  function buildNeighborA11y(map) {
    if (!detailNbA11y) return;
    TV.clear(detailNbA11y);
    var selfShort = TV.roleShort(currentRole);
    var neighbors = (map._detail && map._detail.neighbors) || [];
    var items = [];
    for (var i = 0; i < neighbors.length; i++) {
      (function (nb) {
        var nbShort = TV.roleShort(nb.role);
        var pair = nb.outgoing >= nb.incoming
          ? selfShort + "→" + nbShort + " " + nb.outgoing + " 条消息"
          : nbShort + "→" + selfShort + " " + nb.incoming + " 条消息";
        var btn = TV.el("button", "imm-a11y-item");
        btn.type = "button";
        btn.setAttribute("role", "button");
        btn.setAttribute("tabindex", "-1");
        btn.setAttribute("aria-label", "前往 " + nbShort + "，" + pair);
        btn.addEventListener("focus", function () {
          if (detailMap && detailMap.setDetailFocus) detailMap.setDetailFocus(nb.role);
        });
        btn.addEventListener("blur", function () {
          if (detailMap && detailMap.setDetailFocus) detailMap.setDetailFocus(null);
        });
        btn.addEventListener("click", function () { onDetailNeighbor(nb.role); });
        btn.addEventListener("keydown", function (ev) {
          var k = ev.key;
          var idx = items.indexOf(btn);
          if (k === "ArrowDown" || k === "ArrowRight") {
            ev.preventDefault(); a11yRoving(detailNbA11y, items, idx + 1);
          } else if (k === "ArrowUp" || k === "ArrowLeft") {
            ev.preventDefault(); a11yRoving(detailNbA11y, items, idx - 1);
          }
          /* Enter/Space 默认触发 click → onDetailNeighbor */
        });
        detailNbA11y.appendChild(btn);
        items.push(btn);
      })(neighbors[i]);
    }
    if (items[0]) items[0].setAttribute("tabindex", "0");
  }

  function a11yRoving(list, items, idx) {
    if (!items.length) return;
    idx = clamp(idx, 0, items.length - 1);
    for (var i = 0; i < items.length; i++) items[i].setAttribute("tabindex", i === idx ? "0" : "-1");
    if (items[idx].focus) items[idx].focus();
  }

  function updateDetailLabels(state) {
    if (!overlay || !detailLabels) return;
    updateDetailLabels._last = state; /* revealContent 交错排序用最近一帧状态 */
    var vw = (typeof window.innerWidth === "number" ? window.innerWidth : 1280);
    var vh = (typeof window.innerHeight === "number" ? window.innerHeight : 720);
    var nameH = 19, nameW = 52, topMargin = 48, bottomMargin = 48, rightMargin = 40;
    /* 阶段④ r5：名字标签按实际尺寸（高≈19px、向右扩展≈52px）兜底钳制，不越底/顶/右。
       主修在 base 内缩（星心投影落安全区）；此处兜底覆盖极窄视口/意外漂移，可读优先。 */
    function placeName(nameEl, x, y) {
      var left = x + 14;
      var top = y - 12;
      if (top + nameH > vh - bottomMargin) top = vh - bottomMargin - nameH;
      if (top < topMargin) top = topMargin;
      if (left + nameW > vw - rightMargin) left = vw - rightMargin - nameW;
      nameEl.style.left = left + "px";
      nameEl.style.top = top + "px";
    }
    for (var i = 0; i < detailLabelPool.length; i++) {
      var item = detailLabelPool[i];
      var nb = state.neighbors[i];
      if (!nb || nb.behind) {
        item.nameEl.style.display = "none";
        if (item.lineEl) item.lineEl.style.display = "none";
        continue;
      }
      if (item.labeled) {
        item.nameEl.style.display = "";
        placeName(item.nameEl, nb.x, nb.y);
        if (item.lineEl && state.star && !state.star.behind) {
          item.lineEl.style.display = "";
          var midX = (state.star.x + nb.x) / 2;
          var midY = (state.star.y + nb.y) / 2;
          /* 阶段④ r5：线标签计入实际宽度（≈200px，实测 179 取 200），运行时钳制到
             面板右界与右边缘之间——left ≥ detailSafeRight+gap（不压左数据/按钮面板）、
             right = left+lineW ≤ vw−rightMargin（不越右界）。中点被面板遮住时贴面板右界，
             可读优先（偏离几何中点，已在偏差记录）。 */
          var lineW = 200, gap = 8;
          var lo = detailSafeRight + gap;
          var hi = vw - rightMargin - lineW;
          var left = midX;
          if (left < lo) left = lo;
          else if (left > hi) left = hi;
          if (hi < lo) left = lo; /* 极窄视口：线标签比可读区宽，可读优先贴面板右界 */
          item.lineEl.style.left = left + "px";
          item.lineEl.style.top = (midY - 22) + "px";
        }
      } else if (state.hover === nb.role) {
        /* 超过 12 的邻居：悬停才出名字标签 */
        item.nameEl.style.display = "";
        placeName(item.nameEl, nb.x, nb.y);
      } else {
        item.nameEl.style.display = "none";
      }
    }
  }

  /* ---------- 最近访问面包屑（阶段④：≤5，点击滑行回该角色） ---------- */
  function pushCrumb(role) {
    var i = crumbs.indexOf(role);
    if (i >= 0) crumbs.splice(i, 1);
    crumbs.push(role);
    if (crumbs.length > 5) crumbs.shift();
    buildCrumbs();
  }

  function buildCrumbs() {
    if (!crumbEl) return;
    TV.clear(crumbEl);
    for (var i = 0; i < crumbs.length; i++) {
      (function (r) {
        var b = TV.el("button", "imm-crumb" + (r === currentRole ? " current" : ""), TV.roleShort(r));
        b.type = "button";
        b.setAttribute("aria-label", "前往 " + TV.roleShort(r));
        b.addEventListener("click", function () {
          if (r === currentRole) return;
          onDetailNeighbor(r);
        });
        crumbEl.appendChild(b);
      })(crumbs[i]);
    }
  }

  /* 邻居点击（阶段④）：off 直接切换；reduced 300ms 淡入淡出；full/short 二次贝塞尔滑行 */
  function onDetailNeighbor(role) {
    if (!active || exiting || !origin || !origin.detail3d) return;
    if (!role || role === currentRole) return;
    /* 跳转进行中再次点击/按键 → 立即到终态（150ms 补间） */
    if (tl.running && tl.mode === "travel") { fastForwardTravel(); return; }
    if (busy) return; /* 进入转场尚未完成，不响应邻居跳转 */
    if (reduced || params.cinema === "off") {
      switchDetailRole(role, reduced ? CINEMA.reducedMs : 0);
      return;
    }
    travelTo(role);
  }

  /* 直接切换（off / reduced 300ms 淡入淡出）：无相机运动、无弹簧 */
  function switchDetailRole(role, fadeMs) {
    currentRole = role;
    pushCrumb(role);
    var map = origin.map;
    var t = overlay ? overlay.querySelector(".imm-title") : null;
    if (t) t.textContent = TV.roleTitle(role) + " · 种子 " + origin.seed;
    if (map.exitDetail) map.exitDetail();
    map.setSelected(role);
    if (map.enterDetail) map.enterDetail(role, { slotX: detailSlot.x, slotY: detailSlot.y, safeRight: detailSafeRight });
    if (map.setDetailFrameCb) map.setDetailFrameCb(updateDetailLabels);
    if (map.setDetailNeighborCb) map.setDetailNeighborCb(onDetailNeighbor);
    buildDetailLabels(map);
    buildNeighborA11y(map);
    renderRoleInto();
    if (fadeMs > 0) {
      /* reduced：300ms 淡入（无相机/漂移/闪烁/流光由 starmap _reducedNow 停） */
      if (overlay) overlay.classList.remove("cin-on");
      if (overlayContent) overlayContent.classList.add("shown");
      contentShown = true;
      raf(function () {
        raf(function () { if (overlay) overlay.classList.add("cin-on"); });
      });
      later(function () {
        if (!active || exiting) return;
        busy = false;
        var tt = titleFocusedTarget();
        if (tt && tt.focus) tt.focus();
      }, fadeMs);
      return;
    }
    if (overlayContent) overlayContent.classList.add("shown");
    contentShown = true;
    var tt = titleFocusedTarget();
    if (tt && tt.focus) tt.focus();
  }

  /* ---------- 阶段④ 角色间滑行跳转（travelMs 二次贝塞尔相机 + 临界阻尼弹簧 + 文字交叉淡入淡出） ---------- */

  /* 0ms 发真实 role 请求（token 防过期），渲染进暂存容器，240ms 换入 overlayContent（旧内容仍可见淡出） */
  function stageRoleInto(role) {
    token++;
    var stage = TV.el("div", "imm-content");
    TV.views.role.render(stage, wrapCtx(ensureOvCtx()),
      { seed: origin.seed, role: role, t: origin.t, imm: true });
    return stage;
  }

  function commitStage(stage) {
    if (!overlayContent || !stage) return;
    TV.clear(overlayContent);
    while (stage.firstChild) overlayContent.appendChild(stage.firstChild);
    showErrorInOverlay(); /* 换入前已发生的失败，换入后补上，留在可见面板 */
  }

  /* 面板自然高度：内容实际高度（scrollHeight 不受固定 height 影响，固定时仍测到内容真实高） */
  function dataPanelEl() {
    return overlay ? overlay.querySelector(".imm-data") : null;
  }
  function dataNaturalHeight() {
    var data = dataPanelEl();
    if (!data) return -1;
    if (typeof data.scrollHeight === "number" && data.scrollHeight > 0) return data.scrollHeight;
    if (data.getBoundingClientRect) { try { return Math.round(data.getBoundingClientRect().height); } catch (e) { /* 忽略 */ } }
    return -1;
  }
  /* 高度过渡：从当前固定 height 平滑到新自然高度，过渡完成后安全释放（height="" 恢复自适应）。
     测量按事件（换入 / 数据回调）触发，禁止每帧 layout。 */
  function reflowDataHeight() {
    var data = dataPanelEl();
    if (!data) return;
    var natural = dataNaturalHeight();
    if (natural <= 0) return;
    if (data.style.height === natural + "px") return; /* 已到位 */
    data.style.height = natural + "px";
    if (dataHeightTimer !== -1) clearTimeout(dataHeightTimer);
    dataHeightTimer = setTimeout(function () {
      dataHeightTimer = -1;
      if (!active || exiting) return;
      try { data.style.height = ""; } catch (e) { /* 忽略 */ }
    }, 260); /* 240ms 过渡 + 余量，之后安全释放 */
  }
  function releaseDataHeight() {
    if (dataHeightTimer !== -1) { clearTimeout(dataHeightTimer); dataHeightTimer = -1; }
    var data = dataPanelEl();
    if (data) { try { data.style.height = ""; } catch (e) { /* 忽略 */ } }
  }

  /* 旧标题/数据 0–240ms 上移 6px 淡出；固定旧测量高度防布局跳动（height 非 min-height） */
  function beginSwapOut() {
    var t = overlay ? overlay.querySelector(".imm-title") : null;
    var data = dataPanelEl();
    if (data) {
      var h = dataNaturalHeight();
      if (h > 0) { try { data.style.height = h + "px"; } catch (e) { /* 忽略 */ } }
    }
    if (t) t.classList.add("swap-out");
    if (data) data.classList.add("swap-out");
  }

  /* 换入新标题/数据（260ms 起 300ms 淡入）；幂等；换入后按事件测量真实新自然高度做 height 过渡 */
  function commitSwap() {
    if (swapDone) return;
    swapDone = true;
    var t = overlay ? overlay.querySelector(".imm-title") : null;
    var data = dataPanelEl();
    if (t) t.textContent = TV.roleTitle(currentRole) + " · 种子 " + origin.seed;
    if (stageEl) { commitStage(stageEl); stageEl = null; }
    if (t) { t.classList.remove("swap-out"); t.classList.add("swap-in"); }
    if (data) { data.classList.remove("swap-out"); data.classList.add("swap-in"); }
    if (overlayContent) overlayContent.classList.add("shown");
    contentShown = true;
    reflowDataHeight(); /* 固定旧高 → 测新自然高 → height 240ms 过渡 → 安全释放 */
  }

  function travelTo(role) {
    gen++; /* 作废未执行的定时/时间线步骤 */
    busy = true;
    swapDone = false;
    currentRole = role;
    pushCrumb(role);
    var map = origin.map;

    /* 0ms：发真实 role 请求（暂存）；旧内容 0–240ms 淡出 */
    stageEl = stageRoleInto(role);
    beginSwapOut();

    /* starmap：二次贝塞尔相机滑行 + 临界阻尼弹簧（详情相机/邻居布局在 endTravel 提交） */
    if (map.travelTo) map.travelTo(role, { slotX: detailSlot.x, slotY: detailSlot.y, safeRight: detailSafeRight });

    /* 跳转期间旧标签不可信：隐藏，完成后按新邻居重建 */
    if (detailLabels) detailLabels.classList.add("swapping");

    bindFastForward();
    tlStart("travel", params.travelMs);

    /* 260ms 换入新标题/数据（0–240 旧淡出 → 260–560 新淡入） */
    var g = gen;
    later(function () { if (g !== gen || !active || exiting) return; commitSwap(); }, 260);
  }

  function driveTravel(t) {
    var map = detailMap;
    if (!map) return;
    var p = easeTravel(clamp01(t / tl.total));
    if (map.applyTravel) map.applyTravel(p, t);
  }

  function rebuildDetailAfterTravel() {
    var map = detailMap;
    if (!map) return;
    if (map.setDetailFrameCb) map.setDetailFrameCb(updateDetailLabels);
    if (map.setDetailNeighborCb) map.setDetailNeighborCb(onDetailNeighbor);
    buildDetailLabels(map);
    buildNeighborA11y(map);
    if (detailLabels) detailLabels.classList.remove("swapping");
  }

  function finishTravel() {
    unbindFastForward();
    var map = detailMap;
    if (map && map.endTravel) map.endTravel();
    commitSwap();
    rebuildDetailAfterTravel();
    busy = false;
    var tt = titleFocusedTarget();
    if (tt && tt.focus) tt.focus();
  }

  /* 跳转中点击/按键 → 立即到终态（150ms 补间淡入）；不复活过期数据、不留 busy/inert/计时器 */
  function fastForwardTravel() {
    if (!tl.running || tl.mode !== "travel") return;
    gen++; /* 作废未执行的换入定时（later 260） */
    tlAbort();
    unbindFastForward();
    var map = detailMap;
    if (map && map.endTravel) map.endTravel();
    commitSwap();
    rebuildDetailAfterTravel();
    later(function () {
      if (!active || exiting) return;
      busy = false;
      var tt = titleFocusedTarget();
      if (tt && tt.focus) tt.focus();
    }, CINEMA.ffMs);
  }

  /* Esc 优先安全退出：滑行中断即整体退出详情（清理残留，不复活过期数据） */
  function cancelTravel() {
    if (!tl.running || tl.mode !== "travel") return;
    gen++;
    tlAbort();
    unbindFastForward();
    var map = detailMap;
    if (map) { if (map.endTravel) map.endTravel(); }
    exitDetail3D();
  }

  function renderRoleInto() {
    if (!overlayContent || !origin) return;
    token++;
    var t = token;
    pendingError = null; /* 新目标开始：旧失败信息作废（不随换角色残留） */
    TV.clear(overlayContent);
    TV.views.role.render(overlayContent, wrapCtx(ensureOvCtx()),
      { seed: origin.seed, role: currentRole, t: origin.t, imm: true });
    overlayContent.classList.remove("shown");
    contentShown = false;
    /* 内容浮现延迟到揭开（1180）；off/reduced/legacy 立即显示 */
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
      { seed: origin.seed, role: currentRole, card: sourceId });
    overlayContent.classList.add("shown");
    contentShown = true;
  }

  function backToRole() {
    if (active) {
      renderRoleInto();
      if (overlayContent) overlayContent.classList.add("shown");
      contentShown = true;
    }
  }

  function onRoleLoaded(data) {
    /* 保留公开接口：旧 overlay hero 已随旧时间线删除，详情数据由 TV.views.role.render
       经 ctx 直接渲染（骨架/过期作废路径不变）；此钩子不再需要更新独立 hero。
       阶段④：role 数据（晚）到达 → 按事件重测面板高度做 height 过渡。 */
    if (!active || exiting) return;
    reflowDataHeight();
  }

  function onSnapshotLoaded(data) {
    /* 阶段④：snapshot 数据（晚）到达（快照列/已知卡可能变高）→ 按事件重测高度过渡 */
    if (!active || exiting) return;
    reflowDataHeight();
  }

  /* 阶段④：当前目标加载失败信息，最终留在可见面板且仍可退出（返回按钮在左列独立存在）。
     wrapCtx 已保证 token 未过期才回调（过期请求隔离），active/exiting 双保险防退出后复活。
     失败发生在换入前（stageEl 未 commit）先暂存，commit 后补显示；换入后立即显示。 */
  function showErrorInOverlay() {
    if (!overlayContent || !pendingError) return;
    var existing = overlayContent.querySelector(".error-line");
    if (existing) { try { existing.textContent = "加载失败：" + pendingError; } catch (e) { /* 忽略 */ } }
    else {
      var box = TV.el("div", "error-line", "加载失败：" + pendingError);
      overlayContent.insertBefore(box, overlayContent.firstChild);
    }
  }
  function onRoleError(message) {
    if (!active || exiting || !overlayContent) return;
    pendingError = message;
    if (!stageEl) showErrorInOverlay(); /* 跳转换入中暂存，commitStage 后补显示 */
  }

  /* ========================================================================
     阶段③ 进入转场（3D 主路径；规格第七节时间轴） */

  /* 全黑换场（940–1020）：搬 canvas、resize、切详情位姿、排邻居、预建 DOM（一次性）。
     内容浮现不在此触发：full 时间线由 1180 的 revealContent 驱动；short/off 路径自行触发。 */
  function doSwap() {
    if (cinemaSwapped || !detailMap) return;
    cinemaSwapped = true;
    var map = detailMap;
    var role = cinemaRole;
    /* overlay 与画布搬入可能已由 short 路径（enterShort3D）提前完成：幂等，不重复构建 */
    if (!overlay) buildDetailOverlay3D(role);
    if (detailStage && map.canvas.parentNode !== detailStage) mountDetailCanvas(map);
    measureDetailSlot();
    if (map.endCinematic) map.endCinematic(); /* 只清转场状态；详情相机由 enterDetail 接管 */
    if (map.enterDetail) map.enterDetail(role, { slotX: detailSlot.x, slotY: detailSlot.y, safeRight: detailSafeRight });
    if (map.setDetailFrameCb) map.setDetailFrameCb(updateDetailLabels);
    if (map.setDetailNeighborCb) map.setDetailNeighborCb(onDetailNeighbor);
    buildDetailLabels(map);
    buildNeighborA11y(map);
    renderRoleInto();
    /* 电影/short 路径：标签初始透明（pending），由 revealContent 加 shown 后交错淡入 */
    if (detailLabels) detailLabels.classList.add("pending");
  }

  /* 1180 起内容浮现：左列 60ms 错开（opacity+位移，不给文字 blur）、邻居按距离 40ms 错开、
     连线 1240–1500 渐显、标签 1300–1500 淡入（交互在 enterMs 结束时解锁，内容仍在淡入不影响） */
  function revealContent() {
    if (contentShown) return;
    contentShown = true;
    if (overlayContent) {
      staggerChildren(overlayContent);
      overlayContent.classList.add("shown");
    }
    var left = overlay ? overlay.querySelector(".imm-left") : null;
    if (left) {
      var kids = left.children;
      for (var i = 0; i < kids.length; i++) {
        kids[i].style.transitionDelay = reduced ? "0ms" : (Math.min(i, 8) * CINEMA.staggerMs) + "ms";
      }
      left.classList.add("reveal");
      raf(function () {
        raf(function () { if (left.parentNode) left.classList.add("shown"); });
      });
    }
    /* 邻居标签/连线：按到被点星的屏幕距离每颗错开 40ms（连线早于标签 60ms） */
    if (detailLabels) {
      var st = null;
      try { st = detailLabelPool.length ? latestFrameState() : null; } catch (e) { st = null; }
      var order = [];
      for (var j = 0; j < detailLabelPool.length; j++) order.push(j);
      if (st && st.star) {
        order.sort(function (a, b) {
          var na = st.neighbors[a], nbb = st.neighbors[b];
          var da = na ? Math.abs(na.x - st.star.x) + Math.abs(na.y - st.star.y) : 1e9;
          var db = nbb ? Math.abs(nbb.x - st.star.x) + Math.abs(nbb.y - st.star.y) : 1e9;
          return da - db;
        });
      }
      for (var k = 0; k < order.length; k++) {
        var item = detailLabelPool[order[k]];
        var rank = k;
        if (item.nameEl) item.nameEl.style.transitionDelay = (120 + rank * CINEMA.neighborStaggerMs) + "ms";
        if (item.lineEl) item.lineEl.style.transitionDelay = (60 + rank * CINEMA.neighborStaggerMs) + "ms";
      }
      detailLabels.classList.add("shown");
    }
    if (detailDelaysTimer !== -1) { clearTimeout(detailDelaysTimer); detailDelaysTimer = -1; }
    var g = gen;
    detailDelaysTimer = setTimeout(function () {
      if (g !== gen) return;
      detailDelaysTimer = -1;
      clearRevealDelays();
    }, 2600);
  }

  function latestFrameState() {
    /* 最近一帧详情导出状态（map._detailFrameCb 驱动 updateDetailLabels 时缓存） */
    return updateDetailLabels._last || null;
  }

  /* ---------- 完整进入时间线 ---------- */
  function enterCinema3D(map, role) {
    origin.detail3d = true;
    detailMap = map;
    cinemaRole = role;
    cinemaSwapped = false;
    contentShown = false;
    document.body.classList.add("imm-lock");
    setInert(true);
    /* 防御：进入建幕前同样先释放旧幕布（异常中断残留时保证状态正确，与 beginExitFull 对称） */
    removeCurtain();
    cinemaCurtain = makeCurtain();
    cinemaCurtain.resize();
    document.body.appendChild(cinemaCurtain.el);
    window.addEventListener("resize", onCinemaResize);
    bindFastForward();
    map.prepareCinematic(role); /* 保存总览位姿；镜头弧线飞近由 applyCinematic 驱动 */
    tlStart("enter", params.enterMs);
  }

  function driveEnter(t) {
    var map = detailMap;
    if (!map) return;
    /* s = 规格时间轴（ms，按 enterMs 比例缩放：时间点随 enterMs 等比） */
    var s = t * (CINEMA.enterMs / tl.total);
    if (!cinemaSwapped) {
      /* 0–120 按压 + 0–520 弧线飞近/连续景深（lookAt 被点星、focusRange 400→10、光丝 0–300 淡出） */
      var pressF = clamp01(s / CINEMA.pressMs);
      var flyP = easeFly(clamp01(s / CINEMA.flyEndMs));
      if (map.applyCinematic) map.applyCinematic(flyP, 0, pressF, s); /* s 为规格原始 ms，供光丝独立淡出 */

      /* 幕布中心 = 被点星当前屏幕坐标 */
      var sp = starScreenPoint(map, cinemaRole);
      var rect = map.canvasRect ? map.canvasRect() : null;
      var cx = sp.x, cy = sp.y;
      var Rmax = cinemaCurtain ? cinemaCurtain.farthest(cx, cy) : 1;

      /* 360–480 被点星坍缩（easeInCubic；亮度 ×2.2 在 shader 内） */
      if (map.setCollapse) {
        var col = s < CINEMA.collapseStartMs ? 0
          : s < CINEMA.collapseEndMs ? easeInCubic((s - CINEMA.collapseStartMs) / (CINEMA.collapseEndMs - CINEMA.collapseStartMs))
          : 1;
        map.setCollapse(col);
      }

      /* 380–940 黑洞幕布扩张 + 引力透镜（离屏 + 全屏 Shader，仅银河画布） */
      if (s < CINEMA.holeStartMs) {
        if (cinemaCurtain) cinemaCurtain.clear();
        if (map.lensEnd) map.lensEnd();
      } else {
        var holeP = clamp01((s - CINEMA.holeStartMs) / (CINEMA.holeEndMs - CINEMA.holeStartMs));
        holeP = easeHole(holeP);
        var r = holeP * Rmax;
        if (cinemaCurtain) cinemaCurtain.drawHole(cx, cy, r, ringEnvelope(holeP) * params.ring);
        debugHole.s = Math.round(s); debugHole.r = Math.round(r); debugHole.ring = ringEnvelope(holeP) * params.ring;
        if (s < CINEMA.holeEndMs && r > 0) {
          if (map.lensBegin) {
            map.lensBegin();
            map.lensUpdate(cx - (rect ? rect.left : 0), cy - (rect ? rect.top : 0), r, Rmax);
          }
        } else if (map.lensEnd) {
          map.lensEnd(); /* 圆接近全屏透镜归零；940 后释放 */
        }
      }

      /* 940 全黑：黑场下换场（一次性） */
      if (s >= CINEMA.holeEndMs && !cinemaSwapped) doSwap();
    }
    debugHole.s = Math.round(s);
    debugHole.swapped = cinemaSwapped;

    /* 1020–1400 从详情槽位径向揭开（不是收缩黑洞；羽化 120px，无光环） */
    if (s >= CINEMA.revealStartMs && cinemaCurtain) {
      var rp = easeFly(clamp01((s - CINEMA.revealStartMs) / CINEMA.revealMs));
      var rr = cinemaCurtain.farthest(detailSlot.x, detailSlot.y);
      cinemaCurtain.drawReveal(detailSlot.x, detailSlot.y, rp * rr);
    }

    /* 1180 起内容浮现（CSS 交错；文字不 blur） */
    if (s >= CINEMA.contentStartMs && !contentShown) revealContent();
  }

  function finishEnter() {
    /* 时间线完成：幕布移除、透镜释放、解锁交互；内容淡入仍在继续不影响。
       resize 监听保留（详情会话内 resize 仍需重测槽位），退出时移除。 */
    unbindFastForward();
    if (detailMap && detailMap.lensEnd) detailMap.lensEnd();
    removeCurtain();
    busy = false;
    var t = titleFocusedTarget();
    if (t && t.focus) t.focus();
  }

  /* ---------- 简短模式（450ms，无黑洞：镜头飞近 + 淡入淡出） ---------- */
  function enterShort3D(map, role) {
    origin.detail3d = true;
    detailMap = map;
    cinemaRole = role;
    cinemaSwapped = false;
    contentShown = false;
    document.body.classList.add("imm-lock");
    setInert(true);
    buildDetailOverlay3D(role);
    overlay.classList.add("imm-short"); /* 淡入 450ms（CSS） */
    window.addEventListener("resize", onCinemaResize);
    mountDetailCanvas(map);
    measureDetailSlot();
    bindFastForward();
    map.prepareCinematic(role);
    raf(function () {
      raf(function () { if (overlay) overlay.classList.add("cin-on"); });
    });
    tlStart("short", CINEMA.shortMs);
  }

  function driveShort(t) {
    var map = detailMap;
    if (!map) return;
    var flyP = easeFly(clamp01(t / Math.max(1, tl.total)));
    if (map.applyCinematic) map.applyCinematic(flyP, 0, clamp01(t / CINEMA.pressMs), t); /* t 为短模式原始 ms */
  }

  function finishShort() {
    unbindFastForward();
    var map = detailMap;
    if (!map) { removeOverlay(); finishExit(0); return; }
    if (!cinemaSwapped) doSwap();
    if (map.lensEnd) map.lensEnd();
    revealContent(); /* 内容浮现（交错；文字不 blur） */
    busy = false;
    var t = titleFocusedTarget();
    if (t && t.focus) t.focus();
  }

  /* ---------- 静态详情（off 模式 / reduced 直接进入） ---------- */
  function enterDetail3D(map, role, fade) {
    origin.detail3d = true;
    detailMap = map;
    cinemaRole = role;
    cinemaSwapped = true; /* 无幕布：不存在换场步骤 */
    contentShown = false;
    document.body.classList.add("imm-lock");
    setInert(true);
    buildDetailOverlay3D(role);
    window.addEventListener("resize", onCinemaResize);
    if (exitBtn && exitBtn.focus) exitBtn.focus();
    mountDetailCanvas(map);
    measureDetailSlot();
    if (map.endCinematic) map.endCinematic();
    if (map.enterDetail) map.enterDetail(role, { slotX: detailSlot.x, slotY: detailSlot.y, safeRight: detailSafeRight });
    if (map.setDetailFrameCb) map.setDetailFrameCb(updateDetailLabels);
    if (map.setDetailNeighborCb) map.setDetailNeighborCb(onDetailNeighbor);
    buildDetailLabels(map);
    buildNeighborA11y(map);
    renderRoleInto();
    if (overlayContent) overlayContent.classList.add("shown");
    contentShown = true;
    if (fade) {
      /* reduced：300ms 淡入，无相机运动/无黑洞/无透镜/无微动（微动由 map _reducedNow 停） */
      overlay.classList.add("cin-reduced");
      raf(function () {
        raf(function () { if (overlay) overlay.classList.add("cin-on"); });
      });
      later(function () {
        if (!active || exiting) return;
        busy = false;
        var t = titleFocusedTarget();
        if (t && t.focus) t.focus();
      }, CINEMA.reducedMs);
    } else {
      busy = false;
      var t = titleFocusedTarget();
      if (t && t.focus) t.focus();
    }
  }

  /* ---------- legacy SVG 回退（300ms 淡入淡出） ---------- */
  function enterLegacy(map, role) {
    origin.detail3d = false;
    buildLegacyOverlay(role);
    document.body.classList.add("imm-lock");
    setInert(true);
    if (exitBtn && exitBtn.focus) exitBtn.focus();
    renderRoleInto();
    overlay.classList.add("cin-reduced");
    raf(function () {
      raf(function () { if (overlay) overlay.classList.add("cin-on"); });
    });
    later(function () {
      if (!active || exiting) return;
      busy = false;
      var t = titleFocusedTarget();
      if (t && t.focus) t.focus();
    }, CINEMA.reducedMs);
  }

  /* ---------- 进入中快进（点击/空格 → 150ms 补间到详情终态） ---------- */
  function onEnterPointerDown(ev) {
    if (!active || exiting) return;
    /* 调试验收面板控件不触发进入快进（否则点推进/暂停按钮会被误判为点击页面快进到终态） */
    if (debugPanel && ev && ev.target && debugPanel.contains && debugPanel.contains(ev.target)) return;
    if (tl.running && tl.mode === "travel") fastForwardTravel();
    else if (tl.running && tl.mode === "enter") fastForwardEnter();
    else if (tl.running && tl.mode === "short") fastForwardEnter();
  }

  function bindFastForward() {
    if (ffBound) return;
    ffBound = true;
    document.addEventListener("pointerdown", onEnterPointerDown, true);
  }
  function unbindFastForward() {
    if (!ffBound) return;
    ffBound = false;
    document.removeEventListener("pointerdown", onEnterPointerDown, true);
  }

  function fastForwardEnter() {
    if (!tl.running || (tl.mode !== "enter" && tl.mode !== "short")) return;
    gen++; /* 未执行的定时步骤作废 */
    tlAbort();
    unbindFastForward();
    var map = detailMap;
    if (map && map.lensEnd) map.lensEnd();
    if (!cinemaSwapped) doSwap();
    /* 150ms 补间：幕布淡出；内容立即进入终态淡入 */
    if (cinemaCurtain) curtainFadeOut(CINEMA.ffMs);
    revealContent();
    later(function () {
      if (!active || exiting) return;
      removeCurtain();
      window.removeEventListener("resize", onCinemaResize);
      busy = false;
      var t = titleFocusedTarget();
      if (t && t.focus) t.focus();
    }, CINEMA.ffMs);
  }

  /* ---------- Esc 优先安全取消：立即清理，不闪黑、不锁页（规格第七/十节口径） ---------- */
  function cancelEnter() {
    if (!tl.running || (tl.mode !== "enter" && tl.mode !== "short")) return;
    gen++;
    tlAbort();
    unbindFastForward();
    var map = detailMap;
    if (map && map.lensEnd) map.lensEnd();
    if (cinemaSwapped && overlay) {
      /* 已换场：走静态详情退出清理（搬回 canvas + exitDetail + 移除 overlay） */
      exitDetail3D();
    } else {
      removeCurtain();
      window.removeEventListener("resize", onCinemaResize);
      if (map) {
        /* 先归零坍缩（setCollapse 内部会 ensureLoop），再 finishCinematic 还原相机并 cancelLoop，
           保证 Esc 取消后不残留渲染循环 rAF */
        if (map.setCollapse) map.setCollapse(0);
        if (map.finishCinematic) map.finishCinematic(); /* 相机/景深/光丝精确还原 */
      }
      /* 未换场：无 overlay 可移除，但锁页与 inert 必须还原（Esc 不残留） */
      setInert(false);
      if (document.body) document.body.classList.remove("imm-lock");
      detailMap = null;
      detailStage = null;
      detailLabels = null;
      detailLabelPool = [];
      finishExit(0);
    }
  }

  /* ---------- 退出（本轮沿用阶段②静态返回；真正反向还原属阶段⑤） ---------- */
  function exit(fromNav) {
    if (exiting) return;
    if (!active) return;
    exiting = true;
    gen++; /* 未执行的定时步骤全部作废 */
    /* Esc 绑定保留到退出结束：退出时间线中 Esc → abortExit 立即清理（规格验收 8） */
    unbindFastForward();
    tlAbort();
    if (origin && origin.detail3d && !legacyFallback) {
      if (reduced) {
        exitStaticFade();   /* reduced：300ms 淡出，无镜头/黑洞 */
      } else if (params.cinema === "off") {
        exitStatic();       /* off：直接切换（静态返回总览） */
      } else if (params.cinema === "short") {
        beginExitShort();   /* short：轻量淡出 + 镜头拉回（无黑洞） */
      } else {
        beginExitFull();    /* full：真正反向时间线 */
      }
    } else if (overlay) {
      /* legacy 回退 / reduced legacy：300ms 淡出 */
      overlay.classList.add("cin-fade-out");
      later(function () {
        removeOverlay();
        finishExit(0);
      }, CINEMA.reducedMs);
    } else {
      removeOverlay();
      finishExit(0);
    }
    if (!fromNav && histPushed && window.history && history.back) {
      later(function () { histPushed = false; try { history.back(); } catch (e) { /* 忽略 */ } }, 10);
    }
  }

  /* ---------- 阶段⑤ 退出反向时间线（真正反向；short 轻量淡出；off/reduced 静态） ---------- */
  function exitStatic() {
    /* off / 取消 / 清理：直接切换回总览（无反向转场）；相机精确回原总览位姿 */
    window.removeEventListener("resize", onCinemaResize);
    var map = detailMap;
    if (map && map.lensEnd) map.lensEnd();
    var overCam = origin && origin.overviewCam ? origin.overviewCam : null;
    if (map && map.exitDetail) map.exitDetail(overCam);
    if (map && map.setDetailFrameCb) map.setDetailFrameCb(null);
    if (map && map.setDetailNeighborCb) map.setDetailNeighborCb(null);
    unmountDetailCanvas();
    detailMap = null;
    detailStage = null;
    detailLabels = null;
    detailNbA11y = null;
    detailLabelPool = [];
    removeCurtain();
    removeOverlay();
    finishExit(0);
  }

  function exitStaticFade() {
    /* reduced：300ms 淡出（无相机运动/黑洞），canvas 先回面板，左列淡出后清理 */
    var map = detailMap;
    if (map && map.lensEnd) map.lensEnd();
    if (map && map.setDetailFrameCb) map.setDetailFrameCb(null);
    if (map && map.setDetailNeighborCb) map.setDetailNeighborCb(null);
    var overCam = origin && origin.overviewCam ? origin.overviewCam : null;
    if (map && map.exitDetail) map.exitDetail(overCam); /* reduced 无镜头，直接落位总览 */
    unmountDetailCanvas(); /* canvas 先搬回面板（露出总览），左列单独淡出 */
    if (overlay) overlay.classList.add("cin-fade-out");
    later(function () {
      detailMap = null;
      detailStage = null;
      detailLabels = null;
      detailNbA11y = null;
      detailLabelPool = [];
      removeCurtain();
      removeOverlay();
      finishExit(0);
    }, CINEMA.reducedMs);
  }

  function beginExitFull() {
    exitMode = "full";
    exitSwapped = false;
    exitPanelFaded = false;
    var map = detailMap;
    /* 建立退出反向上下文（starmap）：飞近终点 + 原点击星 + 总览终点 */
    if (map && map.beginExitReturn) {
      var overCam = origin && origin.overviewCam ? origin.overviewCam : null;
      map.beginExitReturn(origin.role, overCam);
    }
    /* 建立幕布（覆盖全屏，从详情场景上方径向收拢）。
       先释放旧幕布：进入时间线被 Back 中断时（exit→tlAbort→beginExitFull），
       enterCinema3D 已挂的进入幕布仍在 body——直接覆盖引用会使其永久残留（真实回归：
       迟于 1.45s 仍有 1 个 display:block 的 .imm-curtain）*/
    removeCurtain();
    cinemaCurtain = makeCurtain();
    cinemaCurtain.resize();
    document.body.appendChild(cinemaCurtain.el);
    cinemaCurtain.clear();
    tlStart("exit", params.exitMs);
  }

  function beginExitShort() {
    exitMode = "short";
    var map = detailMap;
    if (map && map.beginExitReturn) {
      var overCam = origin && origin.overviewCam ? origin.overviewCam : null;
      map.beginExitReturn(origin.role, overCam);
    }
    /* short 无黑洞：立即换场（回飞近终点 + 清详情 + 保留景深），canvas 搬回面板，左列淡出；
       镜头拉回由 driveExit(short) 驱动（飞近终点→总览） */
    if (map && map.exitDetailForReturn) map.exitDetailForReturn();
    if (map && map.setDetailFrameCb) map.setDetailFrameCb(null);
    if (map && map.setDetailNeighborCb) map.setDetailNeighborCb(null);
    unmountDetailCanvas();
    if (overlay) overlay.classList.add("cin-fade-out"); /* short：左列淡出 */
    tlStart("exit", CINEMA.shortMs);
  }

  function driveExit(t) {
    var map = detailMap;
    if (!map) return;
    if (exitMode === "short") {
      /* short：无黑洞/无收拢，仅镜头拉回（flyEnd→总览）+ 左列淡出（beginExitShort 已加 class） */
      var sp = easeFly(clamp01(t / Math.max(1, tl.total)));
      if (map.driveExitReturn) map.driveExitReturn(sp);
      return;
    }
    var s = t * (CINEMA.exitMs / tl.total);

    /* A: 0–260 面板/标签/连线/邻居/页头淡出（CSS 一次性，不给 blur） */
    if (!exitPanelFaded) {
      exitPanelFaded = true;
      if (overlay) overlay.classList.add("imm-exiting");
    }

    /* B: 160–420 径向收拢（easeInCubic，reveal 反向；圆心=详情槽位，圆外黑收拢至全黑） */
    if (s >= CINEMA.exitCollapseStartMs && cinemaCurtain) {
      var colP = easeInCubic(clamp01((s - CINEMA.exitCollapseStartMs) / (CINEMA.exitCollapseEndMs - CINEMA.exitCollapseStartMs)));
      var Rmax = cinemaCurtain.farthest(detailSlot.x, detailSlot.y);
      cinemaCurtain.drawReveal(detailSlot.x, detailSlot.y, Rmax * (1 - colP));
    }

    /* C: 420 全黑换场（一次性）：搬 canvas 回面板 + 相机回飞近终点 + 邻居回原位 */
    if (s >= CINEMA.exitHoldStartMs && !exitSwapped) {
      doExitSwap();
    }

    /* E: 760–1100 镜头拉回（flyEnd→总览 + 景深复位 + 光丝渐显）。
       先于 D 段执行：本帧相机先落位，D 段黑洞圆心才能实时投影跟随，避免 760–860 光环与原星分离 */
    if (s >= CINEMA.exitCameraStartMs) {
      var camP = easeFly(clamp01((s - CINEMA.exitCameraStartMs) / (CINEMA.exitCameraEndMs - CINEMA.exitCameraStartMs)));
      if (map.driveExitReturn) map.driveExitReturn(camP);
    }

    /* D: 480–860 黑洞反向收缩（从全屏缩到被点星屏幕位置）+ 透镜 + 反坍缩（820 起）。
       圆心每帧实时投影（本帧相机已更新），不再固定 420 换场坐标；screenPointNow 失败回退 exitStarScreen */
    if (s >= CINEMA.exitHoleStartMs && cinemaCurtain && exitSwapped) {
      var holeP = easeHole(clamp01((s - CINEMA.exitHoleStartMs) / (CINEMA.exitHoleEndMs - CINEMA.exitHoleStartMs)));
      var sp2 = (map.screenPointNow && origin) ? map.screenPointNow(origin.role) : null;
      if (!sp2) sp2 = exitStarScreen;
      var Rmax2 = cinemaCurtain.farthest(sp2.x, sp2.y);
      var r = Rmax2 * (1 - holeP);
      cinemaCurtain.drawHole(sp2.x, sp2.y, r, ringEnvelope(1 - holeP) * params.ring);
      debugExit.s = Math.round(s); debugExit.cx = Math.round(sp2.x); debugExit.cy = Math.round(sp2.y);
      debugExit.r = Math.round(r); debugExit.ring = ringEnvelope(1 - holeP) * params.ring;
      if (r > 0 && map.lensBegin) {
        var rect = map.canvasRect ? map.canvasRect() : null;
        map.lensBegin();
        map.lensUpdate(sp2.x - (rect ? rect.left : 0), sp2.y - (rect ? rect.top : 0), r, Rmax2);
      } else if (map.lensEnd) {
        map.lensEnd();
      }
      /* 820 起反坍缩（scale 0→1、亮度回落，坍缩反向） */
      if (s >= CINEMA.exitStarReturnMs) {
        var col = 1 - easeOutCubic(clamp01((s - CINEMA.exitStarReturnMs) / (CINEMA.exitHoleEndMs - CINEMA.exitStarReturnMs)));
        if (map.setExitCollapse) map.setExitCollapse(col);
      }
    }
    debugExit.s = Math.round(s);
    debugExit.swapped = exitSwapped;
  }

  function doExitSwap() {
    if (exitSwapped || !detailMap) return;
    exitSwapped = true;
    var map = detailMap;
    if (map.setDetailFrameCb) map.setDetailFrameCb(null);
    if (map.setDetailNeighborCb) map.setDetailNeighborCb(null);
    /* 搬回总览原位 + 相机回飞近终点 + 邻居回原位 + 保留景深焦点（供镜头拉回逐步复位） */
    if (map.exitDetailForReturn) map.exitDetailForReturn();
    /* 被点星置于坍缩态（scale 0、亮度×2.2），供 820 起反坍缩（scale 0→1、亮度回落）：
       换场全黑 + 480–820 黑洞收缩期间被点星不可见，820 起 setExitCollapse 从 1 递减到 0 */
    if (map.setExitCollapse) map.setExitCollapse(1);
    unmountDetailCanvas();
    /* 同步 resize 到面板尺寸（避免投影用全屏 viewport），再实时取被点星投影作黑洞收缩圆心 */
    var rect = map.canvas.getBoundingClientRect();
    if (map._resize) map._resize(Math.max(2, rect.width), Math.max(2, rect.height));
    var sp = map.screenPointNow ? map.screenPointNow(origin.role) : null;
    exitStarScreen = sp || { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }

  function abortExit() {
    /* 退出时间线中断/取消（Esc、连点、隐藏、运行时 reduced）：立即清理回总览，
       不复活请求、无幕布/inert/body 锁/RT 残留 */
    gen++;
    tlAbort();
    var map = detailMap;
    if (map) {
      if (map.lensEnd) map.lensEnd();
      if (map._detailMode && map.exitDetail) {
        try { map.exitDetail(origin && origin.overviewCam); } catch (e) { /* 忽略 */ }
      } else if (map.driveExitReturn) {
        /* 已换场（_detailMode=false 且 _exit 存在）：立即把镜头拉回总览终态（p=1） */
        try { map.driveExitReturn(1); } catch (e) { /* 忽略 */ }
      }
      if (map.setDetailFrameCb) map.setDetailFrameCb(null);
      if (map.setDetailNeighborCb) map.setDetailNeighborCb(null);
    }
    unmountDetailCanvas();
    removeCurtain();
    removeOverlay();
    finishExit(0);
  }

  function exitDetail3D() {
    /* 保留：进入中 Esc 取消已换场后的静态退出清理（回总览） */
    exitStatic();
  }

  /* ---------- 键盘：Esc 取消/退出（优先安全取消）；空格快进；Tab 约束 ---------- */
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
  function isTabFocusable(el) {
    if (!el || !el.tagName) return false;
    /* hidden / inert 祖先不可聚焦（display:none / inert 语义） */
    var p;
    for (p = el; p; p = p.parentNode) {
      if (p.getAttribute && p.getAttribute("hidden") !== null) return false;
      if (p.hasAttribute && p.hasAttribute("inert")) return false;
    }
    /* disabled 控件不可聚焦 */
    if (el.disabled === true || (el.getAttribute && el.getAttribute("disabled") !== null)) return false;
    var ti = el.getAttribute ? el.getAttribute("tabindex") : null;
    if (ti !== null && ti !== undefined && Number(ti) < 0) return false; /* 负 tabindex 不可 Tab 到达 */
    var tag = el.tagName;
    if (tag === "A") return !!(el.getAttribute && el.getAttribute("href") !== null); /* 仅 a[href] 可聚焦 */
    if (tag === "BUTTON" || tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || tag === "SUMMARY") return true;
    return ti !== null && ti !== undefined && Number(ti) >= 0;
  }
  function focusables() {
    /* 详情 overlay 内 Tab 可聚焦控件：含 button/input/select/textarea/summary/a[href]/[tabindex>=0]；
       排除 hidden 祖先 / inert / disabled / 负 tabindex（规格第十三节键盘可达性） */
    var out = [];
    var tags = ["button", "input", "select", "textarea", "summary", "a"];
    var seen = [];
    var i, j, els;
    for (i = 0; i < tags.length; i++) {
      els = overlay.querySelectorAll(tags[i]);
      for (j = 0; j < els.length; j++) {
        if (seen.indexOf(els[j]) < 0) { seen.push(els[j]); out.push(els[j]); }
      }
    }
    els = overlay.querySelectorAll("[tabindex]");
    for (j = 0; j < els.length; j++) {
      if (seen.indexOf(els[j]) < 0) { seen.push(els[j]); out.push(els[j]); }
    }
    return out.filter(isTabFocusable);
  }
  function keyHandler(ev) {
    if (!active) return;
    if (ev.key === "Escape") {
      ev.preventDefault();
      /* Esc 优先安全取消：进入/跳转/退出时间线中 → 取消并清理；详情终态 → 退出（full 反向/short 淡出/off 直切） */
      if (tl.running && tl.mode === "exit") abortExit();
      else if (tl.running && tl.mode === "travel") cancelTravel();
      else if (tl.running && (tl.mode === "enter" || tl.mode === "short")) cancelEnter();
      else exit(false);
    } else if (ev.key === " ") {
      /* 空格：进入/跳转过程中快进到终态（150ms 补间）；退出中空格不触发（exiting 守卫） */
      if (tl.running && tl.mode === "travel") { ev.preventDefault(); fastForwardTravel(); }
      else if (tl.running && (tl.mode === "enter" || tl.mode === "short")) {
        ev.preventDefault();
        fastForwardEnter();
      }
    } else if (ev.key === "Tab" && overlay) {
      ev.preventDefault();
      var list = focusables();
      if (!list.length) { if (exitBtn && exitBtn.focus) exitBtn.focus(); return; }
      /* 用 document.activeElement（真实 DOM 语义），而非仅 stub 有的 _lastFocus：
         否则真实浏览器里始终从返回按钮重新开始，无法遍历到邻居键盘列表 */
      var cur = document.activeElement ? list.indexOf(document.activeElement) : -1;
      var next;
      if (ev.shiftKey) {
        next = cur <= 0 ? list[list.length - 1] : list[cur - 1];
      } else {
        next = cur < 0 || cur >= list.length - 1 ? list[0] : list[cur + 1];
      }
      if (next && next.focus) next.focus();
    } else if (tl.running && tl.mode === "travel") {
      /* 跳转中其余按键（除 Esc/Tab）→ 立即到终态 */
      ev.preventDefault();
      fastForwardTravel();
    }
  }

  /* ---------- 背景 inert ---------- */
  function setInert(flag) {
    if (!document.body) return;
    var kids = document.body.children;
    for (var i = 0; i < kids.length; i++) {
      var c = kids[i];
      if (flag && c !== overlay && !(c.classList && (c.classList.contains("tv-imm-debug") || c.classList.contains("tv-qa-panel")))) {
        /* 调试验收面板与 QA 面板保持在 dialog 外可点击（两者都仅显式 debug/QA URL 下存在；
           QA 面板需在转场中可操作（reduced 运行时切换核验），正式页面无此节点、零旁路） */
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

  /* ---------- 进入（3D 主路径分派） ---------- */
  function mapHasRole(map, role) {
    /* 统一核验：3D map 用 _nodeIndex（索引表，render 时建立）；legacy SVG 也用 _nodeIndex；
       _nodes 是代理/DOM（3D 为 _makeNodeProxy，语义不同），此处不依赖。 */
    if (!map || !role) return false;
    if (map._nodeIndex) return map._nodeIndex[role] !== undefined;
    if (map._nodes) return !!map._nodes[role];
    var net = map.network || {};
    return !!(net.nodes && net.nodes.length &&
      net.nodes.some(function (n) { return n.role === role; }));
  }
  function enter(map, role) {
    if (busy || active || exiting) return; /* 连续点击只导航一次 */
    if (!mapHasRole(map, role)) return;
    busy = true;
    active = true;
    gen++;
    debugOverviewMap = map; /* 调试验收面板「进入」按钮复用真实总览 map */
    var net = map.network || {};
    /* 阶段⑤：进入前（移动 canvas 前）独立保存完整总览相机/导航/筛选/页面滚动/焦点快照。
       不能依赖会被 endCinematic 清掉的 _cin.savedCam；detail.savedCam 只是飞近终点。
       退出任意当前角色（travel 后）仍精确回「原点击星 + 原总览视角」。 */
    var camSnap = map._cam ? {
      az: map._cam.az, el: map._cam.el, dist: map._cam.dist,
      tx: map._cam.tx, ty: map._cam.ty, tz: map._cam.tz,
      dollyTarget: map._cam.dollyTarget,
    } : null;
    origin = {
      map: map, role: role, nodeEl: map._nodes[role],
      seed: net.seed, beta: net.beta, t: net.t, zoom: map.zoom,
      overviewCam: camSnap,                                  /* 完整总览相机（退出镜头拉回终点） */
      filterRoles: map.filterRoles || null,                  /* 筛选（退出精确还原，防御性保存） */
      matchCount: map.matchCount !== undefined ? map.matchCount : null,
      scrollX: (typeof window.scrollX === "number" ? window.scrollX : (window.pageXOffset || 0)),
      scrollY: (typeof window.scrollY === "number" ? window.scrollY : (window.pageYOffset || 0)),
      focusEl: (typeof document !== "undefined" && document.activeElement) ? document.activeElement : null,
    };
    currentRole = role; /* origin.role 保留进入前快照；当前角色单独更新（阶段⑤精确返回基础） */
    crumbs = [role];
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

    /* 3D 主路径：按 cinema 模式分派（full / short / off；reduced 300ms 淡入淡出） */
    if (typeof map.enterDetail === "function" && !legacyFallback) {
      if (reduced || params.cinema === "off") {
        enterDetail3D(map, role, reduced);
        return;
      }
      if (params.cinema === "short") {
        enterShort3D(map, role);
        return;
      }
      enterCinema3D(map, role);
      return;
    }

    /* legacy SVG 回退：300ms 淡入淡出 */
    enterLegacy(map, role);
  }

  /* ---------- 清理与还原 ---------- */
  function removeOverlay() {
    window.removeEventListener("resize", onCinemaResize);
    if (overlay) {
      releaseDataHeight(); /* 退出/取消：先释放固定 height + 清过渡定时器（overlay 仍在 DOM） */
      try { overlay.remove(); } catch (e) { /* 忽略 */ }
      overlay = null; overlayContent = null; exitBtn = null; starLot = null;
    }
    detailStage = null;
    detailLabels = null;
    detailNbA11y = null;
    detailLabelPool = [];
    crumbEl = null;
    stageEl = null;
    swapDone = false;
    pendingError = null;
    preppingClear();
    closeOvCtx(); /* overlay 在途回覆全部作廢（源页 ctx 不受影响） */
    setInert(false);
    if (document.body) document.body.classList.remove("imm-lock");
    token++; /* 旧 overlay 在途响应全部作废 */
  }

  function preppingClear() {
    if (detailDelaysTimer !== -1) { clearTimeout(detailDelaysTimer); detailDelaysTimer = -1; }
  }

  function finishExit(ms) {
    token++;
    currentRole = null;
    crumbs = [];
    exitMode = null;
    exitSwapped = false;
    exitPanelFaded = false;
    if (origin) {
      var o = origin;
      origin = null;
      lastCinema = { map: o.map, role: o.role };
      if (o.map.endExitReturn) { try { o.map.endExitReturn(); } catch (e) { /* 忽略 */ } }
      if (o.map.finishCinematic) { try { o.map.finishCinematic(); } catch (e) { /* 忽略 */ } }
      /* 焦点还原（roving 焦点）：触发节点为无障碍代理时回退到画布列表对应项；
         preventScroll 聚焦避免焦点把页面滚动到元素，随后精确恢复进入前滚动位置 */
      var focusEl = o.nodeEl;
      /* 真实页面实测（阶段⑥回退后 legacy.render 全量重建 _nodes）：enter 时快照的 nodeEl
         可能已脱离文档（退出焦点落 BODY）——优先实时取当前 map._nodes[o.role]（连接中的新节点） */
      if (o.map && o.map._nodes && o.map._nodes[o.role] && o.map._nodes[o.role].focus) {
        focusEl = o.map._nodes[o.role];
      }
      if (o.map.a11yList && o.map._a11yItems) {
        var idx = o.map._nodeIndex ? o.map._nodeIndex[o.role] : undefined;
        if (idx !== undefined && o.map._a11yItems[idx] && o.map._a11yItems[idx].focus) {
          focusEl = o.map._a11yItems[idx];
        }
      }
      if (focusEl && focusEl.focus) {
        try { focusEl.focus({ preventScroll: true }); }
        catch (e) { try { focusEl.focus(); } catch (e2) { /* 忽略 */ } }
      }
      /* 精确恢复进入前页面滚动位置（聚焦可能触发滚动，这里兜底复位） */
      try {
        if (typeof window.scrollTo === "function") window.scrollTo(o.scrollX || 0, o.scrollY || 0);
      } catch (e) { /* 忽略 */ }
    }
    detailMap = null;
    detailStage = null;
    detailLabels = null;
    detailNbA11y = null;
    detailLabelPool = [];
    unbindEsc();
    active = false; busy = false; exiting = false;
  }

  /* 浏览器返回：沉浸期间任何 popstate 都退出，不跳走来源页 */
  window.addEventListener("popstate", function () {
    if (active && !exiting) exit(true);
  });

  /* ---------- 性能采样（真实浏览器 rAF；转场进入自动记录） ---------- */
  var perf = {
    state: "idle",
    results: null,
    start: 0, end: 0, _last: 0,
    frames: [], steps: [], conditions: null,
    onDone: null,
    /* 转场采样：覆盖“进入”真实阶段（真实 rAF 时间戳；完成/中断与首帧间隔分开记录） */
    transition: { mode: null, frames: [], lags: [], last: -1, total: 0, conditions: null, t0: -1, firstDelay: null, startReal: -1 },
    transitionResults: { enter: null, exit: null },
    /* ---------- 阶段⑥分阶段 profile（QA 面板置 qaProfile=true 才收集；正常页面零开销） ----------
       归因判据：长间隔帧 lag（performance.now()-rAF ts）小 → 合成器/GPU 层停顿；lag 大 → 主线程被其他任务阻塞。
       frameStages.last 由 starmap.js 每渲染帧写入（drive/proj/render/gpu/dom 各段 CPU 与 GPU finish 探针耗时）；
       longframes 记录转场中 >32ms 间隔事件并关联上一渲染帧分阶段数据（直接归因）。 */
    qaProfile: false,
    gpuFinishProbe: false,
    frameStages: { last: null, seq: 0, hist: [] },
    longframes: [],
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
      f.lags = [];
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
        cinema: params.cinema,
        zoom: origin && origin.map ? Math.round(origin.map.zoom * 100) / 100 : null,
        device: (window.navigator && navigator.platform) || "unknown",
        renderer: "photon-curtain",
      };
    },
    transitionFrame: function (ts) {
      /* ts 为真实 rAF 时间戳（未被 total clamp）；首帧记录“调度→首帧”间隔，不并入帧间隔 */
      var f = perf.transition;
      if (f.mode === null) return;
      if (f.last < 0) {
        f.t0 = ts;
        f.firstDelay = (f.startReal >= 0 && typeof ts === "number" && isFinite(ts))
          ? Math.max(0, Math.round((ts - f.startReal) * 100) / 100) : null;
        f.last = ts;
        return;
      }
      var iv = Math.round((ts - f.last) * 100) / 100;
      f.frames.push(iv);
      f.last = ts;
      if (perf.qaProfile && window.performance && performance.now) {
        /* lag：rAF 回调实际执行时刻 - 帧时间戳（主线程排队延迟）。长间隔帧 lag 小=合成器/GPU 停顿，
           lag 大=主线程被其他任务阻塞（GC/样式/其他脚本）——分阶段归因的直接判据。 */
        var lag = Math.round((performance.now() - ts) * 100) / 100;
        f.lags.push(lag);
        if (iv > 32) {
          var pl = perf.frameStages.last;
          perf.longframes.push({
            mode: f.mode, at_ms: Math.round((ts - f.t0) * 100) / 100, interval_ms: iv, lag_ms: lag,
            prev_render: pl ? {
              seq: pl.seq,
              gap_ms: Math.round((ts - pl.t_end) * 100) / 100, /* 长帧时刻距上一渲染帧提交结束的空隙 */
              drive_ms: pl.t_drive, proj_ms: pl.t_proj, render_ms: pl.t_render,
              gpu_finish_ms: (pl.t_gpu == null) ? null : pl.t_gpu, dom_ms: pl.t_dom,
            } : null,
          });
          if (perf.longframes.length > 80) perf.longframes.shift();
        }
      }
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
          first_frame_ms: firstDelay,
          p50: pct(0.5), p95: pct(0.95),
          max: Math.round(sorted[sorted.length - 1] * 100) / 100,
          frames_over_16_7ms: over16,
          frames_over_32ms: over32,
          sample_count: frames.length,
          conditions: conditions,
          note: "转场真实 rAF 采样（进入阶段；真实时间戳，不 clamp 尾帧、不略采样、不平滑统计）；Node/stub 仅逻辑基准，不算浏览器 60fps 证据。",
        };
        /* 阶段⑥分阶段 profile（仅 QA 模式）：lag 统计 + 间隔直方图（240Hz 4.17ms 量子分桶）+ 本转场长帧归因明细 */
        if (perf.qaProfile) {
          var lg = (f.lags || []).slice().sort(function (a, b) { return a - b; });
          if (lg.length) {
            summary.lag_p50 = Math.round(lg[Math.floor(lg.length * 0.5)] * 100) / 100;
            summary.lag_p95 = Math.round(lg[Math.min(lg.length - 1, Math.floor(lg.length * 0.95))] * 100) / 100;
            summary.lag_max = Math.round(lg[lg.length - 1] * 100) / 100;
          }
          var edges = [4.5, 8.5, 12.6, 16.8, 21, 25.1, 29.2, 33.4, 41.7, 50.1, Infinity];
          var labels = ["~4.2", "~8.3", "~12.5", "~16.7", "~20.8", "~25", "~29.2", "~33.3", "~41.7", "~50", ">50"];
          var counts = [], bi, ci, lo = 0;
          for (bi = 0; bi < edges.length; bi++) {
            ci = 0;
            for (var fi = 0; fi < frames.length; fi++) {
              if (frames[fi] > lo && frames[fi] <= edges[bi]) ci++;
            }
            counts.push(labels[bi] + ":" + ci);
            lo = edges[bi];
          }
          summary.interval_hist_ms = counts;
          var mine = [];
          for (i = perf.longframes.length - 1; i >= 0 && mine.length < 12; i--) {
            if (perf.longframes[i].mode === mode) mine.unshift(perf.longframes[i]);
          }
          summary.longframes = mine;
        }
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
        note: "浏览器实测（真实页面 rAF 采样）；单帧渲染耗时含 3D 渲染与 DOM 标签更新；Node 仅逻辑基准。",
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
    /* 减少动态运行时开启 / 页面隐藏：立即落到稳定终态，不锁页、不残留幕布/透镜 */
    gen++; /* 作废未执行的定时/时间线步骤 */
    var wasTravel = tl.running && tl.mode === "travel";
    tlAbort();
    if (tl.mode === null && active && origin && origin.detail3d) {
      var wasEnter = tl.running; /* tlAbort 后 running=false；此处只需判断是否在进入时间线中 */
    }
    unbindFastForward();
    if (wasTravel) {
      /* 滑行被打断：立即到跳转终态（endTravel + 换入 + 重建标签），不锁页、不复活过期数据 */
      var mt = detailMap;
      if (mt && mt.endTravel) mt.endTravel();
      commitSwap();
      rebuildDetailAfterTravel();
      busy = false;
    }
    if (active && origin && origin.detail3d && (cinemaCurtain || (detailMap && detailMap._lens))) {
      /* 进入时间线被打断：立即换场到详情终态 */
      if (!cinemaSwapped) doSwap();
      if (detailMap && detailMap.lensEnd) detailMap.lensEnd();
      removeCurtain();
      revealContent();
      if (overlayContent && !contentShown) { overlayContent.classList.add("shown"); contentShown = true; }
      if (!exiting) {
        busy = false;
        var t = titleFocusedTarget();
        if (t && t.focus) t.focus();
      }
    }
    if (exiting) {
      /* 退出时间线被打断（隐藏/reduced）：立即清理回总览，不残留幕布/inert/body 锁/RT */
      abortExit();
    }
  }

  function cleanup() {
    gen++;
    cancelAllLoops();
    tlAbort();
    unbindFastForward();
    /* 详情/进入清理：搬回 canvas + 恢复 3D 状态 + 释放透镜 */
    if (detailMap) {
      if (detailMap.lensEnd) { try { detailMap.lensEnd(); } catch (e) { /* 忽略 */ } }
      var overCam = origin && origin.overviewCam ? origin.overviewCam : null;
      if (detailMap.exitDetail && detailSwappedActive()) { try { detailMap.exitDetail(overCam); } catch (e) { /* 忽略 */ } }
      if (detailMap.setDetailFrameCb) detailMap.setDetailFrameCb(null);
      if (detailMap.setDetailNeighborCb) detailMap.setDetailNeighborCb(null);
      unmountDetailCanvas();
    }
    detailMap = null; detailStage = null; detailLabels = null; detailNbA11y = null;
    detailLabelPool = []; latestClear();
    removeCurtain();
    if (overlay) removeOverlay();
    if (origin) {
      try { if (origin.map.finishCinematic) origin.map.finishCinematic(); } catch (e) { /* 忽略 */ }
      origin = null;
    }
    currentRole = null;
    crumbs = [];
    busy = false; active = false; exiting = false;
    cinemaSwapped = false;
    token++;
    unbindEsc();
    setInert(false);
    if (document.body) document.body.classList.remove("imm-lock");
    perf.stop();
    perf.onDone = null;
  }

  function detailSwappedActive() {
    return cinemaSwapped || (overlay !== null);
  }
  function latestClear() { /* 预留：详情导出状态缓存清理 */ }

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
    if (key === "tier") v = value === "low" || value === "mid" || value === "high" ? value : "auto";
    else if (key === "cinema") v = value === "short" || value === "off" ? value : "full";
    else if (RANGES[key]) v = clamp(num(value, DEFAULTS[key]), RANGES[key][0], RANGES[key][1]);
    else v = !!value;
    if (key === "enterMs" || key === "exitMs" || key === "travelMs") v = Math.round(v);
    params[key] = v;
    var storageKey = KEY[key];
    lsSet(storageKey, key === "staticLayout" ? (v ? "1" : "0") : String(v));
    return v;
  }
  function resetParams() {
    ["pull", "damping"].forEach(function (k) { setParam(k, DEFAULTS[k]); });
    ["enterMs", "exitMs", "travelMs", "ring", "dust", "filament", "tier", "cinema"].forEach(function (k) { setParam(k, DEFAULTS[k]); });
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

  /* ========================================================================
     调试验收面板（阶段③，规格十六 3/5 逐帧核对辅助）：
     - 仅当 URL 显式携带 imm-debug=cinema（search 或 hash）时创建，默认不存在；
     - 复用真实 enter/driveEnter/幕布/相机/渲染链：暂停冻结时间与星空动态，
       推进按钮按规格 ms 驱动同一状态机并渲染一帧（无截图专用假画面）；
     - 1400 触发 tlFinish 正常清理；白/深页面底检查幕布全视窗覆盖（验收 5）；
     - 面板数据仅供视觉核对，调试采样不作性能结果。 */
  function debugPanelEnabled() {
    try {
      var q = String((window.location && window.location.search) || "");
      var h = String((window.location && window.location.hash) || "");
      return q.indexOf("imm-debug=cinema") >= 0 || h.indexOf("imm-debug=cinema") >= 0;
    } catch (e) { return false; }
  }
  function debugUpdateStatus() {
    if (!debugPanel) return;
    var st = debugPanel.querySelector('[data-role="debug-status"]');
    if (!st) return;
    /* tlFinish 会清 tl.mode：完成态不能再依赖 tl.mode 判 exit，用最近调试模式（运行中则用实时 tl.mode） */
    if (tl.running) debugLastMode = tl.mode;
    var mode = tl.running ? tl.mode : debugLastMode;
    /* 退出定位（阶段⑤）：显示圆心实时跟随值，供 760/800/840/860 圆心跟随核对 */
    if (mode === "exit") {
      if (!tl.running && debugExit.swapped) {
        st.textContent = "退出 s=" + debugExit.s + "ms | 已完成 | 已解除冻结";
        return;
      }
      st.textContent = "退出 s=" + debugExit.s + "ms | 圆心(" + debugExit.cx + "," + debugExit.cy + ")" +
        " 孔r=" + debugExit.r + "px 强" + (Math.round(debugExit.ring * 100) / 100) +
        " | " + (debugExit.swapped ? "已换场" : "未换场") + " | " +
        (debugPaused ? "已暂停" : "运行中");
      return;
    }
    /* 已完成（时间线终止且已换场）：显示完成态 + 解除冻结，而非残留上一时间/已暂停 */
    if (!tl.running && debugHole.swapped) {
      st.textContent = "s=" + debugHole.s + "ms | 已完成 | 已解除冻结";
      return;
    }
    st.textContent = "s=" + debugHole.s + "ms | 环 r=" + debugHole.r + "px 厚" +
      CINEMA.ringThicknessPx + "px 强" + (Math.round(debugHole.ring * 100) / 100) +
      " | " + (debugHole.swapped ? "已换场" : "未换场") + " | " +
      (debugPaused ? "已暂停" : "运行中");
  }
  function debugPause() {
    if (!tl.running || (tl.mode !== "enter" && tl.mode !== "exit")) return;
    debugPaused = true;
    if (detailMap && detailMap.setFrozen) { try { detailMap.setFrozen(true); } catch (e) { /* 忽略 */ } }
    debugUpdateStatus();
  }
  function debugResume() {
    if (!debugPaused || !tl.running || (tl.mode !== "enter" && tl.mode !== "exit")) return;
    debugPaused = false;
    if (detailMap && detailMap.setFrozen) { try { detailMap.setFrozen(false); } catch (e) { /* 忽略 */ } }
    /* 重校准 t0：从冻结时刻继续，无时间跳变 */
    var now = (window.performance && performance.now) ? performance.now() : Date.now();
    tl.t0 = now - tl.t;
    raf(tlTick);
    debugUpdateStatus();
  }
  function debugSeek(targetMs) {
    if (!tl.running || !debugPaused) return;
    if (tl.mode === "enter") debugSeekEnter(targetMs);
    else if (tl.mode === "exit") debugSeekExit(targetMs);
  }
  function debugSeekEnter(targetMs) {
    if (!tl.running || tl.mode !== "enter" || !debugPaused) return;
    debugLastMode = "enter";
    var s = Math.max(0, Math.min(CINEMA.enterMs, Math.round(Number(targetMs) || 0)));
    /* 时间只前进（或同帧重渲染）：拒绝回拨到更早时间点，避免已换场后回到换场前假状态 */
    var prevS = tl.t * (CINEMA.enterMs / tl.total);
    if (s < prevS) { debugUpdateStatus(); return; }
    tl.t = s * (tl.total / CINEMA.enterMs);
    if (tl.t >= tl.total) {
      /* 1400：先驱动真实终帧（换场/揭开/内容浮现），再正常清理（不跳过终态直接 finish） */
      driveEnter(tl.total);
      if (detailMap && detailMap.renderOnce) { try { detailMap.renderOnce(); } catch (e) { /* 忽略 */ } }
      tlFinish();
      debugUpdateStatus(); /* 显示「已完成/已解除冻结」，而非残留上一时间/已暂停 */
      return;
    }
    driveEnter(tl.t); /* 真实链路：相机/坍缩/幕布/透镜/换场/揭开按规格时间点推进 */
    if (detailMap && detailMap.renderOnce) { try { detailMap.renderOnce(); } catch (e) { /* 忽略 */ } }
    debugUpdateStatus();
  }
  function debugSeekExit(targetMs) {
    if (!tl.running || tl.mode !== "exit" || !debugPaused) return;
    debugLastMode = "exit";
    var s = Math.max(0, Math.min(CINEMA.exitMs, Math.round(Number(targetMs) || 0)));
    /* 单调定位：拒绝回拨到更早时间点（避免已换场/已收缩后回到更早假状态） */
    var prevS = tl.t * (CINEMA.exitMs / tl.total);
    if (s < prevS) { debugUpdateStatus(); return; }
    tl.t = s * (tl.total / CINEMA.exitMs);
    if (tl.t >= tl.total) {
      /* 1100：先驱动真实终帧（黑洞收缩归零/镜头拉回终态），再正常完成（解冻 + finishExit） */
      driveExit(tl.total);
      if (detailMap && detailMap.renderOnce) { try { detailMap.renderOnce(); } catch (e) { /* 忽略 */ } }
      tlFinish();
      debugUpdateStatus(); /* 显示「已完成/已解除冻结」，而非残留上一时间/已暂停 */
      return;
    }
    driveExit(tl.t); /* 真实链路：面板淡出/收拢/换场/黑洞反向收缩/反坍缩/镜头拉回按规格时间点推进 */
    if (detailMap && detailMap.renderOnce) { try { detailMap.renderOnce(); } catch (e) { /* 忽略 */ } }
    debugUpdateStatus();
  }
  function debugBeginExit() {
    /* 从已完成详情启动冻结退出（复用真正 full 时间线 beginExitFull → driveExit，不另造假时间线）。
       复用 exit() 的 full 前置（exiting/gen/unbindFastForward/tlAbort），但不触发 history.back，便于反复进出定位 */
    if (!active || exiting || busy || !origin || !origin.detail3d || legacyFallback) return;
    exiting = true;
    gen++;
    unbindFastForward();
    tlAbort();
    beginExitFull();
    debugPause(); /* 退出即冻结：首帧已按 t=0 渲染，等待逐 ms 推进 */
  }
  function debugSetBg(color) {
    if (!document.body) return;
    if (debugBgSaved === null) debugBgSaved = document.body.style.background || "";
    document.body.style.background = color;
  }
  function debugRestoreBg() {
    if (!document.body) return;
    document.body.style.background = debugBgSaved || "";
    debugBgSaved = null;
  }
  function initDebugPanel() {
    if (!debugPanelEnabled() || debugPanel) return;
    var root = document.createElement("div");
    root.className = "tv-imm-debug";
    root.setAttribute("data-debug-panel", "cinema");
    root.style.cssText = "position:fixed;right:12px;bottom:12px;z-index:520;background:rgba(10,14,32,0.92);" +
      "color:#e8ecf5;border:1px solid rgba(160,185,235,0.3);border-radius:10px;padding:10px 12px;" +
      "font:12px/1.6 sans-serif;width:262px;max-height:80vh;overflow:auto;";
    function div(parent, css, text) {
      var d = document.createElement("div");
      d.style.cssText = css;
      if (text) d.textContent = text;
      parent.appendChild(d);
      return d;
    }
    function btn(parent, label, attrs) {
      var b = document.createElement("button");
      b.style.cssText = "background:rgba(60,80,130,0.5);color:#e8ecf5;border:1px solid rgba(160,185,235,0.35);" +
        "border-radius:6px;padding:3px 8px;cursor:pointer;font:12px sans-serif;";
      b.textContent = label;
      var k;
      for (k in attrs) b.setAttribute(k, attrs[k]);
      parent.appendChild(b);
      return b;
    }
    function row(parent, css) { return div(parent, css || "display:flex;gap:4px;margin-bottom:6px;"); }
    div(root, "font-weight:600;margin-bottom:2px;", "阶段③ 转场验收（调试）");
    div(root, "opacity:0.72;margin-bottom:6px;", "调试采样不作性能结果");
    var enterRow = row(root);
    var roleInput = document.createElement("input");
    roleInput.setAttribute("data-role", "debug-role");
    roleInput.value = "role-01";
    roleInput.style.cssText = "flex:1;background:rgba(20,26,50,0.8);color:#e8ecf5;border:1px solid rgba(160,185,235,0.3);" +
      "border-radius:6px;padding:3px 6px;font:12px sans-serif;";
    enterRow.appendChild(roleInput);
    var enterBtn = btn(enterRow, "进入转场", { "data-role": "debug-enter" });
    var ctrlRow = row(root);
    var pauseBtn = btn(ctrlRow, "暂停", { "data-role": "debug-pause" });
    var resumeBtn = btn(ctrlRow, "继续", { "data-role": "debug-resume" });
    var msRow = row(root, "display:flex;flex-wrap:wrap;gap:4px;margin-bottom:6px;");
    msRow.setAttribute("data-role", "debug-ms");
    var msList = [0, 200, 400, 600, 800, 940, 980, 1020, 1200, 1400];
    for (var i = 0; i < msList.length; i++) btn(msRow, String(msList[i]), { "data-ms": String(msList[i]) });
    var bgRow = row(root, "display:flex;flex-wrap:wrap;gap:4px;margin-bottom:6px;");
    btn(bgRow, "白底 #fff", { "data-role": "debug-bg-light" });
    btn(bgRow, "深底 #111", { "data-role": "debug-bg-dark" });
    btn(bgRow, "还原底色", { "data-role": "debug-bg-restore" });
    /* 阶段⑤ 退出反向定位（复用真正 tl/driveExit，从已完成详情启动冻结退出，单调定位 + 1100 真实完成解冻） */
    div(root, "font-weight:600;margin:8px 0 2px;", "阶段⑤ 退出反向定位");
    var exitRow = row(root);
    var exitBtn = btn(exitRow, "退出转场", { "data-role": "debug-exit" });
    var exitMsRow = row(root, "display:flex;flex-wrap:wrap;gap:4px;margin-bottom:6px;");
    exitMsRow.setAttribute("data-role", "debug-exit-ms");
    var exitMsList = [0, 200, 420, 450, 600, 760, 800, 840, 860, 1100];
    for (var ei = 0; ei < exitMsList.length; ei++) btn(exitMsRow, String(exitMsList[ei]), { "data-exit-ms": String(exitMsList[ei]) });
    div(root, "opacity:0.72;margin-top:2px;color:#e0b070;", "退出定位仅几何/幕布；CSS 文字过渡仍墙钟推进");
    div(root, "font:11px/1.5 monospace;color:#aebfe8;",
      "s=0ms | 环 r=0px 厚2px 强1 | 未换场 | 已暂停").setAttribute("data-role", "debug-status");
    div(root, "opacity:0.72;margin-top:4px;", "复用真实转场链路；Esc 仍可取消");
    div(root, "opacity:0.72;margin-top:2px;color:#e0b070;", "几何/幕布定时；CSS 文字过渡未严格锁时（墙钟推进）");

    enterBtn.addEventListener("click", function () {
      if (busy || active || exiting || !debugOverviewMap) return;
      var role = String((roleInput.value) || "").trim() || "role-01";
      if (!mapHasRole(debugOverviewMap, role)) return;
      enter(debugOverviewMap, role);
      debugPause(); /* 进入即冻结：首帧已按 t=0 渲染，等待逐 ms 推进 */
    });
    pauseBtn.addEventListener("click", function () { debugPause(); });
    resumeBtn.addEventListener("click", function () { debugResume(); });
    /* 选择器带引号并按 children 过滤（避免依赖复合选择器） */
    var msBtns = [];
    for (var mi = 0; mi < msRow.children.length; mi++) {
      if (msRow.children[mi].tagName === "BUTTON") msBtns.push(msRow.children[mi]);
    }
    for (var j = 0; j < msBtns.length; j++) {
      (function (b) {
        b.addEventListener("click", function () { debugSeek(b.getAttribute("data-ms")); });
      })(msBtns[j]);
    }
    exitBtn.addEventListener("click", function () { debugBeginExit(); });
    /* 退出定位 ms 按钮（data-exit-ms，避免与进入 ms 的 data-ms 混淆），走 debugSeek 按 tl.mode 分派 */
    var exitMsBtns = [];
    for (var eii = 0; eii < exitMsRow.children.length; eii++) {
      if (exitMsRow.children[eii].tagName === "BUTTON") exitMsBtns.push(exitMsRow.children[eii]);
    }
    for (var ej = 0; ej < exitMsBtns.length; ej++) {
      (function (b) {
        b.addEventListener("click", function () { debugSeek(b.getAttribute("data-exit-ms")); });
      })(exitMsBtns[ej]);
    }
    root.querySelector('[data-role="debug-bg-light"]').addEventListener("click", function () { debugSetBg("#ffffff"); });
    root.querySelector('[data-role="debug-bg-dark"]').addEventListener("click", function () { debugSetBg("#111111"); });
    root.querySelector('[data-role="debug-bg-restore"]').addEventListener("click", function () { debugRestoreBg(); });
    document.body.appendChild(root);
    debugPanel = root;
  }
  initDebugPanel();

  TV.motion = {
    params: params,
    setParam: setParam,
    resetParams: resetParams,
    enter: enter,
    exit: exit,
    replay: replay,
    onRoleLoaded: onRoleLoaded,
    onSnapshotLoaded: onSnapshotLoaded,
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
    curtainStats: curtainStats, /* 幕布真实计时（draws/skipped/ms）：QA 诊断分阶段定位读出 */
    setLegacyFallback: function (v) { legacyFallback = !!v; },
    /* 阶段⑥：首 90 帧实测初档（仅 params.tier==="auto" 生效；手动 tier 始终优先不被覆盖） */
    setCalibTier: function (tier, summary) {
      calibSummary = summary || null;
      if (params.tier !== "auto") return params.tier; /* 手动优先 */
      if (tier === "low" || tier === "mid" || tier === "high") autoTier = tier;
      return autoTier;
    },
    calibration: function () { return calibSummary; },
    /* 阶段⑥：运行时真实 context loss → 安全结束（无动画直清：canvas 搬回/透镜释放/inert/幕布/history） */
    handleContextLoss: function (map) {
      if (active || busy || exiting) cleanup();
      return !active;
    },
    legacyFallback: function () { return legacyFallback; },
    setOverviewMap: function (map) { debugOverviewMap = map; }, /* 调试验收面板用（app.js 接线） */
    debugExitState: function () { return debugExit; }, /* 退出定位圆心实时导出（调试/测试：760/800/840/860 圆心跟随核对） */
    inTransition: function () { return tl.running; }, /* 只读：转场时间线是否运行中（QA reduced 延迟切换用，不改行为） */
    staticNow: staticNow,
    physics: { create: createPhysicsCompat }, /* 兼容桩：legacy 文件 render 依赖，非旧物理引擎 */
    perf: perf,
    cinema: CINEMA,
    uiRanges: UI_RANGES,
    effTier: effTier,
    autoTier: function () { return autoTier; },
    resetAutoTier: resetAutoTier, /* 测试/预览：session 自动档重置回保守低档 */
  };
})();
