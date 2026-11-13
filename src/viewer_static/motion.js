/* 星图动态与沉浸转场协调（零依赖原生 JS）：
   - 参数（牵引/阻尼/转场时长/静止）只存 localStorage 显示偏好，不写研究数据；
   - 纯物理引擎（锚点弹簧 + 邻接增量牵引 + 软排斥 + 阻尼），与 DOM 分离，可在 Node 标 Node 基准；
     牵引传播被拖节点的“偏移”（dx,dy），保留原相对布局；零偏移不聚拢；
     牵引/阻尼活读 params，滑杆即时生效；dt 上限 + 子步防爆炸；
   - 转场：单击聚焦 → 圆形遮罩扩张 → 页内沉浸式角色详情 → 退出反向还原；
   - 防重入有限状态、generation 统一取消、Esc/浏览器返回、inert + Tab 约束、
     prefers-reduced-motion（首次与运行时变更）、明暗主题继承。 */
(function () {
  "use strict";
  if (!window.TV) return;

  /* ---------- 显示偏好参数（localStorage；有合理范围与默认；读写容错） ---------- */
  var KEY = { pull: "tv.motionPull", damping: "tv.motionDamping", ms: "tv.motionMs", staticLayout: "tv.motionStatic" };
  var DEFAULTS = { pull: 0.5, damping: 0.86, ms: 360, staticLayout: false };
  var RANGES = {
    pull: [0, 1], damping: [0.1, 0.95], ms: [120, 800], staticLayout: null,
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
  function num(v, d) { var n = parseFloat(v); return isFinite(n) ? n : d; }

  var params = {
    pull: clamp(readNum(KEY.pull, DEFAULTS.pull), 0, 1),
    damping: clamp(readNum(KEY.damping, DEFAULTS.damping), 0.1, 0.95),
    ms: Math.round(clamp(readNum(KEY.ms, DEFAULTS.ms), 120, 800)),
    staticLayout: lsGet(KEY.staticLayout) === "1",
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

  function effectiveMs() { return reduced ? 0 : params.ms; }
  function staticNow() { return params.staticLayout || reduced; }

  /* ---------- 纯物理引擎（Node 可测；不改任何 network 数据） ----------
     anchors：布局锚点；adj：角色索引 → 邻居索引数组（无向，来自当前 network.edges）。
     被拖节点精确跟随指针；邻接节点按“拖动偏移”增量牵引（多跳衰减），保留相对布局；
     锚点弹簧避免全图漂移；软排斥仅防重叠；阻尼收敛，速度阈值后停止（由调用方 snap 回锚点）。 */
  /* 锚点弹簧与邻接牵引按同比例调大：拖动手感（邻居跟随比例 46.7%）不变，
     但回弹更快（默认阻尼为过阻尼且慢根约 2/s，低阻尼为有限振幅衰减振荡，
     均不无限抖动、不大幅弹跳） */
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

    /* 同步跟随：立即写位置与有界速度（不经过 rAF/子步），
       保证快速拖动 move/up 落在同一 rAF 前也不丢本次拖动 */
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
      /* 活读滑杆参数：牵引与阻尼即时生效 */
      var pullK = PULL_K * params.pull;
      var dampRate = 3 + params.damping * 14;
      /* 被拖节点的当前偏移（传播“拖动偏移”，保留相对布局；零偏移零牵引） */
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
          /* 目标 = 自身锚点 + 拖动偏移 * 衰减，邻居不被吸到鼠标位置 */
          var tx = n.ax + dxOff * w;
          var ty = n.ay + dyOff * w;
          fx[i] += (tx - n.x) * pullK;
          fy[i] += (ty - n.y) * pullK;
        }
      }
      /* 软排斥（只对接近的节点对；120 人 O(n²) 单帧可承受） */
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
  var overlay = null, overlayContent = null, exitBtn = null, starFly = null, starLot = null;
  var starSize = 18;
  var maskPt = null;
  var histPushed = false;
  var escBound = false;
  var inerted = [];
  var registeredLoops = [];
  var ovCtx = null; /* overlay 专用数据通道：同页同会话，不废源页生命周期 */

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

  /* overlay ctx：复用当前 pageSession 建 ctx（不递增、不关源页）；退出时关闭 */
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

  function renderRoleInto() {
    if (!overlayContent || !origin) return;
    token++;
    var t = token;
    TV.clear(overlayContent);
    TV.views.role.render(overlayContent, wrapCtx(ensureOvCtx()),
      { seed: origin.seed, role: origin.role, t: origin.t });
    overlayContent.classList.remove("shown");
    if (reduced) {
      overlayContent.classList.add("shown");
    } else {
      raf(function () {
        raf(function () {
          if (overlayContent && t === token) overlayContent.classList.add("shown");
        });
      });
    }
  }

  function openCard(sourceId) {
    if (!active || !overlayContent || !origin) return;
    token++;
    TV.clear(overlayContent);
    TV.views.card.render(overlayContent, wrapCtx(ensureOvCtx()),
      { seed: origin.seed, role: origin.role, card: sourceId });
    overlayContent.classList.add("shown");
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

  /* ---------- 背景 inert：把 Tab/点击约束在沉浸详情 ---------- */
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

  function starVoteColor(map, role) {
    try {
      var g = map && map._nodes ? map._nodes[role] : null;
      if (g) {
        var c = g.querySelector ? g.querySelector("circle") : null;
        if (c && c.getAttribute("fill")) return c.getAttribute("fill");
      }
    } catch (e) { /* 忽略 */ }
    return "var(--star-node-b)";
  }

  function makeStarFly(rect) {
    var s = TV.el("div", "imm-star");
    starSize = rect && rect.width ? Math.max(12, Math.min(30, rect.width * 1.15)) : 18;
    s.style.background = starVoteColor(origin.map, origin.role);
    s.style.left = Math.round(maskPt.x - starSize / 2) + "px";
    s.style.top = Math.round(maskPt.y - starSize / 2) + "px";
    s.style.width = starSize + "px";
    s.style.height = starSize + "px";
    return s;
  }

  function placeStarFly() {
    if (!starFly || !overlay || !starLot) return;
    var lot = starLot.getBoundingClientRect ? starLot.getBoundingClientRect() : null;
    var tx = lot && !isNaN(lot.left) ? Math.round(lot.left) : 64;
    var ty = lot && !isNaN(lot.top) ? Math.round(lot.top) : 16;
    starFly.style.transition = reduced
      ? "none"
      : "left .32s ease, top .32s ease, width .32s ease, height .32s ease";
    starFly.style.left = tx + "px";
    starFly.style.top = ty + "px";
    starFly.style.width = "26px";
    starFly.style.height = "26px";
    /* 飞到标题预留槽位后落位：星点收进 .imm-star-lot，标题不再被盖住 */
    if (reduced) {
      snapStarIntoLot();
    } else {
      var done = false;
      var onEnd = function () {
        if (done) return;
        done = true;
        if (starFly.removeEventListener) starFly.removeEventListener("transitionend", onEnd);
        snapStarIntoLot();
      };
      starFly.addEventListener("transitionend", onEnd);
      later(function () { onEnd(); }, 380); /* 环境不派发 transitionend 的回退 */
    }
  }

  function snapStarIntoLot() {
    if (!starFly || !starLot || starFly.parentNode === starLot) return;
    starFly.style.transition = "none";
    starFly.style.position = "relative";
    starFly.style.left = "0px";
    starFly.style.top = "0px";
    starFly.style.width = "26px";
    starFly.style.height = "26px";
    starLot.appendChild(starFly);
  }

  function flyStarBack(ms) {
    if (!starFly || !maskPt) return;
    /* 星点可能已落在槽位内（relative）：先按当前视口坐标重新固定，再飞回原点 */
    var cur = starFly.getBoundingClientRect ? starFly.getBoundingClientRect() : null;
    starFly.style.transition = "none";
    starFly.style.position = "fixed";
    starFly.style.left = (cur ? Math.round(cur.left) : 0) + "px";
    starFly.style.top = (cur ? Math.round(cur.top) : 0) + "px";
    void starFly.offsetWidth; /* 强制重排，确保从当前位置起跳 */
    starFly.style.transition = reduced
      ? "none"
      : "left " + ms + "ms ease, top " + ms + "ms ease, width " + ms + "ms ease, height " + ms + "ms ease";
    starFly.style.left = Math.round(maskPt.x - starSize / 2) + "px";
    starFly.style.top = Math.round(maskPt.y - starSize / 2) + "px";
    starFly.style.width = starSize + "px";
    starFly.style.height = starSize + "px";
  }

  /* ---------- 进入 ---------- */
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
    /* 沉浸期间源页旧在途请求不得偷偷改布局；overlay 通道不废源页未来请求 */
    try {
      var srcView = (TV.views && TV.state) ? TV.views[TV.state.view] : null;
      if (srcView && srcView.ctx && TV.invalidateCtxChannels) TV.invalidateCtxChannels(srcView.ctx);
    } catch (e) { /* 忽略 */ }
    map.setSelected(role);
    bindEsc(); /* Esc 在聚焦阶段即可取消 */
    var ms = effectiveMs();
    map.beginFocus(role, ms);
    later(function () { if (origin && active) phaseB(ms); }, ms + 40);
  }

  function phaseB(ms) {
    if (!origin) return;
    var pt = origin.map.screenPointOf ? origin.map.screenPointOf(origin.role) : null;
    var cx = pt ? Math.round(pt.x) : Math.round(window.innerWidth / 2);
    var cy = pt ? Math.round(pt.y) : Math.round(window.innerHeight / 2);
    maskPt = { x: cx, y: cy };
    var nodeRect = null;
    try {
      var ctm = origin.nodeEl.getScreenCTM ? origin.nodeEl.getScreenCTM() : null;
      if (ctm && origin.nodeEl.getBoundingClientRect) nodeRect = origin.nodeEl.getBoundingClientRect();
    } catch (e) { /* 忽略 */ }

    overlay = TV.el("div", "imm-overlay");
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "沉浸式角色详情");
    if (reduced) overlay.classList.add("instant");
    else overlay.style.transition = "clip-path " + ms + "ms ease";

    var head = TV.el("div", "imm-head");
    exitBtn = TV.el("button", "imm-exit", "✕ 返回星图");
    exitBtn.type = "button";
    exitBtn.addEventListener("click", function () { exit(false); });
    starFly = makeStarFly(nodeRect);
    starLot = TV.el("span", "imm-star-lot");
    head.appendChild(exitBtn);
    head.appendChild(starLot); /* 星点专用槽位：标题始终为其预留空间，窄屏不重叠不溢出 */
    head.appendChild(starFly);
    head.appendChild(TV.el("span", "imm-title",
      TV.roleTitle(origin.role) + " · 种子 " + origin.seed));
    overlay.appendChild(head);
    overlayContent = TV.el("div", "imm-content");
    overlayContent.setAttribute("aria-live", "polite");
    overlay.appendChild(overlayContent);
    document.body.appendChild(overlay);

    overlay.style.clipPath = "circle(0px at " + cx + "px " + cy + "px)";
    document.body.classList.add("imm-lock");
    setInert(true);
    renderRoleInto();
    if (exitBtn && exitBtn.focus) exitBtn.focus();

    raf(function () {
      raf(function () {
        if (!overlay) return;
        overlay.style.clipPath = "circle(150% at " + cx + "px " + cy + "px)";
        placeStarFly();
        setTimeout(function () {
          if (overlayContent) overlayContent.classList.add("shown");
        }, reduced ? 0 : Math.min(ms, 500));
      });
    });
    busy = false;
  }

  /* ---------- 退出（反向转场 + 清理 history 条目 + 焦点还原） ---------- */
  function removeOverlay() {
    if (overlay) {
      try { overlay.remove(); } catch (e) { /* 忽略 */ }
      overlay = null; overlayContent = null; exitBtn = null; starFly = null; starLot = null;
    }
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
      var done = function () {
        if (o.nodeEl && o.nodeEl.focus) { try { o.nodeEl.focus(); } catch (e) { /* 忽略 */ } }
        active = false; busy = false; exiting = false;
      };
      try { o.map.endFocus(o.role, ms, done); } catch (e) { done(); }
    } else {
      active = false; busy = false; exiting = false;
    }
  }

  function exit(fromNav) {
    if (exiting) return;
    if (!active) return;
    exiting = true;
    gen++; /* 未执行的 phaseB / 定时步骤全部作废 */
    unbindEsc();
    var ms = effectiveMs();
    if (overlay) {
      overlay.style.clipPath = "circle(0px at " + maskPt.x + "px " + maskPt.y + "px)";
      flyStarBack(ms); /* 星点从左上反向回到原位置 */
      later(function () { removeOverlay(); finishExit(ms); }, ms > 0 ? ms + 40 : 0);
    } else {
      removeOverlay();
      finishExit(ms);
    }
    if (!fromNav && histPushed && window.history && history.back) {
      later(function () { histPushed = false; try { history.back(); } catch (e) { /* 忽略 */ } }, 10);
    }
  }

  /* 浏览器返回：沉浸期间任何 popstate（回到源条目 state 通常为 null）都退出，不跳走来源页 */
  window.addEventListener("popstate", function () {
    if (active && !exiting) exit(true);
  });

  /* ---------- 性能采样（真实浏览器 rAF；不自动持续开销） ---------- */
  var perf = {
    state: "idle",
    results: null,
    start: 0, end: 0, _last: 0,
    frames: [], steps: [], conditions: null,
    onDone: null,
    begin: function (seconds, conditions) {
      if (perf.state === "running") return false;
      if (!window.performance || !performance.now) return false;
      perf.frames = []; perf.steps = [];
      perf.conditions = conditions || {};
      perf.state = "running";
      perf.start = performance.now();
      perf.end = perf.start + seconds * 1000;
      perf._last = perf.start;
      raf(perf._raf); /* 经 rAF 注册，首帧间隔从 start 起算，不记 dt=0 伪样本 */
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

  function cleanup() {
    gen++;
    cancelAllLoops();
    if (overlay) removeOverlay();
    if (origin) {
      try { origin.map.endFocus(origin.role, 0, function () {}); } catch (e) { /* 忽略 */ }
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
    if (document.hidden) cancelAllLoops();
  });

  /* ---------- 参数写入（显示偏好；钳位；容错） ---------- */
  function setParam(key, value) {
    if (!(key in RANGES)) return null;
    var v;
    if (RANGES[key]) v = clamp(num(value, DEFAULTS[key]), RANGES[key][0], RANGES[key][1]);
    else v = !!value;
    if (key === "ms") v = Math.round(v);
    params[key] = v;
    lsSet(KEY[key], key === "staticLayout" ? (v ? "1" : "0") : String(v));
    return v;
  }
  function resetParams() {
    ["pull", "damping", "ms"].forEach(function (k) { setParam(k, DEFAULTS[k]); });
    setParam("staticLayout", false);
  }
  function applyReduced() {
    cancelAllLoops();
  }

  TV.motion = {
    params: params,
    setParam: setParam,
    resetParams: resetParams,
    enter: enter,
    exit: exit,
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
  };
})();
