/* 星图元件（3D 银河总览版）：Three.js Points 渲染 + 自写轨道相机与 3D 导航。
   位置仅排版：银河布局用固定种子 mulberry32（与数据 seed 无关），切换 seed/beta/t 时星的位置不变；
   连线是该轮实际消息（edges 唯一对，二次贝塞尔向盘面中心微弯的细弧线）。
   WebGL 不可用或上下文创建失败时，TV.StarMap.create 自动回退到旧 SVG 实现
   （starmap-legacy.js，文件内容不再修改），并通过包装层禁用旧物理拖动/旧转场
    （motion 端经 TV.motion.setLegacyFallback 降级为 300ms 淡入淡出）。
    阶段③范围：进入转场（弧线飞近/坍缩/黑洞幕布/径向揭开）由 TV.motion 时间线驱动；
    本文件提供 prepareCinematic/applyCinematic/setCollapse/endCinematic/finishCinematic
    镜头接口、引力透镜（离屏 RenderTarget + 全屏 Shader，结束/取消释放）与无障碍列表。 */
(function () {
  "use strict";

  /* ---------- 环境探测与兼容保存（旧实现先于本文件加载） ---------- */
  var LegacyFactory = null;
  try { LegacyFactory = (typeof TV !== "undefined" && TV.StarMap) ? TV.StarMap : null; } catch (e) { LegacyFactory = null; }
  var THREE = null;
  try {
    THREE = (typeof window !== "undefined" && window.THREE) ? window.THREE :
      ((typeof globalThis !== "undefined" && globalThis.THREE) ? globalThis.THREE : null);
  } catch (e) { THREE = null; }

  var raf = window.requestAnimationFrame || function (f) { return setTimeout(f, 16); };
  var caf = window.cancelAnimationFrame || clearTimeout;
  function nowMs() { return (window.performance && performance.now) ? performance.now() : Date.now(); }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  /* 发光线混合（透明画布）：RGB 加法叠加发光，alpha 通道保持不变。
     renderer 为 alpha:true + clearAlpha 0（透明画布）。LineBasicMaterial 默认 AdditiveBlending
     会把 alpha 因子 fallback 成 (SrcAlpha, One)，导致 RGB=0（淡出/筛选隐藏）的线仍写 alpha=1，
     浏览器合成成黑线遮星。此处显式把 alpha 因子设为 (Zero, One) 保持 framebuffer alpha 不变：
     零强度线既不加 RGB 也不遮底；正常发光只叠 RGB，不破坏透明背景合成。 */
  function additiveNoAlpha(mat) {
    mat.blending = THREE.CustomBlending;
    mat.blendSrc = THREE.SrcAlphaFactor;
    mat.blendDst = THREE.OneFactor;
    mat.blendEquation = THREE.AddEquation;
    mat.blendSrcAlpha = THREE.ZeroFactor;
    mat.blendDstAlpha = THREE.OneFactor;
    mat.blendEquationAlpha = THREE.AddEquation;
  }
  function easeInOutCubic(t) { t = clamp(t, 0, 1); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }

  /* 临界阻尼阶跃响应（零初速）：x = 1 − (1 + ωp)e^(−ωp)，ω=6（p 归一化 0..1）。
     单调、无过冲、无回弹——规格禁止过冲/牵引拖星；终点 endTravel 精确落位吸收残余。 */
  function springCritDamped(p) {
    var t = clamp(p, 0, 1) * 6;
    return 1 - (1 + t) * Math.exp(-t);
  }

  /* 二次贝塞尔（相机滑行）：B(p) = (1−p)²A + 2(1−p)pC + p²D */
  function quadBezier(ax, ay, az, bx, by, bz, cx, cy, cz, p) {
    var q = 1 - p;
    return {
      x: q * q * ax + 2 * q * p * bx + p * p * cx,
      y: q * q * ay + 2 * q * p * by + p * p * cy,
      z: q * q * az + 2 * q * p * bz + p * p * cz,
    };
  }

  /* 屏幕空间点到线段距离（连线点击判定，阶段④） */
  function segDist(px, py, ax, ay, bx, by) {
    var dx = bx - ax, dy = by - ay;
    var len2 = dx * dx + dy * dy;
    if (len2 < 1e-6) {
      var ex = px - ax, ey = py - ay;
      return Math.sqrt(ex * ex + ey * ey);
    }
    var t = ((px - ax) * dx + (py - ay) * dy) / len2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    var cx = ax + dx * t, cy = ay + dy * t;
    var ox = px - cx, oy = py - cy;
    return Math.sqrt(ox * ox + oy * oy);
  }

  function cssVarColor(name, fallback) {
    try {
      if (window.getComputedStyle) {
        var v = window.getComputedStyle(document.documentElement).getPropertyValue(name);
        if (v && v.trim()) return v.trim();
      }
    } catch (e) { /* 忽略 */ }
    return fallback;
  }
  function cssColorToVec3(colorStr, out) {
    /* 解析 "rgb(r, g, b)" / "#rrggbb" → 0..1 分量；失败回退冷白 */
    var r = 0.8, g = 0.84, b = 0.9;
    var m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(String(colorStr || ""));
    if (m) { r = parseInt(m[1], 10) / 255; g = parseInt(m[2], 10) / 255; b = parseInt(m[3], 10) / 255; }
    else {
      var h = /^#?([0-9a-f]{6})$/i.exec(String(colorStr || "").trim());
      if (h) {
        var v = parseInt(h[1], 16);
        r = ((v >> 16) & 255) / 255; g = ((v >> 8) & 255) / 255; b = (v & 255) / 255;
      }
    }
    out[0] = r; out[1] = g; out[2] = b;
    return out;
  }

  /* ---------- 确定性随机（与数据 seed 无关的固定种子） ---------- */
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function gauss(rng) {
    /* 两个均匀之和减 1（近似正态，[-1,1]，确定性；标准差约 0.408，再按需要放大） */
    return rng() + rng() - 1;
  }

  /* ---------- 银河布局：固定种子槽位池 + 确定性置换 ---------- */
  var LAYOUT_SEED = 20261115;
  var SLOT_COUNT = 4096;
  var SLOT_STEP = 977; /* 与 4096 互质：编号相邻的角色不会落在相邻槽位 */
  var slots = null;

  function ensureSlots() {
    if (slots) return slots;
    var rng = mulberry32(LAYOUT_SEED);
    var pos = new Float32Array(SLOT_COUNT * 3);
    var i, u, r, th, y, arm;
    for (i = 0; i < SLOT_COUNT; i++) {
      u = rng();
      if (u < 0.18) {
        /* 中心隆起（18%）：半径小、盘面厚，θ 均匀（不强制旋臂） */
        r = 13 * Math.pow(u / 0.18, 0.62);
        th = rng() * Math.PI * 2;
        y = gauss(rng) * 2.6 * (1.6 + 1.6 * Math.exp(-r / 5));
      } else {
        /* 旋臂盘：r = 60·u^0.62；θ = 旋臂角 + 对数缠绕 + 半径相关噪声；盘随半径变薄。
           阶段②外部核对修正：角向噪声 ×0.72 使旋臂更凝聚（不过曝、不提亮背景）。 */
        r = 60 * Math.pow((u - 0.18) / 0.82, 0.62);
        arm = Math.floor(rng() * 3);
        var sigma = (0.34 - 0.18 * (r / 60)) * 0.72;
        var noise = clamp(gauss(rng), -2.2, 2.2) * sigma;
        th = arm * Math.PI * 2 / 3 + 2.6 * Math.log(1 + r / 8) + noise;
        y = gauss(rng) * (0.4 + 1.8 * Math.exp(-r / 30));
      }
      pos[i * 3] = r * Math.cos(th);
      pos[i * 3 + 1] = y;
      pos[i * 3 + 2] = r * Math.sin(th);
    }
    slots = pos;
    return slots;
  }

  function roleIndex(role) {
    var m = /(\d+)\s*$/.exec(String(role));
    var n = m ? parseInt(m[1], 10) : 0;
    return isFinite(n) ? n : 0;
  }
  function slotIndex(role) {
    var idx = roleIndex(role) % SLOT_COUNT;
    return (idx * SLOT_STEP) % SLOT_COUNT;
  }
  function slotPos(role, out) {
    var s = ensureSlots();
    var k = slotIndex(role) * 3;
    out[0] = s[k]; out[1] = s[k + 1]; out[2] = s[k + 2];
    return out;
  }

  /* ---------- 集中参数（银河总览 + 详情；阶段②） ---------- */
  var GALAXY = {
    seed: LAYOUT_SEED,
    camAz: 0, camElDeg: 24, camDist: 118,
    camDistMin: 14, camDistMax: 170, fovDeg: 42,
    idleSpinDegPerSec: 0.6, idleSpinDelayMs: 4000, idleResumeDelayMs: 1200,
    inertiaTauMs: 340,           /* 松手惯性指数衰减时间常数（≈1s 内衰减完，无过冲） */
    dollyTauMs: 140,             /* 滚轮指数缓动时间常数 */
    resetMs: 700,                /* 双击空白回默认视角时长 */
    dragThresholdPx: 6, clickMaxMs: 250,
    rotSpeed: 0.0055,            /* 每像素拖动 → 弧度 */
    panSpeed: 0.22,              /* 每像素平移 → 世界单位（按距离缩放） */
    panLimit: 60,                /* 平移限制在银河半径内 */
    filamentColor: 0x9fb4d9, filamentAlpha: 0.07, filamentAlphaHover: 0.85,
    filamentHoverMs: 160,
    dustCountHigh: 9000, dustCountMid: 5200, dustCountLow: 2200,
    nebulaHigh: 6, nebulaLow: 3,
    twinkleRole: 0.08, twinkleDust: 0.15,
    roleCoreR: 0.42, roleCoreK: 0.109, /* 沿用 r = 3.2 + min(m,8)*0.35 的相对关系（仅世界缩放） */
    focusRangeOverview: 400, focusRangeNear: 10, bokehMax: 1.6,
    approachDistance: 9, approachAzOffsetDeg: 14,
    filamentFadeMs: 300,          /* 光丝 0–300ms 按规格原始 s 独立淡出（与镜头 fly 缓动解耦） */
    pressScale: 0.92,
    fogDensity: 0.0046,          /* exp2 雾：最远星 alpha≈0.65 */
    maxPointPx: 96,              /* 星点精灵钳制上限（CSS px×dpr；超限部分走 vSizeDim 能量补偿，阶段③核对修复） */
    dustRadius: 150,
    /* 星尘（装饰）：一律比角色星更暗更小（阶段②外部核对修正，避免与 A/B 票色混淆）。
       阶段③核对：总览过暗、中心隆起难辨 → 尺寸/alpha 适度上调 + 增加核球分量（仍远弱于数据星）。 */
    dustSizeMin: 0.8, dustSizeSpan: 1.2, dustAlphaMin: 0.10, dustAlphaSpan: 0.30,
    dustBulgeFrac: 0.40,         /* 核球分量占比：中心隆起可见（验收 1），位置由固定 seed 决定、与 network 无关 */
  };

  /* ---------- 详情场景集中参数（阶段②静态版） ---------- */
  var DETAIL = {
    camDist: 9,                  /* 详情相机到被点星距离：第九节明确「距对方 9」（进入转场 approachDistance 同为 9）。
                                    阶段④外部审查修正：不再擅自取 26——邻居半径 [5,11] 与 dist=9 量级相当，
                                    通过「前向锥方向约束」（neighborConeMaxDeg）保证邻居不落入相机背后、投影在屏内。 */
    camElDeg: 6,                 /* 详情相机相对盘面的仰角（轻微俯视，突出右侧邻居） */
    camAzOffsetDeg: 0,           /* 详情相机方位基准偏移 */
    neighborRadiusMin: 5, neighborRadiusMax: 11, /* 规格 [5,11]：强度越高越近（真实数据，不缩放不伪造） */
    detailTopMarginPx: 48, detailBottomMarginPx: 48, /* 邻居投影上下安全区（防标签上下裁切） */
    neighborLabelMax: 12,        /* 标签优先前 12 */
    fibGolden: Math.PI * (3 - Math.sqrt(5)),
    microAmpMin: 0.08, microAmpMax: 0.14, /* 阶段④ 2D：极小范围柔和漂浮（投影 7–13px，不跨角度扇区） */
    microPeriodMin: 7, microPeriodMax: 13, /* 周期（秒） */
    microScreenDriftPx: 60,  /* 微动投影漂移上界（px，x/y 各向）：解析 47px + 远端 tan 非线性余量取 60；
                                _pushNeighborsOutOfSafeZone 据此内缩目标区，测试扫描微动相位实测兜底 */
    labelNameW: 52,           /* 邻居名字标签向右扩展上界（px）：「角色NN」≈4 字 @12.5px + left 偏移 14 + 余量 */
    labelNameBelow: 7,        /* 名字标签向下越过星心的量（px）：top=nb.y-12，高度≈19px → 底=nb.y+7 */
    labelNameAbove: 12,       /* 名字标签向上越过星心的量（px）：top=nb.y-12 */
    labelLineW: 200,          /* 连线标签宽度上界（px）：「角色NN → 角色MM · r · n 条消息」@11.5px 实测≈179，取 200 */
    orbitAzMax: 25 * Math.PI / 180, orbitElMax: 15 * Math.PI / 180, /* 详情轻微轨道微调范围 */
    orbitReturnMs: 1200,         /* 松手 1.2s 回中 */
    streamSegmentMs: 2400,       /* 流光每段时长（ms） */
    streamMaxPerEdge: 3,         /* 光点数 = min(消息条数,3) */
    streamColor: 0x9fb4d9,
    neighborEdgeAlpha: 0.55, neighborEdgeAlphaHover: 0.95,
    farAlpha: 0.28,              /* 非邻居远景虚化 alpha（叠加景深 alphaK） */
    safeMarginPx: 40,            /* UI 安全区额外边距 */
    backgroundAlpha: 0.25,       /* 非邻居最终 alpha ≈ 0.25（外部核对口径） */

    /* ---- 阶段2 交付步②：关系方块小场景布局/连线（确定性哈希，严禁 Math.random） ---- */
    boxRRange: [0.50, 0.80],     /* 邻居径向距离范围 = visibleHalf 比例（阶段⑤：0.52~0.80 世界绝对值 → 按可见半宽 50%~80% 铺开） */
    boxRJitter: [0.86, 1.14],    /* 径向距离抖动倍率（阶段⑤：0.78~1.22 → 0.86~1.14，缩小抖动避免相邻扇区互相侵入） */
    boxMinAngleDeg: 16,          /* 任意两邻居最小夹角 */
    boxEdgeLenDiff: 0.08,        /* 任意两条连线长度差 ≥8%（避免等长放射） */
    boxMinSpacingPx: 64,         /* 屏幕空间最小间距（阶段⑤：48→64px，防重叠推开更充分） */
    boxAngleJitterFrac: 0.6,     /* 阶段⑤：扇区内角度抖动幅度比例（0.6 = 原 maxJitter 的 60%，避免相邻扇区侵入） */
    boxZRange: 0.30,             /* 深度 z ∈ [-30%, +30%]（阶段④ 2D 平面：已弃用，z 统一归零） */
    boxSafeRadius: 0.82,         /* 阶段⑤ 2D 平面：邻居径向距离安全上界 = visibleHalf 比例（0.80→0.82，四周留约 18% 边距） */
    boxBendMin: 0.04, boxBendMax: 0.09, /* 贝塞尔连线弯曲度 4%–9% */
    boxBreathPeriodMin: 3, boxBreathPeriodMax: 5, /* 中心星呼吸周期（秒） */
    boxCamDist: 6.0,             /* 方块相机到中心星距离（使方块充满容器） */
    boxCamElDeg: 6,              /* 方块相机仰角（轻微俯视，深度可见） */
    boxEdgeAlpha: 0.55, boxEdgeAlphaHover: 0.95, /* 详情连线 alpha（沿用规格第十节） */
    boxGlowColor: 0x2a3170,      /* 方块后方极淡光晕色 */
    boxGlowAlpha: 0.12,          /* 光晕 alpha 上限 */

    /* ---- 阶段3 交付步③：进入伸展 / 退出反向收敛（临界阻尼，无回弹） ---- */
    enterStretchMs: 520,         /* 进入时邻居星从中心沿各自贝塞尔连线伸展时长 */
    enterStaggerMs: 50,          /* 相邻邻居伸展错开 50ms */
  };

  /* ---------- 阶段2 确定性哈希（FNV-1a；关系方块布局用，严禁 Math.random） ---------- */
  function boxHash01(s) {
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return (h >>> 0) / 4294967296;
  }

  /* 星尘配色：冷蓝白/中性/极淡暖 = 70/25/5 */
  var DUST_COLORS = [
    [0.682, 0.749, 0.910], /* #aebfe8 */
    [0.910, 0.925, 0.961], /* #e8ecf5 */
    [0.953, 0.890, 0.812], /* #f3e3cf */
  ];

  /* ========================================================================
     Galaxy3DMap：3D 银河总览（阶段①）
     ======================================================================== */
  function Galaxy3DMap(container, opts) {
    opts = opts || {};
    this.container = container;
    this._opts = opts; /* 阶段⑥：context loss 回退时保留真实 callbacks（onSelect 等）传给 legacy */
    this.onSelect = opts.onSelect || null;
    this.network = null;
    this.filterRoles = null;
    this.matchCount = null;
    this.hoverRole = null;
    this.selectedRole = null;
    this.zoom = 1;
    this._alive = true;
    this._rafId = null;
    this._lastFrameT = -1;
    this._lastRenderT = -1;
    this._simT = 0;
    this._calibRemaining = 0;  /* render() 后前 90 帧为性能校准样本（60fps），阶段⑥据此实测初始档 */
    this._calibIntervals = []; /* 阶段⑥：真实未截断 rAF 间隔样本（0<dt<200ms；截断/跳变作废重来） */
    this._calibPrevTs = -1;   /* 上一校准帧原始时间戳（循环重启即重置，保持样本连续） */
    this._calibDone = false;  /* 校准完成标记（采样状态诚实导出） */
    this._calibSummary = null;/* 校准结果（p50/p95/max/超限帧数/建议档） */
    this._lastInteractionT = -1e9;
    this._idleSpinning = false;
    this._cin = null;
    this._cinematic = false;
    this._rendered = false;
    this._tierCap = { dpr: 1, dust: GALAXY.dustCountLow, nebula: GALAXY.nebulaLow, stream: false };
    this._tmpV = new THREE.Vector3();
    this._tmpV2 = new THREE.Vector3();
    this._projected = {};      /* role → {x, y, r, rect}（屏幕投影缓存，供拾取/tooltip/兼容层） */
    this._projList = [];
    this._projByRole = {};     /* 阶段⑥顺手修：投影对象按 role 预分配复用，不再每帧重建 */
    this._canvasRect = null;   /* 阶段⑥顺手修：canvas 矩形缓存到 resize/scroll 事件，不每帧 getBoundingClientRect */
    this._rectDirty = true;
    this._globalBinds = [];   /* 阶段⑥：window/document 级监听登记（destroy/回退解绑用） */
    this._lens = null;         /* 引力透镜（阶段③）：{rt, mat, geo}，转场结束/取消释放 */
    this._a11yItems = [];      /* 无障碍角色按钮列表（roving tabindex） */
    this._a11yFocusIdx = -1;
    this._a11yRole = null;
    this._data = { role: [], pos: [], vote: [], m: [], k: [], received: [], dim: [] };
    this._edgesUnique = [];
    this._homePosArr = null;     /* 原位位置（详情模式退出恢复用） */
    this._detail = null;         /* 详情状态 { role, idx, star, neighbors, savedCam, slot, ... } */
    this._detailMode = false;
    this._detailEnterAnim = null; /* 阶段3：进入伸展/退出收敛 { t0, started, dur, items } */
    this._detailDrag = null;      /* 阶段④：单星拖拽 { role, nb, anchorX/Y/Z, startX/Y, moved } */
    this._detailReturnAnim = null;/* 阶段④：单星松手弹性回位 { nb, fromX/Y/Z, toX/Y/Z, t0, dur } */
    this._travel = null;         /* 阶段④角色间滑行 { role, idx, movingIdx, startPos, targetPos, camStart, camControl, camEnd, lookStart, lookEnd, newDetail } */
    this._detailSlot = { x: 0, y: 0 };
    this._detailFrameCb = null;  /* 详情每帧回调（motion 更新 DOM 标签） */
    this._detailNeighborCb = null; /* 邻居点击回调（阶段②直接切换，阶段④滑行接口） */
    this._streamPoints = null;   /* 详情流光 Points */

    this._buildDom();
    this._initThree();          /* WebGL 上下文创建失败在此抛出 → 工厂回退 legacy */
    this._bindNav();
    this._buildPanels();
    this._ensureLoop();
  }

  Galaxy3DMap.prototype._buildDom = function () {
    this.container.classList.add("starmap-wrap");
    var canvas = TV.el("div", "starmap-canvas");
    this.canvas = canvas;
    var gl = document.createElement("canvas");
    gl.className = "starmap-gl";
    gl.setAttribute("aria-hidden", "true"); /* 3D 画布无结构语义；键盘与可访问列表见阶段⑥ */
    this.glEl = gl;
    var vignette = TV.el("div", "starmap-vignette");
    this.vignetteEl = vignette;
    canvas.appendChild(gl);
    canvas.appendChild(vignette);
    this.tip = TV.el("div", "star-tip hidden");
    this.tip.setAttribute("role", "status");
    this.emptyBadge = TV.el("div", "map-empty-badge hidden", "0 匹配");
    canvas.appendChild(this.tip);
    canvas.appendChild(this.emptyBadge);
    /* 阶段③ 无障碍（规格第十三节）：3D canvas aria-hidden，旁边放视觉隐藏的角色列表
       （roving tabindex：方向键移动，Enter 进入）。聚焦时 3D 中给该星画一圈细环并显示 tooltip。 */
    var a11y = TV.el("div", "tv-visually-hidden imm-a11y-list");
    a11y.setAttribute("role", "list");
    a11y.setAttribute("aria-label", "角色列表：方向键移动，Enter 进入详情");
    this.a11yList = a11y;
    canvas.appendChild(a11y);
    this.container.appendChild(canvas);
    this.legend = TV.el("div", "map-legend", "");
    this.container.appendChild(this.legend);
    this._bindResize();
  };

  Galaxy3DMap.prototype._initThree = function () {
    var self = this;
    var rect = this._measure();
    var renderer = new THREE.WebGLRenderer({
      canvas: this.glEl, alpha: true, antialias: true,
      powerPreference: "high-performance",
    });
    var ctx = renderer.getContext();
    if (!ctx) throw new Error("no-webgl"); /* 触发工厂回退 */
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(this._capDpr());
    renderer.setSize(rect.w, rect.h, false);
    this.renderer = renderer;
    this.glEl.addEventListener("webglcontextlost", function (ev) {
      ev.preventDefault();
      self._contextLost = true;
      /* 阶段⑥动态回退：运行时真实 context loss 立即回退 legacy（300ms 降级转场）；
         外部已持有的 map 接口经代理继续可用，motion 侧安全结束（见 _fallBackToLegacy） */
      self._fallBackToLegacy("运行时 WebGL 上下文丢失");
    });
    this.glEl.addEventListener("webglcontextrestored", function () {
      /* 回退 legacy 后不再回 3D（上下文恢复无法保证 GPU 资源状态一致） */
      self._contextLost = false;
    });

    var scene = new THREE.Scene();
    this.scene = scene;

    var camera = new THREE.PerspectiveCamera(GALAXY.fovDeg, rect.w / Math.max(1, rect.h), 0.5, 500);
    this.camera = camera;
    this._cam = {
      az: GALAXY.camAz, el: GALAXY.camElDeg * Math.PI / 180, dist: GALAXY.camDist,
      tx: 0, ty: 0, tz: 0,
      velAz: 0, velEl: 0,              /* 松手惯性 */
      dollyTarget: GALAXY.camDist,     /* 滚轮指数缓动目标 */
      reset: null,                     /* 双击复位动画 {t0, from:{...}} */
      dirty: true,
    };
    this._applyCamera();

    /* ---------- 角色星（数据星） ---------- */
    this._roleGeo = new THREE.BufferGeometry();
    this._rolePosArr = new Float32Array(0);
    this._roleAttr = {
      aSize: new Float32Array(0), aColor: new Float32Array(0),
      aPhase: new Float32Array(0), aDim: new Float32Array(0),
      aHover: new Float32Array(0), aFocus: new Float32Array(0),
      aNeighbor: new Float32Array(0), aOthers: new Float32Array(0),
    };
    this._roleUniforms = {
      uTime: { value: 0 },
      uPixelRatio: { value: 1 },
      uViewHeight: { value: rect.h },
      uFovRad: { value: camera.fov * Math.PI / 180 },
      uFocusRange: { value: GALAXY.focusRangeOverview },
      uFocusPos: { value: new THREE.Vector3(0, 0, 0) },
      uBokehMax: { value: 0 },
      uMaxPointPx: { value: GALAXY.maxPointPx },
      uPressF: { value: 0 },
      uCollapse: { value: 0 },
      uReduced: { value: 0 },
      uFogDensity: { value: GALAXY.fogDensity },
      uDetail: { value: 0 },
      uNeighborBoost: { value: 1.2 },
      uNeighborGlowBoost: { value: 1.15 },
      uOthersDim: { value: 0.85 },
    };
    var roleMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: ROLE_VERT, fragmentShader: ROLE_FRAG,
      uniforms: this._roleUniforms,
    });
    this._roleMat = roleMat;
    this._rolePoints = new THREE.Points(this._roleGeo, roleMat);
    this._rolePoints.frustumCulled = false;
    this._rolePoints.renderOrder = 3; /* 阶段3：前景星点渲染在连线（renderOrder 2）之上，避免连线盖住星点核心 */
    scene.add(this._rolePoints);

    /* ---------- 星尘（装饰；一律比角色星更暗更小） ---------- */
    this._dustGeo = new THREE.BufferGeometry();
    this._dustUniforms = {
      uTime: { value: 0 },
      uPixelRatio: { value: 1 },
      uReduced: { value: 0 },
      uFogDensity: { value: GALAXY.fogDensity },
    };
    this._dustMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: DUST_VERT, fragmentShader: DUST_FRAG,
      uniforms: this._dustUniforms,
    });
    this._dustPoints = new THREE.Points(this._dustGeo, this._dustMat);
    this._dustPoints.frustumCulled = false;
    scene.add(this._dustPoints);
    this._buildDust(this._tierCap.dust);

    /* ---------- 星云（沿旋臂，程序 fbm 纹理） ---------- */
    this._nebulaGroup = new THREE.Group();
    scene.add(this._nebulaGroup);
    this._buildNebulae(this._tierCap.nebula);

    /* ---------- 光丝 ribbon（该轮实际消息边；二次贝塞尔 24 段；屏幕空间等宽带状，非 gl.LINES） ---------- */
    this._filGeo = new THREE.BufferGeometry();
    this._filUniforms = {
      uTime: { value: 0 },
      uViewportW: { value: 1 },
      uViewportH: { value: 1 },
      uFlowPeriod: { value: 2.4 },
    };
    this._filMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, depthTest: false,
      blending: THREE.NormalBlending, side: THREE.DoubleSide,
      vertexShader: EDGE_VERT, fragmentShader: EDGE_FRAG,
      uniforms: this._filUniforms,
    });
    this._filMat.extensions = { derivatives: true }; /* 1px 抗锯齿依赖 fwidth */
    this._filMesh = new THREE.Mesh(this._filGeo, this._filMat);
    this._filMesh.frustumCulled = false;
    this._filMesh.renderOrder = 2; /* 连线画在星点/星尘之上（普通 alpha 混合，不叠白） */
    scene.add(this._filMesh);
    /* 动态属性（aAlpha/aWidth/aFlow）+ 静态属性在 render() 一次性分配；
       hover 高亮不再用独立一组 LineSegments，改为同一 ribbon 的逐边动态属性。 */
    this._edgeStatic = null;
    this._edgePairs = [];
    this._edgeBaseAlpha = new Float32Array(0);
    this._edgeHoverCur = new Float32Array(0);
    this._edgeHoverTarget = new Float32Array(0);
    this._dimCur = 0;
    this._dimTarget = 0;
    this._edgeDirty = false;
    this._edgeCfgCache = null;
    this._boxCfgCache = null; /* 阶段2：方块布局常量缓存（boxScale 实时读 params，不缓存） */
    this._hoverEdgeIdx = -1; /* 悬停单条边索引（-1 表示无） */

    /* ---------- 选中环（setSelected/键盘聚焦） ---------- */
    this._ringTex = makeRingTexture();
    var ringMat = new THREE.SpriteMaterial({
      map: this._ringTex, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, opacity: 0,
    });
    this._ringSprite = new THREE.Sprite(ringMat);
    this._ringSprite.visible = false;
    scene.add(this._ringSprite);
    /* 阶段⑥（1080p 20 轮实测：第 2 轮起 textures +1 且不再回落）：聚焦环纹理此前在
       首次显示（键盘聚焦或选中且非电影模式）时才首次渲染上传 GPU 并计入
       renderer.info.memory——总览初始化即预上传（initTexture），首次基线就包含该静态资源，
       不出现“跑一轮后计数变化”。 */
    if (this.renderer && typeof this.renderer.initTexture === "function") {
      try { this.renderer.initTexture(this._ringTex); } catch (e) { /* 环境/纹理未就绪时忽略，不影响功能 */ }
    }
    this._ringRole = null;

    this._resize(rect.w, rect.h);
  };

  Galaxy3DMap.prototype._measure = function () {
    var w = 640, h = 400;
    try {
      var r = this.canvas.getBoundingClientRect();
      if (r && r.width > 4 && r.height > 4) { w = r.width; h = r.height; }
    } catch (e) { /* 保守尺寸 */ }
    return { w: w, h: h };
  };

  /* 阶段⑥：window/document 级监听统一登记，destroy/回退时精确解绑（元素级监听随子树移除释放） */
  Galaxy3DMap.prototype._bindGlobal = function (target, type, fn, opts) {
    target.addEventListener(type, fn, opts);
    this._globalBinds.push({ target: target, type: type, fn: fn, opts: opts });
  };
  Galaxy3DMap.prototype._unbindGlobal = function () {
    var b = this._globalBinds;
    for (var i = 0; i < b.length; i++) {
      try { b[i].target.removeEventListener(b[i].type, b[i].fn, b[i].opts); } catch (e) { /* 忽略 */ }
    }
    this._globalBinds.length = 0;
  };

  Galaxy3DMap.prototype._bindResize = function () {
    var self = this;
    this._bindGlobal(window, "resize", function () {
      if (!self._alive) return;
      var r = self._measure();
      self._resize(r.w, r.h);
    });
    /* 阶段⑥顺手修：页面滚动也改变 canvas 视口矩形——只标脏，下一渲染帧重测一次 */
    this._bindGlobal(window, "scroll", function () {
      if (!self._alive) return;
      self._rectDirty = true;
    }, { passive: true });
  };

  /* canvas 视口矩形缓存（阶段⑥顺手修）：只在 resize/scroll/mount 后重测，不每帧 layout 读 */
  Galaxy3DMap.prototype._measureCanvasRect = function () {
    if (!this._rectDirty && this._canvasRect) return this._canvasRect;
    this._rectDirty = false;
    try { this._canvasRect = this.canvas.getBoundingClientRect(); } catch (e) { this._canvasRect = null; }
    return this._canvasRect;
  };

  /* 对外只读访问（motion 转场需要星屏幕坐标 = rect + 投影） */
  Galaxy3DMap.prototype.canvasRect = function () { return this._measureCanvasRect(); };

  Galaxy3DMap.prototype._resize = function (w, h) {
    if (!this.renderer) return;
    this.renderer.setSize(Math.max(2, w), Math.max(2, h), false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    this._roleUniforms.uViewHeight.value = h;
    this._viewport = { w: w, h: h };
    this._rectDirty = true; /* canvas 尺寸/DOM 位置可能变化：矩形缓存重测 */
    this._dirtyProjections = true;
  };

  Galaxy3DMap.prototype._capDpr = function () {
    var tier = this._effTier();
    var cap = tier === "high" ? 2 : tier === "mid" ? 1.5 : 1;
    var dpr = (typeof window.devicePixelRatio === "number" && isFinite(window.devicePixelRatio))
      ? window.devicePixelRatio : 1;
    this._tierCap.dpr = Math.min(dpr, cap);
    return this._tierCap.dpr;
  };

  Galaxy3DMap.prototype._effTier = function () {
    try {
      if (TV.motion && TV.motion.effTier) return TV.motion.effTier();
    } catch (e) { /* 忽略 */ }
    return "low";
  };

  Galaxy3DMap.prototype._applyTier = function () {
    var tier = this._effTier();
    var dpr = this._capDpr();
    if (this.renderer) this.renderer.setPixelRatio(dpr);
    var dust = tier === "high" ? GALAXY.dustCountHigh : tier === "mid" ? GALAXY.dustCountMid : GALAXY.dustCountLow;
    var nebula = tier === "high" || tier === "mid" ? GALAXY.nebulaHigh : GALAXY.nebulaLow;
    if (dust !== this._tierCap.dust) { this._tierCap.dust = dust; this._buildDust(dust); }
    if (nebula !== this._tierCap.nebula) { this._tierCap.nebula = nebula; this._buildNebulae(nebula); }
    this._roleUniforms.uPixelRatio.value = dpr;
    this._dustUniforms.uPixelRatio.value = dpr;
  };

  /* ---------- 相机（球坐标 → 世界位姿） ---------- */
  Galaxy3DMap.prototype._applyCamera = function () {
    var c = this._cam;
    var el = clamp(c.el, -1.45, 1.45); /* ±83° 安全余量（用户 ±80°） */
    var ce = Math.cos(el);
    this.camera.position.set(
      c.tx + c.dist * ce * Math.sin(c.az),
      c.ty + c.dist * Math.sin(el),
      c.tz + c.dist * ce * Math.cos(c.az)
    );
    this.camera.lookAt(c.tx, c.ty, c.tz);
    c.dirty = false;
    this.zoom = clamp(1 + (118 - c.dist) * 0.012, 0.55, 3.2); /* 旧 zoom 语义兼容 */
    this._dirtyProjections = true;
  };

  /* ---------- 星尘 ---------- */
  Galaxy3DMap.prototype._buildDust = function (count) {
    var rng = mulberry32(0xD0572026);
    var pos = new Float32Array(count * 3);
    var size = new Float32Array(count);
    var color = new Float32Array(count * 3);
    var phase = new Float32Array(count);
    var alpha = new Float32Array(count);
    var i, r, th, y, pick, c;
    for (i = 0; i < count; i++) {
      /* 半径上外密内疏的壳 + 盘内混合，视觉上围绕银河（不落在角色星盘上太集中）；
         dustBulgeFrac 比例改为核球高斯分布（中心隆起可见，验收 1；固定 seed，与 network 无关） */
      if (rng() < GALAXY.dustBulgeFrac) {
        r = 2 + Math.pow(rng(), 1.35) * 24;
        y = gauss(rng) * (2.5 + 4 * Math.exp(-r / 30));
      } else {
        r = 14 + Math.pow(rng(), 0.55) * (GALAXY.dustRadius - 14);
        th = rng() * Math.PI * 2;
        y = (rng() < 0.6 ? gauss(rng) * (2 + 5 * Math.exp(-r / 40)) : gauss(rng) * 22);
      }
      th = rng() * Math.PI * 2;
      pos[i * 3] = r * Math.cos(th);
      pos[i * 3 + 1] = y;
      pos[i * 3 + 2] = r * Math.sin(th);
      var bulgeK = 1 + 0.5 * Math.exp(-r / 26); /* 核球中心适度增亮/增大（衰减到半径 26 之外无差别） */
      size[i] = (GALAXY.dustSizeMin + rng() * GALAXY.dustSizeSpan) * bulgeK;
      alpha[i] = Math.min(0.5, (GALAXY.dustAlphaMin + rng() * GALAXY.dustAlphaSpan) * bulgeK);
      phase[i] = rng();
      pick = rng();
      c = pick < 0.70 ? DUST_COLORS[0] : pick < 0.95 ? DUST_COLORS[1] : DUST_COLORS[2];
      color[i * 3] = c[0]; color[i * 3 + 1] = c[1]; color[i * 3 + 2] = c[2];
    }
    var geo = this._dustGeo;
    geo.attributes.position = new THREE.BufferAttribute(pos, 3);
    geo.attributes.aSize = new THREE.BufferAttribute(size, 1);
    geo.attributes.aColor = new THREE.BufferAttribute(color, 3);
    geo.attributes.aPhase = new THREE.BufferAttribute(phase, 1);
    geo.attributes.aAlpha = new THREE.BufferAttribute(alpha, 1);
    geo.setDrawRange(0, count);
    this._dustCount = count;
  };

  /* ---------- 星云（程序 fbm 纹理；一次性生成） ---------- */
  function makeNebulaTexture(rng, tint) {
    var size = 256;
    var canvas = document.createElement("canvas");
    canvas.width = size; canvas.height = size;
    var ctx = canvas.getContext("2d");
    if (!ctx) return null;
    var img = ctx.createImageData(size, size);
    var data = img.data;
    /* 三层 value noise：每层 8/4/2 格点，smoothstep 双线性插值 */
    var grids = [8, 4, 2];
    var seeds = [];
    for (var g = 0; g < grids.length; g++) {
      var n = grids[g];
      var vals = new Float32Array(n * n);
      for (var i = 0; i < n * n; i++) vals[i] = rng();
      seeds.push({ n: n, vals: vals });
    }
    function noiseAt(level, x, y) {
      var s = seeds[level];
      var n = s.n;
      var gx = x * n, gy = y * n;
      var x0 = Math.floor(gx), y0 = Math.floor(gy);
      var fx = gx - x0, fy = gy - y0;
      var sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
      var v00 = s.vals[(y0 % n) * n + (x0 % n)];
      var v10 = s.vals[(y0 % n) * n + ((x0 + 1) % n)];
      var v01 = s.vals[((y0 + 1) % n) * n + (x0 % n)];
      var v11 = s.vals[((y0 + 1) % n) * n + ((x0 + 1) % n)];
      return (v00 * (1 - sx) + v10 * sx) * (1 - sy) + (v01 * (1 - sx) + v11 * sx) * sy;
    }
    var ox = rng() * 100, oy = rng() * 100;
    var x, y;
    for (y = 0; y < size; y++) {
      for (x = 0; x < size; x++) {
        var px = x / size, py = y / size;
        var v = noiseAt(0, px + ox, py + oy) * 0.55 + noiseAt(1, px * 2 + ox, py * 2 + oy) * 0.30 + noiseAt(2, px * 4 + ox, py * 4 + oy) * 0.15;
        /* 径向衰减：中心亮、边缘渐隐 */
        var dx = px - 0.5, dy = py - 0.5;
        var dd = Math.sqrt(dx * dx + dy * dy) * 2;
        v *= clamp(1 - dd, 0, 1);
        v *= v; /* 压暗中间调，只留最亮云团 */
        var idx = (y * size + x) * 4;
        data[idx] = Math.round(tint[0] * v);
        data[idx + 1] = Math.round(tint[1] * v);
        data[idx + 2] = Math.round(tint[2] * v);
        data[idx + 3] = Math.round(255 * clamp(v, 0, 1));
      }
    }
    ctx.putImageData(img, 0, 0);
    var tex = new THREE.CanvasTexture(canvas);
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    return tex;
  }

  Galaxy3DMap.prototype._buildNebulae = function (count) {
    var group = this._nebulaGroup;
    /* 阶段⑥：重建（档位切换）时及时 dispose 旧星云 Sprite 的材质与 CanvasTexture，
       避免反复升降档累积泄漏（renderer.info.memory.textures 不回落） */
    while (group.children.length) {
      var old = group.children[0];
      group.remove(old);
      try {
        if (old.material) {
          if (old.material.map && old.material.map.dispose) old.material.map.dispose();
          if (old.material.dispose) old.material.dispose();
        }
      } catch (e) { /* 忽略 */ }
    }
    var rng = mulberry32(0x9EB1A);
    /* 两色：靛蓝 #2a3170 / 灰青 #1d3a4a */
    var tints = [[0x2a / 255, 0x31 / 255, 0x70 / 255], [0x1d / 255, 0x3a / 255, 0x4a / 255]];
    for (var i = 0; i < count; i++) {
      var tex = makeNebulaTexture(rng, tints[i % 2]);
      if (!tex) continue;
      var mat = new THREE.SpriteMaterial({
        map: tex, transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending, opacity: 0.05,
      });
      var sp = new THREE.Sprite(mat);
      var arm = i % 3;
      var r = 22 + rng() * 30;
      var th = arm * Math.PI * 2 / 3 + 2.6 * Math.log(1 + r / 8) + (rng() - 0.5) * 0.8;
      sp.position.set(r * Math.cos(th), gauss(rng) * 2.2, r * Math.sin(th));
      var s = 30 + rng() * 40;
      sp.scale.set(s, s, 1);
      group.add(sp);
    }
  };

  /* ---------- 光丝 ribbon 几何（去重边；二次贝塞尔 24 段；向盘面中心微弯；非 gl.LINES） ---------- */
  var FIL_SEG = 24;
  var EDGE_VERT_PER_SEG = 6;   /* 每段一个 quad = 2 三角形 = 6 顶点 */
  var EDGE_PTS = FIL_SEG + 1;  /* 24 段 → 25 个曲线点 */

  /* 端部 taper：两端各 endTaper 弧长从 taperMin 过渡到 1（0.6×→1×），中段恒定 */
  function edgeTaper(t, endTaper, taperMin) {
    if (t < endTaper) return taperMin + (1 - taperMin) * (t / endTaper);
    if (t > 1 - endTaper) return taperMin + (1 - taperMin) * ((1 - t) / endTaper);
    return 1;
  }

  /* 构建 ribbon 静态属性（position/tangent/side/t/color/flowPhase）。
     曲线点切线用中心差分，保证相邻段共享点法向一致，端到端无缝隙。 */
  function buildEdgeRibbon(pairs, colorRgb) {
    var E = pairs.length;
    var vertCount = E * FIL_SEG * EDGE_VERT_PER_SEG;
    var position = new Float32Array(vertCount * 3);
    var tangent = new Float32Array(vertCount * 3);
    var side = new Float32Array(vertCount);
    var tArr = new Float32Array(vertCount);
    var color = new Float32Array(vertCount * 3);
    var flowPhase = new Float32Array(vertCount);
    var curvePts = new Float32Array(E * EDGE_PTS * 3); /* 缓存曲线点，供边拾取投影 */
    var vi = 0;
    for (var i = 0; i < E; i++) {
      var p = pairs[i];
      var ax = p.ax, ay = p.ay, az = p.az, bx = p.bx, by = p.by, bz = p.bz;
      var mx = (ax + bx) / 2, my = (ay + by) / 2, mz = (az + bz) / 2;
      var ml = Math.sqrt(mx * mx + my * my + mz * mz) || 1;
      var bend = ml * 0.10 + 0.8;
      var cx = mx - (mx / ml) * bend, cy = my - (my / ml) * bend, cz = mz - (mz / ml) * bend;
      var pts = new Float32Array(EDGE_PTS * 3);
      for (var j = 0; j < EDGE_PTS; j++) {
        var t = j / FIL_SEG;
        var it = 1 - t;
        pts[j * 3] = it * it * ax + 2 * it * t * cx + t * t * bx;
        pts[j * 3 + 1] = it * it * ay + 2 * it * t * cy + t * t * by;
        pts[j * 3 + 2] = it * it * az + 2 * it * t * cz + t * t * bz;
      }
      var tans = new Float32Array(EDGE_PTS * 3);
      for (var j2 = 0; j2 < EDGE_PTS; j2++) {
        var jm = j2 > 0 ? j2 - 1 : 0;
        var jp = j2 < EDGE_PTS - 1 ? j2 + 1 : EDGE_PTS - 1;
        var tx = pts[jp * 3] - pts[jm * 3];
        var ty = pts[jp * 3 + 1] - pts[jm * 3 + 1];
        var tz = pts[jp * 3 + 2] - pts[jm * 3 + 2];
        var tl = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1;
        tans[j2 * 3] = tx / tl; tans[j2 * 3 + 1] = ty / tl; tans[j2 * 3 + 2] = tz / tl;
      }
      curvePts.set(pts, i * EDGE_PTS * 3);
      var phase = (i * 0.6180339887498949) % 1; /* 黄金比散列：每边流光相位错开 */
      /* 每段 quad（6 顶点，两个三角形；顺序保证 CCW 面向相机） */
      var corners = [[0, -1, 0], [0, 1, 0], [1, -1, 1], [1, -1, 1], [0, 1, 0], [1, 1, 1]];
      for (var s = 0; s < FIL_SEG; s++) {
        for (var c = 0; c < 6; c++) {
          var spec = corners[c];
          var jIdx = s + spec[0];
          var sd = spec[1];
          var tt = (s + spec[2]) / FIL_SEG;
          position[vi * 3] = pts[jIdx * 3];
          position[vi * 3 + 1] = pts[jIdx * 3 + 1];
          position[vi * 3 + 2] = pts[jIdx * 3 + 2];
          tangent[vi * 3] = tans[jIdx * 3];
          tangent[vi * 3 + 1] = tans[jIdx * 3 + 1];
          tangent[vi * 3 + 2] = tans[jIdx * 3 + 2];
          side[vi] = sd;
          tArr[vi] = tt;
          color[vi * 3] = colorRgb[0];
          color[vi * 3 + 1] = colorRgb[1];
          color[vi * 3 + 2] = colorRgb[2];
          flowPhase[vi] = phase;
          vi++;
        }
      }
    }
    return {
      vertCount: vertCount,
      position: position,
      tangent: tangent,
      side: side,
      t: tArr,
      color: color,
      flowPhase: flowPhase,
      curvePts: curvePts,
    };
  }

  /* ---------- 阶段2 详情关系方块 ribbon（贝塞尔弯曲 4%–9%，复用 EDGE_VERT/EDGE_FRAG） ----------
     每条边：起点中心星 → 终点邻居，控制点 = 中点 + 垂直方向偏移（弯曲 = bend × 连线长，确定性方向）。
     返回与 buildEdgeRibbon 同构 + 静态 aWidth/aAlpha/aFlow（详情连线无逐边 hover 过渡）。 */
  function buildBoxRibbon(edges, colorRgb, widthPx) {
    var E = edges.length;
    var vertCount = E * FIL_SEG * EDGE_VERT_PER_SEG;
    var position = new Float32Array(vertCount * 3);
    var tangent = new Float32Array(vertCount * 3);
    var side = new Float32Array(vertCount);
    var tArr = new Float32Array(vertCount);
    var color = new Float32Array(vertCount * 3);
    var flowPhase = new Float32Array(vertCount);
    var width = new Float32Array(vertCount);
    var alphaArr = new Float32Array(vertCount);
    var flow = new Float32Array(vertCount);
    var vi = 0;
    var corners = [[0, -1, 0], [0, 1, 0], [1, -1, 1], [1, -1, 1], [0, 1, 0], [1, 1, 1]];
    for (var i = 0; i < E; i++) {
      var e = edges[i];
      var ax = e.ax, ay = e.ay, az = e.az, bx = e.bx, by = e.by, bz = e.bz;
      var edgeAlpha = (typeof e.alpha === "number" && isFinite(e.alpha)) ? e.alpha : 1;
      /* 连线方向（xy 平面）+ 垂直方向（确定性左/右弯），弯曲在方块平面内可见 */
      var dx = bx - ax, dy = by - ay;
      var dl = Math.sqrt(dx * dx + dy * dy) || 1;
      var nx = -dy / dl, ny = dx / dl; /* 垂直（xy 平面） */
      var bendMag = e.bend * dl;       /* 弯曲 = bend 比例 × 连线长 */
      var sign = e.bendSign >= 0 ? 1 : -1;
      var cx = (ax + bx) / 2 + nx * bendMag * sign;
      var cy = (ay + by) / 2 + ny * bendMag * sign;
      var cz = (az + bz) / 2;
      /* 贝塞尔曲线点（25 点）+ 中心差分切线 */
      var pts = new Float32Array(EDGE_PTS * 3);
      for (var j = 0; j < EDGE_PTS; j++) {
        var t = j / FIL_SEG;
        var it = 1 - t;
        pts[j * 3] = it * it * ax + 2 * it * t * cx + t * t * bx;
        pts[j * 3 + 1] = it * it * ay + 2 * it * t * cy + t * t * by;
        pts[j * 3 + 2] = it * it * az + 2 * it * t * cz + t * t * bz;
      }
      var tans = new Float32Array(EDGE_PTS * 3);
      for (var j2 = 0; j2 < EDGE_PTS; j2++) {
        var jm = j2 > 0 ? j2 - 1 : 0;
        var jp = j2 < EDGE_PTS - 1 ? j2 + 1 : EDGE_PTS - 1;
        var tx = pts[jp * 3] - pts[jm * 3];
        var ty = pts[jp * 3 + 1] - pts[jm * 3 + 1];
        var tz = pts[jp * 3 + 2] - pts[jm * 3 + 2];
        var tl = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1;
        tans[j2 * 3] = tx / tl; tans[j2 * 3 + 1] = ty / tl; tans[j2 * 3 + 2] = tz / tl;
      }
      var phase = (i * 0.6180339887498949) % 1;
      for (var s = 0; s < FIL_SEG; s++) {
        for (var c = 0; c < 6; c++) {
          var spec = corners[c];
          var jIdx = s + spec[0];
          var sd = spec[1];
          var tt = (s + spec[2]) / FIL_SEG;
          position[vi * 3] = pts[jIdx * 3];
          position[vi * 3 + 1] = pts[jIdx * 3 + 1];
          position[vi * 3 + 2] = pts[jIdx * 3 + 2];
          tangent[vi * 3] = tans[jIdx * 3];
          tangent[vi * 3 + 1] = tans[jIdx * 3 + 1];
          tangent[vi * 3 + 2] = tans[jIdx * 3 + 2];
          side[vi] = sd;
          tArr[vi] = tt;
          color[vi * 3] = colorRgb[0];
          color[vi * 3 + 1] = colorRgb[1];
          color[vi * 3 + 2] = colorRgb[2];
          flowPhase[vi] = phase;
          width[vi] = widthPx;
          alphaArr[vi] = edgeAlpha;
          flow[vi] = 0;
          vi++;
        }
      }
    }
    return {
      vertCount: vertCount, position: position, tangent: tangent, side: side,
      t: tArr, color: color, flowPhase: flowPhase,
      width: width, alpha: alphaArr, flow: flow,
    };
  }

  /* ---------- 选中环纹理 ---------- */
  function makeRingTexture() {
    var c = document.createElement("canvas");
    c.width = 64; c.height = 64;
    var ctx = c.getContext("2d");
    if (!ctx) return null;
    ctx.strokeStyle = "rgba(255,243,220,0.95)";
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(32, 32, 28, 0, Math.PI * 2);
    ctx.stroke();
    var tex = new THREE.CanvasTexture(c);
    return tex;
  }

  /* ---------- 连线 ribbon 集中参数读取（阶段1 交付步①） ---------- */
  Galaxy3DMap.prototype._edgeCfg = function () {
    if (this._edgeCfgCache) return this._edgeCfgCache;
    var d = {
      widthPx: 1.25, alpha: 0.16, alphaMin: 0.07, alphaHover: 0.9, widthHoverPx: 1.9,
      hoverFadeMs: 160, hoverOutMs: 220, neighborBoost: 1.2, neighborGlowBoost: 1.15,
      othersDim: 0.85, flowPeriodSec: 2.4, pickDistancePx: 8, endTaper: 0.08, taperMin: 0.6,
      color: 0x9fb4d9,
    };
    try {
      if (TV.motion && TV.motion.edge) {
        var e = TV.motion.edge;
        for (var k in d) { if (e[k] !== undefined && isFinite(e[k])) d[k] = e[k]; }
      }
    } catch (err) { /* 忽略 */ }
    this._edgeCfgCache = d;
    return d;
  };
  Galaxy3DMap.prototype._edgeAlphaParam = function () {
    try {
      if (TV.motion && TV.motion.params && isFinite(TV.motion.params.edgeAlpha)) {
        return TV.motion.params.edgeAlpha;
      }
    } catch (e) { /* 忽略 */ }
    return this._edgeCfg().alpha;
  };
  /* ---------- 关系方块集中参数读取（阶段2 交付步②；boxScale 实时读 params，布局常量缓存） ---------- */
  Galaxy3DMap.prototype._boxScale = function () {
    try {
      if (TV.motion && TV.motion.params && isFinite(TV.motion.params.boxScale)) return TV.motion.params.boxScale;
      if (TV.motion && TV.motion.box && isFinite(TV.motion.box.scale)) return TV.motion.box.scale;
    } catch (e) { /* 忽略 */ }
    return 1.0;
  };
  /* 阶段⑤：详情相机在中心星平面（距离 boxCamDist）处的实际可见世界半高。
     fov 是垂直视场角，aspect=1 时水平半宽 = 垂直半高 = boxCamDist·tan(fov/2)。
     布局半径/safeRadius 的比例（rRange/safeRadius 配置值）以此换算成世界单位。 */
  Galaxy3DMap.prototype._detailVisibleHalf = function () {
    var fov = (this.camera && isFinite(this.camera.fov)) ? this.camera.fov : GALAXY.fovDeg;
    return DETAIL.boxCamDist * Math.tan(fov * Math.PI / 360);
  };
  Galaxy3DMap.prototype._boxCfg = function () {
    if (this._boxCfgCache) return this._boxCfgCache;
    var d = {
      minAngleDeg: DETAIL.boxMinAngleDeg, edgeLenDiff: DETAIL.boxEdgeLenDiff,
      minSpacingPx: DETAIL.boxMinSpacingPx,
      rRange: DETAIL.boxRRange.slice(), rJitter: DETAIL.boxRJitter.slice(),
      zRange: DETAIL.boxZRange, safeRadius: DETAIL.boxSafeRadius,
      bendRange: [DETAIL.boxBendMin, DETAIL.boxBendMax],
      breathPeriodSec: [DETAIL.boxBreathPeriodMin, DETAIL.boxBreathPeriodMax],
      dragReturnMs: DETAIL.orbitReturnMs, orbitAzMaxDeg: 25, orbitElMaxDeg: 15,
      glowColor: DETAIL.boxGlowColor, glowAlpha: DETAIL.boxGlowAlpha,
    };
    try {
      if (TV.motion && TV.motion.box) {
        var b = TV.motion.box;
        if (isFinite(b.minAngleDeg)) d.minAngleDeg = b.minAngleDeg;
        if (isFinite(b.edgeLenDiff)) d.edgeLenDiff = b.edgeLenDiff;
        if (isFinite(b.minSpacingPx)) d.minSpacingPx = b.minSpacingPx;
        if (Array.isArray(b.rRange) && b.rRange.length === 2) d.rRange = b.rRange.slice();
        if (Array.isArray(b.rJitter) && b.rJitter.length === 2) d.rJitter = b.rJitter.slice();
        if (isFinite(b.zRange)) d.zRange = b.zRange;
        if (isFinite(b.safeRadius)) d.safeRadius = b.safeRadius;
        if (Array.isArray(b.bendRange) && b.bendRange.length === 2) d.bendRange = b.bendRange.slice();
        if (Array.isArray(b.breathPeriodSec) && b.breathPeriodSec.length === 2) d.breathPeriodSec = b.breathPeriodSec.slice();
        if (isFinite(b.dragReturnMs)) d.dragReturnMs = b.dragReturnMs;
        if (isFinite(b.orbitAzMaxDeg)) d.orbitAzMaxDeg = b.orbitAzMaxDeg;
        if (isFinite(b.orbitElMaxDeg)) d.orbitElMaxDeg = b.orbitElMaxDeg;
        if (isFinite(b.glowAlpha)) d.glowAlpha = b.glowAlpha;
      }
    } catch (err) { /* 忽略 */ }
    /* 阶段⑤：rRange/safeRadius 配置为 visibleHalf 比例，此处换算为世界单位（下游布局/推开/长度差/硬边界/拖拽均用世界单位）。 */
    var half = this._detailVisibleHalf();
    if (half > 0) {
      d.rRange = [d.rRange[0] * half, d.rRange[1] * half];
      d.safeRadius = d.safeRadius * half;
    }
    this._boxCfgCache = d;
    return d;
  };
  /* QA 滑杆「方块大小」：实时缩放方块尺寸并触发小场景 resize（重新布局 + resize canvas） */
  Galaxy3DMap.prototype.applyBoxScale = function () {
    if (!this._detailMode || !this._detail) return;
    var scale = this._boxScale();
    /* 重新按新 scale 布局邻居 + 重建连线（确定性哈希，同一角色结果稳定） */
    this._relayoutBox();
    this._dirtyProjections = true;
    this._ensureLoop();
  };
  /* 重新布局方块（boxScale 变化 / resize 触发）：重排邻居 + 写位置 + 重建 ribbon 连线 */
  Galaxy3DMap.prototype._relayoutBox = function () {
    if (!this._detailMode || !this._detail) return;
    var d = this._detail;
    this._layoutBoxNeighbors(d.role, d.star, d.neighbors);
    this._writeDetailPositions(d.neighbors);
    this._buildNeighborLines(d.role, d.neighbors);
  };
  /* 依据每边 hover 强度与全局压暗强度，填充 ribbon 动态属性（aAlpha/aWidth/aFlow）。
     公式保证：关联边（h=1）→ alphaHover/加宽/流光；非关联边（h=0）→ base×othersDim 压暗；
     淡化边（base=0）任何情况下不亮。fade 统一在电影转场淡出。 */
  Galaxy3DMap.prototype._fillEdgeDyn = function (aAlpha, aWidth, aFlow) {
    var pairs = this._edgePairs;
    var stat = this._edgeStatic;
    if (!pairs || !pairs.length || !stat) return;
    var baseArr = this._edgeBaseAlpha;
    var hoverCur = this._edgeHoverCur;
    var dimCur = this._dimCur;
    var ecfg = this._edgeCfg();
    var dpr = this._tierCap.dpr || 1;
    var widthPx = this._edgeWidthPx * dpr;
    var widthHoverPx = this._edgeWidthHoverPx * dpr;
    var alphaHover = this._edgeAlphaHover;
    var othersDim = this._edgeOthersDim;
    var fade = (this._edgeFade !== undefined) ? this._edgeFade : (this._cinematic ? 0 : 1);
    var per = this._edgeVertPerPair || (FIL_SEG * EDGE_VERT_PER_SEG);
    var othersFactor = 1 - (1 - othersDim) * dimCur;
    for (var i = 0; i < pairs.length; i++) {
      var h = hoverCur[i];
      var base = baseArr[i];
      var alpha = (base * (1 - h) * othersFactor + alphaHover * h) * fade;
      var wpx = widthPx * (1 - h) + widthHoverPx * h;
      for (var k = 0; k < per; k++) {
        var idx = i * per + k;
        var taper = edgeTaper(stat.t[idx], ecfg.endTaper, ecfg.taperMin);
        aAlpha[idx] = alpha;
        aWidth[idx] = wpx * taper;
        aFlow[idx] = h;
      }
    }
  };

  /* ---------- 渲染数据 ---------- */
  Galaxy3DMap.prototype.render = function (network, opts) {
    opts = opts || {};
    var self = this;
    this.network = network;
    this.filterRoles = opts.filterRoles || null;
    this.matchCount = (opts.matchCount !== undefined) ? opts.matchCount : null;
    var dim = function (role) { return self.filterRoles && !self.filterRoles.has(role); };

    var nodes = network.nodes || [];
    var edges = network.edges || [];
    var n = nodes.length;
    var posArr = new Float32Array(n * 3);
    var sizeArr = new Float32Array(n);
    var colorArr = new Float32Array(n * 3);
    var phaseArr = new Float32Array(n);
    var dimArr = new Float32Array(n);
    var hoverArr = new Float32Array(n);
    var focusArr = new Float32Array(n);
    var neighborArr = new Float32Array(n);
    var othersArr = new Float32Array(n);
    var rng = mulberry32(0x40E5A1E);
    var cssA = cssVarColor("--star-node-a", "#cdd6e8");
    var cssB = cssVarColor("--star-node-b", "#9dc4ff");
    var colA = cssColorToVec3(cssA, [0.8, 0.84, 0.9]);
    var colB = cssColorToVec3(cssB, [0.62, 0.77, 1.0]);
    var data = { role: [], pos: [], vote: [], m: [], k: [], received: [], dim: [] };
    var nodeIndex = {};
    var i, node, role, k;
    for (i = 0; i < n; i++) {
      node = nodes[i];
      role = node.role;
      nodeIndex[role] = i;
      var pos = slotPos(role, [0, 0, 0]);
      posArr[i * 3] = pos[0]; posArr[i * 3 + 1] = pos[1]; posArr[i * 3 + 2] = pos[2];
      var m = isFinite(node.m) ? node.m : 0;
      sizeArr[i] = GALAXY.roleCoreR * (1 + Math.min(m, 8) * GALAXY.roleCoreK);
      var col = node.vote === "B" ? colB : colA;
      colorArr[i * 3] = col[0]; colorArr[i * 3 + 1] = col[1]; colorArr[i * 3 + 2] = col[2];
      phaseArr[i] = rng();
      dimArr[i] = dim(role) ? 0 : 1;
      hoverArr[i] = 0; focusArr[i] = 0; neighborArr[i] = 0; othersArr[i] = 0;
      data.role.push(role);
      data.pos.push({ x: pos[0], y: pos[1], z: pos[2] });
      data.vote.push(node.vote);
      data.m.push(m);
      data.k.push(node.k);
      data.received.push(node.received);
      data.dim.push(dimArr[i]);
    }
    this._data = data;
    this._nodeIndex = nodeIndex;

    var geo = this._roleGeo;
    geo.attributes.position = new THREE.BufferAttribute(posArr, 3);
    geo.attributes.aSize = new THREE.BufferAttribute(sizeArr, 1);
    geo.attributes.aColor = new THREE.BufferAttribute(colorArr, 3);
    geo.attributes.aPhase = new THREE.BufferAttribute(phaseArr, 1);
    geo.attributes.aDim = new THREE.BufferAttribute(dimArr, 1);
    geo.attributes.aHover = new THREE.BufferAttribute(hoverArr, 1);
    geo.attributes.aFocus = new THREE.BufferAttribute(focusArr, 1);
    geo.attributes.aNeighbor = new THREE.BufferAttribute(neighborArr, 1);
    geo.attributes.aOthers = new THREE.BufferAttribute(othersArr, 1);
    geo.setDrawRange(0, n);
    this._roleAttr = {
      aSize: sizeArr, aColor: colorArr, aPhase: phaseArr,
      aDim: dimArr, aHover: hoverArr, aFocus: focusArr, aNeighbor: neighborArr, aOthers: othersArr,
    };
    this._roleCount = n;

    /* 光丝 ribbon：唯一 sender↔receiver 对（总览一条）；
       filterRoles 淡化语义：两端淡化 alpha=0，一端淡化 ×0.3（不损票色）。
       baseAlpha 含滑杆 edgeAlpha；E>200 时 baseAlpha = max(alphaMin, alpha·√(200/E))。 */
    var ecfg = this._edgeCfg();
    var edgeAlphaParam = this._edgeAlphaParam();
    var baseAlpha = edgeAlphaParam;
    var fc = ecfg.color;
    var fr = ((fc >> 16) & 255) / 255, fg = ((fc >> 8) & 255) / 255, fb = (fc & 255) / 255;
    var seen = {};
    var pairs = [];
    edges.forEach(function (edge) {
      var a = edge.sender, b = edge.receiver;
      var key = a < b ? a + ">" + b : b + ">" + a;
      if (seen[key]) return;
      seen[key] = true;
      if (nodeIndex[a] === undefined || nodeIndex[b] === undefined) return;
      var pa = data.pos[nodeIndex[a]], pb = data.pos[nodeIndex[b]];
      var dimA = dimArr[nodeIndex[a]] === 0;
      var dimB = dimArr[nodeIndex[b]] === 0;
      var dimF = dimA && dimB ? 0 : (dimA || dimB ? 0.3 : 1);
      pairs.push({ ax: pa.x, ay: pa.y, az: pa.z, bx: pb.x, by: pb.y, bz: pb.z, a: a, b: b, dim: dimF, dimA: dimA, dimB: dimB, count: edge.count });
    });
    var edgeCount = pairs.length;
    if (edgeCount > 200) baseAlpha = Math.max(ecfg.alphaMin, edgeAlphaParam * Math.sqrt(200 / edgeCount));
    this._edgesUnique = pairs;
    this._edgePairs = pairs;
    this._edgeStatic = buildEdgeRibbon(pairs, [fr, fg, fb]);
    this._edgeBaseAlpha = new Float32Array(edgeCount);
    for (i = 0; i < edgeCount; i++) this._edgeBaseAlpha[i] = pairs[i].dim * baseAlpha;
    this._edgeHoverCur = new Float32Array(edgeCount);
    this._edgeHoverTarget = new Float32Array(edgeCount);
    this._dimCur = 0;
    this._dimTarget = 0;
    this._edgeDirty = false;
    this._edgeAlphaHover = ecfg.alphaHover;
    this._edgeWidthPx = ecfg.widthPx;
    this._edgeWidthHoverPx = ecfg.widthHoverPx;
    this._edgeOthersDim = ecfg.othersDim;
    this._edgeVertPerPair = FIL_SEG * EDGE_VERT_PER_SEG;
    this._edgeFade = 1; /* 阶段3 修复：重建 ribbon 时复位光丝淡出，避免进出详情/切轮次后 _edgeFade 残留小值导致连线持续变浅 */
    var vertCount = this._edgeStatic.vertCount;
    var aAlpha = new Float32Array(vertCount);
    var aWidth = new Float32Array(vertCount);
    var aFlow = new Float32Array(vertCount);
    this._fillEdgeDyn(aAlpha, aWidth, aFlow);
    var edgeDpr = this._tierCap.dpr || 1;
    this._filUniforms.uViewportW.value = Math.max(1, (this._viewport ? this._viewport.w : 640) * edgeDpr);
    this._filUniforms.uViewportH.value = Math.max(1, (this._viewport ? this._viewport.h : 400) * edgeDpr);
    this._filUniforms.uFlowPeriod.value = ecfg.flowPeriodSec;
    this._roleUniforms.uNeighborBoost.value = ecfg.neighborBoost;
    this._roleUniforms.uNeighborGlowBoost.value = ecfg.neighborGlowBoost;
    this._roleUniforms.uOthersDim.value = ecfg.othersDim;
    var fgeo = this._filGeo;
    fgeo.attributes.position = new THREE.BufferAttribute(this._edgeStatic.position, 3);
    fgeo.attributes.aTangent = new THREE.BufferAttribute(this._edgeStatic.tangent, 3);
    fgeo.attributes.aSide = new THREE.BufferAttribute(this._edgeStatic.side, 1);
    fgeo.attributes.aT = new THREE.BufferAttribute(this._edgeStatic.t, 1);
    fgeo.attributes.aColor = new THREE.BufferAttribute(this._edgeStatic.color, 3);
    fgeo.attributes.aFlowPhase = new THREE.BufferAttribute(this._edgeStatic.flowPhase, 1);
    fgeo.attributes.aAlpha = new THREE.BufferAttribute(aAlpha, 1);
    fgeo.attributes.aWidth = new THREE.BufferAttribute(aWidth, 1);
    fgeo.attributes.aFlow = new THREE.BufferAttribute(aFlow, 1);
    fgeo.setDrawRange(0, vertCount);
    this._filCount = vertCount;

    /* 无障碍代理节点（兼容层：motion.js 等旧接口读取） */
    this._nodes = {};
    for (i = 0; i < n; i++) {
      this._nodes[data.role[i]] = this._makeNodeProxy(data.role[i], i);
    }

    /* 无障碍列表（规格第十三节）：每项 role=button，roving tabindex，方向键移动，Enter 进入。
       aria-label 沿用现有 tooltip 数据文案（票/m/当轮收件/轮次·条件），数值全部可追溯 network。 */
    TV.clear(this.a11yList);
    this._a11yItems = [];
    this._a11yFocusIdx = n ? 0 : -1;
    var tStr = "t" + (network.t !== undefined ? network.t : "?") + " · " + TV.label("beta" + (network.beta !== undefined ? network.beta : "?"));
    for (i = 0; i < n; i++) {
      this._a11yItems.push(this._makeA11yButton(i, tStr));
    }
    if (this._a11yItems[0]) this._a11yItems[0].setAttribute("tabindex", "0");

    var matched = this.filterRoles ? countTrue(data.dim) : n;
    var empty = this.filterRoles && matched === 0;
    this.emptyBadge.classList.toggle("hidden", !empty);
    this._renderLegend(empty, matched);
    this._applyHighlight();
    this._rendered = true;
    this._dirtyProjections = true;
    this._applyTier();
    if (!this._calibDone) {
      /* 初始校准仅首次窗口（审查后语义）：完成后不因后续 render/筛选重置初档（手动档仍最高优先）；
         首窗进行中遇数据变化则重新实测（负载已变，旧样本失效） */
      this._calibRemaining = 90;
      this._calibIntervals.length = 0;
      this._calibPrevTs = -1;
      this._calibSummary = null;
    }
  };

  function countTrue(dimArr) {
    var n = 0;
    for (var i = 0; i < dimArr.length; i++) if (dimArr[i]) n++;
    return n;
  }

  Galaxy3DMap.prototype._renderLegend = function (empty, matched) {
    var total = this.network && isFinite(this.network.nodes.length) ? this.network.nodes.length : "?";
    this.legend.textContent =
      "节点位置仅排版（银河布局固定，不代表信息或关系）；连线是该轮实际消息，不代表社交关系。" +
      "冷白点＝该轮投 A，蓝白点＝投 B，星点大小＝信息量 m。" +
      "拖拽旋转视角、滚轮缩放、右键拖拽平移、双击复位。" +
      (this.filterRoles
        ? (empty
          ? "当前筛选 0 匹配（共 " + total + " 人，仅筛选收窄；图中为淡化的背景星）。"
          : "淡化＝不符合当前筛选（匹配 " + matched + " 人）。")
        : "点星点看角色详情。");
  };

  /* 轻量节点代理：提供旧接口所需的最小能力（getBoundingClientRect/querySelector/focus） */
  Galaxy3DMap.prototype._makeNodeProxy = function (role, idx) {
    var self = this;
    var voteVar = this._data.vote[idx] === "B" ? "var(--star-node-b)" : "var(--star-node-a)";
    var proxy = {
      dataset: { role: role },
      role: role,
      getBoundingClientRect: function () {
        var p = self._projected[role];
        if (p && p.rect) return p.rect;
        var r = self.canvas.getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
      },
      querySelector: function (sel) {
        if (sel === "circle.core" || sel === "circle") {
          return { getAttribute: function (name) { return name === "fill" ? voteVar : null; } };
        }
        return null;
      },
      focus: function () { try { self.setSelected(role); } catch (e) { /* 忽略 */ } },
      addEventListener: function () { /* 兼容空实现 */ },
    };
    return proxy;
  };

  /* ---------- 无障碍列表（roving tabindex；方向键移动，Enter 进入；聚焦细环 + tooltip） ---------- */
  Galaxy3DMap.prototype._makeA11yButton = function (idx, tStr) {
    var self = this;
    var role = this._data.role[idx];
    var btn = TV.el("button", "imm-a11y-item");
    btn.type = "button";
    btn.setAttribute("role", "button");
    btn.setAttribute("tabindex", "-1");
    btn.setAttribute("aria-label",
      TV.roleShort(role) + "，票 " + this._data.vote[idx] +
      "，信息量 m " + this._data.m[idx] +
      "，当轮收件 " + this._data.received[idx] +
      "，" + tStr);
    btn.addEventListener("focus", function () { self._a11yFocus(idx); });
    btn.addEventListener("blur", function () { self._a11yBlur(); });
    btn.addEventListener("click", function () {
      self.setSelected(role);
      if (self.onSelect) self.onSelect(role);
    });
    btn.addEventListener("keydown", function (ev) {
      var k = ev.key;
      if (k === "ArrowDown" || k === "ArrowRight") { ev.preventDefault(); self._a11yMove(idx + 1); }
      else if (k === "ArrowUp" || k === "ArrowLeft") { ev.preventDefault(); self._a11yMove(idx - 1); }
      else if (k === "Home") { ev.preventDefault(); self._a11yMove(0); }
      else if (k === "End") { ev.preventDefault(); self._a11yMove(self._a11yItems.length - 1); }
      /* Enter/Space 默认触发 click → onSelect */
    });
    this.a11yList.appendChild(btn);
    return btn;
  };
  Galaxy3DMap.prototype._a11yMove = function (idx) {
    var items = this._a11yItems;
    if (!items.length) return;
    idx = clamp(idx, 0, items.length - 1);
    if (this._a11yFocusIdx >= 0 && items[this._a11yFocusIdx]) {
      items[this._a11yFocusIdx].setAttribute("tabindex", "-1");
    }
    this._a11yFocusIdx = idx;
    items[idx].setAttribute("tabindex", "0");
    if (items[idx].focus) items[idx].focus();
  };
  Galaxy3DMap.prototype._a11yFocus = function (idx) {
    /* 聚焦：3D 中给该星画一圈细环并显示 tooltip（沿用现有 tooltip 内容与样式）；
       三源联动：键盘聚焦与鼠标悬停同效果（连线高亮 + 邻居提亮 + 其余压暗）。 */
    var role = this._data.role[idx];
    this._a11yRole = role;
    this._applyHighlight();
    this._showTipFor(role);
  };
  Galaxy3DMap.prototype._a11yBlur = function () {
    this._a11yRole = null;
    this._applyHighlight(); /* 恢复选中环/悬停状态 */
    this._hideTip();
  };

  /* 详情键盘聚焦（motion 详情邻居隐藏列表调用）：等价悬停高亮，名字标签随 hover 路径显示 */
  Galaxy3DMap.prototype.setDetailFocus = function (role) {
    this.hoverRole = role || null;
    this._setDetailHover(this.hoverRole);
  };

  /* ---------- 高亮（hover / selected / 键盘聚焦 / 无障碍列表三源联动） ---------- */
  Galaxy3DMap.prototype._applyHighlight = function () {
    if (!this._rendered || !this._nodeIndex) return; /* render 之前无数据，忽略 */
    if (this._detailMode) { this._updateRing(); return; } /* 详情模式 aFocus/aNeighbor 由 _applyDetailHighlight 管理 */
    var role = this.hoverRole || this._a11yRole || this.selectedRole;
    var attr = this._roleAttr;
    if (!attr.aHover || !attr.aNeighbor || !attr.aOthers) return;
    var idx = role !== null && role !== undefined ? this._nodeIndex[role] : undefined;
    var hasHover = idx !== undefined;
    var nbSet = null;
    if (hasHover) {
      nbSet = {};
      for (var e = 0; e < this._edgePairs.length; e++) {
        var ep = this._edgePairs[e];
        if (ep.a === role) nbSet[ep.b] = true;
        else if (ep.b === role) nbSet[ep.a] = true;
      }
    }
    for (var i = 0; i < this._roleCount; i++) {
      var r = this._data.role[i];
      var isHover = idx !== undefined && i === idx;
      var isNb = hasHover && !isHover && nbSet && nbSet[r] === true;
      attr.aHover[i] = isHover ? 1 : 0;
      attr.aFocus[i] = this._cin && this._cin.role === r ? 1 : 0;
      attr.aNeighbor[i] = isNb ? 1 : 0;
      attr.aOthers[i] = hasHover && !isHover && !isNb ? 1 : 0;
    }
    this._roleGeo.attributes.aHover.needsUpdate = true;
    this._roleGeo.attributes.aFocus.needsUpdate = true;
    this._roleGeo.attributes.aNeighbor.needsUpdate = true;
    this._roleGeo.attributes.aOthers.needsUpdate = true;
    this._setEdgeHoverTarget(role);
    this._updateRing();
  };

  /* 逐边悬停目标：关联边（非淡化）→1，其余 →0；全局压暗目标 = 是否存在悬停 */
  Galaxy3DMap.prototype._setEdgeHoverTarget = function (role) {
    if (!this._edgePairs || !this._edgePairs.length) return;
    for (var i = 0; i < this._edgePairs.length; i++) {
      var p = this._edgePairs[i];
      var assoc = !!role && (p.a === role || p.b === role) && p.dim >= 1;
      this._edgeHoverTarget[i] = assoc ? 1 : 0;
    }
    this._dimTarget = role ? 1 : 0;
    this._edgeDirty = true;
    this._ensureLoop();
  };

  /* 每帧推进连线 hover 过渡（160ms 渐入 / 220ms 恢复），并把结果写入 ribbon 动态属性；
     返回是否仍在过渡（供帧率节流判断保持 60fps）。流光时间 uTime 恒推进（悬停时持续播放）。 */
  Galaxy3DMap.prototype._updateEdgeAnim = function (dtSec) {
    var cfg = this._edgeCfg();
    var anim = false;
    var E = this._edgeHoverCur ? this._edgeHoverCur.length : 0;
    for (var i = 0; i < E; i++) {
      var cur = this._edgeHoverCur[i];
      var tgt = this._edgeHoverTarget ? this._edgeHoverTarget[i] : 0;
      if (Math.abs(cur - tgt) > 0.001) {
        var tau = (tgt > cur ? cfg.hoverFadeMs : cfg.hoverOutMs) / 1000;
        var k = Math.exp(-dtSec / tau);
        this._edgeHoverCur[i] = lerp(tgt, cur, k);
        anim = true;
      } else {
        this._edgeHoverCur[i] = tgt;
      }
    }
    if (Math.abs(this._dimCur - this._dimTarget) > 0.001) {
      var tau2 = (this._dimTarget > this._dimCur ? cfg.hoverFadeMs : cfg.hoverOutMs) / 1000;
      var k2 = Math.exp(-dtSec / tau2);
      this._dimCur = lerp(this._dimTarget, this._dimCur, k2);
      anim = true;
    } else {
      this._dimCur = this._dimTarget;
    }
    if (anim || this._edgeDirty) {
      var geo = this._filGeo;
      if (geo && geo.attributes.aAlpha) {
        this._fillEdgeDyn(geo.attributes.aAlpha.array, geo.attributes.aWidth.array, geo.attributes.aFlow.array);
        geo.attributes.aAlpha.needsUpdate = true;
        geo.attributes.aWidth.needsUpdate = true;
        geo.attributes.aFlow.needsUpdate = true;
      }
      this._edgeDirty = false;
    }
    this._filUniforms.uTime.value = this._simT;
    return anim;
  };

  Galaxy3DMap.prototype._updateRing = function () {
    /* 键盘聚焦优先（细环跟随焦点星），否则跟随选中星 */
    var role = this._a11yRole || (this.selectedRole && !this._cin ? this.selectedRole : null);
    if (!role) {
      this._ringSprite.visible = false;
      this._ringRole = null;
      return;
    }
    this._ringRole = role;
    this._ringSprite.visible = true;
  };

  Galaxy3DMap.prototype.setSelected = function (role) {
    this.selectedRole = role;
    this._applyHighlight();
  };

  /* ---------- tooltip（沿用现有内容与样式） ---------- */
  Galaxy3DMap.prototype._tipContent = function (node) {
    var tip = this.tip;
    TV.clear(tip);
    tip.appendChild(TV.el("div", "tip-role", TV.roleShort(node.role)));
    var dl = document.createElement("dl");
    var rows = [
      ["已接触不同信息（k）", String(node.k)],
      [TV.label("m"), String(node.m)],
      ["当轮收件", String(node.received)],
      ["票", node.vote],
      ["轮次 / 条件", "t" + (this.network ? this.network.t : "?") + " · " + TV.label("beta" + (this.network ? this.network.beta : "?"))],
    ];
    rows.forEach(function (pair) {
      dl.appendChild(TV.el("dt", null, pair[0]));
      dl.appendChild(TV.el("dd", null, pair[1]));
    });
    tip.appendChild(dl);
  };

  Galaxy3DMap.prototype._showTipFor = function (role) {
    var p = this._projected[role];
    if (!p) return;
    var idx = this._nodeIndex[role];
    var node = { role: role, k: this._data.k[idx], m: this._data.m[idx], received: this._data.received[idx], vote: this._data.vote[idx] };
    this._tipContent(node);
    var tip = this.tip;
    tip.classList.remove("hidden");
    var rect = this._viewport ? { width: this._viewport.w, height: this._viewport.h } : this._measure();
    var left = p.x + 14;
    var top = p.y - 48;
    if (left + 250 > rect.width) left = p.x - 264;
    if (top < 4) top = 4;
    if (top + 130 > rect.height) top = rect.height - 134;
    tip.style.left = Math.max(4, left) + "px";
    tip.style.top = Math.max(4, top) + "px";
  };

  Galaxy3DMap.prototype._hideTip = function () {
    this.tip.classList.add("hidden");
  };

  /* ---------- 投影缓存（每帧更新；拾取/tooltip/兼容层共用） ----------
     阶段⑥待办顺手修（本轮完成）：不再每渲染帧 getBoundingClientRect（缓存到
     resize/scroll/mount 事件）且不重建数组/角色投影对象（按 role 预分配复用）。 */
  Galaxy3DMap.prototype._updateProjections = function () {
    if (!this._rendered) return;
    if (!this._dirtyProjections) return;
    this._dirtyProjections = false;
    var cam = this.camera;
    if (cam.updateMatrixWorld) cam.updateMatrixWorld(); /* setViewOffset/详情位姿后投影矩阵必须最新 */
    var scalePx = this._viewport.h / (2 * Math.tan(cam.fov * Math.PI / 360));
    var vw = this._viewport.w, vh = this._viewport.h;
    var data = this._data;
    /* 渲染位置以 geo.attributes.position 为准（详情模式邻居为临时排布，_data.pos 是原位） */
    var posArr = this._roleGeo.attributes.position ? this._roleGeo.attributes.position.array : null;
    if (!posArr) return;
    var rect = this._measureCanvasRect();
    var tv = this._tmpV;
    for (var i = 0; i < this._roleCount; i++) {
      var role = data.role[i];
      var p = this._projByRole[role];
      if (!p) { p = { role: role, x: 0, y: 0, r: 0, behind: false, rect: null }; this._projByRole[role] = p; }
      var px = posArr[i * 3], py = posArr[i * 3 + 1], pz = posArr[i * 3 + 2];
      tv.set(px, py, pz).project(cam);
      var x = (tv.x * 0.5 + 0.5) * vw;
      var y = (-tv.y * 0.5 + 0.5) * vh;
      var behind = tv.z > 1;
      var rpx = 0;
      if (!behind && this._roleAttr.aSize) {
        var dx = cam.position.x - px, dy = cam.position.y - py, dz = cam.position.z - pz;
        var dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
        rpx = this._roleAttr.aSize[i] * scalePx / dist;
      }
      p.x = x; p.y = y; p.r = Math.max(2.5, rpx); p.behind = behind;
      if (rect) {
        if (!p.rect) p.rect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
        p.rect.left = rect.left + x - rpx;
        p.rect.top = rect.top + y - rpx;
        p.rect.right = rect.left + x + rpx;
        p.rect.bottom = rect.top + y + rpx;
        p.rect.width = rpx * 2;
        p.rect.height = rpx * 2;
      }
      this._projList[i] = p;
      this._projected[role] = p; /* 同一复用对象别名，拾取/tooltip/兼容层引用不变 */
    }
    this._projList.length = this._roleCount;
  };

  /* ---------- 导航（轨道旋转/滚轮缩放/平移/双击复位/拾取） ---------- */
  Galaxy3DMap.prototype._bindNav = function () {
    var self = this;
    var canvas = this.canvas;
    var gl = this.glEl;

    var pointers = new Map();   /* pointerId → {x, y} */
    var drag = null;            /* {mode:"rotate"|"pan", x, y, moved, t0, lastT, velAz, velEl} */
    var lastPick = { t: 0, x: 0, y: 0 }; /* 双击抑制：第二次单击让位给 dblclick 复位 */

    function beginDrag(ev) {
      if (self._motionLocked()) return;
      if (drag) return;
      if (self._detailMode) {
        /* 阶段④：详情模式单星拖拽（不再旋转整个方块）；仅左键，空白处无操作 */
        if (ev.button !== 0) return;
        var nbRole = self.detailDragStart(ev.clientX || 0, ev.clientY || 0);
        drag = { mode: "neighborDrag", role: nbRole, x: ev.clientX || 0, y: ev.clientY || 0, moved: false, t0: nowMs() };
        pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
        self._lastInteractionT = nowMs();
        if (self._detail) self._detail.lastInteractT = nowMs();
        self._stopIdleSpin();
        canvas.classList.add("interacting");
        return;
      }
      var mode;
      if (ev.button === 2 || (ev.shiftKey && ev.button === 0)) mode = "pan";
      else if (ev.button === 0) mode = "rotate";
      else return;
      drag = { mode: mode, x: ev.clientX || 0, y: ev.clientY || 0, moved: false, t0: nowMs(), lastT: nowMs(), velAz: 0, velEl: 0 };
      pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      self._lastInteractionT = nowMs();
      if (self._detail) self._detail.lastInteractT = nowMs();
      self._stopIdleSpin();
      canvas.classList.add("interacting");
    }

    function moveDrag(ev) {
      if (!drag) return;
      var p = pointers.get(ev.pointerId);
      if (p) { p.x = ev.clientX; p.y = ev.clientY; }
      if (drag.mode === "neighborDrag") {
        /* 阶段④：单星拖拽（≤5px 未拖动，>5px 拖动邻居） */
        if (!drag.role) return;
        self.detailDragMove(ev.clientX, ev.clientY);
        drag.moved = self._detailDrag ? self._detailDrag.moved : false;
        return;
      }
      var ids = Array.from(pointers.keys());
      if (drag.mode === "rotate" && ids.length === 2) {
        /* 双指：距离变化=缩放；中心移动=平移 */
        var a = pointers.get(ids[0]), b = pointers.get(ids[1]);
        var dx0 = a.x - b.x, dy0 = a.y - b.y;
        var distNow = Math.sqrt(dx0 * dx0 + dy0 * dy0) || 1;
        if (!drag.pinchDist) { drag.pinchDist = distNow; return; }
        var ratio = distNow / drag.pinchDist;
        drag.pinchDist = distNow;
        self._cam.dollyTarget = clamp(self._cam.dollyTarget / ratio, GALAXY.camDistMin, GALAXY.camDistMax);
        var cx = (a.x + b.x) / 2 - drag.x, cy = (a.y + b.y) / 2 - drag.y;
        self._panBy(-cx, -cy);
        drag.x = (a.x + b.x) / 2; drag.y = (a.y + b.y) / 2;
        return;
      }
      if (drag.mode === "rotate" && ids.length === 1) {
        var dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
        if (!drag.moved) {
          if (Math.sqrt(dx * dx + dy * dy) < GALAXY.dragThresholdPx) return;
          drag.moved = true;
          self._setMotionStatus("旋转中");
        }
        var now = nowMs();
        var dt = Math.max((now - drag.lastT) / 1000, 0.004);
        var vAz = -dx * GALAXY.rotSpeed / dt;
        var vEl = dy * GALAXY.rotSpeed / dt;
        self._cam.az -= dx * GALAXY.rotSpeed;
        self._cam.el = clamp(self._cam.el + dy * GALAXY.rotSpeed, -80 * Math.PI / 180, 80 * Math.PI / 180);
        if (self._detailMode) self._clampDetailOrbit();
        self._cam.velAz = vAz; self._cam.velEl = vEl;
        self._cam.dirty = true;
        drag.x = ev.clientX; drag.y = ev.clientY; drag.lastT = now;
        self._lastInteractionT = now;
        if (self._detail) self._detail.lastInteractT = now;
        self._hideTip();
        return;
      }
      if (drag.mode === "pan" && ids.length === 1) {
        var dx2 = ev.clientX - drag.x, dy2 = ev.clientY - drag.y;
        if (!drag.moved) {
          if (Math.sqrt(dx2 * dx2 + dy2 * dy2) < GALAXY.dragThresholdPx) return;
          drag.moved = true;
          self._setMotionStatus("平移中");
        }
        self._panBy(dx2, dy2);
        drag.x = ev.clientX; drag.y = ev.clientY;
        self._lastInteractionT = nowMs();
        self._hideTip();
        return;
      }
    }

    function endDrag(ev) {
      pointers.delete(ev.pointerId);
      if (!drag) return;
      if (drag.mode === "neighborDrag") {
        var nbMoved = drag.moved;
        var nbRole = drag.role;
        drag = null;
        canvas.classList.remove("interacting");
        self.detailDragEnd(); /* 拖拽过则启动弹性回位 */
        if (!nbMoved && nbRole && self._detailNeighborCb) {
          /* 位移 ≤5px 视为点击：触发角色跳转 */
          self._detailNeighborCb(nbRole);
        }
        return;
      }
      var wasMoved = drag.moved;
      var dtClick = nowMs() - drag.t0;
      drag = null;
      canvas.classList.remove("interacting");
      if (!wasMoved) {
        /* 位移 <6px 且 <250ms：单击（拾取最近星点）；双击的第二次单击让位给 dblclick */
        if (dtClick < GALAXY.clickMaxMs && !self._motionLocked()) {
          var now = nowMs();
          var ddx = ev.clientX - lastPick.x, ddy = ev.clientY - lastPick.y;
          if (now - lastPick.t < 350 && Math.abs(ddx) < 10 && Math.abs(ddy) < 10) {
            lastPick.t = 0; /* 疑似双击：不拾取，等 dblclick 复位 */
          } else {
            lastPick = { t: now, x: ev.clientX, y: ev.clientY };
            self._pickAt(ev.clientX, ev.clientY);
          }
        }
        return;
      }
      /* 松手：惯性指数衰减（≈1s 内衰减完，不过冲不回弹） */
      if (self._cam.velAz !== 0 || self._cam.velEl !== 0) {
        self._inertiaT0 = nowMs();
      }
      if (self._detail) self._detail.lastInteractT = nowMs(); /* 详情回中计时从松手开始 */
    }

    gl.addEventListener("pointerdown", beginDrag);
    this._bindGlobal(window, "pointermove", moveDrag);
    this._bindGlobal(window, "pointerup", endDrag);
    this._bindGlobal(window, "pointercancel", function (ev) { pointers.delete(ev.pointerId); });

    /* 悬停：拾取最近星（无拖动时） */
    gl.addEventListener("pointermove", function (ev) {
      if (drag) return;
      if (self._motionLocked()) return;
      self._hoverAt(ev.clientX, ev.clientY);
    });
    gl.addEventListener("pointerleave", function () {
      if (drag) return;
      self.hoverRole = null;
      self._hoverEdgeIdx = -1;
      self._applyHighlight();
      self._hideTip();
    });

    /* 滚轮：朝光标方向 dolly（指数缓动 140ms）；详情模式禁用（不允许自由缩放） */
    canvas.addEventListener("wheel", function (ev) {
      if (self._motionLocked()) return;
      /* 阶段2：详情模式不拦截滚轮（不 preventDefault），页面/数据区正常滚动；方块拖动旋转用 pointer 事件 */
      if (self._detailMode) { return; }
      ev.preventDefault();
      var factor = Math.exp(ev.deltaY * 0.0012);
      self._cam.dollyTarget = clamp(self._cam.dollyTarget * factor, GALAXY.camDistMin, GALAXY.camDistMax);
      self._lastInteractionT = nowMs();
      self._stopIdleSpin();
      self._hideTip();
    }, { passive: false });

    /* 双击空白：700ms 平滑回默认视角；详情模式禁用 */
    canvas.addEventListener("dblclick", function (ev) {
      if (self._motionLocked()) return;
      if (self._detailMode) return;
      self._startReset();
    });

    /* 键盘：方向键旋转，+/- 缩放，Home 复位。阶段⑥：总览视角键盘操作从 aria-hidden 的 3D 画布迁到外层容器
       （.starmap-canvas，role=application），3D 画布不再设 tabindex，不得成为 Tab 落点（规格第十三节）；
       视觉隐藏的角色列表（roving 方向键）另属独立键盘路径，互不冲突 */
    canvas.setAttribute("tabindex", "0");
    canvas.setAttribute("role", "application");
    canvas.setAttribute("aria-label", "3D 银河星图：方向键旋转视角，加号减号缩放，Home 复位；节点位置仅排版，连线是该轮实际消息");
    canvas.addEventListener("keydown", function (ev) {
      if (self._motionLocked()) return;
      var step = 6 * Math.PI / 180;
      var handled = true;
      if (ev.key === "ArrowLeft") { self._cam.az -= step; self._cam.dirty = true; }
      else if (ev.key === "ArrowRight") { self._cam.az += step; self._cam.dirty = true; }
      else if (ev.key === "ArrowUp") { self._cam.el = clamp(self._cam.el + step, -80 * Math.PI / 180, 80 * Math.PI / 180); self._cam.dirty = true; }
      else if (ev.key === "ArrowDown") { self._cam.el = clamp(self._cam.el - step, -80 * Math.PI / 180, 80 * Math.PI / 180); self._cam.dirty = true; }
      else if (ev.key === "+" || ev.key === "=") { if (!self._detailMode) { self._cam.dollyTarget = clamp(self._cam.dollyTarget * 0.85, GALAXY.camDistMin, GALAXY.camDistMax); } }
      else if (ev.key === "-") { if (!self._detailMode) { self._cam.dollyTarget = clamp(self._cam.dollyTarget * 1.18, GALAXY.camDistMin, GALAXY.camDistMax); } }
      else if (ev.key === "Home") { if (!self._detailMode) self._startReset(); }
      else handled = false;
      if (self._detailMode) self._clampDetailOrbit();
      if (handled) {
        ev.preventDefault();
        self._lastInteractionT = nowMs();
        if (self._detail) self._detail.lastInteractT = nowMs();
        self._stopIdleSpin();
      }
    });

    /* 页面隐藏：清交互状态并暂停循环 */
    this._bindGlobal(document, "visibilitychange", function () {
      if (document.hidden) {
        pointers.clear();
        drag = null;
        self.cancelLoop();
      } else if (self._alive && !self._contextLost && !self._fallbackDone) {
        self._ensureLoop();
      }
    });
  };

  Galaxy3DMap.prototype._motionLocked = function () {
    if (this._detailMode) return false; /* 详情模式允许轻微轨道微调（受限 ±25°/±15°） */
    return TV.motion && (TV.motion.busy() || TV.motion.active());
  };

  Galaxy3DMap.prototype._panBy = function (dxPx, dyPx) {
    var cam = this._cameraVector(); /* 相机右/上向量（世界单位/px，按距离缩放） */
    var scale = this._cam.dist * GALAXY.panSpeed / Math.max(1, this._viewport.h);
    var nx = cam[0], ny = cam[1];
    var tx = this._cam.tx + (nx[0] * dxPx + ny[0] * dyPx) * scale;
    var tz = this._cam.tz + (nx[2] * dxPx + ny[2] * dyPx) * scale;
    var ty = this._cam.ty + (nx[1] * dxPx + ny[1] * dyPx) * scale;
    var r = Math.sqrt(tx * tx + ty * ty + tz * tz);
    if (r > GALAXY.panLimit) {
      var s = GALAXY.panLimit / r;
      tx *= s; ty *= s; tz *= s;
    }
    this._cam.tx = tx; this._cam.ty = ty; this._cam.tz = tz;
    this._cam.dirty = true;
  };

  /* 相机右/上向量（不依赖三个临时对象分配） */
  Galaxy3DMap.prototype._cameraVector = function () {
    var cam = this.camera;
    var m = cam.matrixWorld.elements;
    /* 右向量 = (m0, m1, m2)；上向量 = (m4, m5, m6) */
    return [[m[0], m[1], m[2]], [m[4], m[5], m[6]]];
  };

  Galaxy3DMap.prototype._pickAt = function (clientX, clientY) {
    if (this._detailMode) {
      /* 详情模式：仅拾取邻居，点击直接切换（阶段②）；滑行接口留给阶段④ */
      var nbRole = this._detailPickAt(clientX, clientY);
      if (nbRole && this._detailNeighborCb) { this._detailNeighborCb(nbRole); }
      return;
    }
    var rect = null;
    try { rect = this.canvas.getBoundingClientRect(); } catch (e) { rect = null; }
    if (!rect) return;
    var x = clientX - rect.left, y = clientY - rect.top;
    var best = null, bestD = Infinity;
    for (var i = 0; i < this._projList.length; i++) {
      var p = this._projList[i];
      if (p.behind) continue;
      var dx = p.x - x, dy = p.y - y;
      var d = Math.sqrt(dx * dx + dy * dy);
      var hitR = Math.max(14, p.r + 6);
      if (d < hitR && d < bestD) { bestD = d; best = p; }
    }
    if (best && best.role && this.onSelect) { this.onSelect(best.role); return; }
    /* 星未命中：边拾取（点击边不触发 onSelect，仅高亮 + tooltip；星优先严格保证） */
    var edgeIdx = this._pickEdgeAt(x, y);
    if (edgeIdx >= 0) {
      this._hoverEdgeIdx = edgeIdx;
      this.hoverRole = null;
      this._applyEdgeHover(edgeIdx);
      this._showEdgeTip(edgeIdx, x, y);
    }
  };

  Galaxy3DMap.prototype._setDetailHover = function (role) {
    var attr = this._roleAttr;
    if (!attr.aHover) return;
    var idx = role !== null ? this._nodeIndex[role] : undefined;
    var changed = false;
    for (var i = 0; i < this._roleCount; i++) {
      var v = (idx !== undefined && i === idx) ? 1 : 0;
      if (attr.aHover[i] !== v) { attr.aHover[i] = v; changed = true; }
    }
    if (changed) this._roleGeo.attributes.aHover.needsUpdate = true;
    /* 阶段2：详情连线高亮（悬停邻居 ribbon alpha → 0.95，其余 0.55，淡化边恒 0） */
    this._updateDetailEdgeAlpha(role);
  };

  /* 阶段2：详情 ribbon 连线按悬停邻居更新 aAlpha（每边 FIL_SEG×6 顶点） */
  Galaxy3DMap.prototype._updateDetailEdgeAlpha = function (role) {
    var geo = this._detailNeighborGeo;
    if (!geo || !geo.attributes.aAlpha || !this._detail) return;
    var aArr = geo.attributes.aAlpha.array;
    var neighbors = this._detail.neighbors;
    var baseA = DETAIL.neighborEdgeAlpha;
    var hoverA = DETAIL.neighborEdgeAlphaHover;
    var VPE = FIL_SEG * EDGE_VERT_PER_SEG;
    for (var i = 0; i < neighbors.length; i++) {
      var nb = neighbors[i];
      var nidx = this._nodeIndex[nb.role];
      var dimmed = (this._data.dim[nidx] === 0 || this._data.dim[this._detail.idx] === 0);
      var a = dimmed ? 0 : (nb.role === role ? hoverA : baseA);
      var start = i * VPE;
      var end = start + VPE;
      for (var v = start; v < end && v < aArr.length; v++) aArr[v] = a;
    }
    geo.attributes.aAlpha.needsUpdate = true;
  };

  Galaxy3DMap.prototype._hoverAt = function (clientX, clientY) {
    if (this._detailMode) {
      var nbRole = this._detailPickAt(clientX, clientY);
      if (nbRole !== this.hoverRole) {
        this.hoverRole = nbRole;
        this._setDetailHover(nbRole);
      }
      /* 阶段④：邻居星（或连线）上 grab 光标，空白处默认光标；拖拽中由 .interacting 覆盖为 grabbing */
      if (this.glEl) this.glEl.style.cursor = nbRole ? "grab" : "default";
      return;
    }
    var rect = null;
    try { rect = this.canvas.getBoundingClientRect(); } catch (e) { rect = null; }
    if (!rect) return;
    var x = clientX - rect.left, y = clientY - rect.top;
    /* 拾取优先级：星 > 边 */
    var best = null, bestD = Infinity;
    for (var i = 0; i < this._projList.length; i++) {
      var p = this._projList[i];
      if (p.behind) continue;
      var dx = p.x - x, dy = p.y - y;
      var d = Math.sqrt(dx * dx + dy * dy);
      var hitR = Math.max(14, p.r + 6);
      if (d < hitR && d < bestD) { bestD = d; best = p; }
    }
    if (best && best.role) {
      var role = best.role;
      if (role !== this.hoverRole || this._hoverEdgeIdx !== -1) {
        this.hoverRole = role;
        this._hoverEdgeIdx = -1;
        this._applyHighlight();
      }
      this._showTipFor(role);
      return;
    }
    /* 边拾取（≤8px；屏幕投影折线距离） */
    var edgeIdx = this._pickEdgeAt(x, y);
    if (edgeIdx !== this._hoverEdgeIdx || this.hoverRole !== null) {
      this._hoverEdgeIdx = edgeIdx;
      this.hoverRole = null;
      this._applyEdgeHover(edgeIdx);
    }
    if (edgeIdx >= 0) this._showEdgeTip(edgeIdx, x, y);
    else this._hideTip();
  };

  /* 边拾取：鼠标到该边屏幕投影折线距离 ≤ pickDistancePx；返回边索引或 -1 */
  Galaxy3DMap.prototype._pickEdgeAt = function (x, y) {
    if (!this._edgeStatic || !this._edgeStatic.curvePts || !this._edgePairs || !this._edgePairs.length) return -1;
    var cam = this.camera;
    if (cam.updateMatrixWorld) cam.updateMatrixWorld();
    var vw = this._viewport.w, vh = this._viewport.h;
    var pickPx = this._edgeCfg().pickDistancePx;
    var curvePts = this._edgeStatic.curvePts;
    var tv = new THREE.Vector3();
    var best = -1, bestD = pickPx;
    for (var i = 0; i < this._edgePairs.length; i++) {
      var prevValid = false, px = 0, py = 0;
      for (var j = 0; j < EDGE_PTS; j++) {
        var idx = (i * EDGE_PTS + j) * 3;
        tv.set(curvePts[idx], curvePts[idx + 1], curvePts[idx + 2]).project(cam);
        if (tv.z > 1) { prevValid = false; continue; }
        var sx = (tv.x * 0.5 + 0.5) * vw;
        var sy = (-tv.y * 0.5 + 0.5) * vh;
        if (prevValid) {
          var d = segDist(x, y, px, py, sx, sy);
          if (d < bestD) { bestD = d; best = i; }
        }
        px = sx; py = sy; prevValid = true;
      }
    }
    return best;
  };

  /* 悬停单边：该边亮（alphaHover/宽 1.9px/流光），两端星提亮，其余压暗 */
  Galaxy3DMap.prototype._applyEdgeHover = function (edgeIdx) {
    var p = edgeIdx >= 0 ? this._edgePairs[edgeIdx] : null;
    var attr = this._roleAttr;
    if (!attr.aHover || !attr.aNeighbor || !attr.aOthers) return;
    for (var i = 0; i < this._roleCount; i++) {
      var r = this._data.role[i];
      var isEnd = p && (p.a === r || p.b === r);
      attr.aHover[i] = 0;
      attr.aFocus[i] = this._cin && this._cin.role === r ? 1 : 0;
      attr.aNeighbor[i] = isEnd ? 1 : 0;
      attr.aOthers[i] = p && !isEnd ? 1 : 0;
    }
    this._roleGeo.attributes.aHover.needsUpdate = true;
    this._roleGeo.attributes.aFocus.needsUpdate = true;
    this._roleGeo.attributes.aNeighbor.needsUpdate = true;
    this._roleGeo.attributes.aOthers.needsUpdate = true;
    for (var e = 0; e < this._edgePairs.length; e++) {
      this._edgeHoverTarget[e] = (e === edgeIdx) ? 1 : 0;
    }
    this._dimTarget = edgeIdx >= 0 ? 1 : 0;
    this._edgeDirty = true;
    this._updateRing();
    this._ensureLoop();
  };

  /* 边 tooltip：A → B · tN · 条消息 */
  Galaxy3DMap.prototype._showEdgeTip = function (edgeIdx, x, y) {
    var p = this._edgePairs[edgeIdx];
    if (!p) return;
    var tip = this.tip;
    TV.clear(tip);
    var tStr = "t" + (this.network ? this.network.t : "?");
    var label = TV.roleShort(p.a) + " → " + TV.roleShort(p.b) + " · " + tStr;
    if (isFinite(p.count) && p.count > 0) label += " · " + p.count + " 条消息";
    tip.appendChild(TV.el("div", "tip-role", label));
    tip.classList.remove("hidden");
    var rect = this._viewport ? { width: this._viewport.w, height: this._viewport.h } : this._measure();
    var left = x + 14;
    var top = y - 48;
    if (left + 250 > rect.width) left = x - 264;
    if (top < 4) top = 4;
    if (top + 130 > rect.height) top = rect.height - 134;
    tip.style.left = Math.max(4, left) + "px";
    tip.style.top = Math.max(4, top) + "px";
  };

  Galaxy3DMap.prototype._startReset = function () {
    var c = this._cam;
    /* 复位方位角取最近等效角，避免绕远路 */
    var az = c.az % (Math.PI * 2);
    if (az > Math.PI) az -= Math.PI * 2;
    if (az < -Math.PI) az += Math.PI * 2;
    var reduced = this._reducedNow();
    if (reduced) {
      c.az = 0; c.el = GALAXY.camElDeg * Math.PI / 180; c.dist = GALAXY.camDist;
      c.tx = 0; c.ty = 0; c.tz = 0;
      c.dollyTarget = GALAXY.camDist; c.velAz = 0; c.velEl = 0; c.dirty = true;
      this._lastInteractionT = nowMs();
      return;
    }
    c.reset = {
      t0: nowMs(), ms: GALAXY.resetMs,
      from: { az: c.az, el: c.el, dist: c.dist, tx: c.tx, ty: c.ty, tz: c.tz },
      to: { az: 0, el: GALAXY.camElDeg * Math.PI / 180, dist: GALAXY.camDist, tx: 0, ty: 0, tz: 0 },
    };
    c.velAz = 0; c.velEl = 0;
    this._lastInteractionT = nowMs();
    this._stopIdleSpin();
  };

  Galaxy3DMap.prototype._stopIdleSpin = function () {
    this._idleSpinning = false;
  };

  Galaxy3DMap.prototype._reducedNow = function () {
    try { return TV.motion && TV.motion.reduced ? TV.motion.reduced() : false; } catch (e) { return false; }
  };

  /* ---------- 空闲自转 ---------- */
  Galaxy3DMap.prototype._updateIdle = function (now, dtSec) {
    var since = now - this._lastInteractionT;
    var reduced = this._reducedNow();
    if (reduced || this._cinematic || this._travel || this._cam.reset) { this._idleSpinning = false; return; }
    if (!this._idleSpinning && since > GALAXY.idleSpinDelayMs) this._idleSpinning = true;
    if (this._idleSpinning) {
      this._cam.az += GALAXY.idleSpinDegPerSec * Math.PI / 180 * dtSec;
      this._cam.dirty = true;
    }
  };

  /* ---------- 渲染循环（交互/转场 60fps；空闲 30fps；隐藏暂停） ---------- */
  Galaxy3DMap.prototype._ensureLoop = function () {
    if (this._rafId !== null || !this._alive || this._contextLost || this._frozen) return;
    var self = this;
    this._lastFrameT = -1;
    this._calibPrevTs = -1;        /* 循环重启（隐藏恢复/冻结解除）：只断开校准基准，暂停时长不入样本；已收集样本保留 */
    var cb = function (ts) {
      if (!self._alive) { self._rafId = null; return; }
      if (self._frozen) { self._rafId = null; return; } /* 冻结：已排队帧不再推进/续排（调试面板显式 renderOnce 出图） */
      if (document.hidden) { self._rafId = null; return; }
      self._rafId = raf(cb);
      self._tick(ts);
    };
    this._rafId = raf(cb);
    if (TV.motion) TV.motion.registerLoop(this);
  };

  Galaxy3DMap.prototype._tick = function (ts) {
    if (this._frozen) return; /* 冻结：模拟时间/动态/相机一律不推进（杜绝调试显示时间静止而画面仍动） */
    if (this._lastFrameT < 0) { this._lastFrameT = ts; return; }
    var dt = Math.min(Math.max(ts - this._lastFrameT, 0), 64);
    this._lastFrameT = ts;
    if (!this._calibDone && this._calibIntervals.length < 90) {
      /* 阶段⑥真实定档（审查后语义，渲染节流前采样不漏帧）：所有有限正 rAF 间隔原样计入——
         含 >200ms 真实卡顿长帧，不以慢帧作废样本、不掩盖卡顿；仅 hidden/冻结/循环重启边界
         由 _ensureLoop 断开基准（暂停时长不混入样本），已收集样本保留；
         remaining 恒由 90 - samples.length 派生，样本数恰 90 时完成定档。 */
      if (this._calibPrevTs >= 0) {
        var calibDt = ts - this._calibPrevTs;
        if (calibDt > 0 && isFinite(calibDt)) {
          this._calibIntervals.push(calibDt);
          this._calibRemaining = 90 - this._calibIntervals.length;
          if (this._calibIntervals.length >= 90) this._finishCalib();
        }
      }
      this._calibPrevTs = ts;
    }
    var dtSec = dt / 1000;
    /* 阶段⑥分阶段 profile：仅 QA 模式（TV.motion.perf.qaProfile）计时，正常页面零开销。
       _tTick=_tick 起点（校准采样后）；渲染帧内分 drive/proj/render/gpu(finish探针)/dom 段写入 perf.frameStages */
    var _qaP = !!(TV.motion && TV.motion.perf && TV.motion.perf.qaProfile);
    var _tTick = (_qaP && window.performance && performance.now) ? performance.now() : 0;
    var now = ts;
    var c = this._cam;
    var busy = this._cinematic || !!c.reset || this._perfSampling() || this._calibRemaining > 0;
    var interacting = busy || this._detailMode || this._canvasInteracting() ||
      c.velAz !== 0 || c.velEl !== 0 ||
      Math.abs(c.dist - c.dollyTarget) > 0.01 ||
      this._edgeDirty || this._edgeAnimActive === true ||
      (now - this._lastInteractionT) < 1000;

    /* 惯性衰减（指数；≈1s 衰减完，无过冲）；详情模式限制在轨道微调范围。
       滑行（_travel）期间相机由 applyTravel 直驱，跳过惯性/回中/dolly/复位。 */
    if (!this._travel && (c.velAz !== 0 || c.velEl !== 0)) {
      var k = Math.exp(-dtSec / (GALAXY.inertiaTauMs / 1000));
      c.az += c.velAz * dtSec;
      c.el = clamp(c.el + c.velEl * dtSec, -80 * Math.PI / 180, 80 * Math.PI / 180);
      c.velAz *= k; c.velEl *= k;
      if (Math.abs(c.velAz) < 1e-4 && Math.abs(c.velEl) < 1e-4) { c.velAz = 0; c.velEl = 0; }
      c.dirty = true;
      if (this._detailMode) this._clampDetailOrbit();
    }
    /* 详情模式：松手 1.2s 后平滑回中（方位/仰角回到详情基准）；dolly/复位禁用 */
    if (!this._travel && this._detailMode && this._detail) {
      if (c.velAz === 0 && c.velEl === 0 &&
          (now - this._detail.lastInteractT) > DETAIL.orbitReturnMs) {
        var daz = this._detail.baseAz - c.az;
        var del = this._detail.baseEl - c.el;
        if (Math.abs(daz) > 0.002 || Math.abs(del) > 0.002) {
          var rk = Math.exp(-dtSec / 0.3);
          c.az += daz * (1 - rk);
          c.el += del * (1 - rk);
          this._clampDetailOrbit();
          c.dirty = true;
        }
      }
    } else {
      /* dolly 指数缓动 */
      if (Math.abs(c.dist - c.dollyTarget) > 0.01) {
        var dk = Math.exp(-dtSec / (GALAXY.dollyTauMs / 1000));
        c.dist = lerp(c.dollyTarget, c.dist, dk);
        c.dirty = true;
      }
      /* 双击复位动画 */
      if (c.reset) {
        var r = c.reset;
        var p = easeInOutCubic((now - r.t0) / r.ms);
        c.az = lerp(r.from.az, r.to.az, p);
        c.el = lerp(r.from.el, r.to.el, p);
        c.dist = lerp(r.from.dist, r.to.dist, p);
        c.tx = lerp(r.from.tx, r.to.tx, p);
        c.ty = lerp(r.from.ty, r.to.ty, p);
        c.tz = lerp(r.from.tz, r.to.tz, p);
        c.dirty = true;
        if (p >= 1) { c.reset = null; c.dollyTarget = c.dist; this._setMotionStatus("静止"); }
      }
    }
    this._updateIdle(now, dtSec);

    if (c.dirty) this._applyCamera();

    /* 模拟时间按帧累积（不再取 now/1000）：冻结（调试验收）恢复后相位连续不跳变 */
    this._simT += dtSec;
    var reduced = this._reducedNow() ? 1 : 0;
    this._roleUniforms.uTime.value = this._simT;
    this._roleUniforms.uReduced.value = reduced;
    this._dustUniforms.uTime.value = this._simT;
    this._dustUniforms.uReduced.value = reduced;

    /* 详情模式：微动（Lissajous 漂移 + 焦点跟随）与流光（仅高/中档、非 reduced）。
       滑行（_travel）期间暂停微动/流光：位置由 applyTravel 的临界阻尼弹簧接管，互不打架。 */
    if (this._detailMode && !this._travel) {
      this._updateDetailMicro();
      this._updateStream();
    }

    /* 连线 hover 过渡（160ms 渐入 / 220ms 恢复）+ 方向流光时间推进 */
    this._edgeAnimActive = this._updateEdgeAnim(dtSec);
    /* 选中环位置 */
    this._updateRingPos();

    /* 帧率节流（按真实时间，不依赖显示器刷新率）：
       交互/转场/校准/采样 = 60fps；空闲 = 30fps（含缓慢自转与星点闪烁，相位连续不跳变） */
    var interval = interacting ? 16.5 : 33;
    if (ts - this._lastRenderT < interval) return;
    this._lastRenderT = ts;
    var t0 = (window.performance && performance.now) ? performance.now() : 0;
    var _qaDrive = _qaP ? Math.round((t0 - _tTick) * 100) / 100 : 0; /* drive 段：相机/惯性/idle/uniform/micro 等 */
    this._updateProjections();
    var _tP1 = _qaP ? performance.now() : 0;
    if (this._lens && this._lensEffective()) {
      /* 引力透镜（仅转场期间）：先离屏渲染银河 → 全屏 Shader 后处理回屏幕；结束/取消 lensEnd 释放。
         S=0 帧走单 pass（_lensEffective：LENS_FRAG 恒等原图，双 pass 为纯冗余） */
      this.renderer.setRenderTarget(this._lens.rt);
      this.renderer.render(this.scene, this.camera);
      this.renderer.setRenderTarget(null);
      this.renderer.render(this._lensQuadScene, this._lensQuadCam);
    } else {
      this.renderer.render(this.scene, this.camera);
    }
    var _tR1 = _qaP ? performance.now() : 0; /* render 段结束：3D 提交（CPU 侧，双 pass 含离屏） */
    var _tGpu = null;
    if (_qaP && TV.motion.perf.gpuFinishProbe) {
      /* GPU finish 探针（QA 诊断专用）：强制等待 GPU 完成，量化真实 GPU 帧耗（含提交）。
         开启期间正式 perf 数据会变慢——只作归因，不作为通过/失败结论。 */
      var _tg0 = performance.now();
      try {
        var _gl = this.renderer.getContext ? this.renderer.getContext() : null;
        if (_gl && _gl.finish) _gl.finish();
      } catch (e) { /* 忽略 */ }
      _tGpu = Math.round((performance.now() - _tg0) * 100) / 100;
    }

    /* 详情每帧回调：向 motion 导出邻居/被点星投影，供 DOM 标签跟随 */
    var _tD0 = _qaP ? performance.now() : 0;
    if (this._detailMode && this._detailFrameCb) {
      var st = this._detailFrameState();
      if (st) this._detailFrameCb(st);
    }
    var stepMs = t0 ? performance.now() - t0 : 0;
    if (TV.motion && TV.motion.perf) TV.motion.perf.feedStep(stepMs);
    if (_qaP) {
      /* 写入 perf.frameStages：last 供长帧归因（motion transitionFrame 读取）；hist 仅转场期间累计（QA 统计） */
      var _fs = TV.motion.perf.frameStages;
      _fs.seq++;
      _fs.last = {
        seq: _fs.seq, t_drive: _qaDrive,
        t_proj: Math.round((_tP1 - t0) * 100) / 100,
        t_render: Math.round((_tR1 - _tP1) * 100) / 100,
        t_gpu: _tGpu, t_dom: Math.round((performance.now() - _tD0) * 100) / 100,
        t_end: performance.now(),
      };
      if (TV.motion.perf.transition && TV.motion.perf.transition.mode !== null) {
        _fs.hist.push(_fs.last);
        if (_fs.hist.length > 4000) _fs.hist.splice(0, _fs.hist.length - 4000);
      }
    }
  };

  Galaxy3DMap.prototype._perfSampling = function () {
    try { return !!(TV.motion && TV.motion.perf && TV.motion.perf.state === "running"); } catch (e) { return false; }
  };

  Galaxy3DMap.prototype._canvasInteracting = function () {
    return this.canvas.classList.contains("interacting");
  };

  Galaxy3DMap.prototype._updateRingPos = function () {
    var role = this._ringRole;
    if (!role || !this._ringSprite.visible) return;
    var p = this._projected[role];
    var idx = this._nodeIndex[role];
    if (p && idx !== undefined && this._data.pos[idx]) {
      var pos = this._data.pos[idx];
      this._ringSprite.position.set(pos.x, pos.y, pos.z);
      var scale = Math.max(1.6, p.r * 1.6);
      this._ringSprite.scale.set(scale, scale, 1);
    }
  };

  /* ========================================================================
     详情场景（阶段②静态版：直接切换，无转场）
     ======================================================================== */
  var STREAM_VERT = [
    "uniform float uPixelRatio;",
    "void main() {",
    "  vec4 mv = modelViewMatrix * vec4(position, 1.0);",
    "  gl_PointSize = 2.0 * uPixelRatio;",
    "  gl_Position = projectionMatrix * mv;",
    "}",
  ].join("\n");
  var STREAM_FRAG = [
    "void main() {",
    "  vec2 uv = gl_PointCoord - 0.5;",
    "  float d = length(uv) * 2.0;",
    "  float a = pow(max(0.0, 1.0 - d), 2.0);",
    "  if (a < 0.01) discard;",
    "  gl_FragColor = vec4(0.62, 0.71, 0.85, a);", /* #9fb4d9 */
    "}",
  ].join("\n");

  Galaxy3DMap.prototype.inDetail = function () { return this._detailMode; };

  /* ========================================================================
     引力透镜（阶段③）：仅转场期间对银河画布做一次「离屏渲染 + 全屏着色器」。
     规格公式（task-spec 第七节）：d=p−c, r=|d|；采样点 = c + Rot(φ)·(d/r)·(r + S·R²/r)，
     φ = swirl·(R/r)² 弧度，S = strength·(1 − smoothstep(0.35,0.8,R/Rmax))·smoothstep(0,0.08,R/Rmax)。
     圆接近全屏时透镜归零；结束/取消都释放 RenderTarget。 */
  var LENS_VERT = [
    "varying vec2 vUv;",
    "void main() {",
    "  vUv = uv;",
    "  gl_Position = vec4(position.xy, 0.0, 1.0);",
    "}",
  ].join("\n");
  var LENS_FRAG = [
    "uniform sampler2D uTex;",
    "uniform vec2 uRes;",
    "uniform vec2 uCenter;",
    "uniform float uR;",
    "uniform float uRmax;",
    "uniform float uStrength;",
    "uniform float uSwirl;",
    "varying vec2 vUv;",
    "void main() {",
    "  vec2 p = vUv * uRes;",
    "  vec2 d = p - uCenter;",
    "  float r = length(d);",
    "  float rmax = max(uRmax, 1.0);",
    "  float S = uStrength * (1.0 - smoothstep(0.35, 0.8, uR / rmax)) * smoothstep(0.0, 0.08, uR / rmax);",
    "  if (r > 0.5 && S > 0.0) {",
    "    float rr = uR / r;",
        /* 克制上限：r < R（黑洞圆内，实际被幕布遮住）时 φ 有界，不出现漩涡失控 */
    "    float phi = uSwirl * min(rr * rr, 4.0);",
    "    float ca = cos(phi), sa = sin(phi);",
    "    vec2 dir = d / r;",
    "    vec2 rot = vec2(dir.x * ca - dir.y * sa, dir.x * sa + dir.y * ca);",
    "    vec2 sp = uCenter + rot * (r + S * uR * uR / r);",
    "    gl_FragColor = texture2D(uTex, sp / uRes);",
    "  } else {",
    "    gl_FragColor = texture2D(uTex, vUv);",
    "  }",
    "}",
  ].join("\n");

  Galaxy3DMap.prototype._lensEffective = function () {
    /* LENS_FRAG 等价性守卫（消除可证实的每帧冗余工作，非性能归因）：
       S = uStrength × (1−smoothstep(.35,.8,R/rmax)) × smoothstep(0,.08,R/rmax)，
       R=0（smoothstep(0,.08,0)=0）、R/rmax≥.8（smoothstep(.35,.8,·)=1）、uStrength=0 三种情况
       S=0，frag 输出 texture2D(uTex,vUv)——同纹理同 uv 采样，颜色与 alpha 恒等原图；
       此帧双 pass（离屏 RT + 全屏 quad）纯属冗余。守卫只跳过该无效双 pass：
       透镜生命周期（lensBegin/lensEnd 与 RT 创建/释放）与活跃透镜渲染完全不变。 */
    if (!this._lens) return false;
    var u = this._lens.mat.uniforms;
    var R = u.uR.value, st = u.uStrength.value;
    if (!isFinite(R) || !isFinite(st)) return true; /* 异常值保守：按活跃双 pass 处理，视觉正确优先 */
    return R > 0 && st > 0 && (R / Math.max(u.uRmax.value, 1)) < 0.8;
  };

  Galaxy3DMap.prototype.lensBegin = function () {
    if (this._lens || !this.renderer) return;
    var cine = (TV.motion && TV.motion.cinema) || {};
    var strength = isFinite(cine.lensStrength) ? cine.lensStrength : 0.32;
    var swirl = isFinite(cine.swirlRad) ? cine.swirlRad : 0.30;
    var dpr = this._tierCap.dpr || 1;
    var w = Math.max(2, Math.round(this._viewport.w * dpr));
    var h = Math.max(2, Math.round(this._viewport.h * dpr));
    var rt = new THREE.WebGLRenderTarget(w, h, {
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    });
    var quadGeo = new THREE.PlaneGeometry(2, 2);
    var quadMat = new THREE.ShaderMaterial({
      vertexShader: LENS_VERT, fragmentShader: LENS_FRAG,
      depthTest: false, depthWrite: false,
      uniforms: {
        uTex: { value: rt.texture },
        uRes: { value: new THREE.Vector2(w, h) },
        uCenter: { value: new THREE.Vector2(0, 0) },
        uR: { value: 0 },
        uRmax: { value: 1 },
        uStrength: { value: strength },
        uSwirl: { value: swirl },
      },
    });
    var quadScene = new THREE.Scene();
    quadScene.add(new THREE.Mesh(quadGeo, quadMat));
    var quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this._lens = { rt: rt, mat: quadMat, geo: quadGeo };
    this._lensQuadScene = quadScene;
    this._lensQuadCam = quadCam;
  };

  Galaxy3DMap.prototype.lensUpdate = function (cx, cy, r, rmax) {
    if (!this._lens) return;
    /* 单位与坐标系统一（阶段⑥外部线索 + y 轴复核）：
       1) 单位：lensBegin 的 uRes/RenderTarget 是 viewport×dpr 物理像素，而调用方（motion.js
          screenPointOf−rect.left/top）传入 CSS 坐标——dpr≠1 时透镜会偏心；×dpr 转物理像素（dpr=1 不变）。
       2) y 轴：调用方 cy 是 CSS 顶部原点（y 向下），但 LENS_FRAG 的 p=vUv*uRes 是 PlaneGeometry
          底部原点 uv（v=0 在屏幕底部，y 向上）——直接传 cy*dpr 会让扭曲中心上下镜像。
          以 RT 实际高度翻转：uCenter.y = rt.height − cy*dpr（顶部→rt.height，底部→0）。
          RT 中心样本对该翻转不敏感（对称），需上下偏心样本独立验证。 */
    var dpr = this._tierCap.dpr || 1;
    var rtH = (this._lens.rt && typeof this._lens.rt.height === "number") ? this._lens.rt.height : this._viewport.h * dpr;
    var u = this._lens.mat.uniforms;
    u.uCenter.value.set(cx * dpr, rtH - cy * dpr);
    u.uR.value = Math.max(0, r * dpr);
    u.uRmax.value = Math.max(1, rmax * dpr);
  };

  Galaxy3DMap.prototype.lensEnd = function () {
    /* 结束/取消都释放：RenderTarget、材质、几何（阶段⑥ dispose 审计计数用） */
    if (!this._lens) return;
    try { if (this._lens.rt && this._lens.rt.dispose) this._lens.rt.dispose(); } catch (e) { /* 忽略 */ }
    try { if (this._lens.mat && this._lens.mat.dispose) this._lens.mat.dispose(); } catch (e) { /* 忽略 */ }
    try { if (this._lens.geo && this._lens.geo.dispose) this._lens.geo.dispose(); } catch (e) { /* 忽略 */ }
    this._lens = null;
    this._lensQuadScene = null;
    this._lensQuadCam = null;
  };

  /* 邻居聚合：该轮原始 edges 中与被点星直接相连的角色；消息条数 = 同一 sender→receiver 对的记录数（双向）。
     规格（task-spec 第八节）：若 edges 对象实际带 count/round 字段则优先使用，缺失时才聚合记录计数 / 取 network.t；禁止编造数值。 */
  Galaxy3DMap.prototype._aggregateNeighbors = function (role) {
    var self = this;
    var edges = (this.network && this.network.edges) || [];
    var map = {};
    edges.forEach(function (e) {
      var a = e.sender, b = e.receiver;
      /* count/round 优先：字段存在且为有限数时用其值，否则按单条记录计数（权重 1） */
      var w = (typeof e.count === "number" && isFinite(e.count)) ? e.count : 1;
      var r = (typeof e.round === "number" && isFinite(e.round)) ? e.round : undefined;
      if (a === role && b !== role && self._nodeIndex[b] !== undefined) {
        var n = map[b] || (map[b] = { role: b, count: 0, incoming: 0, outgoing: 0, round: undefined });
        n.count += w; n.outgoing += w;
        if (r !== undefined && n.round === undefined) n.round = r;
      } else if (b === role && a !== role && self._nodeIndex[a] !== undefined) {
        var n2 = map[a] || (map[a] = { role: a, count: 0, incoming: 0, outgoing: 0, round: undefined });
        n2.count += w; n2.incoming += w;
        if (r !== undefined && n2.round === undefined) n2.round = r;
      }
    });
    var list = [];
    for (var k in map) list.push(map[k]);
    list.sort(function (x, y) { return y.count - x.count; });
    return list;
  };

  /* 相机右方向（世界坐标；斐波那契右半球偏向用） */
  Galaxy3DMap.prototype._cameraRight = function () {
    var cam = this.camera;
    if (cam.updateMatrixWorld) cam.updateMatrixWorld();
    var m = cam.matrixWorld.elements;
    return { x: m[0], y: m[1], z: m[2] };
  };

  /* 邻居排布：半径按强度 [11,5]（强度越高越近，真实数据不改）。
     初始方向 = 球面均匀分布反射到「相机右侧半球」（right 分量 ≥0）。
     阶段④ r3 复验失败根因修正：不再用对称 fov 前向锥——setViewOffset 已把光轴/主星投到屏幕
     左侧槽位，右侧可视锥不对称且更宽；邻居须投影到右侧可读区，由 _pushNeighborsOutOfSafeZone
     用真实投影矩阵（含 setViewOffset）迭代落位并防上下裁切。 */
  Galaxy3DMap.prototype._layoutNeighbors = function (role, star, neighbors, right) {
    var N = neighbors.length;
    var G = DETAIL.fibGolden;
    var minC = Infinity, maxC = -Infinity;
    for (var i = 0; i < N; i++) {
      var cc = neighbors[i].count;
      if (cc < minC) minC = cc;
      if (cc > maxC) maxC = cc;
    }
    var rng = mulberry32(0xD3741 + roleIndex(role) + N);
    for (var j = 0; j < N; j++) {
      var nb = neighbors[j];
      var yy = 1 - 2 * (j + 0.5) / N;
      var rr = Math.sqrt(Math.max(0, 1 - yy * yy));
      var th = G * j;
      var vx = Math.cos(th) * rr, vy = yy, vz = Math.sin(th) * rr;
      var dot = vx * right.x + vy * right.y + vz * right.z;
      if (dot < 0) { vx -= 2 * dot * right.x; vy -= 2 * dot * right.y; vz -= 2 * dot * right.z; }
      var norm = (maxC === minC) ? 0 : (nb.count - minC) / (maxC - minC);
      var radius = DETAIL.neighborRadiusMax - (DETAIL.neighborRadiusMax - DETAIL.neighborRadiusMin) * norm;
      nb.dir = { x: vx, y: vy, z: vz };
      nb.radius = radius;
      nb.base = { x: star.x + vx * radius, y: star.y + vy * radius, z: star.z + vz * radius };
      nb.pos = { x: nb.base.x, y: nb.base.y, z: nb.base.z };
      nb.phaseX = rng() * Math.PI * 2; nb.phaseY = rng() * Math.PI * 2; nb.phaseZ = rng() * Math.PI * 2;
      nb.periodX = DETAIL.microPeriodMin + rng() * (DETAIL.microPeriodMax - DETAIL.microPeriodMin);
      nb.periodY = DETAIL.microPeriodMin + rng() * (DETAIL.microPeriodMax - DETAIL.microPeriodMin);
      nb.periodZ = DETAIL.microPeriodMin + rng() * (DETAIL.microPeriodMax - DETAIL.microPeriodMin);
      nb.ampX = DETAIL.microAmpMin + rng() * (DETAIL.microAmpMax - DETAIL.microAmpMin);
      nb.ampY = DETAIL.microAmpMin + rng() * (DETAIL.microAmpMax - DETAIL.microAmpMin);
      nb.ampZ = DETAIL.microAmpMin + rng() * (DETAIL.microAmpMax - DETAIL.microAmpMin);
    }
  };

  /* ---------- 阶段2 关系方块确定性哈希布局（严禁 Math.random） ----------
     中心星在方块中心；邻居基于角色/关系 ID 确定性哈希：
     径向距离 r ∈ [0.36,0.82]×[0.78,1.22]（×boxScale）、角度均匀铺开 + 抖动保证最小夹角 ≥16°、
     深度 z ∈ ±30%、连线长度差 ≥8%、48px 屏幕间距推开迭代。N=0 仅中心星；N=1 单邻居自然偏角。 */
  Galaxy3DMap.prototype._layoutBoxNeighbors = function (role, star, neighbors) {
    var N = neighbors.length;
    var cfg = this._boxCfg();
    var scale = this._boxScale();
    var minAngle = cfg.minAngleDeg * Math.PI / 180;
    var slot = N > 0 ? (Math.PI * 2) / N : 0;
    var maxJitter = Math.max(0, slot / 2 - minAngle / 2); /* 抖动不破坏 ≥16° */

    for (var i = 0; i < N; i++) {
      var nb = neighbors[i];
      var key = String(role) + ":" + String(nb.role);
      var hR = boxHash01(key + ":r"); /* 径向距离 */
      var hJ = boxHash01(key + ":j"); /* 角度抖动 */

      /* 径向距离：rRange 归一化 × rJitter 抖动（确定性），再 clamp 到安全半径（2D 平面，四周留边距） */
      var rNorm = cfg.rRange[0] + hR * (cfg.rRange[1] - cfg.rRange[0]);
      var jitter = cfg.rJitter[0] + hJ * (cfg.rJitter[1] - cfg.rJitter[0]);
      var r = Math.min(rNorm * jitter * scale, cfg.safeRadius * scale);

      /* 角度：独立扇区（slot·(i+0.5) 为扇区中心）+ 扇区内确定性抖动（阶段⑤：幅度 ×boxAngleJitterFrac 缩小，避免相邻扇区侵入） */
      var theta = slot * (i + 0.5) + (boxHash01(key + ":a") - 0.5) * 2 * maxJitter * DETAIL.boxAngleJitterFrac;

      nb.dir = { x: Math.cos(theta), y: Math.sin(theta), z: 0 };
      nb.theta = theta;
      nb.radius = r;
      /* 贝塞尔弯曲参数（确定性缓存，_buildNeighborLines/_updateNeighborLines 复用） */
      nb.bend = cfg.bendRange[0] + boxHash01(key + ":bend") * (cfg.bendRange[1] - cfg.bendRange[0]);
      nb.bendSign = boxHash01(key + ":bsign") >= 0.5 ? 1 : -1;
      /* 阶段④ 2D 平面：z 统一归零（不再有 3D 深度），相机正面投影下邻居严格落在方块内 */
    nb.base = { x: star.x + nb.dir.x * r, y: star.y + nb.dir.y * r, z: star.z };
      nb.pos = { x: nb.base.x, y: nb.base.y, z: star.z };

      /* 微动参数（确定性哈希；阶段④ 2D：仅 xy 平面极小漂浮，z 不动；尊重减少动态降级）。
         注意：ampZ=0 时 periodZ/phaseZ 也必须定义，否则 0*sin(undefined)=NaN 会把 pos.z 打成 NaN。 */
      nb.phaseX = boxHash01(key + ":px") * Math.PI * 2;
      nb.phaseY = boxHash01(key + ":py") * Math.PI * 2;
      nb.phaseZ = boxHash01(key + ":pz") * Math.PI * 2;
      nb.periodX = DETAIL.microPeriodMin + boxHash01(key + ":tx") * (DETAIL.microPeriodMax - DETAIL.microPeriodMin);
      nb.periodY = DETAIL.microPeriodMin + boxHash01(key + ":ty") * (DETAIL.microPeriodMax - DETAIL.microPeriodMin);
      nb.periodZ = DETAIL.microPeriodMin + boxHash01(key + ":tz") * (DETAIL.microPeriodMax - DETAIL.microPeriodMin);
      nb.ampX = DETAIL.microAmpMin + boxHash01(key + ":ax") * (DETAIL.microAmpMax - DETAIL.microAmpMin);
      nb.ampY = DETAIL.microAmpMin + boxHash01(key + ":ay") * (DETAIL.microAmpMax - DETAIL.microAmpMin);
      nb.ampZ = 0;
    }

    /* 屏幕间距推开（确定性迭代，不引入随机）+ 连线长度差 ≥8% */
    this._pushBoxApart(star, neighbors, cfg.minSpacingPx);
    this._enforceBoxLenDiff(neighbors, cfg.edgeLenDiff);
    /* 阶段④ 硬边界兜底：推开/长度差/缩放叠加后，最终把每个邻居径向距离统一 clamp 到安全半径，
       任何情况下都绝不飞出方块安全区（含连续跳转、boxScale 放大、防重叠推开） */
    this._clampBoxBounds(star, neighbors, cfg.safeRadius * scale);
    /* 阶段⑤：边界邻居切向分开——两邻居都被 clamp 到边界且切向仍过近时，沿角度方向对称分开
       （保持径向 = 安全半径，不压回同一点，避免与 _clampBoxBounds 的径向 clamp 打架） */
    this._resolveBoxTangent(star, neighbors, cfg.minSpacingPx, cfg.safeRadius * scale);
  };

  /* 48px 屏幕间距推开：世界→屏幕换算（方块相机固定视角），相邻过近则沿连线方向对称推开。 */
  Galaxy3DMap.prototype._pushBoxApart = function (star, neighbors, minSpacingPx) {
    var N = neighbors.length;
    if (N < 2) return;
    var cam = this.camera;
    var h = this._viewport.h;
    var scalePx = h / (2 * Math.tan((cam && cam.fov ? cam.fov : 42) * Math.PI / 360));
    var dist = Math.max(0.001, this._cam.dist);
    var minWorld = minSpacingPx * (dist / scalePx);
    var maxIter = 8;
    for (var iter = 0; iter < maxIter; iter++) {
      var moved = false;
      for (var i = 0; i < N; i++) {
        for (var j = i + 1; j < N; j++) {
          var a = neighbors[i], b = neighbors[j];
          var dx = b.base.x - a.base.x, dy = b.base.y - a.base.y, dz = b.base.z - a.base.z;
          var dd = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (dd < minWorld && dd > 1e-6) {
            var push = (minWorld - dd) / 2;
            var nx = dx / dd, ny = dy / dd, nz = dz / dd;
            a.base.x -= nx * push; a.base.y -= ny * push; a.base.z -= nz * push;
            b.base.x += nx * push; b.base.y += ny * push; b.base.z += nz * push;
            a.pos.x = a.base.x; a.pos.y = a.base.y; a.pos.z = a.base.z;
            b.pos.x = b.base.x; b.pos.y = b.base.y; b.pos.z = b.base.z;
            moved = true;
          }
        }
      }
      if (!moved) break;
    }
  };

  /* 连线长度差 ≥8%：任意两邻居半径差不足则确定性对称拉开（保持方向不变，仅调径向长度）。
     阶段④ 2D 平面：拉开后的 hi 仍 clamp 到安全半径，避免长度差破坏防出界约束。 */
  Galaxy3DMap.prototype._enforceBoxLenDiff = function (neighbors, minDiff) {
    var N = neighbors.length;
    if (N < 2) return;
    var star = this._detail ? this._detail.star : null;
    var maxR = this._boxCfg().safeRadius * this._boxScale(); /* 阶段⑤：长度差 hi 上界（与 _layoutBoxNeighbors 的 clamp / 拖拽限位一致，含 boxScale） */
    var maxIter = 8;
    for (var iter = 0; iter < maxIter; iter++) {
      var moved = false;
      for (var i = 0; i < N; i++) {
        for (var j = i + 1; j < N; j++) {
          var a = neighbors[i], b = neighbors[j];
          var ra = a.radius, rb = b.radius;
          if (ra < 1e-6 || rb < 1e-6) continue;
          var ratio = Math.abs(ra - rb) / Math.max(ra, rb);
          if (ratio < minDiff) {
            var avg = (ra + rb) / 2;
            var hi = avg * (1 + minDiff / 2);
            var lo = avg * (1 - minDiff / 2);
            if (hi > maxR) { hi = maxR; lo = Math.max(maxR * (1 - minDiff), 0.1); }
            if (ra >= rb) { a.radius = hi; b.radius = lo; }
            else { a.radius = lo; b.radius = hi; }
            this._applyBoxRadius(a, star);
            this._applyBoxRadius(b, star);
            moved = true;
          }
        }
      }
      if (!moved) break;
    }
  };
  /* 按新半径重算邻居 base/pos（阶段④ 2D 平面：z 统一归零，与中心星同 z，不再使用已删除的 nb.depth） */
  Galaxy3DMap.prototype._applyBoxRadius = function (nb, star) {
    if (!star) return;
    var r = nb.radius;
    nb.base = { x: star.x + nb.dir.x * r, y: star.y + nb.dir.y * r, z: star.z };
    nb.pos = { x: nb.base.x, y: nb.base.y, z: nb.base.z };
  };

  /* 阶段④ 硬边界兜底：布局全流程（径向/角度/推开/长度差/缩放）之后，把每个邻居相对中心星的
     径向距离统一 clamp 到安全半径，并同步 radius/pos。任何情况下（连续跳转、防重叠推开、
     boxScale 放大、微动叠加前的 base）都不会让分支星投影飞出方块安全区。 */
  Galaxy3DMap.prototype._clampBoxBounds = function (star, neighbors, maxR) {
    if (!star) return;
    var cap = maxR > 0 ? maxR : this._boxCfg().safeRadius;
    for (var i = 0; i < neighbors.length; i++) {
      var nb = neighbors[i];
      var dx = nb.base.x - star.x, dy = nb.base.y - star.y;
      var r = Math.sqrt(dx * dx + dy * dy);
      if (r > cap && r > 1e-6) {
        var k = cap / r;
        nb.base.x = star.x + dx * k;
        nb.base.y = star.y + dy * k;
        nb.base.z = star.z;
        nb.pos.x = nb.base.x; nb.pos.y = nb.base.y; nb.pos.z = nb.base.z;
        if (nb.radius > cap) nb.radius = cap;
      }
    }
  };

  /* 阶段⑤ 边界切向分开：两邻居都被 clamp 到安全半径边界且屏幕切向间距仍 < minSpacingPx 时，
     沿各自角度方向对称分开（保持径向 = 安全半径，只调 theta，不压回同一点，
     避免与 _clampBoxBounds 的径向 clamp 打架）。确定性迭代，不引入随机。 */
  Galaxy3DMap.prototype._resolveBoxTangent = function (star, neighbors, minSpacingPx, maxR) {
    var N = neighbors.length;
    if (N < 2 || !star) return;
    var cap = maxR > 0 ? maxR : this._boxCfg().safeRadius;
    if (!(cap > 0)) return;
    var cam = this.camera;
    var h = this._viewport.h;
    var scalePx = h / (2 * Math.tan((cam && cam.fov ? cam.fov : 42) * Math.PI / 360));
    var dist = Math.max(0.001, this._cam.dist);
    var minWorld = minSpacingPx * (dist / scalePx);
    var maxIter = 8;
    for (var iter = 0; iter < maxIter; iter++) {
      var moved = false;
      for (var i = 0; i < N; i++) {
        for (var j = i + 1; j < N; j++) {
          var a = neighbors[i], b = neighbors[j];
          var ax = a.base.x - star.x, ay = a.base.y - star.y;
          var bx = b.base.x - star.x, by = b.base.y - star.y;
          var ra = Math.sqrt(ax * ax + ay * ay), rb = Math.sqrt(bx * bx + by * by);
          var dx = b.base.x - a.base.x, dy = b.base.y - a.base.y;
          var dd = Math.sqrt(dx * dx + dy * dy);
          /* 仅当两邻居都在边界附近（≥cap·0.85）且切向仍过近时，沿角度方向对称分开 */
          if (ra >= cap * 0.85 && rb >= cap * 0.85 && dd < minWorld && dd > 1e-6) {
            var ta = Math.atan2(ay, ax), tb = Math.atan2(by, bx);
            var dTheta = Math.asin(Math.min(1, minWorld / (2 * cap)));
            if (ta <= tb) { a.theta -= dTheta; b.theta += dTheta; }
            else { a.theta += dTheta; b.theta -= dTheta; }
            a.dir = { x: Math.cos(a.theta), y: Math.sin(a.theta), z: 0 };
            b.dir = { x: Math.cos(b.theta), y: Math.sin(b.theta), z: 0 };
            a.radius = cap; b.radius = cap;
            this._applyBoxRadius(a, star);
            this._applyBoxRadius(b, star);
            moved = true;
          }
        }
      }
      if (!moved) break;
    }
  };

  /* UI 安全区落位（反向投影精确求解版）：用真实投影几何（含 setViewOffset 光轴偏左到槽位）
     把邻居精确投影到「右侧可读区」[safeRight+margin, w−margin] × [top, h−bottom]。
     对每个邻居解「forward 分量 t」的二次方程（v=forward·t+right·vr+up·vu，|v|=1，D=dist+t·r），
     使邻居（真实半径 r∈[5,11]）投影精确落在目标屏幕角；不缩放不伪造，不退回 26。 */
  Galaxy3DMap.prototype._pushNeighborsOutOfSafeZone = function (star, neighbors, safeRight) {
    var w = this._viewport.w, h = this._viewport.h;
    var slotX = this._detailSlot.x, slotY = this._detailSlot.y;
    var cam = this.camera;
    if (cam.updateMatrixWorld) cam.updateMatrixWorld();
    /* 相机基：forward（相机→target）、right（相机右）、up（right×forward）；dist=|star−camera| */
    var fx = star.x - cam.position.x, fy = star.y - cam.position.y, fz = star.z - cam.position.z;
    var dist = Math.sqrt(fx * fx + fy * fy + fz * fz) || 1;
    fx /= dist; fy /= dist; fz /= dist;
    var right = this._cameraRight();
    var ux = right.y * fz - right.z * fy, uy = right.z * fx - right.x * fz, uz = right.x * fy - right.y * fx;
    var scalePx = h / (2 * Math.tan(cam.fov * Math.PI / 360));
    var N = neighbors.length;

    /* 阶段④ r5：把微动漂移 + 名字/线标签实际尺寸计入安全余量——目标区是「星心 base 投影」，
       保证持续微动（Lissajous 漂移包络 drift）期间名字标签 rect 不越底边/右边、不压左数据面板。 */
    var drift = DETAIL.microScreenDriftPx;
    var nameW = DETAIL.labelNameW, nameAbove = DETAIL.labelNameAbove, nameBelow = DETAIL.labelNameBelow;
    var xMin = safeRight + DETAIL.safeMarginPx + drift;          /* 名字左 = x − drift + 14 ≥ safeRight（保守并入） */
    var xMax = w - DETAIL.safeMarginPx - drift - nameW;          /* 名字右 = x + drift + nameW ≤ w − margin */
    var yMin = DETAIL.detailTopMarginPx + drift + nameAbove;     /* 名字顶 = y − drift − 12 ≥ top */
    var yMax = h - DETAIL.detailBottomMarginPx - drift - nameBelow; /* 名字底 = y + drift + 7 ≤ h − bottom */
    if (xMax < xMin) xMax = xMin; /* 视口过窄：贴左界兜底，可读优先，线标签运行时避让兜底 */
    if (yMax < yMin) yMax = yMin;

    for (var i = 0; i < N; i++) {
      var nb = neighbors[i];
      var r = nb.radius;
      /* 目标投影位置（含视窗偏移），均匀散布右侧可读区 */
      var tNorm = N <= 1 ? 0.5 : i / (N - 1);
      var targetX = xMin + (xMax - xMin) * (0.25 + 0.5 * tNorm);
      var targetY = yMin + (yMax - yMin) * (0.15 + 0.7 * tNorm);
      /* 几何可达：邻居在半径 r 球上，相对相机总偏角 sinθ ≤ r/dist（r<dist）。
         可达屏幕半径 Rreach = scalePx·tan(asin(r/dist))；目标点超可达圆（disc<0 无解）时，
         沿「槽位→目标」方向收缩到圆边界（disc=0 恰可达），保证反向投影有解、真实半径不缩放。 */
      if (r < dist) {
        var Rreach = scalePx * Math.tan(Math.asin(r / dist));
        var dx = targetX - slotX, dy = slotY - targetY;
        var R = Math.sqrt(dx * dx + dy * dy);
        if (R > Rreach && R > 1e-6) {
          var s = Rreach / R;
          targetX = slotX + dx * s;
          targetY = slotY - dy * s;
          if (targetX < xMin) targetX = xMin; /* 可达圆被面板吃掉：贴左界，可读优先（记录） */
        }
      }
      var tanA = (targetX - slotX) / scalePx;  /* 横向角正切（右为正） */
      var tanB = (slotY - targetY) / scalePx;  /* 纵向角正切（屏幕 y 向下，世界 up 向上） */
      /* 反向投影：解 forward 分量 t。vr = D·tanA/r，vu = D·tanB/r，D = dist + t·r */
      var k = Math.sqrt(tanA * tanA + tanB * tanB) / r;
      var A = 1 + k * k * r * r;
      var B = 2 * k * k * dist * r;
      var C = k * k * dist * dist - 1;
      var disc = B * B - 4 * A * C;
      var t = (disc >= 0) ? (-B + Math.sqrt(disc)) / (2 * A) : 1;
      var D = dist + t * r;
      if (D <= 0.001) { t = 1; D = dist + t * r; } /* 数值退化：退回光轴前向 */
      var vr = D * tanA / r, vu = D * tanB / r;
      var vx = fx * t + right.x * vr + ux * vu;
      var vy = fy * t + right.y * vr + uy * vu;
      var vz = fz * t + right.z * vr + uz * vu;
      var vl = Math.sqrt(vx * vx + vy * vy + vz * vz) || 1;
      vx /= vl; vy /= vl; vz /= vl;
      nb.dir = { x: vx, y: vy, z: vz };
      nb.pos = { x: star.x + vx * r, y: star.y + vy * r, z: star.z + vz * r };
      nb.base = { x: nb.pos.x, y: nb.pos.y, z: nb.pos.z };
    }
  };

  Galaxy3DMap.prototype._setDetailCamera = function (az, el, dist, star) {
    var c = this._cam;
    c.az = az; c.el = el; c.dist = dist;
    c.tx = star.x; c.ty = star.y; c.tz = star.z;
    c.dollyTarget = dist;
    c.velAz = 0; c.velEl = 0; c.reset = null;
    c.dirty = true;
    this._applyCamera();
  };

  Galaxy3DMap.prototype._applyDetailViewOffset = function () {
    /* 阶段3 修复：方块布局下中心星由方块相机居中，投影自然落到方块中心 (S/2,S/2)，
       不需要 setViewOffset 槽位偏移（旧「右侧可读区 + 光轴偏左」机制已由 _layoutBoxNeighbors 取代）。
       此前 _detailSlot 传入窗口绝对坐标，与 setViewOffset 期望的相对 canvas 坐标混用，
       导致投影偏移、DOM 关系标签落到方块外被 overflow:hidden 裁剪（Bug 3c）。 */
    if (this.camera.clearViewOffset) this.camera.clearViewOffset();
  };

  Galaxy3DMap.prototype.setDetailSlot = function (sx, sy) {
    if (!this._detailMode) return;
    this._detailSlot.x = sx; this._detailSlot.y = sy;
    this._applyDetailViewOffset();
    this._dirtyProjections = true;
  };

  Galaxy3DMap.prototype._writeDetailPositions = function (neighbors) {
    var posArr = this._roleGeo.attributes.position.array;
    for (var i = 0; i < neighbors.length; i++) {
      var idx = this._nodeIndex[neighbors[i].role];
      if (idx === undefined) continue;
      posArr[idx * 3] = neighbors[i].pos.x;
      posArr[idx * 3 + 1] = neighbors[i].pos.y;
      posArr[idx * 3 + 2] = neighbors[i].pos.z;
    }
    this._roleGeo.attributes.position.needsUpdate = true;
  };

  Galaxy3DMap.prototype._applyDetailHighlight = function (role, neighbors) {
    var attr = this._roleAttr;
    if (!attr.aFocus || !attr.aNeighbor) return;
    var neighborSet = {};
    for (var i = 0; i < neighbors.length; i++) neighborSet[neighbors[i].role] = true;
    for (var j = 0; j < this._roleCount; j++) {
      var r = this._data.role[j];
      attr.aFocus[j] = r === role ? 1 : 0;
      attr.aNeighbor[j] = neighborSet[r] ? 1 : 0;
      attr.aHover[j] = 0;
    }
    this._roleGeo.attributes.aFocus.needsUpdate = true;
    this._roleGeo.attributes.aNeighbor.needsUpdate = true;
    this._roleGeo.attributes.aHover.needsUpdate = true;
  };

  Galaxy3DMap.prototype._buildNeighborLines = function (role, neighbors) {
    var dpr = this._tierCap.dpr || 1;
    var cfg = this._boxCfg();
    if (!this._detailNeighborLines) {
      this._detailNeighborGeo = new THREE.BufferGeometry();
      this._detailNeighborMat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, depthTest: false,
        blending: THREE.NormalBlending, side: THREE.DoubleSide,
        vertexShader: EDGE_VERT, fragmentShader: EDGE_FRAG,
        uniforms: {
          uViewportW: { value: this._viewport.w },
          uViewportH: { value: this._viewport.h },
          uFlowPeriod: { value: 2.4 },
          uTime: { value: 0 }, /* 阶段3 修复：EDGE_FRAG 使用 uTime（流光），缺失会导致详情连线流光 NaN/异常 */
        },
      });
      this._detailNeighborMat.extensions = { derivatives: true };
      this._detailNeighborLines = new THREE.Mesh(this._detailNeighborGeo, this._detailNeighborMat);
      this._detailNeighborLines.frustumCulled = false;
      this._detailNeighborLines.renderOrder = 2;
      this.scene.add(this._detailNeighborLines);
    }
    /* 构建贝塞尔 ribbon（弯曲 4%–9%，确定性方向；淡化边 alpha=0） */
    var fc = DETAIL.streamColor;
    var fr = ((fc >> 16) & 255) / 255, fg = ((fc >> 8) & 255) / 255, fb = (fc & 255) / 255;
    var a = DETAIL.neighborEdgeAlpha;
    var star = this._detail.star;
    var edges = [];
    for (var i = 0; i < neighbors.length; i++) {
      var nb = neighbors[i];
      var nidx = this._nodeIndex[nb.role];
      var dimmed = (this._data.dim[nidx] === 0 || this._data.dim[this._detail.idx] === 0);
      var bend = (typeof nb.bend === "number") ? nb.bend : (cfg.bendRange[0] + (cfg.bendRange[1] - cfg.bendRange[0]) * 0.5);
      var bendSign = (typeof nb.bendSign === "number") ? nb.bendSign : 1;
      edges.push({
        ax: star.x, ay: star.y, az: star.z,
        bx: nb.pos.x, by: nb.pos.y, bz: nb.pos.z,
        bend: bend, bendSign: bendSign, alpha: dimmed ? 0 : a,
      });
    }
    var geo = buildBoxRibbon(edges, [fr, fg, fb], 1 * dpr);
    this._detailNeighborGeo.attributes.position = new THREE.BufferAttribute(geo.position, 3);
    this._detailNeighborGeo.attributes.aTangent = new THREE.BufferAttribute(geo.tangent, 3);
    this._detailNeighborGeo.attributes.aSide = new THREE.BufferAttribute(geo.side, 1);
    this._detailNeighborGeo.attributes.aT = new THREE.BufferAttribute(geo.t, 1);
    this._detailNeighborGeo.attributes.aColor = new THREE.BufferAttribute(geo.color, 3);
    this._detailNeighborGeo.attributes.aFlowPhase = new THREE.BufferAttribute(geo.flowPhase, 1);
    this._detailNeighborGeo.attributes.aWidth = new THREE.BufferAttribute(geo.width, 1);
    this._detailNeighborGeo.attributes.aAlpha = new THREE.BufferAttribute(geo.alpha, 1);
    this._detailNeighborGeo.attributes.aFlow = new THREE.BufferAttribute(geo.flow, 1);
    this._detailNeighborGeo.setDrawRange(0, geo.vertCount);
    this._detailNeighborLines.visible = neighbors.length > 0;
  };

  Galaxy3DMap.prototype._buildStream = function (role, neighbors) {
    if (!this._streamPoints) {
      this._streamGeo = new THREE.BufferGeometry();
      this._streamMat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        vertexShader: STREAM_VERT, fragmentShader: STREAM_FRAG,
        uniforms: { uPixelRatio: { value: this._tierCap.dpr || 1 } },
      });
      this._streamPoints = new THREE.Points(this._streamGeo, this._streamMat);
      this._streamPoints.frustumCulled = false;
      this.scene.add(this._streamPoints);
    }
    var flows = [];
    neighbors.forEach(function (nb) {
      var cnt = Math.min(nb.count, DETAIL.streamMaxPerEdge);
      var dir = nb.outgoing >= nb.incoming ? 1 : -1; /* 主方向（outgoing≥incoming → role→neighbor） */
      for (var i = 0; i < cnt; i++) flows.push({ a: nb, phase: i / cnt, dir: dir });
    });
    this._streamFlows = flows;
    this._streamGeo.attributes.position = new THREE.BufferAttribute(new Float32Array(flows.length * 3), 3);
    this._streamGeo.setDrawRange(0, flows.length);
    this._streamPoints.visible = flows.length > 0 && this._effTier() !== "low";
  };

  Galaxy3DMap.prototype.enterDetail = function (role, cfg) {
    if (!this._rendered || !this._nodeIndex) return false;
    var idx = this._nodeIndex[role];
    if (idx === undefined) return false;
    cfg = cfg || {};
    var star = this._data.pos[idx];
    var starPos = { x: star.x, y: star.y, z: star.z, role: role };

    /* 保存原位位置（详情退出恢复用） */
    if (!this._homePosArr) this._homePosArr = new Float32Array(this._roleGeo.attributes.position.array.length);
    this._homePosArr.set(this._roleGeo.attributes.position.array);

    var neighbors = this._aggregateNeighbors(role);
    /* 阶段2：N>8 合理截断（前 8 按消息量优先，与右侧相关角色列表一致） */
    if (neighbors.length > 8) neighbors.length = 8;
    var c = this._cam;
    var azToStar = 0; /* 阶段④ 2D 平面：相机固定正面（无方位角），邻居 xy 平面布局与相机对齐 */
    var cfgBox = this._boxCfg();
    var baseEl = 0; /* 阶段④ 2D 平面：无俯仰，z 轴对准中心星（原 6° 俯仰 + z 深度导致投影斜切、travelTo 后飞出） */

    this._detail = {
      role: role, idx: idx, star: starPos, neighbors: neighbors,
      savedCam: { az: c.az, el: c.el, dist: c.dist, tx: c.tx, ty: c.ty, tz: c.tz },
      baseAz: azToStar, baseEl: baseEl, dist: DETAIL.boxCamDist,
      lastInteractT: nowMs(),
      /* 阶段④ 2D 平面：中心星固定在方块正中心，位置不动（柔和呼吸仅保留 shader 内尺寸呼吸，不位移） */
      starMicro: {
        phaseX: 0, phaseY: 0, phaseZ: 0,
        periodX: 1, periodY: 1, periodZ: 1,
        ampX: 0, ampY: 0, ampZ: 0,
      },
    };

    /* 阶段2：方块相机正面看中心星（中心星居中，方块充满容器），不 setViewOffset 槽位偏移 */
    this._setDetailCamera(azToStar, baseEl, DETAIL.boxCamDist, starPos);

    this._detailMode = true;
    this._detailSlot.x = cfg.slotX !== undefined ? cfg.slotX : this._viewport.w * 0.5;
    this._detailSlot.y = cfg.slotY !== undefined ? cfg.slotY : this._viewport.h * 0.5;
    if (this.camera.updateMatrixWorld) this.camera.updateMatrixWorld();

    /* 阶段2：确定性哈希方块布局（替代斐波那契球面 + 反向投影落位） */
    this._layoutBoxNeighbors(role, starPos, neighbors);

    this._writeDetailPositions(neighbors);

    this._roleUniforms.uFocusPos.value.set(star.x, star.y, star.z);
    this._roleUniforms.uFocusRange.value = GALAXY.focusRangeNear;
    this._roleUniforms.uBokehMax.value = GALAXY.bokehMax;
    this._roleUniforms.uDetail.value = 1;
    this._roleUniforms.uCollapse.value = 0;
    this._roleUniforms.uPressF.value = 0;
    this._rectDirty = true; /* canvas 即将/已经搬入全屏舞台：矩形缓存重测 */

    this._filMesh.visible = false;
    this._nebulaGroup.visible = false;
    this._ringSprite.visible = false;
    this._ringRole = null;
    /* 阶段2：暂停总览银河渲染（隐藏星尘；非邻居星由 ROLE_FRAG vDetail 分支隐藏；星云/连线已隐藏） */
    if (this._dustPoints) this._dustPoints.visible = false;

    this._buildNeighborLines(role, neighbors);
    this._buildStream(role, neighbors);
    this._applyDetailHighlight(role, neighbors);

    this._stopIdleSpin();
    this._hideTip();
    this.hoverRole = null;
    this.selectedRole = role;
    this._setMotionStatus("详情中");
    this._dirtyProjections = true;
    this._ensureLoop();
    return true;
  };

  Galaxy3DMap.prototype._updateDetailMicro = function () {
    if (!this._detail) return;
    /* 阶段3：进入伸展 / 退出反向收敛的临界阻尼插值（插值 nb.base，微动在此基础上叠加） */
    this._updateDetailStretch();
    /* 阶段④：单星拖拽松手后的弹性回位（base 临界阻尼回锚点） */
    this._updateDetailReturn();
    var reduced = this._reducedNow();
    var t = this._simT;
    var posArr = this._roleGeo.attributes.position.array;
    var neighbors = this._detail.neighbors;
    var star = this._detail.star;
    var idx = this._detail.idx;
    var sm = this._detail.starMicro;
    var sx = star.x, sy = star.y, sz = star.z;
    var i, nidx, nb;
    if (!reduced) {
      sx += sm.ampX * Math.sin(t * Math.PI * 2 / sm.periodX + sm.phaseX);
      sy += sm.ampY * Math.sin(t * Math.PI * 2 / sm.periodY + sm.phaseY);
      sz += sm.ampZ * Math.sin(t * Math.PI * 2 / sm.periodZ + sm.phaseZ);
      posArr[idx * 3] = sx; posArr[idx * 3 + 1] = sy; posArr[idx * 3 + 2] = sz;
      for (i = 0; i < neighbors.length; i++) {
        nb = neighbors[i];
        nidx = this._nodeIndex[nb.role];
        if (nidx === undefined) continue;
        nb.pos.x = nb.base.x + nb.ampX * Math.sin(t * Math.PI * 2 / nb.periodX + nb.phaseX);
        nb.pos.y = nb.base.y + nb.ampY * Math.sin(t * Math.PI * 2 / nb.periodY + nb.phaseY);
        nb.pos.z = nb.base.z + nb.ampZ * Math.sin(t * Math.PI * 2 / nb.periodZ + nb.phaseZ);
        posArr[nidx * 3] = nb.pos.x; posArr[nidx * 3 + 1] = nb.pos.y; posArr[nidx * 3 + 2] = nb.pos.z;
      }
    } else {
      posArr[idx * 3] = star.x; posArr[idx * 3 + 1] = star.y; posArr[idx * 3 + 2] = star.z;
      for (i = 0; i < neighbors.length; i++) {
        nb = neighbors[i];
        nidx = this._nodeIndex[nb.role];
        if (nidx === undefined) continue;
        nb.pos.x = nb.base.x; nb.pos.y = nb.base.y; nb.pos.z = nb.base.z;
        posArr[nidx * 3] = nb.base.x; posArr[nidx * 3 + 1] = nb.base.y; posArr[nidx * 3 + 2] = nb.base.z;
      }
    }
    this._roleGeo.attributes.position.needsUpdate = true;
    this._roleUniforms.uFocusPos.value.set(sx, sy, sz);
    /* 阶段③修正（持续槽位对齐）：相机跟随漂移后的实际焦点——被点星投影持续精确
       对齐槽位中心（不随微动偏出），世界微动由邻居/星尘的独立漂移与呼吸保留。
       真实 Three 投影多时间点验证见 .deepworks/tmp/stage3/verify-slot-align.mjs。 */
    var cc = this._cam;
    if (cc.tx !== sx || cc.ty !== sy || cc.tz !== sz) {
      cc.tx = sx; cc.ty = sy; cc.tz = sz;
      this._applyCamera();
    }
    this._updateNeighborLines();
    this._dirtyProjections = true;
  };

  /* ========================================================================
     阶段3 交付步③：进入伸展（邻居星从中心沿贝塞尔连线伸展）+ 退出反向收敛。
     临界阻尼（springCritDamped）单调无回弹；微动在此基础上叠加（插值 nb.base）。 */
  Galaxy3DMap.prototype._updateDetailStretch = function () {
    var anim = this._detailEnterAnim;
    if (!anim || !anim.started) return;
    var d = this._detail;
    if (!d) { this._detailEnterAnim = null; return; }
    var t = nowMs() - anim.t0;
    var any = false;
    for (var i = 0; i < anim.items.length; i++) {
      var it = anim.items[i];
      var local = t - it.delay;
      var p = local <= 0 ? 0 : (local >= anim.dur ? 1 : springCritDamped(local / anim.dur));
      var nb = d.neighbors[i];
      if (nb) {
        nb.base.x = it.fromX + (it.toX - it.fromX) * p;
        nb.base.y = it.fromY + (it.toY - it.fromY) * p;
        nb.base.z = it.fromZ + (it.toZ - it.fromZ) * p;
      }
      if (p < 1) any = true;
    }
    if (!any) {
      /* 精确落位（吸收临界阻尼残余），并结束动画 */
      for (var j = 0; j < anim.items.length; j++) {
        var jt = anim.items[j];
        var nbj = d.neighbors[j];
        if (nbj) { nbj.base.x = jt.toX; nbj.base.y = jt.toY; nbj.base.z = jt.toZ; }
      }
      this._detailEnterAnim = null;
    }
  };

  /* 进入换场（全黑，940）后：把邻居置回中心（伸展起点），捕获最终布局目标，等待 1020 起伸展 */
  Galaxy3DMap.prototype.prepareDetailEnter = function () {
    var d = this._detail;
    if (!d || !d.neighbors || !d.neighbors.length) { this._detailEnterAnim = null; return; }
    var star = d.star;
    var items = [];
    var posArr = this._roleGeo.attributes.position.array;
    for (var i = 0; i < d.neighbors.length; i++) {
      var nb = d.neighbors[i];
      items.push({
        fromX: star.x, fromY: star.y, fromZ: star.z,
        toX: nb.base.x, toY: nb.base.y, toZ: nb.base.z,
        delay: i * DETAIL.enterStaggerMs,
        role: nb.role,
      });
      nb.base.x = star.x; nb.base.y = star.y; nb.base.z = star.z;
      nb.pos.x = star.x; nb.pos.y = star.y; nb.pos.z = star.z;
      var nidx = this._nodeIndex[nb.role];
      if (nidx !== undefined) { posArr[nidx * 3] = star.x; posArr[nidx * 3 + 1] = star.y; posArr[nidx * 3 + 2] = star.z; }
    }
    this._roleGeo.attributes.position.needsUpdate = true;
    this._detailEnterAnim = { t0: 0, started: false, dur: DETAIL.enterStretchMs, items: items };
    this._dirtyProjections = true;
    this._ensureLoop();
  };

  /* 1020 起：启动伸展（t0=now，started=true） */
  Galaxy3DMap.prototype.startDetailEnter = function () {
    var anim = this._detailEnterAnim;
    if (!anim || anim.started) return;
    anim.t0 = nowMs();
    anim.started = true;
  };

  /* 退出开始：邻居反向收敛回中心（520ms 临界阻尼，错开 50ms），与幕布收合并行 */
  Galaxy3DMap.prototype.beginDetailExit = function () {
    var d = this._detail;
    if (!d || !d.neighbors || !d.neighbors.length) { this._detailEnterAnim = null; return; }
    var star = d.star;
    var items = [];
    for (var i = 0; i < d.neighbors.length; i++) {
      var nb = d.neighbors[i];
      /* 起点 = 当前 nb.base（未含微动，避免收敛起步微跳），终点 = 中心星 */
      items.push({
        fromX: nb.base.x, fromY: nb.base.y, fromZ: nb.base.z,
        toX: star.x, toY: star.y, toZ: star.z,
        delay: i * DETAIL.enterStaggerMs,
        role: nb.role,
      });
    }
    this._detailEnterAnim = { t0: nowMs(), started: true, dur: DETAIL.enterStretchMs, items: items };
    this._dirtyProjections = true;
    this._ensureLoop();
  };

  Galaxy3DMap.prototype._updateNeighborLines = function () {
    if (!this._detailNeighborGeo || !this._detail) return;
    var neighbors = this._detail.neighbors;
    var star = this._detail.star;
    var sm = this._detail.starMicro;
    var t = this._simT;
    var sx = star.x, sy = star.y, sz = star.z;
    if (!this._reducedNow()) {
      sx += sm.ampX * Math.sin(t * Math.PI * 2 / sm.periodX + sm.phaseX);
      sy += sm.ampY * Math.sin(t * Math.PI * 2 / sm.periodY + sm.phaseY);
      sz += sm.ampZ * Math.sin(t * Math.PI * 2 / sm.periodZ + sm.phaseZ);
    }
    /* 贝塞尔 ribbon：端点随微动移动，重建 position/tangent（弯曲参数确定性不变） */
    var edges = [];
    for (var i = 0; i < neighbors.length; i++) {
      var nb = neighbors[i];
      edges.push({
        ax: sx, ay: sy, az: sz,
        bx: nb.pos.x, by: nb.pos.y, bz: nb.pos.z,
        bend: nb.bend, bendSign: nb.bendSign, alpha: 1,
      });
    }
    var geo = buildBoxRibbon(edges, [0, 0, 0], 1);
    var posAttr = this._detailNeighborGeo.attributes.position;
    var tanAttr = this._detailNeighborGeo.attributes.aTangent;
    if (posAttr.array.length === geo.position.length) {
      posAttr.array.set(geo.position);
      posAttr.needsUpdate = true;
      tanAttr.array.set(geo.tangent);
      tanAttr.needsUpdate = true;
    }
  };

  Galaxy3DMap.prototype._updateStream = function () {
    if (!this._streamPoints || !this._streamFlows) return;
    if (this._reducedNow() || this._effTier() === "low") { this._streamPoints.visible = false; return; }
    this._streamPoints.visible = true;
    var flows = this._streamFlows;
    var posArr = this._streamGeo.attributes.position.array;
    var t = (nowMs() % DETAIL.streamSegmentMs) / DETAIL.streamSegmentMs;
    var star = this._detail.star;
    var sm = this._detail.starMicro;
    var sx = star.x, sy = star.y, sz = star.z;
    sx += sm.ampX * Math.sin(this._simT * Math.PI * 2 / sm.periodX + sm.phaseX);
    sy += sm.ampY * Math.sin(this._simT * Math.PI * 2 / sm.periodY + sm.phaseY);
    sz += sm.ampZ * Math.sin(this._simT * Math.PI * 2 / sm.periodZ + sm.phaseZ);
    for (var i = 0; i < flows.length; i++) {
      var fl = flows[i];
      var prog = (t + fl.phase) % 1;
      var ax, ay, az, bx, by, bz;
      if (fl.dir >= 0) { ax = sx; ay = sy; az = sz; bx = fl.a.pos.x; by = fl.a.pos.y; bz = fl.a.pos.z; }
      else { ax = fl.a.pos.x; ay = fl.a.pos.y; az = fl.a.pos.z; bx = sx; by = sy; bz = sz; }
      posArr[i * 3] = ax + (bx - ax) * prog;
      posArr[i * 3 + 1] = ay + (by - ay) * prog;
      posArr[i * 3 + 2] = az + (bz - az) * prog;
    }
    this._streamGeo.attributes.position.needsUpdate = true;
  };

  /* ========================================================================
     阶段④ 角色间滑行跳转：二次贝塞尔相机滑行 + 临界阻尼弹簧 + 景深焦点同步。
     motion 时间线 driveTravel(t) 调 applyTravel(p, t)；结束时 endTravel 提交新详情。 */
  Galaxy3DMap.prototype.travelTo = function (role, cfg) {
    if (!this._detailMode || !this._detail || !this._nodeIndex) return false;
    if (this._travel) return false; /* 滑行进行中不重复建立（重入由 motion 快进/取消接管） */
    /* 阶段④：跳转前清理单星拖拽/回位状态，避免旧回位动画覆盖新布局 */
    this._detailDrag = null;
    this._detailReturnAnim = null;
    /* 阶段④修复：跳转前清理进入伸展动画——travelTo 走 applyTravel 弹簧，不再用伸展；
       否则 enterDetail 残留的 _detailEnterAnim（items.toX 指向旧星邻居布局）会在 endTravel 提交新星后，
       被 _updateDetailStretch 误插值到新星邻居 base，把新邻居拉到旧星坐标附近飞出方块（连续点击复现）。 */
    this._detailEnterAnim = null;
    var idx = this._nodeIndex[role];
    if (idx === undefined) return false;
    if (role === this._detail.role) return false;
    cfg = cfg || {};

    var old = this._detail;
    var newStar = { x: this._data.pos[idx].x, y: this._data.pos[idx].y, z: this._data.pos[idx].z, role: role };
    var neighbors = this._aggregateNeighbors(role);

    /* 相机滑行起点 = 当前相机 world 位姿（旧详情位姿） */
    var camStart = { x: this.camera.position.x, y: this.camera.position.y, z: this.camera.position.z };

    /* 阶段④语义修正②：起点与控制点用「当前可见渲染位」（含微动/旧详情排版），
       不是原始银河 home 位——点中的邻居此刻被排版在旧详情附近，「沿当前连线滑向对方」
       的连线是旧星当前渲染位→target 当前渲染位；用 home 会在 0ms 瞬移视线/弧线方向。 */
    var posArrCur = this._roleGeo.attributes.position.array;
    var oldStarCur = { x: posArrCur[old.idx * 3], y: posArrCur[old.idx * 3 + 1], z: posArrCur[old.idx * 3 + 2] };
    var newStarCur = { x: posArrCur[idx * 3], y: posArrCur[idx * 3 + 1], z: posArrCur[idx * 3 + 2] };

    /* 终点详情位姿：2D 平面固定正面（无方位角/俯仰）、距离 boxCamDist（与 enterDetail 完全一致） */
    var c = this._cam;
    var baseAz = 0; /* 阶段④ 修复：原 baseAz=c.az 保持旧方位角（可能被旋转/上一角色带偏），导致新角色邻居投影斜切飞出方块 */
    var baseEl = 0; /* 阶段④ 2D 平面：无俯仰 */
    var dist = DETAIL.boxCamDist; /* 阶段④ 修复：原 camDist=9 与 enterDetail 的 boxCamDist=6 不一致，方块大小突变、邻居超出安全半径 */
    this._setDetailCamera(baseAz, baseEl, dist, newStar); /* 设最终位姿（applyTravel 每帧覆盖相机） */
    /* 更新槽位 + 视窗偏移（travelTo 的 cfg 槽位可能随 resize 变化），反向投影落位依赖之 */
    if (cfg.slotX !== undefined) this._detailSlot.x = cfg.slotX;
    if (cfg.slotY !== undefined) this._detailSlot.y = cfg.slotY;
    this._applyDetailViewOffset();
    if (this.camera.updateMatrixWorld) this.camera.updateMatrixWorld();
    var right = this._cameraRight();
    /* 阶段3 修复：角色间跳转与首次进入统一用确定性哈希方块布局（_layoutBoxNeighbors），
       不再用旧「右侧可读区 + _pushNeighborsOutOfSafeZone」，避免跳转后分支布局突变/消失（Bug 3a/3c） */
    this._layoutBoxNeighbors(role, newStar, neighbors);

    var camEnd = { x: this.camera.position.x, y: this.camera.position.y, z: this.camera.position.z };

    /* 控制点偏离「当前可见连线」（旧星当前渲染位→target 当前渲染位）25% 长度：
       水平面垂直方向，弧线可见；chord 近竖直退回 (1,0,0) */
    var chx = newStarCur.x - oldStarCur.x, chy = newStarCur.y - oldStarCur.y, chz = newStarCur.z - oldStarCur.z;
    var L = Math.sqrt(chx * chx + chy * chy + chz * chz) || 1;
    var px = chz, py = 0, pz = -chx; /* cross((0,1,0), chord) */
    var pl = Math.sqrt(px * px + py * py + pz * pz);
    if (pl < 1e-4) { px = 1; py = 0; pz = 0; pl = 1; }
    px /= pl; pz /= pl;
    var off = 0.25 * L;
    var camControl = {
      x: (camStart.x + camEnd.x) / 2 + px * off,
      y: (camStart.y + camEnd.y) / 2,
      z: (camStart.z + camEnd.z) / 2 + pz * off,
    };

    /* 弹簧起点/终点：start = 当前渲染位置；target = 新布局（新邻居基位 / 回银河原位） */
    var posArr = this._roleGeo.attributes.position.array;
    var startPos = new Float32Array(posArr);
    var targetPos = new Float32Array(posArr);
    var newNbSet = {};
    var i, nidx, hp;
    for (i = 0; i < neighbors.length; i++) newNbSet[neighbors[i].role] = true;
    targetPos[idx * 3] = newStar.x; targetPos[idx * 3 + 1] = newStar.y; targetPos[idx * 3 + 2] = newStar.z;
    for (i = 0; i < neighbors.length; i++) {
      nidx = this._nodeIndex[neighbors[i].role];
      if (nidx === undefined) continue;
      targetPos[nidx * 3] = neighbors[i].pos.x;
      targetPos[nidx * 3 + 1] = neighbors[i].pos.y;
      targetPos[nidx * 3 + 2] = neighbors[i].pos.z;
    }
    /* 旧邻居不再邻接 → 回银河原位；旧被点星若非新邻居 → 回原位 */
    for (i = 0; i < old.neighbors.length; i++) {
      var onb = old.neighbors[i];
      if (newNbSet[onb.role]) continue;
      nidx = this._nodeIndex[onb.role];
      if (nidx === undefined) continue;
      hp = this._data.pos[nidx];
      targetPos[nidx * 3] = hp.x; targetPos[nidx * 3 + 1] = hp.y; targetPos[nidx * 3 + 2] = hp.z;
    }
    if (!newNbSet[old.role] && this._nodeIndex[old.role] !== undefined) {
      var oldIdx = this._nodeIndex[old.role];
      hp = this._data.pos[oldIdx];
      targetPos[oldIdx * 3] = hp.x; targetPos[oldIdx * 3 + 1] = hp.y; targetPos[oldIdx * 3 + 2] = hp.z;
    }

    /* 需移动角色下标（旧星 ∪ 旧邻居 ∪ 新星 ∪ 新邻居） */
    var moving = {};
    moving[idx] = true;
    for (i = 0; i < neighbors.length; i++) { nidx = this._nodeIndex[neighbors[i].role]; if (nidx !== undefined) moving[nidx] = true; }
    moving[old.idx] = true;
    for (i = 0; i < old.neighbors.length; i++) { nidx = this._nodeIndex[old.neighbors[i].role]; if (nidx !== undefined) moving[nidx] = true; }
    var movingIdx = [];
    for (var mk in moving) movingIdx.push(parseInt(mk, 10));

    var newDetail = {
      role: role, idx: idx, star: newStar, neighbors: neighbors,
      savedCam: old.savedCam, /* 保留进入前总览快照，退出仍回原位（阶段⑤基础） */
      baseAz: baseAz, baseEl: baseEl, dist: dist, right: right,
      lastInteractT: nowMs(),
      starMicro: {
        phaseX: 0, phaseY: 0, phaseZ: 0,
        periodX: 1, periodY: 1, periodZ: 1,
        ampX: 0, ampY: 0, ampZ: 0, /* 阶段④ 2D 平面：中心星固定，无位移微动 */
      },
    };

    this._travel = {
      role: role, idx: idx,
      movingIdx: movingIdx,
      startPos: startPos, targetPos: targetPos,
      camStart: camStart, camControl: camControl, camEnd: camEnd,
      lookStart: { x: oldStarCur.x, y: oldStarCur.y, z: oldStarCur.z },
      lookEnd: { x: newStar.x, y: newStar.y, z: newStar.z }, /* 保留回 home 目标：target 最终站 home（新详情位姿） */
      newDetail: newDetail,
    };

    /* 滑行期间旧连线/流光隐藏，endTravel 重建 */
    if (this._detailNeighborLines) this._detailNeighborLines.visible = false;
    if (this._streamPoints) this._streamPoints.visible = false;

    /* 阶段④修复①：_setDetailCamera 为算 camEnd 把真实相机暂置到终点位姿。
       立即 applyTravel(0) 恢复相机到起点（world 位 + lookAt 当前可见位 + 焦点起点），
       避免独立渲染 rAF 在时间线首帧前画出终点位姿造成闪跳。 */
    this.applyTravel(0, 0);

    this._dirtyProjections = true;
    this._ensureLoop();
    return true;
  };

  Galaxy3DMap.prototype.applyTravel = function (p, sMs) {
    var tr = this._travel;
    if (!tr) return;
    p = clamp(p || 0, 0, 1);
    var qb = quadBezier(tr.camStart.x, tr.camStart.y, tr.camStart.z,
      tr.camControl.x, tr.camControl.y, tr.camControl.z,
      tr.camEnd.x, tr.camEnd.y, tr.camEnd.z, p);
    this.camera.position.set(qb.x, qb.y, qb.z);
    /* 焦点（lookAt）从旧星滑向新星：景深焦点同步转移 */
    var lx = tr.lookStart.x + (tr.lookEnd.x - tr.lookStart.x) * p;
    var ly = tr.lookStart.y + (tr.lookEnd.y - tr.lookStart.y) * p;
    var lz = tr.lookStart.z + (tr.lookEnd.z - tr.lookStart.z) * p;
    this.camera.lookAt(lx, ly, lz);
    this._cam.dirty = false; /* 相机由本方法直驱，_applyCamera 不覆盖 */
    this._roleUniforms.uFocusPos.value.set(lx, ly, lz);
    this._roleUniforms.uFocusRange.value = GALAXY.focusRangeNear;
    this._roleUniforms.uBokehMax.value = GALAXY.bokehMax;
    /* 临界阻尼弹簧：所有需移动角色趋向新布局（单调、无过冲） */
    var sk = springCritDamped(p);
    var posArr = this._roleGeo.attributes.position.array;
    var mv = tr.movingIdx;
    for (var i = 0; i < mv.length; i++) {
      var idx = mv[i];
      var b = idx * 3;
      posArr[b] = lerp(tr.startPos[b], tr.targetPos[b], sk);
      posArr[b + 1] = lerp(tr.startPos[b + 1], tr.targetPos[b + 1], sk);
      posArr[b + 2] = lerp(tr.startPos[b + 2], tr.targetPos[b + 2], sk);
    }
    this._roleGeo.attributes.position.needsUpdate = true;
    this._dirtyProjections = true;
    this._ensureLoop();
  };

  Galaxy3DMap.prototype.endTravel = function () {
    var tr = this._travel;
    if (!tr) return;
    this._travel = null;
    /* 终点精确落位（吸收弹簧残余） */
    var posArr = this._roleGeo.attributes.position.array;
    var mv = tr.movingIdx;
    for (var i = 0; i < mv.length; i++) {
      var idx = mv[i];
      var b = idx * 3;
      posArr[b] = tr.targetPos[b]; posArr[b + 1] = tr.targetPos[b + 1]; posArr[b + 2] = tr.targetPos[b + 2];
    }
    this._roleGeo.attributes.position.needsUpdate = true;
    /* 提交新详情 */
    this._detail = tr.newDetail;
    this._setDetailCamera(tr.newDetail.baseAz, tr.newDetail.baseEl, tr.newDetail.dist, tr.newDetail.star);
    this._applyDetailViewOffset();
    if (this.camera.updateMatrixWorld) this.camera.updateMatrixWorld();
    this._roleUniforms.uFocusPos.value.set(tr.newDetail.star.x, tr.newDetail.star.y, tr.newDetail.star.z);
    this._roleUniforms.uFocusRange.value = GALAXY.focusRangeNear;
    this._roleUniforms.uBokehMax.value = GALAXY.bokehMax;
    this._roleUniforms.uDetail.value = 1;
    this._buildNeighborLines(tr.role, tr.newDetail.neighbors);
    this._buildStream(tr.role, tr.newDetail.neighbors);
    this._applyDetailHighlight(tr.role, tr.newDetail.neighbors);
    this.selectedRole = tr.role;
    this.hoverRole = null;
    this._dirtyProjections = true;
    this._ensureLoop();
  };

  /* 阶段⑥（真实 QA 实测：首次进出后 memory 7/7 未回首次基线 5/6）：详情惰性资源退出时彻底释放——
     此前 exitDetail 只置 visible=false，_detailNeighborGeo/_streamGeo（+2 geometries）永久滞留。
     释放 geometry+material 并移出场景，下次进入惰性重建（详情间滑行 travelToRole 的临时隐藏仍走 visible，复用不释放）。 */
  Galaxy3DMap.prototype._releaseDetailResources = function () {
    if (this._detailNeighborLines) {
      try { this.scene.remove(this._detailNeighborLines); } catch (e) { /* 忽略 */ }
      try { if (this._detailNeighborGeo && this._detailNeighborGeo.dispose) this._detailNeighborGeo.dispose(); } catch (e) { /* 忽略 */ }
      try { if (this._detailNeighborMat && this._detailNeighborMat.dispose) this._detailNeighborMat.dispose(); } catch (e) { /* 忽略 */ }
    }
    this._detailNeighborLines = null; this._detailNeighborGeo = null; this._detailNeighborMat = null;
    if (this._streamPoints) {
      try { this.scene.remove(this._streamPoints); } catch (e) { /* 忽略 */ }
      try { if (this._streamGeo && this._streamGeo.dispose) this._streamGeo.dispose(); } catch (e) { /* 忽略 */ }
      try { if (this._streamMat && this._streamMat.dispose) this._streamMat.dispose(); } catch (e) { /* 忽略 */ }
    }
    this._streamPoints = null; this._streamGeo = null; this._streamMat = null; this._streamFlows = null;
  };

  Galaxy3DMap.prototype.exitDetail = function (overviewCam) {
    if (!this._detailMode) return;
    var d = this._detail;
    if (this._homePosArr) {
      this._roleGeo.attributes.position.array.set(this._homePosArr);
      this._roleGeo.attributes.position.needsUpdate = true;
      this._homePosArr = null;
    }
    var c = this._cam;
    /* 阶段⑤：静态退出/取消/清理回「原总览位姿」（overviewCam 由 motion 进入前快照传入）；
       未传则回 detail.savedCam（飞近终点，向后兼容）。 */
    var restore = overviewCam || d.savedCam;
    if (restore) {
      c.az = restore.az; c.el = restore.el; c.dist = restore.dist;
      c.tx = restore.tx; c.ty = restore.ty; c.tz = restore.tz;
      c.dollyTarget = restore.dist;
      c.velAz = 0; c.velEl = 0; c.reset = null;
      c.dirty = true;
      this._applyCamera();
    }
    if (this.camera.clearViewOffset) this.camera.clearViewOffset();
    this._roleUniforms.uDetail.value = 0;
    this._roleUniforms.uFocusPos.value.set(0, 0, 0);
    this._roleUniforms.uFocusRange.value = GALAXY.focusRangeOverview;
    this._roleUniforms.uBokehMax.value = 0;
    this._filMesh.visible = true;
    this._nebulaGroup.visible = true;
    if (this._dustPoints) this._dustPoints.visible = true; /* 阶段2：退出详情恢复总览星尘 */
    this._releaseDetailResources(); /* 阶段⑥：退出彻底释放详情惰性资源（实测 +2 geometries 滞留根因） */
    this._detailMode = false;
    this._detail = null;
    this._travel = null;
    this._detailEnterAnim = null; /* 阶段3：退出清理进入伸展/退出收敛状态 */
    this._detailDrag = null; /* 阶段④：清理单星拖拽状态 */
    this._detailReturnAnim = null; /* 阶段④：清理弹性回位动画 */
    if (this.glEl) this.glEl.style.cursor = ""; /* 阶段④：恢复总览 CSS 光标 */
    if (this._roleAttr.aNeighbor) {
      for (var i = 0; i < this._roleCount; i++) this._roleAttr.aNeighbor[i] = 0;
      this._roleGeo.attributes.aNeighbor.needsUpdate = true;
    }
    this._applyHighlight();
    this._setMotionStatus("静止");
    this._dirtyProjections = true;
    this._ensureLoop();
  };

  /* ========================================================================
     阶段⑤ 退出反向驱动：真正反向（黑洞反向收缩 + 镜头拉回 + 反坍缩）。
     motion 退出时间线驱动：beginExitReturn（建上下文）→ exitDetailForReturn（全黑换场，
     回原位 + 相机回飞近终点 + 保留景深焦点在星）→ setExitCollapse（反坍缩）→
     driveExitReturn（镜头拉回总览 + 景深复位 + 光丝渐显）→ endExitReturn 兜底清理。 */
  Galaxy3DMap.prototype.beginExitReturn = function (role, overviewCam) {
    var d = this._detail;
    var s = d && d.savedCam ? d.savedCam : null;
    var idx = this._nodeIndex ? this._nodeIndex[role] : undefined;
    var star = s ? { x: s.tx, y: s.ty, z: s.tz }
      : (idx !== undefined && this._data && this._data.pos[idx]) ? this._data.pos[idx]
      : { x: 0, y: 0, z: 0 };
    /* 飞近终点球坐标（相对原点击星）：优先 _detail.savedCam（等价飞近终点，travel 保留不变）；
       _flyEnd 由 applyCinematic 建立（off/short 可能没有），作 fallback。 */
    var fe = s ? { az: s.az, el: s.el, dist: s.dist } : null;
    if (!fe && this._flyEnd) fe = { az: this._flyEnd.az, el: this._flyEnd.el, dist: this._flyEnd.dist };
    if (!fe) fe = { az: 0, el: GALAXY.camElDeg * Math.PI / 180, dist: GALAXY.approachDistance };
    this._exit = {
      role: role,
      overviewCam: overviewCam || { az: 0, el: GALAXY.camElDeg * Math.PI / 180, dist: GALAXY.camDist, tx: 0, ty: 0, tz: 0 },
      star: star,
      flyEnd: fe,
    };
  };

  /* 退出换场（全黑下）：搬回总览原位 + 相机回「飞近终点位姿」（savedCam，target=原点击星），
     邻居/星回银河原位，被点星恢复；但保留景深焦点在星（供镜头拉回逐步复位）、保留光丝淡出态。
     与 exitDetail 差异：不清景深（focusRange/bokehMax/焦点保持详情值），供 driveExitReturn 连续复位。 */
  Galaxy3DMap.prototype.exitDetailForReturn = function () {
    if (!this._detailMode || !this._detail) return;
    var d = this._detail;
    if (this._homePosArr) {
      this._roleGeo.attributes.position.array.set(this._homePosArr);
      this._roleGeo.attributes.position.needsUpdate = true;
      this._homePosArr = null;
    }
    var c = this._cam;
    if (d.savedCam) {
      c.az = d.savedCam.az; c.el = d.savedCam.el; c.dist = d.savedCam.dist;
      c.tx = d.savedCam.tx; c.ty = d.savedCam.ty; c.tz = d.savedCam.tz;
      c.dollyTarget = d.savedCam.dist;
      c.velAz = 0; c.velEl = 0; c.reset = null;
      c.dirty = true;
      this._applyCamera();
    }
    if (this.camera.clearViewOffset) this.camera.clearViewOffset();
    this._roleUniforms.uDetail.value = 0;
    /* 景深保持详情值（焦点=原点击星 home，focusRange 10、bokehMax 1.6），供镜头拉回逐步复位 */
    var fx = d.savedCam ? d.savedCam.tx : 0, fy = d.savedCam ? d.savedCam.ty : 0, fz = d.savedCam ? d.savedCam.tz : 0;
    this._roleUniforms.uFocusPos.value.set(fx, fy, fz);
    this._roleUniforms.uFocusRange.value = GALAXY.focusRangeNear;
    this._roleUniforms.uBokehMax.value = GALAXY.bokehMax;
    this._filMesh.visible = true;
    this._nebulaGroup.visible = true;
    if (this._dustPoints) this._dustPoints.visible = true; /* 阶段2：退出恢复总览星尘 */
    this._releaseDetailResources(); /* 阶段⑥：反向驱动链换场同样释放详情惰性资源（与 exitDetail 一致，回基线计数） */
    this._detailMode = false;
    this._detail = null;
    this._travel = null;
    this._detailEnterAnim = null; /* 阶段3：退出换场清理收敛状态 */
    this._detailDrag = null; /* 阶段④：清理单星拖拽状态 */
    this._detailReturnAnim = null; /* 阶段④：清理弹性回位动画 */
    if (this.glEl) this.glEl.style.cursor = ""; /* 阶段④：恢复总览 CSS 光标 */
    if (this._roleAttr.aNeighbor) {
      for (var i = 0; i < this._roleCount; i++) this._roleAttr.aNeighbor[i] = 0;
      this._roleGeo.attributes.aNeighbor.needsUpdate = true;
    }
    this._setMotionStatus("退出中");
    this._dirtyProjections = true;
    this._ensureLoop();
  };

  /* 反坍缩（820 起）：被点星 scale 0→1、亮度回落；锁 aFocus 到原点击星。
     传入 f 为坍缩量（1=坍缩态 scale0，0=正常），反坍缩由调用方从 1 递减到 0。 */
  Galaxy3DMap.prototype.setExitCollapse = function (f) {
    var ex = this._exit;
    /* _roleGeo 防御：destroy 后（场景已全释放置 null）motion 侧若仍有遗留退出回调，安全跳过不崩 */
    if (!ex || !this._nodeIndex || !this._roleGeo) return;
    var attr = this._roleAttr;
    var idx = this._nodeIndex[ex.role];
    for (var i = 0; i < this._roleCount; i++) {
      attr.aFocus[i] = (idx !== undefined && i === idx) ? 1 : 0;
    }
    this._roleGeo.attributes.aFocus.needsUpdate = true;
    this._roleUniforms.uCollapse.value = clamp(isFinite(f) ? f : 0, 0, 1);
    this._ensureLoop();
  };

  /* 镜头拉回（760–1100）：相机从飞近终点 world 连续回总览位姿（world 位置 + target 双线性插值），
     景深复位（焦点星→中心、focusRange 10→400、bokehMax 1.6→0），光丝渐显（0→1）。 */
  Galaxy3DMap.prototype.driveExitReturn = function (p) {
    var ex = this._exit;
    if (!ex) return;
    p = clamp(p || 0, 0, 1);
    var c = this._cam;
    var over = ex.overviewCam;
    var star = ex.star;
    var fe = ex.flyEnd;
    /* 起点 world（飞近终点，target=星） */
    var sx = star.x + fe.dist * Math.cos(fe.el) * Math.sin(fe.az);
    var sy = star.y + fe.dist * Math.sin(fe.el);
    var sz = star.z + fe.dist * Math.cos(fe.el) * Math.cos(fe.az);
    /* 终点 world（总览位姿） */
    var exx = over.tx + over.dist * Math.cos(over.el) * Math.sin(over.az);
    var exy = over.ty + over.dist * Math.sin(over.el);
    var exz = over.tz + over.dist * Math.cos(over.el) * Math.cos(over.az);
    /* target 双线性插值：星 → 总览 target */
    var tx = star.x + (over.tx - star.x) * p;
    var ty = star.y + (over.ty - star.y) * p;
    var tz = star.z + (over.tz - star.z) * p;
    /* world 双线性插值 */
    var wx = sx + (exx - sx) * p;
    var wy = sy + (exy - sy) * p;
    var wz = sz + (exz - sz) * p;
    /* 反解相对 target 的球坐标 */
    var dx = wx - tx, dy = wy - ty, dz = wz - tz;
    var dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    c.tx = tx; c.ty = ty; c.tz = tz;
    c.dist = dist;
    c.az = Math.atan2(dx, dz);
    c.el = Math.asin(clamp(dy / dist, -1, 1));
    c.dollyTarget = dist;
    c.velAz = 0; c.velEl = 0; c.reset = null;
    c.dirty = true;
    this._applyCamera();
    /* 景深复位 */
    this._roleUniforms.uFocusPos.value.set(star.x * (1 - p), star.y * (1 - p), star.z * (1 - p));
    this._roleUniforms.uFocusRange.value = lerp(GALAXY.focusRangeNear, GALAXY.focusRangeOverview, p);
    this._roleUniforms.uBokehMax.value = GALAXY.bokehMax * (1 - p);
    /* 光丝渐显 */
    this._setFilamentFade(p);
    this._ensureLoop();
  };

  /* 退出结束清理：清 _exit、景深/光丝/坍缩/焦点全复位（finishCinematic 亦会做，此处保退出专用状态） */
  Galaxy3DMap.prototype.endExitReturn = function () {
    this._exit = null;
    this._roleUniforms.uCollapse.value = 0;
    this._roleUniforms.uPressF.value = 0;
    this._setFilamentFade(1);
    this._roleUniforms.uFocusPos.value.set(0, 0, 0);
    this._roleUniforms.uFocusRange.value = GALAXY.focusRangeOverview;
    this._roleUniforms.uBokehMax.value = 0;
    var attr = this._roleAttr;
    if (attr.aFocus) {
      for (var i = 0; i < this._roleCount; i++) attr.aFocus[i] = 0;
      this._roleGeo.attributes.aFocus.needsUpdate = true;
    }
    this._applyHighlight();
    this._setMotionStatus("静止");
    this._ensureLoop();
  };

  /* 实时屏幕投影（换场后立即取被点星投影，不依赖下一帧缓存更新） */
  Galaxy3DMap.prototype.screenPointNow = function (role) {
    var idx = this._nodeIndex ? this._nodeIndex[role] : undefined;
    if (idx === undefined || !this._data) return null;
    var posArr = this._roleGeo.attributes.position ? this._roleGeo.attributes.position.array : null;
    if (!posArr) return null;
    var cam = this.camera;
    if (cam.updateMatrixWorld) cam.updateMatrixWorld();
    var vw = this._viewport.w, vh = this._viewport.h;
    var v = this._tmpV;
    v.set(posArr[idx * 3], posArr[idx * 3 + 1], posArr[idx * 3 + 2]).project(cam);
    var rect = this._measureCanvasRect();
    var x = (v.x * 0.5 + 0.5) * vw;
    var y = (-v.y * 0.5 + 0.5) * vh;
    return { x: rect ? rect.left + x : x, y: rect ? rect.top + y : y, behind: v.z > 1 };
  };

  /* 详情模式拾取：邻居点击 + 连线点击（屏幕空间到折线距离 ≤10px，阶段④）。
     滑行（_travel）期间不拾取：跳转中点击由 motion 快进到终态接管。 */
  Galaxy3DMap.prototype._detailPickAt = function (clientX, clientY) {
    if (!this._detail || this._travel) return null;
    var rect = null;
    try { rect = this.canvas.getBoundingClientRect(); } catch (e) { rect = null; }
    if (!rect) return null;
    var x = clientX - rect.left, y = clientY - rect.top;
    var best = null, bestD = Infinity;
    var neighbors = this._detail.neighbors;
    var starP = this._projected[this._detail.role];
    var LINE_HIT_PX = 10;
    for (var i = 0; i < neighbors.length; i++) {
      var nb = neighbors[i];
      var p = this._projected[nb.role];
      if (!p || p.behind) continue;
      var dx = p.x - x, dy = p.y - y;
      var dd = Math.sqrt(dx * dx + dy * dy);
      var hitR = Math.max(14, p.r + 6);
      if (dd < hitR && dd < bestD) { bestD = dd; best = nb.role; }
      /* 连线点击：屏幕空间到线段（被点星→邻居）距离 ≤10px */
      if (starP && !starP.behind) {
        var ld = segDist(x, y, starP.x, starP.y, p.x, p.y);
        if (ld < LINE_HIT_PX && ld < bestD) { bestD = ld; best = nb.role; }
      }
    }
    return best;
  };

  Galaxy3DMap.prototype.setDetailFrameCb = function (cb) { this._detailFrameCb = cb || null; };
  Galaxy3DMap.prototype.setDetailNeighborCb = function (cb) { this._detailNeighborCb = cb || null; };

  /* ========================================================================
     阶段④ 交互重做：详情方块改「单星拖拽 + 弹性回位」（替代旋转整个 3D 方块）。
     2D 平面反投影：相机正面（az=0,el=0），屏幕坐标 → z=star.z 平面的线性映射。 */
  Galaxy3DMap.prototype._screenToDetailWorld = function (clientX, clientY) {
    var rect = this.canvas.getBoundingClientRect();
    var h = this._viewport.h || 1;
    var fov = (this.camera && this.camera.fov) ? this.camera.fov : 42;
    var dist = Math.max(0.001, this._cam.dist);
    var worldPerPx = (2 * dist * Math.tan(fov * Math.PI / 360)) / h;
    return {
      x: (clientX - rect.left - rect.width / 2) * worldPerPx,
      y: -(clientY - rect.top - rect.height / 2) * worldPerPx,
    };
  };

  /* 按下：命中邻居则开始拖拽（返回 role，供 motion 区分点击/拖拽），未命中返回 null */
  Galaxy3DMap.prototype.detailDragStart = function (clientX, clientY) {
    if (!this._detail || this._travel) return null;
    var role = this._detailPickAt(clientX, clientY);
    if (!role) return null;
    var nb = null;
    for (var i = 0; i < this._detail.neighbors.length; i++) {
      if (this._detail.neighbors[i].role === role) { nb = this._detail.neighbors[i]; break; }
    }
    if (!nb) return null;
    this._detailDrag = {
      role: role, nb: nb,
      anchorX: nb.base.x, anchorY: nb.base.y, anchorZ: nb.base.z, /* 弹性回位锚点（布局原位） */
      startX: clientX, startY: clientY, moved: false,
    };
    this._detailReturnAnim = null;
    return role;
  };

  /* 拖动：邻居星跟随指针（2D 平面，clamp 到安全半径内），连线/标签实时跟随 */
  Galaxy3DMap.prototype.detailDragMove = function (clientX, clientY) {
    var d = this._detailDrag;
    if (!d || !d.role) return;
    var dx = clientX - d.startX, dy = clientY - d.startY;
    if (!d.moved && Math.sqrt(dx * dx + dy * dy) < 5) return; /* ≤5px 视为点击 */
    d.moved = true;
    var star = this._detail.star;
    var w = this._screenToDetailWorld(clientX, clientY);
    var maxR = this._boxCfg().safeRadius * this._boxScale();
    var ox = w.x, oy = w.y;
    var rr = Math.sqrt(ox * ox + oy * oy);
    if (rr > maxR) { ox *= maxR / rr; oy *= maxR / rr; }
    var nb = d.nb;
    nb.base.x = star.x + ox; nb.base.y = star.y + oy; nb.base.z = star.z;
    this._writeDetailPositions(this._detail.neighbors);
    this._updateNeighborLines();
    this._dirtyProjections = true;
  };

  /* 松手：返回是否发生过拖拽（true=拖拽并启动弹性回位，false=点击交给 motion 触发跳转） */
  Galaxy3DMap.prototype.detailDragEnd = function () {
    var d = this._detailDrag;
    if (!d) return false;
    var moved = d.moved;
    this._detailDrag = null;
    if (!moved) return false;
    /* 弹性回位：base 从拖拽位临界阻尼回锚点（无回弹），微动自然叠加 */
    this._detailReturnAnim = {
      nb: d.nb,
      fromX: d.nb.base.x, fromY: d.nb.base.y, fromZ: d.nb.base.z,
      toX: d.anchorX, toY: d.anchorY, toZ: d.anchorZ,
      t0: nowMs(), dur: 400,
    };
    this._ensureLoop();
    return true;
  };

  /* 每帧弹性回位（临界阻尼；结束后 base 精确落回锚点） */
  Galaxy3DMap.prototype._updateDetailReturn = function () {
    var anim = this._detailReturnAnim;
    if (!anim) return;
    var t = nowMs() - anim.t0;
    var p = t <= 0 ? 0 : (t >= anim.dur ? 1 : springCritDamped(t / anim.dur));
    var nb = anim.nb;
    nb.base.x = anim.fromX + (anim.toX - anim.fromX) * p;
    nb.base.y = anim.fromY + (anim.toY - anim.fromY) * p;
    nb.base.z = anim.fromZ + (anim.toZ - anim.fromZ) * p;
    this._writeDetailPositions(this._detail.neighbors);
    this._updateNeighborLines();
    this._dirtyProjections = true;
    if (p >= 1) {
      nb.base.x = anim.toX; nb.base.y = anim.toY; nb.base.z = anim.toZ;
      this._detailReturnAnim = null;
    }
  };

  /* 详情轨道微调钳位：方位 ±25°、仰角 ±15°（相对基准），不允许自由飞走 */
  Galaxy3DMap.prototype._clampDetailOrbit = function () {
    if (!this._detailMode || !this._detail) return;
    var d = this._detail;
    var c = this._cam;
    c.az = clamp(c.az, d.baseAz - DETAIL.orbitAzMax, d.baseAz + DETAIL.orbitAzMax);
    c.el = clamp(c.el, d.baseEl - DETAIL.orbitElMax, d.baseEl + DETAIL.orbitElMax);
  };

  /* 详情每帧状态导出（供 motion 更新 DOM 标签） */
  Galaxy3DMap.prototype._detailFrameState = function () {
    if (!this._detail) return null;
    var out = { role: this._detail.role, hover: this.hoverRole, neighbors: [], star: null };
    var p = this._projected[this._detail.role];
    if (p) out.star = { x: p.x, y: p.y, r: p.r, behind: p.behind };
    for (var i = 0; i < this._detail.neighbors.length; i++) {
      var nb = this._detail.neighbors[i];
      var pp = this._projected[nb.role];
      if (!pp) continue;
      out.neighbors.push({
        role: nb.role, x: pp.x, y: pp.y, r: pp.r, behind: pp.behind,
        count: nb.count, incoming: nb.incoming, outgoing: nb.outgoing,
        round: nb.round,
      });
    }
    return out;
  };

  Galaxy3DMap.prototype.cancelLoop = function () {
    if (this._rafId !== null) { caf(this._rafId); this._rafId = null; }
    if (TV.motion) TV.motion.unregisterLoop(this);
  };

  /* ---------- 调试验收（阶段③）：冻结动态 + 单帧渲染；仅供显式调试 URL 的验收面板使用 ---------- */
  Galaxy3DMap.prototype.setFrozen = function (flag) {
    if (flag) {
      /* 冻结：模拟时间停走、渲染循环停排；由调试面板显式 renderOnce 出图 */
      this._frozen = true;
      this.cancelLoop();
    } else {
      this._frozen = false;
      this._ensureLoop(); /* 恢复：_lastFrameT 重置为 -1（_ensureLoop 内），dt 从 0 起无跳变 */
    }
  };
  Galaxy3DMap.prototype.renderOnce = function () {
    /* 单帧渲染（真实场景/相机/着色器链路；冻结相位），供调试推进后出图 */
    if (!this._alive || this._contextLost) return;
    if (this._frozen) {
      this._roleUniforms.uTime.value = this._simT;
      this._dustUniforms.uTime.value = this._simT;
    }
    /* 应用 driveEnter/applyCinematic 产生的 dirty 相机（冻结时不走 _tick，相机矩阵须在此更新，避免画面位姿滞后） */
    if (this._cam && this._cam.dirty) this._applyCamera();
    this._updateProjections();
    if (this._lens && this._lensEffective()) {
      this.renderer.setRenderTarget(this._lens.rt);
      this.renderer.render(this.scene, this.camera);
      this.renderer.setRenderTarget(null);
      this.renderer.render(this._lensQuadScene, this._lensQuadCam);
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  };

  Galaxy3DMap.prototype.destroy = function () {
    /* 阶段⑥完整 dispose 审计：几何/材质/纹理（含 CanvasTexture/RenderTarget）/渲染器全释放；
       window/document 级监听精确解绑（元素级监听随子树移除释放）；详情回调清理；DOM 移除。
       renderer.info.memory 的 geometries/textures 在 20 次进出基线中应回到初值。 */
    if (this._destroyed) return;
    this._destroyed = true;
    this._alive = false;
    this._travel = null;
    this._detailFrameCb = null;
    this._detailNeighborCb = null;
    this._detail = null;
    this._detailMode = false;
    this.lensEnd();
    this.cancelLoop();
    this._disposeSceneAll();
    try { if (this.renderer) this.renderer.dispose(); } catch (e) { /* 忽略 */ }
    this._unbindGlobal();
    try { this.container.classList.remove("starmap-wrap"); } catch (e) { /* 忽略 */ }
    try { while (this.container.firstChild) this.container.removeChild(this.container.firstChild); } catch (e) { /* 忽略 */ }
    this.canvas = null; this.glEl = null; this.legend = null;
    this.renderer = null; this.scene = null; this.camera = null;
  };

  /* ---------- 阶段⑥：资源审计 / 首 90 帧实测定档 / 动态回退 ---------- */

  Galaxy3DMap.prototype._disposeSceneObject = function (obj) {
    /* 单对象释放：geometry + material（含数组型）+ material.map（CanvasTexture 等） */
    try { if (obj.geometry && obj.geometry.dispose) obj.geometry.dispose(); } catch (e) { /* 忽略 */ }
    try {
      if (obj.material) {
        var mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (var i = 0; i < mats.length; i++) {
          if (mats[i] && mats[i].map && mats[i].map.dispose) mats[i].map.dispose();
          if (mats[i] && mats[i].dispose) mats[i].dispose();
        }
      }
    } catch (e) { /* 忽略 */ }
  };

  Galaxy3DMap.prototype._disposeSceneAll = function () {
    /* 场景全遍历（星点/尘埃/光丝/悬停光丝/星云 Sprite 及其 CanvasTexture/选中环/详情邻居线/流光） */
    var self = this;
    try {
      if (this.scene) this.scene.traverse(function (o) { self._disposeSceneObject(o); });
    } catch (e) { /* 忽略 */ }
    /* 直接持有的几何/材质兜底（几何属性替换型：_dustGeo/_filGeo 等不重挂 scene 也能释放） */
    var own = ["_roleGeo", "_roleMat", "_dustGeo", "_dustMat", "_filGeo", "_filMat",
      "_detailNeighborGeo", "_detailNeighborMat", "_streamGeo", "_streamMat"];
    for (var i = 0; i < own.length; i++) {
      try { if (this[own[i]] && this[own[i]].dispose) this[own[i]].dispose(); } catch (e) { /* 忽略 */ }
      this[own[i]] = null;
    }
  };

  Galaxy3DMap.prototype.resourceInfo = function () {
    /* 真实资源计数（Three r128 renderer.info.memory）：20 次进出基线用；不可用返回 null 不虚报 */
    try {
      if (!this.renderer || !this.renderer.info) return null;
      var m = this.renderer.info.memory;
      return { geometries: m.geometries, textures: m.textures };
    } catch (e) { return null; }
  };

  Galaxy3DMap.prototype.forceLoseContext = function () {
    /* 仅 QA：真实浏览器触发 context loss 事件，验证动态回退路径（不经模拟事件） */
    try {
      if (this.renderer && this.renderer.forceContextLoss) { this.renderer.forceContextLoss(); return true; }
    } catch (e) { /* 忽略 */ }
    return false;
  };

  Galaxy3DMap.prototype._finishCalib = function () {
    /* 首 90 帧真实未截断间隔定初档：p95≤16.7ms 且无 >32ms 帧 → high；p95≤24 且 >32ms≤1 → mid；否则 low。
       有效样本不足不虚报：保持保守 low。手动档（params.tier）始终优先（motion.effTier 不受影响）。 */
    this._calibDone = true;
    var iv = this._calibIntervals.slice();
    if (iv.length < 8) {
      this._calibSummary = { source: "first-90-frames", sample_count: iv.length, tier: "low", note: "有效样本不足，保持保守低档" };
      return;
    }
    iv.sort(function (a, b) { return a - b; });
    var pctAt = function (arr, p) { return arr[Math.min(arr.length - 1, Math.floor(arr.length * p))]; };
    var p50 = Math.round(pctAt(iv, 0.5) * 100) / 100;
    var p95 = Math.round(pctAt(iv, 0.95) * 100) / 100;
    var over16 = 0, over32 = 0, k;
    for (k = 0; k < iv.length; k++) { if (iv[k] > 16.7) over16++; if (iv[k] > 32) over32++; }
    var tier = "low";
    if (p95 <= 16.7 && over32 === 0) tier = "high";
    else if (p95 <= 24 && over32 <= 1) tier = "mid";
    this._calibSummary = {
      source: "first-90-frames",
      sample_count: iv.length,
      p50: p50, p95: p95,
      max: Math.round(iv[iv.length - 1] * 100) / 100,
      frames_over_16_7ms: over16,
      frames_over_32ms: over32,
      tier: tier,
      note: "首次 90 帧真实可见运行 rAF 间隔实测（全部正间隔计入含长帧卡顿；仅隐藏/冻结/循环重启边界断开，暂停时长不混入）；随后 adaptAutoTier 按转场采样继续 adapt",
    };
    try { if (TV.motion && TV.motion.setCalibTier) TV.motion.setCalibTier(tier, this._calibSummary); } catch (e) { /* 忽略 */ }
    if (this._rendered) this._applyTier(); /* 初档生效：立即应用 dpr/dust/nebula */
  };

  Galaxy3DMap.prototype.calibration = function () {
    /* 采样状态诚实导出（进行中/被截断不隐瞒） */
    return {
      done: this._calibDone,
      frames_left: Math.max(0, 90 - this._calibIntervals.length), /* 恒由 90 - samples.length 派生 */
      collected: this._calibIntervals.length,
      summary: this._calibSummary,
    };
  };

  Galaxy3DMap.prototype._fallBackToLegacy = function (reason) {
    /* 阶段⑥动态回退：运行时真实 context loss → legacy SVG。
       外部已持有的 map 接口仍可用（render/setSelected/screenPointOf/destroy 代理到 legacy 实例）；
       保留真实 data/callbacks/筛选；安全结束 motion（进行中转场/详情/RT/inert/history 由 motion.cleanup 处理）。 */
    if (this._fallbackDone) return;
    this._fallbackDone = true;
    this._contextLost = true;
    /* 1) motion 侧安全结束（无动画直清：canvas 搬回、透镜释放、inert/幕布/history 清理） */
    try { if (TV.motion && TV.motion.handleContextLoss) TV.motion.handleContextLoss(this); } catch (e) { /* 忽略 */ }
    /* 2) 3D 侧立即停止并完整释放 */
    this._alive = false;
    this._travel = null;
    this._detailFrameCb = null;
    this._detailNeighborCb = null;
    this.lensEnd();
    this.cancelLoop();
    this._disposeSceneAll();
    try { if (this.renderer) this.renderer.dispose(); } catch (e) { /* 忽略 */ }
    this._unbindGlobal();
    /* 3) 保留真实数据/回调/筛选/选中，创建 legacy 实例。
       审查修正：筛选必须真实转发（丢失 {} 会清空筛选），oldCanvas 必须区分（否则 320ms 后误删 legacy 新 DOM） */
    var net = this.network;
    var selRole = this.selectedRole;
    var fbFilterRoles = this.filterRoles || null;                    /* 当前真实筛选（Set 或 null） */
    var fbMatchCount = (this.matchCount !== undefined && this.matchCount !== null) ? this.matchCount : null;
    var oldCanvas = this.canvas;                                    /* 旧 3D 画布：仅供 320ms 定时器删除与诊断引用 */
    this._oldCanvas = oldCanvas;
    var self = this;
    var legacy = null;
    try { legacy = createLegacy(this.container, this._opts || {}, reason); } catch (e) { legacy = null; }
    if (!legacy) {
      try {
        var note = TV.el("div", "map-fallback-note", "WebGL 上下文丢失且旧视图不可用：" + (reason || ""));
        this.container.appendChild(note);
      } catch (e2) { /* 忽略 */ }
      return;
    }
    this._legacyInst = legacy;
    if (net && legacy.render) {
      try { legacy.render(net, { filterRoles: fbFilterRoles, matchCount: fbMatchCount }); } catch (e) { /* 忽略 */ }
    }
    if (selRole && legacy.setSelected) { try { legacy.setSelected(selRole); } catch (e) { /* 忽略 */ } }
    /* 4) 300ms 降级转场：旧 3D 画布淡出后移除（仅删 oldCanvas），legacy 淡入；定时器可被 destroy 取消 */
    try {
      if (oldCanvas) oldCanvas.classList.add("imm-fallback-fade");
      if (legacy.canvas) legacy.canvas.classList.add("imm-fallback-in");
      this._fallbackTimer = setTimeout(function () {
        self._fallbackTimer = null;
        if (self._destroyed) return;                                /* 已销毁：不再回调（不读空 legacy） */
        try { if (legacy && legacy.canvas) legacy.canvas.classList.remove("imm-fallback-in"); } catch (e) { /* 忽略 */ }
        try { if (oldCanvas && oldCanvas.parentNode) oldCanvas.parentNode.removeChild(oldCanvas); } catch (e) { /* 忽略 */ }
      }, 320);
    } catch (e) { /* 忽略 */ }
    /* 4.5) 公开字段同步指向 legacy 真实对象（外部 motion/角色代理持有的本实例继续可用，不残留失效 3D DOM） */
    if (legacy.canvas) this.canvas = legacy.canvas;                 /* 容器画布：parentNode/getBoundingClientRect 有效 */
    if (legacy._nodes) this._nodes = legacy._nodes;               /* 节点表：motion 拓扑高亮 nodeEl 直接可用 */
    if (legacy._nodeIndex) this._nodeIndex = legacy._nodeIndex; /* 角色→索引：finishExit a11y 焦点还原用 */
    this._a11yItems = null; this.a11yList = null;                 /* 3D 无障碍代理列表已断开：清空防退出焦点取到失效元素 */
    this.hoverRole = null;                                          /* hover 状态由 legacy 自管理 */
    this._cin = null; this._cinematic = false;                      /* 3D 焦点/转场对象不残留 */
    /* 5) 接口代理（审查补齐：render/filter[setSelected]/select/focus/destroy 全链可用）。
       外部（app.js/motion.js/独立调用）持有的本实例继续可用；legacy 独有能力（缩放/复位/聚焦）真实转发，
       3D 转场链不可用部分为安全空实现（motion 走 enterLegacy/exitStaticFade 分支，不再触碰 3D 链路） */
    this.render = function (network, opts2) {
      this.network = network;
      /* 同步筛选状态（motion.js 直接读 map.filterRoles/matchCount，必须随每次调用更新为真实值） */
      this.filterRoles = (opts2 && opts2.filterRoles) || null;
      this.matchCount = (opts2 && opts2.matchCount !== undefined) ? opts2.matchCount : null;
      var r = legacy.render(network, opts2 || {});
      /* 真实页面实测（阶段⑥ context loss 回退后再次 render）：legacy.render 每次全量重建
         _nodes/_nodeIndex，代理必须逐次重新同步为最新真实对象——否则 map._nodes 指上一轮
         已断开 DOM（退出焦点落 BODY、节点/按钮失效）。 */
      this._nodes = legacy._nodes || null;
      this._nodeIndex = legacy._nodeIndex || null;
      if (legacy.canvas) this.canvas = legacy.canvas;
      return r;
    };
    this.setSelected = function (role) {
      this.selectedRole = role || null;                             /* 同步选中（motion/详情读 map.selectedRole） */
      return legacy.setSelected(role);
    };
    this.setZoom = function (z, anchor) { return legacy.setZoom(z, anchor); }; /* legacy 缩放 */
    this.resetLayout = function () { return legacy.resetLayout(); };           /* legacy 复位 */
    this.beginFocus = function (role, ms) { return legacy.beginFocus(role, ms); }; /* 聚焦 focus */
    this.endFocus = function (role, ms, done) { return legacy.endFocus(role, ms, done); };
    this.screenPointOf = function (role) { return legacy.screenPointOf(role); };
    this.snapLayout = function () { return legacy.snapLayout(); };
    this.cancelLoop = function () { return legacy.cancelLoop(); };
    this._motionLocked = function () { return legacy._motionLocked(); };       /* 内部状态真实转发 */
    this._staticNow = function () { return legacy._staticNow(); };
    this._reducedNow = function () { return legacy._staticNow ? legacy._staticNow() : false; };
    this.enterDetail = null; this.travelTo = null; this.exitDetail = null; /* 3D 详情链路不可用（motion 走 legacy 分支） */
    this.prepareCinematic = function () { /* 回退模式：无 3D 转场（motion.enterLegacy 接管） */ };
    this.applyCinematic = function () { /* 兼容空实现 */ };
    this.finishCinematic = function () { /* 兼容空实现 */ };
    this.lensBegin = function () { }; this.lensEnd = function () { }; this.lensUpdate = function () { };
    this.setFrozen = function () { }; this.renderOnce = function () { };
    this.canvasRect = function () { return null; };
    this.applyTravel = function () { }; this.endTravel = function () { };
    this.endCinematic = function () { }; this.setCollapse = function () { };
    this.beginExitReturn = function () { };
    this.setDetailFrameCb = function () { }; this.setDetailNeighborCb = function () { };
    this.destroy = function () {
      if (self._destroyed) return;                                  /* 幂等：重复调用直接返回 */
      self._destroyed = true;
      if (self._fallbackTimer) { clearTimeout(self._fallbackTimer); self._fallbackTimer = null; } /* 取消回退转场定时器 */
      try { if (legacy && legacy.cancelLoop) legacy.cancelLoop(); } catch (e) { /* 忽略 */ } /* legacy rAF 停止（无 destroy 方法） */
      try { if (legacy && legacy.destroy) legacy.destroy(); } catch (e) { /* 忽略 */ }
      legacy = null;
      try { if (oldCanvas && oldCanvas.parentNode) oldCanvas.parentNode.removeChild(oldCanvas); } catch (e) { /* 忽略 */ }
      try { while (self.container && self.container.firstChild) self.container.removeChild(self.container.firstChild); } catch (e) { /* 忽略 */ }
    };
  };

  /* ---------- 转场兼容接口（阶段①过渡实现；阶段③由新时间线替换） ---------- */
  Galaxy3DMap.prototype.prepareCinematic = function (role) {
    var idx = this._nodeIndex ? this._nodeIndex[role] : undefined;
    var pos = idx !== undefined && this._data.pos[idx] ? this._data.pos[idx] : null;
    if (!pos) return;
    this.cancelLoop();
    var c = this._cam;
    this._cin = {
      role: role, active: true, legacy: false,
      star: { x: pos.x, y: pos.y, z: pos.z },
      savedCam: { az: c.az, el: c.el, dist: c.dist, tx: c.tx, ty: c.ty, tz: c.tz },
      savedFocusRange: GALAXY.focusRangeOverview,
    };
    this._cinematic = true;
    this._stopIdleSpin();
    this.selectedRole = role;
    this.hoverRole = null;
    this._applyHighlight();
    this._hideTip();
    this.canvas.classList.add("cinematic");
    this.container.classList.add("cinematic");
    this._setMotionStatus("转场中");
    /* 后续每帧渲染（60fps） */
    this._ensureLoop();
  };

  Galaxy3DMap.prototype.applyCinematic = function (p, h, pressF, sMs) {
    var cin = this._cin;
    if (!cin || !cin.active) return;
    p = clamp(p || 0, 0, 1);
    var cam = this._cam;
    var s = cin.savedCam;
    var star = cin.star;
    var reduced = this._reducedNow();
    if (reduced) { p = p > 0 ? 1 : 0; }

    /* 镜头飞近（规格第七节）：由 savedCam 球坐标反算 world 相机 P，以被点星为固定 target 反解起始
       球坐标，使 p=0 时 world 位置精确等于 P（无跳变）；球面弧飞到距星 9 / 方位 +14°、俯仰保持总览
       可读 24°（不贴盘、不制造强旋涡）；始终 lookAt 被点星。飞近终点存 flyEnd 供阶段⑤逆用。 */
    if (!cin.flyStart) {
      var pwx = s.tx + s.dist * Math.cos(s.el) * Math.sin(s.az);
      var pwy = s.ty + s.dist * Math.sin(s.el);
      var pwz = s.tz + s.dist * Math.cos(s.el) * Math.cos(s.az);
      var ox = pwx - star.x, oy = pwy - star.y, oz = pwz - star.z;
      var startDist = Math.sqrt(ox * ox + oy * oy + oz * oz) || 1;
      cin.flyStart = {
        az: Math.atan2(ox, oz),
        el: Math.asin(clamp(oy / startDist, -1, 1)),
        dist: startDist,
      };
      cin.flyEnd = {
        az: cin.flyStart.az + GALAXY.approachAzOffsetDeg * Math.PI / 180,
        el: GALAXY.camElDeg * Math.PI / 180,   /* 总览可读俯仰（约 24°，非详情 6°） */
        dist: GALAXY.approachDistance,          /* 距被点星 9 */
      };
      this._flyEnd = cin.flyEnd;               /* 实例级保存，供阶段⑤逆用 */
    }
    var fs = cin.flyStart, fe = cin.flyEnd;
    cam.az = lerp(fs.az, fe.az, p);
    cam.el = lerp(fs.el, fe.el, p);
    cam.dist = lerp(fs.dist, fe.dist, p);
    cam.tx = star.x; cam.ty = star.y; cam.tz = star.z; /* 始终 lookAt 被点星 */
    cam.dollyTarget = cam.dist;
    cam.dirty = true;
    /* 景深焦点锁定被点星，focusRange 400→10 */
    this._roleUniforms.uFocusPos.value.set(star.x, star.y, star.z);
    this._roleUniforms.uFocusRange.value = lerp(GALAXY.focusRangeOverview, GALAXY.focusRangeNear, p);
    this._roleUniforms.uBokehMax.value = GALAXY.bokehMax * p;
    /* 按压：被选星 scale 0.92→1（前 120ms） */
    this._roleUniforms.uPressF.value = clamp(pressF || 0, 0, 1);
    /* 光丝 0–300ms 按规格原始 s 独立淡出（不再耦合已缓动 flyP） */
    var fadeF = 1 - clamp((isFinite(sMs) ? sMs : 0) / GALAXY.filamentFadeMs, 0, 1);
    this._setFilamentFade(fadeF);
    /* 黑洞阶段 h：幕布由 motion 的 DOM 层绘制，3D 场景无需处理（阶段③接管） */
    this._ensureLoop();
  };

  /* 转场光丝淡出：f∈[0,1]（0=全淡，1=全显）；写入 ribbon alpha */
  Galaxy3DMap.prototype._setFilamentFade = function (f) {
    this._edgeFade = clamp(isFinite(f) ? f : 1, 0, 1);
    if (this._filGeo && this._filGeo.attributes.aAlpha) {
      this._fillEdgeDyn(this._filGeo.attributes.aAlpha.array, this._filGeo.attributes.aWidth.array, this._filGeo.attributes.aFlow.array);
      this._filGeo.attributes.aAlpha.needsUpdate = true;
    }
  };

  /* 面板滑杆「光丝强度」（旧 filament 参数，转场淡出强度）：更新后重刷光丝 alpha */
  Galaxy3DMap.prototype.applyFilamentStrength = function () { this._setFilamentFade(1); };

  /* 「连线强度」滑杆（edgeAlpha 参数）：更新后重刷 ribbon 基础 alpha（含 E>200 缩放） */
  Galaxy3DMap.prototype.applyEdgeStrength = function () {
    if (!this._edgePairs || !this._edgePairs.length) return;
    var ecfg = this._edgeCfg();
    var baseAlpha = this._edgeAlphaParam();
    var E = this._edgePairs.length;
    if (E > 200) baseAlpha = Math.max(ecfg.alphaMin, baseAlpha * Math.sqrt(200 / E));
    for (var i = 0; i < E; i++) {
      this._edgeBaseAlpha[i] = this._edgePairs[i].dim * baseAlpha;
    }
    this._edgeDirty = true;
    this._ensureLoop();
  };

  /* 坍缩（阶段③）：被点星 scale 1→0（easeInCubic 由调用方算好传入）、亮度 ×2.2 后归零 */
  Galaxy3DMap.prototype.setCollapse = function (f) {
    this._roleUniforms.uCollapse.value = clamp(isFinite(f) ? f : 0, 0, 1);
    this._ensureLoop();
  };

  /* 成功进入详情（全黑换场后）：只清转场状态，不回滚相机（详情相机由 enterDetail 接管） */
  Galaxy3DMap.prototype.endCinematic = function () {
    this._cin = null;
    this._cinematic = false;
    this._roleUniforms.uCollapse.value = 0;
    this._roleUniforms.uPressF.value = 0;
    this.canvas.classList.remove("cinematic");
    this.container.classList.remove("cinematic");
    this._setMotionStatus("详情中");
  };

  Galaxy3DMap.prototype.finishCinematic = function () {
    var cin = this._cin;
    this._cin = null;
    this._cinematic = false;
    if (cin && cin.savedCam) {
      var c = this._cam;
      var s = cin.savedCam;
      c.az = s.az; c.el = s.el; c.dist = s.dist;
      c.tx = s.tx; c.ty = s.ty; c.tz = s.tz;
      c.dollyTarget = s.dist;
      c.velAz = 0; c.velEl = 0; c.reset = null;
      c.dirty = true;
    }
    this._roleUniforms.uFocusPos.value.set(0, 0, 0);
    this._roleUniforms.uFocusRange.value = GALAXY.focusRangeOverview;
    this._roleUniforms.uBokehMax.value = 0;
    this._roleUniforms.uPressF.value = 0;
    this._roleUniforms.uCollapse.value = 0;
    this._setFilamentFade(1);
    this._applyHighlight();
    this.canvas.classList.remove("cinematic");
    this.container.classList.remove("cinematic");
    this._setMotionStatus("静止");
    this._ensureLoop();
  };

  Galaxy3DMap.prototype.screenPointOf = function (role) {
    var p = this._projected[role];
    if (!p) return null;
    var rect = this._measureCanvasRect();
    return { x: rect ? rect.left + p.x : p.x, y: rect ? rect.top + p.y : p.y };
  };

  Galaxy3DMap.prototype._setMotionStatus = function (text) {
    if (this._motionStatus) this._motionStatus.textContent = text;
  };

  /* ---------- 参数与性能采样面板（折叠；只存显示偏好） ---------- */
  Galaxy3DMap.prototype._buildPanels = function () {
    var self = this;
    var wrap = TV.el("div", "map-panels");

    function sliderRow(key, label, min, max, step, unit, body) {
      var row = TV.el("div", "pd-row");
      row.dataset.pkey = key;
      row.appendChild(TV.el("span", "pd-label", label + "："));
      var inp = document.createElement("input");
      inp.type = "range";
      inp.min = String(min); inp.max = String(max); inp.step = String(step);
      inp.value = String(TV.motion.params[key]);
      inp.setAttribute("aria-label", label);
      var badge = TV.el("span", "pd-value", String(TV.motion.params[key]) + unit);
      inp.addEventListener("input", function () {
        var v = TV.motion.setParam(key, parseFloat(inp.value));
        inp.value = String(v);
        badge.textContent = String(v) + unit;
      });
      row.appendChild(inp);
      row.appendChild(badge);
      body.appendChild(row);
      return row;
    }

    /* ① 3D 银河（状态 + 说明；无拖动相关参数） */
    var d1 = TV.el("details", "map-details");
    d1.appendChild(TV.el("summary", null, "3D 银河"));
    var body1 = TV.el("div", "pd-body");
    var statusRow = TV.el("div", "pd-row");
    statusRow.appendChild(TV.el("span", "pd-label", "动画状态："));
    self._motionStatus = TV.el("span", "pd-value", "静止");
    statusRow.appendChild(self._motionStatus);
    body1.appendChild(statusRow);
    var modeRow = TV.el("div", "pd-row");
    modeRow.appendChild(TV.el("span", "pd-label", "渲染模式："));
    modeRow.appendChild(TV.el("span", "pd-value", "3D 银河（WebGL）"));
    body1.appendChild(modeRow);
    body1.appendChild(TV.el("span", "faint",
      "拖拽旋转视角（仰角 ±80°）、滚轮缩放、右键或 Shift+拖拽平移、双击复位；" +
      "空闲 4 秒后缓慢自转，交互即停。节点位置仅排版，连线是该轮实际消息。"));
    d1.appendChild(body1);
    wrap.appendChild(d1);

    /* ② 电影转场（阶段③新时间线：黑洞幕布 + 光子环 + 引力透镜；集中 CINEMA 参数） */
    var d3 = TV.el("details", "map-details");
    d3.appendChild(TV.el("summary", null, "电影转场"));
    var body3 = TV.el("div", "pd-body");
    var ui = TV.motion.uiRanges || {};
    sliderRow("enterMs", "进入时长", ui.enterMs[0], ui.enterMs[1], 50, " ms", body3);
    sliderRow("exitMs", "退出时长", ui.exitMs[0], ui.exitMs[1], 50, " ms", body3);
    sliderRow("travelMs", "跳转时长", ui.travelMs[0], ui.travelMs[1], 40, " ms", body3);
    sliderRow("ring", "光环强度", 0, 1, 0.05, "", body3);
    sliderRow("dust", "星尘密度", 0, 1, 0.05, "", body3);
    sliderRow("filament", "光丝强度", 0, 2, 0.05, "×", body3);

    var cinRow = TV.el("div", "pd-row");
    cinRow.dataset.pkey = "cinema";
    cinRow.appendChild(TV.el("span", "pd-label", "转场模式："));
    var cinSel = document.createElement("select");
    cinSel.className = "ctl";
    [["full", "完整（黑洞幕布 1400ms）"], ["short", "简短（450ms 无黑洞）"], ["off", "直接切换"]].forEach(function (p) {
      var opt = document.createElement("option");
      opt.value = p[0];
      opt.textContent = p[1];
      cinSel.appendChild(opt);
    });
    cinSel.value = TV.motion.params.cinema;
    cinSel.setAttribute("aria-label", "转场模式");
    cinSel.addEventListener("change", function () {
      TV.motion.setParam("cinema", cinSel.value);
    });
    cinRow.appendChild(cinSel);
    body3.appendChild(cinRow);

    var tierRow = TV.el("div", "pd-row");
    tierRow.dataset.pkey = "tier";
    tierRow.appendChild(TV.el("span", "pd-label", "质量档："));
    var tierSel = document.createElement("select");
    tierSel.className = "ctl";
    ["auto", "high", "mid", "low"].forEach(function (t) {
      var opt = document.createElement("option");
      opt.value = t;
      opt.textContent = t === "auto" ? "自动" : t === "high" ? "高（星尘 9000 / dpr≤2）" : t === "mid" ? "中（星尘 5200 / dpr≤1.5）" : "低（星尘 2200 / dpr 1）";
      tierSel.appendChild(opt);
    });
    tierSel.value = TV.motion.params.tier;
    tierSel.addEventListener("change", function () {
      TV.motion.setParam("tier", tierSel.value);
      self._applyTier();
    });
    tierRow.appendChild(tierSel);
    body3.appendChild(tierRow);

    var cinBtnRow = TV.el("div", "pd-row");
    var replayBtn = TV.el("button", null, "重播转场");
    replayBtn.type = "button";
    replayBtn.addEventListener("click", function () {
      if (!TV.motion.replay()) self._perfStatus && (self._perfStatus.textContent = "尚未进入过详情，先点星点进入一次");
    });
    var cinDefBtn = TV.el("button", null, "恢复默认");
    cinDefBtn.type = "button";
    cinDefBtn.addEventListener("click", function () {
      var defaults = { enterMs: 1400, exitMs: 1100, travelMs: 520, ring: 1, dust: 1, filament: 1, tier: "auto", cinema: "full" };
      Object.keys(defaults).forEach(function (k) { TV.motion.setParam(k, defaults[k]); });
      self._applyTier();
      self.applyFilamentStrength();
      body3.querySelectorAll("[data-pkey]").forEach(function (row) {
        var key = row.dataset.pkey;
        var inp = row.querySelector("input");
        if (!inp) return;
        var badge = row.querySelector(".pd-value");
        inp.value = String(TV.motion.params[key]);
        if (badge) badge.textContent = String(TV.motion.params[key]) + (key.indexOf("Ms") >= 0 ? " ms" : key === "filament" ? "×" : "");
        if (key === "cinema") cinSel.value = TV.motion.params.cinema;
        if (key === "tier") tierSel.value = TV.motion.params.tier;
      });
    });
    cinBtnRow.appendChild(replayBtn);
    cinBtnRow.appendChild(cinDefBtn);
    body3.appendChild(cinBtnRow);
    body3.appendChild(TV.el("span", "faint",
      "阶段③：进入=黑洞幕布转场（按压→飞近→坍缩→黑洞→全黑换场→径向揭开）；进入中点击/空格快进，Esc 安全取消。" +
      "默认进入 1400ms / 退出 1100ms；退出真正反向还原属阶段⑤。"));
    d3.appendChild(body3);
    wrap.appendChild(d3);

    /* ③ 性能采样（手动 10 秒 + 转场进入/退出自动记录） */
    var d2 = TV.el("details", "map-details");
    d2.appendChild(TV.el("summary", null, "性能采样"));
    var body2 = TV.el("div", "pd-body");
    var status = TV.el("span", "perf-status", "未采样");
    var startBtn = TV.el("button", null, "开始采样（10 秒）");
    startBtn.type = "button";
    var stopBtn = TV.el("button", null, "停止采样");
    stopBtn.type = "button";
    stopBtn.classList.add("hidden");
    var out = TV.el("pre", "perf-out hidden");
    var cond = TV.el("span", "faint", "");
    var row2 = TV.el("div", "pd-row");
    row2.appendChild(status);
    row2.appendChild(startBtn);
    row2.appendChild(stopBtn);
    body2.appendChild(row2);
    body2.appendChild(cond);
    body2.appendChild(out);
    d2.appendChild(body2);
    wrap.appendChild(d2);

    self._perfStatus = status;
    self._perfStartBtn = startBtn;
    self._perfStopBtn = stopBtn;
    self._perfOut = out;
    self._perfCond = cond;

    TV.motion.perf.onDone = function () { self._updatePerfPanel(); };

    function conditions() {
      return {
        seed: self.network ? self.network.seed : null,
        beta: self.network ? self.network.beta : null,
        t: self.network ? self.network.t : null,
        renderer: "three3d",
        reducedMotion: TV.motion.reduced(),
        zoom: Math.round(self.zoom * 100) / 100,
        nodes: self.network ? self.network.nodes.length : null,
        dust: self._tierCap.dust,
        viewport: (typeof window.innerWidth === "number" ? window.innerWidth : "?") +
          "x" + (typeof window.innerHeight === "number" ? window.innerHeight : "?"),
        seconds: 10,
        /* 帧率策略：交互/转场/采样为 60fps；空闲 30fps。render() 后前 90 帧为校准样本
           （60fps 连续帧），与空闲 30fps 样本分离，阶段⑥用校准窗口实测初始质量档 */
        framePolicy: "60fps(interaction/transition/sampling) | 30fps(idle) | first90frames=calibration(60fps)",
        calibFramesLeft: self._calibRemaining,
        calib: self.calibration ? self.calibration() : null,
      };
    }
    startBtn.addEventListener("click", function () {
      var started = TV.motion.perf.begin(10, conditions());
      if (!started) return;
      self._perfCond.textContent = "采样条件：" + JSON.stringify(TV.motion.perf.conditions);
      status.textContent = "采样中…";
      startBtn.classList.add("hidden");
      stopBtn.classList.remove("hidden");
    });
    stopBtn.addEventListener("click", function () {
      TV.motion.perf.stop();
    });
    this._perfConditions = conditions;
    this.container.appendChild(wrap);
  };

  Galaxy3DMap.prototype._updatePerfPanel = function () {
    if (!this._alive || !this._perfStatus) return;
    var r = TV.motion.perf.results;
    var tr = TV.motion.perf.transitionResults || {};
    this._perfStatus.textContent = TV.motion.perf.state === "running"
      ? "采样中…"
      : r ? "已采样（10 秒）" : "未采样";
    this._perfStartBtn.classList.toggle("hidden", TV.motion.perf.state === "running");
    this._perfStopBtn.classList.toggle("hidden", TV.motion.perf.state !== "running");
    var lines = [];
    function trLines(mode) {
      var x = tr[mode];
      var modeName = mode === "enter" ? "进入" : mode === "exit" ? "退出" : mode === "travel" ? "跳转" : mode;
      if (!x) return ["转场" + modeName + "：尚未记录"];
      var state = x.aborted ? "被中断" : "完成";
      return [
        "转场" + modeName + "（" + x.durationMs + "ms，" + state + "）：rAF p50/p95/max = " +
          x.p50 + " / " + x.p95 + " / " + x.max + " ms",
        "  首帧间隔 " + x.first_frame_ms + " ms；>16.7ms " + x.frames_over_16_7ms + " 帧；>32ms " + x.frames_over_32ms + " 帧；样本 " + x.sample_count,
        "  条件：" + JSON.stringify(x.conditions),
        "  " + x.note,
      ];
    }
    lines = lines.concat(trLines("enter")).concat(trLines("exit")).concat(trLines("travel"));
    if (r) {
      lines = lines.concat([
        "手动 10 秒采样：rAF 间隔 p50/p95/max：" + r.p50 + " / " + r.p95 + " / " + r.max + " ms",
        ">32ms 帧数：" + r.frames_over_32ms + "，样本数：" + r.sample_count,
        "单帧渲染耗时（含 3D 渲染）p50/p95/max：" + r.layout_ms_p50 + " / " + r.layout_ms_p95 + " / " + r.layout_ms_max + " ms（步样本 " + r.step_samples + "）",
        "条件：" + JSON.stringify(r.conditions),
        r.note,
      ]);
    }
    if (lines.length) {
      this._perfOut.textContent = lines.join("\n");
      this._perfOut.classList.remove("hidden");
    }
  };

  /* ---------- 着色器 ---------- */
  var ROLE_VERT = [
    "attribute float aSize;",
    "attribute vec3 aColor;",
    "attribute float aPhase;",
    "attribute float aDim;",
    "attribute float aHover;",
    "attribute float aFocus;",
    "attribute float aNeighbor;",
    "attribute float aOthers;",
    "uniform float uTime;",
    "uniform float uPixelRatio;",
    "uniform float uViewHeight;",
    "uniform float uFovRad;",
    "uniform float uFocusRange;",
    "uniform vec3 uFocusPos;",
    "uniform float uBokehMax;",
    "uniform float uMaxPointPx;",
    "uniform float uPressF;",
    "uniform float uCollapse;",
    "uniform float uReduced;",
    "uniform float uFogDensity;",
    "uniform float uDetail;",
    "uniform float uNeighborBoost;",
    "uniform float uNeighborGlowBoost;",
    "uniform float uOthersDim;",
    "varying vec3 vColor;",
    "varying float vDim;",
    "varying float vCoc;",
    "varying float vFade;",
    "varying float vHover;",
    "varying float vFocus;",
    "varying float vNeighbor;",
    "varying float vOthers;",
    "varying float vDetail;",
    "varying float vDist;",
    "varying float vSizeDim;",
    "void main() {",
    "  vec4 mv = modelViewMatrix * vec4(position, 1.0);",
    "  float dist = max(-mv.z, 0.1);",
    "  vDist = dist;",
    "  float df = distance(position, uFocusPos);",
    "  float coc = clamp((df - uFocusRange) / max(uFocusRange, 0.001), 0.0, 1.0);",
    "  vCoc = coc;",
    "  float bokehK = 1.0 + uBokehMax * coc;",
    "  float alphaK = 1.0 - 0.55 * coc;",
    "  /* 数据星闪烁仅 ±8%，周期 3–5s，相位随机；减少动态关闭 */",
    "  float tw = 1.0 + 0.08 * sin(uTime * (1.7 + fract(aPhase) * 0.5) + aPhase * 6.2831);",
    "  tw = mix(tw, 1.0, uReduced);",
    "  /* 按压/坍缩仅作用被点星（aFocus=1）：其他星不被一起缩放/坍缩（规格第七节「被点星坍缩」） */",
    "  float press = mix(0.92, 1.0, uPressF);",
    "  float pressK = mix(1.0, press, aFocus);",
    "  float collapseK = mix(1.0, (1.0 - uCollapse), aFocus);",
    "  float size = aSize * bokehK * pressK * collapseK * mix(1.0, uNeighborBoost, aNeighbor);",
    "  float scalePx = uViewHeight / (2.0 * tan(uFovRad * 0.5));",
    "  float px = size * scalePx / dist;",
    "  /* 统一完整精灵 CSS 直径 raw = px*6.5（px 为核心半径 CSS px）；先 CSS 钳制到 uMaxPointPx，",
    "     再仅 ×一次 DPR 得 gl_PointSize（device px）。overK = 理论直径/钳制直径（连续，≥1）。 */",
    "  float raw = px * 6.5;",
    "  float clampedRaw = min(raw, uMaxPointPx);",
    "  float overK = raw / max(clampedRaw, 0.001);",
    "  /* 能量补偿只对离焦背景（coc 高）：焦内主星/邻居即使被钳制也保持设计亮度，不被背景修正一起压暗 */",
    "  float energyDim = 1.0 / (1.0 + 0.22 * (overK - 1.0) * (overK - 1.0));",
    "  vSizeDim = mix(1.0, energyDim, coc);",
    "  gl_PointSize = clampedRaw * uPixelRatio;",
    "  vColor = aColor * tw * (1.0 + 1.2 * uCollapse * aFocus) * mix(1.0, uNeighborBoost, aNeighbor);", /* 坍缩增亮只对被点星；邻居 +20% */
    "  vDim = aDim;",
    "  vFade = alphaK * (1.0 - exp(-pow(dist * uFogDensity, 2.0)) * 0.35);",
    "  vHover = aHover;",
    "  vFocus = aFocus;",
    "  vNeighbor = aNeighbor;",
    "  vOthers = aOthers;",
    "  vDetail = uDetail;",
    "  gl_Position = projectionMatrix * mv;",
    "}",
  ].join("\n");

  var ROLE_FRAG = [
    "varying vec3 vColor;",
    "varying float vDim;",
    "varying float vCoc;",
    "varying float vFade;",
    "varying float vHover;",
    "varying float vFocus;",
    "varying float vNeighbor;",
    "varying float vOthers;",
    "varying float vDetail;",
    "varying float vSizeDim;",
    "uniform float uNeighborGlowBoost;",
    "uniform float uOthersDim;",
    "void main() {",
    "  vec2 uv = gl_PointCoord - 0.5;",
    "  float d = length(uv) * 2.0;",
    "  /* 核心：硬亮心占精灵半径 1/5（焦内保持 A/B CSS 色硬核心，拾取/辨识不受影响）；",
    "     高 coc 时核心半径收缩至消失、亮度压低（真实散景没有硬核心——外部核对实测：巨大离焦圆斑中心有硬亮心） */",
    "  float cocS = smoothstep(0.25, 0.9, vCoc);",
    "  float coreR = mix(0.20, 0.015, cocS);",
    "  float core = (1.0 - smoothstep(coreR - 0.07, coreR, d)) * mix(1.0, 0.35, cocS);",
    "  float edgeExp = mix(2.2, 0.9, vCoc);",
    "  float halo = pow(max(0.0, 1.0 - d), edgeExp) * mix(1.0, uNeighborGlowBoost, vNeighbor);",
    "  vec3 col = vColor * (1.0 + 0.25 * vHover);", /* 悬停核心提亮 25% */
    "  float a = (core * 1.0 + halo * 0.28) * vFade * vSizeDim;",
    "  a *= mix(0.14, 1.0, vDim);", /* 筛选淡化 */
    "  a *= mix(1.0, uOthersDim, vOthers);", /* 其余非关联星压暗（悬停联动） */
    "  /* 阶段2 详情模式：非邻居（既非被点星也非邻居）完全隐藏（暂停总览银河渲染，深空背景由 CSS 独立承担） */",
    "  if (vDetail > 0.5 && vNeighbor < 0.5 && vFocus < 0.5) {",
    "    a = 0.0;",
    "  }",
    "  /* 极细四向光芒：仅悬停状态 */",
    "  float ray = 0.0;",
    "  if (vHover > 0.5) {",
    "    float ax = abs(uv.x), ay = abs(uv.y);",
    "    ray = pow(max(0.0, 1.0 - max(ax * 16.0, ay * 16.0)), 2.0);",
    "    a = min(1.0, a + ray * 0.5);",
    "  }",
    "  gl_FragColor = vec4(col, a);",
    "}",
  ].join("\n");

  /* ---------- 连线 ribbon 着色器（阶段1 交付步①：屏幕空间等宽带状网格，非 gl.LINES） ----------
     顶点着色器：按相机朝向把每条曲线段沿屏幕空间切向法向挤出成 quad，
     宽度为 CSS px × dpr（物理像素），与视口分辨率正确换算（uViewportW/H 为物理像素）。
     片元着色器：fwidth 1px 抗锯齿 + 普通 alpha 混合（不叠白）；方向流光（sender→receiver）。 */
  var EDGE_VERT = [
    "attribute vec3 aTangent;",
    "attribute float aSide;",
    "attribute float aWidth;",
    "attribute float aAlpha;",
    "attribute float aFlow;",
    "attribute float aT;",
    "attribute vec3 aColor;",
    "attribute float aFlowPhase;",
    "uniform float uViewportW;",
    "uniform float uViewportH;",
    "varying vec3 vColor;",
    "varying float vAlpha;",
    "varying float vT;",
    "varying float vFlow;",
    "varying float vFlowPhase;",
    "varying float vEdge;",
    "void main() {",
    "  vec4 posClip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);",
    "  vec4 tanClip = projectionMatrix * modelViewMatrix * vec4(position + aTangent, 1.0);",
    "  vec2 posNdc = posClip.xy / max(posClip.w, 1e-6);",
    "  vec2 tanNdc = tanClip.xy / max(tanClip.w, 1e-6);",
    "  vec2 dir = tanNdc - posNdc;",
    "  float len = length(dir);",
    "  vec2 nrm = len < 1e-6 ? vec2(1.0, 0.0) : vec2(-dir.y, dir.x) / len;",
    "  float halfW = max(aWidth * 0.5, 0.0);",
    "  vec4 outClip = posClip;",
    "  outClip.xy += vec2(nrm.x * aSide * halfW * 2.0 / uViewportW, nrm.y * aSide * halfW * 2.0 / uViewportH) * posClip.w;",
    "  gl_Position = outClip;",
    "  vColor = aColor;",
    "  vAlpha = aAlpha;",
    "  vT = aT;",
    "  vFlow = aFlow;",
    "  vFlowPhase = aFlowPhase;",
    "  vEdge = aSide;",
    "}",
  ].join("\n");

  var EDGE_FRAG = [
    "varying vec3 vColor;",
    "varying float vAlpha;",
    "varying float vT;",
    "varying float vFlow;",
    "varying float vFlowPhase;",
    "varying float vEdge;",
    "uniform float uTime;",
    "uniform float uFlowPeriod;",
    "void main() {",
    "  float w = fwidth(vEdge);",
    "  float edge = 1.0 - smoothstep(1.0 - w, 1.0, abs(vEdge));",
    "  vec3 col = vColor;",
    "  float a = vAlpha * edge;",
    "  if (vFlow > 0.001) {",
    "    float p1 = fract(uTime / uFlowPeriod + vFlowPhase);",
    "    float p2 = fract(uTime / uFlowPeriod + vFlowPhase + 0.5);",
    "    float g1 = smoothstep(0.09, 0.0, abs(vT - p1));",
    "    float g2 = smoothstep(0.09, 0.0, abs(vT - p2));",
    "    float glow = max(g1, g2) * vFlow;",
    "    col += glow * vec3(0.55, 0.72, 1.0);",
    "    a = max(a, glow * 0.9);",
    "  }",
    "  gl_FragColor = vec4(col, a);",
    "}",
  ].join("\n");

  var DUST_VERT = [
    "attribute float aSize;",
    "attribute vec3 aColor;",
    "attribute float aPhase;",
    "attribute float aAlpha;",
    "uniform float uTime;",
    "uniform float uPixelRatio;",
    "uniform float uReduced;",
    "uniform float uFogDensity;",
    "varying vec3 vColor;",
    "varying float vAlpha;",
    "varying float vDist;",
    "void main() {",
    "  vec4 mv = modelViewMatrix * vec4(position, 1.0);",
    "  float dist = max(-mv.z, 0.1);",
    "  vDist = dist;",
    "  float tw = 1.0 + 0.15 * sin(uTime * (1.2 + fract(aPhase) * 0.9) + aPhase * 6.2831);",
    "  tw = mix(tw, 1.0, uReduced);",
    "  gl_PointSize = aSize * uPixelRatio;", /* 0.8–2.2px 屏幕恒定 */
    "  vColor = aColor * tw;",
    "  vAlpha = aAlpha * (1.0 - exp(-pow(dist * uFogDensity, 2.0)) * 0.4);",
    "  gl_Position = projectionMatrix * mv;",
    "}",
  ].join("\n");

  var DUST_FRAG = [
    "varying vec3 vColor;",
    "varying float vAlpha;",
    "void main() {",
    "  vec2 uv = gl_PointCoord - 0.5;",
    "  float d = length(uv) * 2.0;",
    "  float a = pow(max(0.0, 1.0 - d), 1.8) * vAlpha;",
    "  if (a < 0.004) discard;",
    "  gl_FragColor = vec4(vColor, a);",
    "}",
  ].join("\n");

  /* ========================================================================
     回退包装层：旧 SVG 实现（starmap-legacy.js，文件不改）禁用旧物理拖动/旧转场
     ======================================================================== */
  function createLegacy(container, opts, reason) {
    if (!LegacyFactory || !LegacyFactory.create) return null;
    var inst = null;
    try { inst = LegacyFactory.create(container, opts); } catch (e) { inst = null; }
    if (!inst) return null;
    /* 禁用旧物理拖动：覆盖拖动入口（物理引擎实例保留，但不再被用户交互驱动） */
    inst._dragTo = function () { /* 回退模式：不拖动 */ };
    inst._endDrag = function () { if (this._setMotionStatus) this._setMotionStatus("静止"); };
    /* 禁用旧聚焦兼容接口（不再驱动旧转场镜头） */
    inst.beginFocus = function () { /* 回退模式：无旧镜头转场 */ };
    inst.endFocus = function (role, ms, done) { if (done) done(); };
    var origRender = inst.render;
    inst.render = function (network, opts2) {
      origRender.call(inst, network, opts2);
      hideLegacyDragPanel(inst);
    };
    hideLegacyDragPanel(inst);
    /* 页面可见的诊断标记：渲染模式 + 回退原因（供只读核对一眼确认，不吞错误） */
    try {
      if (container) {
        container.dataset.renderMode = "legacy-fallback";
        if (reason) container.dataset.fallbackReason = reason;
        if (!container.querySelector(".map-fallback-note") && reason) {
          var note = TV.el("div", "map-fallback-note", "已回退旧 SVG 视图：" + reason + "（详情见控制台）");
          container.appendChild(note);
        }
      }
    } catch (e) { /* 忽略 */ }
    /* motion 端：转场降级为 300ms 淡入淡出 */
    try {
      if (TV.motion && TV.motion.setLegacyFallback) TV.motion.setLegacyFallback(true);
    } catch (e) { /* 忽略 */ }
    return inst;
  }

  function hideLegacyDragPanel(inst) {
    /* 旧「布局（拖动）」面板组已随新设计删除：回退模式下仅隐藏（文件内容不改） */
    try {
      var panels = inst.container ? inst.container.querySelectorAll(".map-details") : [];
      for (var i = 0; i < panels.length; i++) {
        var sum = panels[i].querySelector ? panels[i].querySelector("summary") : null;
        var txt = sum ? (sum.textContent || "") : "";
        if (txt.indexOf("布局") >= 0) panels[i].style.display = "none";
      }
    } catch (e) { /* 忽略 */ }
  }

  /* ---------- 对外工厂 ---------- */
  TV.StarMap = {
    create: function (container, opts) {
      /* 1) vendor/three.min.js 未加载（真实环境缺失）→ 明确诊断后回退 */
      if (!THREE) {
        var noThreeMsg = "window.THREE 未加载（/vendor/three.min.js 404 或脚本失败）";
        try { if (window.console && console.warn) console.warn("[starmap] " + noThreeMsg + "，回退旧 SVG 视图。"); } catch (e) { /* 忽略 */ }
        return createLegacy(container, opts, noThreeMsg);
      }
      /* 2) THREE 存在：尝试创建 3D 银河；失败原因可分设备无 WebGL 与代码异常，
            全部显式输出到控制台与页面标记，不把初始化异常伪装成“设备无 WebGL” */
      try {
        var inst = new Galaxy3DMap(container, opts);
        try { if (container) container.dataset.renderMode = "three3d"; } catch (e2) { /* 忽略 */ }
        return inst;
      } catch (e) {
        var msg = (e && e.message) ? String(e.message) : String(e);
        var webglEnv = /webgl|context/i.test(msg);
        var full = "3D 初始化失败（" + (webglEnv ? "设备/环境 WebGL 不可用" : "代码异常") + "）：" + msg;
        try {
          if (window.console) {
            if (webglEnv && console.warn) console.warn("[starmap] " + full + "，回退旧 SVG 视图。");
            else if (console.error) console.error("[starmap] " + full, e);
          }
        } catch (e3) { /* 忽略 */ }
        /* 清理半成品 DOM（_buildDom 可能已 append 部分元素） */
        try {
          if (container) {
            while (container.firstChild) container.removeChild(container.firstChild);
            container.classList.remove("starmap-wrap");
          }
        } catch (e4) { /* 忽略 */ }
        return createLegacy(container, opts, full);
      }
    },
    /* 兼容旧接口常量（旧实现内部使用） */
    CIN_BAND_SD: { near: 0.16, mid: 0.38 },
  };
})();
