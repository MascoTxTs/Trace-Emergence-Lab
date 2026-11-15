/* 星图元件：SVG 节点+边。位置仅排版（同 seed 布局不变）；边是所选轮实际消息。
   支持 hover 边高亮、缩放、浮窗（跟随实际屏幕坐标）、筛选淡化。
   动态：Pointer Events 弹性拖动（被拖节点跟随指针；当前 network.edges 直接相邻节点
   柔和牵引、多跳衰减；锚定原布局；软排斥；松手回弹有阻尼、阈值后停止 rAF）。
   聚焦转场：单击由 TV.motion 协调（聚焦放大 → 圆形遮罩扩张 → 沉浸详情 → 反向还原）。 */
(function () {
  "use strict";

  var NS = "http://www.w3.org/2000/svg";
  var blurCounter = 0;
  var DRAG_THRESHOLD = 6; /* 屏幕像素；超过才算拖动，否则为单击 */

  function svgEl(tag, attrs) {
    var node = document.createElementNS(NS, tag);
    for (var k in attrs) node.setAttribute(k, attrs[k]);
    return node;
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

  /* 自然散布：phyllotaxis（黄金角 + 平方根半径）。
     位置只为排版：确定性、稳定、低重叠；不反映任何信息或关系。
     用与 120 互质的步长把连续编号打散到螺旋上，避免编号相邻的角色挤在一起。 */
  function layoutPositions(count) {
    var positions = [];
    var GOLDEN = Math.PI * (3 - Math.sqrt(5));
    var STEP = 73; /* 与 120 互质 */
    for (var i = 0; i < count; i++) {
      var k = (i * STEP) % count;
      var r = 6 + Math.sqrt(k + 0.5) * 15;
      var ang = k * GOLDEN;
      positions.push({ x: 180 + r * Math.cos(ang), y: 180 + r * Math.sin(ang) });
    }
    return positions;
  }

  var raf = function (fn) {
    return (window.requestAnimationFrame || function (f) { return setTimeout(f, 16); })(fn);
  };
  var caf = function (id) {
    (window.cancelAnimationFrame || clearTimeout)(id);
  };

  function StarMap(container, opts) {
    opts = opts || {};
    this.container = container;
    this.zoom = 1;
    this.selectedRole = null;
    this.hoverRole = null;
    this.filterRoles = null;
    this.onSelect = opts.onSelect || null;
    this.positions = layoutPositions(120);
    this._physics = null;
    this._adj = null;
    this._nodeIndex = null;
    this._dimG = null;
    this._focusNode = null;
    this._clickSuppress = false;
    this._rafId = null;
    this._lastDragIdx = null;
    this._lastDragVx = 0;
    this._lastDragVy = 0;
    this._lastDragT = 0;
    this._blurId = "sm-blur-" + (++blurCounter);
    this._alive = true;
    this._buildDom();
  }

  StarMap.prototype._buildDom = function () {
    this.container.classList.add("starmap-wrap");
    var canvas = TV.el("div", "starmap-canvas");
    this.canvas = canvas;
    /* 深空场景：近黑深蓝紫渐变 + 静态程序星尘（零资源/外网依赖） */
    var dust = TV.el("div", "starmap-dust");
    this._dustEl = dust;
    var seed = 20261115;
    function rnd() {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    }
    var parts = [];
    for (var di = 0; di < 46; di++) {
      var x = Math.round(rnd() * 10000) / 100;
      var y = Math.round(rnd() * 10000) / 100;
      var s = rnd() < 0.8 ? 1 : 2;
      var o = Math.round((0.1 + rnd() * 0.4) * 100) / 100;
      parts.push(x + "% " + y + "% 0 " + (s === 2 ? "1px " : "0 ") + "rgba(190,208,240," + o + ")");
    }
    dust.style.boxShadow = parts.join(", ");
    canvas.appendChild(dust);
    this.svg = svgEl("svg", {
      viewBox: "0 0 360 360",
      preserveAspectRatio: "xMidYMid meet",
      role: "img",
      "aria-label": "120 人星图；节点位置仅排版，连线是所选轮实际消息；节点可拖动（触屏仅节点占用指针，空白可滚动页面）",
    });
    /* 星点柔和多层 glow：径向渐变光晕定义（无滤镜，120 节点廉价） */
    this._defsStatic = svgEl("defs");
    [["halo-a", "199,210,230"], ["halo-b", "140,190,255"]].forEach(function (pair) {
      var rg = svgEl("radialGradient", { id: "starmap-" + pair[0] });
      rg.appendChild(svgEl("stop", { offset: "0%", "stop-color": "rgba(" + pair[1] + ",0.42)", "stop-opacity": "0.42" }));
      rg.appendChild(svgEl("stop", { offset: "55%", "stop-color": "rgba(" + pair[1] + ",0.12)", "stop-opacity": "0.12" }));
      rg.appendChild(svgEl("stop", { offset: "100%", "stop-color": "rgba(" + pair[1] + ",0)", "stop-opacity": "0" }));
      this._defsStatic.appendChild(rg);
    }, this);
    this.svg.appendChild(this._defsStatic);
    this.layer = svgEl("g");
    this.svg.appendChild(this.layer);
    this.tip = TV.el("div", "star-tip hidden");
    this.tip.setAttribute("role", "status");
    this.emptyBadge = TV.el("div", "map-empty-badge hidden", "0 匹配");
    canvas.appendChild(this.svg);
    canvas.appendChild(this.tip);
    canvas.appendChild(this.emptyBadge);
    this.container.appendChild(canvas);
    this.legend = TV.el("div", "map-legend", "");
    this.container.appendChild(this.legend);
    this._bindWheel();
    this._bindDrag();
    this._buildPanels();
  };

  StarMap.prototype._applyTransform = function () {
    var z = this.zoom;
    this.layer.setAttribute("transform",
      "translate(180 180) scale(" + z + ") translate(-180 -180)");
  };

  StarMap.prototype._bindWheel = function () {
    var self = this;
    this.canvas.addEventListener("wheel", function (ev) {
      ev.preventDefault();
      var factor = ev.deltaY < 0 ? 1.12 : 1 / 1.12;
      self.setZoom(Math.max(0.55, Math.min(3.2, self.zoom * factor)));
    }, { passive: false });
  };

  StarMap.prototype.setZoom = function (z) {
    this.zoom = z;
    this._applyTransform();
    this._hideTip();
  };

  /* ---------- 拖动（Pointer Events + capture；与 TV.motion 转场互斥） ---------- */
  StarMap.prototype._motionLocked = function () {
    return TV.motion && (TV.motion.busy() || TV.motion.active());
  };

  var nowMs = function () {
    return (window.performance && performance.now) ? performance.now() : Date.now();
  };
  /* 松手保留的有界初速度上限：跟随拖动可到 VMAX，但松手弹跳封顶，
     避免低阻尼下大幅弹跳；默认阻尼为过阻尼（无振荡），低阻尼为有限振幅衰减振荡 */
  var FING_MAX = 160;

  StarMap.prototype._staticNow = function () {
    return TV.motion && (TV.motion.params.staticLayout || TV.motion.reduced());
  };

  StarMap.prototype._clientToLayout = function (ev) {
    var rect = this.canvas.getBoundingClientRect();
    var sx = rect.width / 360, sy = rect.height / 360;
    var s = Math.min(sx, sy);
    var ox = (rect.width - 360 * s) / 2;
    var oy = (rect.height - 360 * s) / 2;
    var x = ((ev.clientX || 0) - rect.left - ox) / s;
    var y = ((ev.clientY || 0) - rect.top - oy) / s;
    /* 反向套用 layer 缩放变换 */
    x = 180 + (x - 180) / this.zoom;
    y = 180 + (y - 180) / this.zoom;
    return { x: x, y: y };
  };

  StarMap.prototype._bindDrag = function () {
    var self = this;
    var canvas = this.canvas;
    var drag = null;

    canvas.addEventListener("pointerdown", function (ev) {
      if (self._motionLocked()) return;
      if (ev.button !== undefined && ev.button !== 0) return; /* 非主按钮不启动拖动 */
      if (drag) return; /* 多指针：已有拖动占用，忽略其他指针 */
      var nodeEl = ev.target && ev.target.closest ? ev.target.closest(".star-node") : null;
      if (!nodeEl) return; /* 空白不占用指针，允许页面滚动 */
      var role = nodeEl.dataset.role;
      drag = {
        role: role, nodeEl: nodeEl,
        startX: ev.clientX || 0, startY: ev.clientY || 0,
        active: false, pointerId: ev.pointerId,
        /* 速度估计用的上一采样点（布局坐标）与时间戳 */
        lastPt: self._clientToLayout(ev), lastT: nowMs(),
        lastVx: 0, lastVy: 0,
      };
      /* 新一次交互开始，清除上一次拖动残留的合成 click 抑制 */
      self._clickSuppress = false;
      if (nodeEl.setPointerCapture) { try { nodeEl.setPointerCapture(ev.pointerId); } catch (e) { /* 忽略 */ } }
      self._hideTip();
    });

    canvas.addEventListener("pointermove", function (ev) {
      if (!drag || (ev.pointerId !== undefined && ev.pointerId !== drag.pointerId)) return;
      var dx = (ev.clientX || 0) - drag.startX;
      var dy = (ev.clientY || 0) - drag.startY;
      if (!drag.active) {
        if (Math.sqrt(dx * dx + dy * dy) < DRAG_THRESHOLD) return;
        drag.active = true;
        canvas.classList.add("dragging");
        self._setMotionStatus("拖动中");
      }
      if (ev.preventDefault) ev.preventDefault();
      var pt = self._clientToLayout(ev);
      /* 同步跟随：指针速度估计（时间差下限 4ms，防止同一毫秒内 Δt→0 速度爆炸；
         moveTo 内部再限 VMAX）。无论 rAF 是否已跑，节点位置与速度立即更新。 */
      var now = nowMs();
      var dtSec = Math.max((now - drag.lastT) / 1000, 0.004);
      var vx = (pt.x - drag.lastPt.x) / dtSec;
      var vy = (pt.y - drag.lastPt.y) / dtSec;
      drag.lastPt = pt; drag.lastT = now;
      drag.lastVx = vx; drag.lastVy = vy;
      self._dragTo(drag.role, pt, vx, vy);
    });

    function end(ev, canceled) {
      if (!drag || (ev.pointerId !== undefined && ev.pointerId !== drag.pointerId)) return;
      var wasActive = drag.active;
      var nodeEl = drag.nodeEl;
      drag = null;
      canvas.classList.remove("dragging");
      if (nodeEl && nodeEl.releasePointerCapture) {
        try { nodeEl.releasePointerCapture(ev.pointerId); } catch (e) { /* 忽略 */ }
      }
      if (wasActive) {
        if (!canceled) self._clickSuppress = true; /* 拖完抑制一次合成 click，不吞后续正常点击 */
        self._endDrag();
      }
    }
    canvas.addEventListener("pointerup", function (ev) { end(ev, false); });
    canvas.addEventListener("pointercancel", function (ev) { end(ev, true); });
    canvas.addEventListener("lostpointercapture", function (ev) {
      /* 失捕获即视为取消：清理状态并让物理回弹，不把点击抑制留到下一次交互 */
      if (drag && drag.active) {
        var wasPointer = drag.pointerId;
        drag = null;
        canvas.classList.remove("dragging");
        self._endDrag();
      } else if (drag) {
        drag = null;
      }
    });

    /* 页面隐藏：清掉指针拖动状态与物理拖动，避免回来永远 running */
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) return;
      if (drag) {
        drag = null;
        canvas.classList.remove("dragging");
        self._endDrag();
        self.snapLayout();
      }
    });
  };

  StarMap.prototype._dragTo = function (role, pt, vx, vy) {
    if (!this._physics || !this._nodeIndex) return;
    var idx = this._nodeIndex[role];
    if (idx === undefined) return;
    /* 记录最后拖点与速度：松手时按停顿衰减后保留为初速度 */
    this._lastDragIdx = idx;
    this._lastDragVx = vx || 0; this._lastDragVy = vy || 0;
    this._lastDragT = nowMs();
    if (this._staticNow()) {
      var n = this._physics.nodes[idx];
      n.x = pt.x; n.y = pt.y; n.vx = 0; n.vy = 0;
      this._applyLive();
      this._setMotionStatus("拖动中（静止模式）");
    } else {
      /* 同步位置 + 有界速度（不等 rAF）；随后仍把拖点交给物理循环持续跟随与邻接牵引 */
      this._physics.moveTo(idx, pt.x, pt.y, vx || 0, vy || 0);
      this._physics.setDrag(idx, pt.x, pt.y, true);
      this._applyLive(); /* 立即上屏 */
      this._ensureLoop();
    }
  };

  StarMap.prototype._endDrag = function () {
    if (!this._physics) return;
    if (this._staticNow()) {
      this._physics.reset();
      this._applyLive();
      this._setMotionStatus("静止");
    } else {
      /* 松手保留最后位移与非零首帧：速度按距最后一次 move 的停顿衰减（停越久越趋零），
         并封顶 FING_MAX；随后解除拖点，让回弹实际持续到稳定（速度阈值后 snap 回锚点） */
      var idx = this._lastDragIdx;
      if (idx !== undefined && idx !== null) {
        var idle = Math.max((nowMs() - this._lastDragT) / 1000, 0);
        var damp = this._physics.dampRate ? this._physics.dampRate() : 15;
        var k = Math.exp(-damp * idle);
        var vx = this._lastDragVx * k, vy = this._lastDragVy * k;
        var sp = Math.sqrt(vx * vx + vy * vy);
        if (sp > FING_MAX) { vx = vx / sp * FING_MAX; vy = vy / sp * FING_MAX; }
        var n = this._physics.nodes[idx];
        this._physics.moveTo(idx, n.x, n.y, vx, vy);
      }
      this._lastDragIdx = null;
      this._physics.setDrag(0, 0, 0, false);
      this._ensureLoop();
    }
  };

  StarMap.prototype._ensureLoop = function () {
    if (this._rafId !== null) return;
    var self = this;
    var last = null;
    var cb = function (ts) {
      if (!self._alive || !self._physics) { self._rafId = null; return; }
      if (last === null) last = ts;
      var dt = Math.min(ts - last, 64) / 1000;
      last = ts;
      /* 单帧耗时含 physics 计算 + DOM 节点/边更新，作为真实布局开销采样 */
      var t0 = (window.performance && performance.now) ? performance.now() : 0;
      var r = self._physics.step(dt);
      self._applyLive();
      var stepMs = t0 ? performance.now() - t0 : 0;
      if (TV.motion) TV.motion.perf.feedStep(stepMs);
      var dragging = self._physics.state.dragging !== null;
      self._setMotionStatus(dragging ? "拖动中" : "回弹中");
      /* 只按速度停止（阻尼必然衰减到 0），不依赖锚点/排斥的非零平衡偏移；
         停止时 snap 回锚点，保证 rAF 不永久抖动 */
      if (dragging || r.maxSpeed > 0.02) {
        self._rafId = raf(cb);
      } else {
        self._rafId = null;
        self._physics.reset();
        self._applyLive();
        self._setMotionStatus("静止");
        if (TV.motion) TV.motion.unregisterLoop(self);
      }
    };
    this._rafId = raf(cb);
    if (TV.motion) TV.motion.registerLoop(this);
  };

  StarMap.prototype.cancelLoop = function () {
    if (this._rafId !== null) { caf(this._rafId); this._rafId = null; }
    if (TV.motion) TV.motion.unregisterLoop(this);
  };

  StarMap.prototype.snapLayout = function () {
    this.cancelLoop();
    if (this._physics) { this._physics.reset(); this._applyLive(); }
    this._setMotionStatus("静止");
  };

  StarMap.prototype.resetLayout = function () {
    this.snapLayout();
  };

  StarMap.prototype._setMotionStatus = function (text) {
    if (this._motionStatus) this._motionStatus.textContent = text;
  };

  StarMap.prototype._applyLive = function () {
    if (!this._physics) return;
    var nodes = this._physics.nodes;
    for (var key in this._nodes) {
      var idx = this._nodeIndex[key];
      if (idx === undefined) continue;
      var n = nodes[idx];
      this._nodes[key].setAttribute("transform", "translate(" + n.x + " " + n.y + ")");
    }
    for (var ek in this._edges) {
      var line = this._edges[ek];
      var fi = this._nodeIndex[line.dataset.from];
      var ti = this._nodeIndex[line.dataset.to];
      if (fi === undefined || ti === undefined) continue;
      line.setAttribute("x1", nodes[fi].x);
      line.setAttribute("y1", nodes[fi].y);
      line.setAttribute("x2", nodes[ti].x);
      line.setAttribute("y2", nodes[ti].y);
    }
  };

  /* ---------- 电影感镜头（由 TV.motion 时间线驱动；纯视觉，不碰物理节点坐标） ---------- */
  /* 进入：prepareCinematic 捕获状态并分层；applyCinematic(p,h,pressF) 每帧更新世界矩阵、
     距离分层视差/模糊/淡出与选星放大变亮；退出反向 p→0 后 finishCinematic 精确还原。 */
  StarMap.prototype.prepareCinematic = function (role) {
    this.cancelLoop();
    var focused = this._nodes[role];
    if (!focused) return;
    var idx = this._nodeIndex ? this._nodeIndex[role] : undefined;
    var pos = idx !== undefined && this._physics ? this._physics.nodes[idx] : this.positions[idx];
    if (!pos) return;
    var px = pos.x, py = pos.y;
    var z = this.zoom;
    /* 选星在 zoom 矩阵下的用户坐标（镜头推进终点 = 视图中心 (180,180) 的连续性基准） */
    var P = { x: 180 + (px - 180) * z, y: 180 + (py - 180) * z };
    /* 几何距离分层：近/中/远按与选星的屏幕几何距离（视图对角线比例），不是消息跳数。
       视觉景深不暗示社会关系；弹性牵引仍用真实消息邻接（physics.bfs），二者分开。 */
    var sd = {};
    var zz = z > 0 ? z : 1;
    for (var kk in this._nodes) {
      var ii = this._nodeIndex[kk];
      var np = ii !== undefined && this._physics ? this._physics.nodes[ii] : this.positions[ii];
      var sp = np ? { x: 180 + (np.x - 180) * zz, y: 180 + (np.y - 180) * zz } : P;
      var ddx = sp.x - P.x, ddy = sp.y - P.y;
      sd[kk] = Math.sqrt(ddx * ddx + ddy * ddy) / 360; /* 以视图边长归一化 */
    }
    var B = TV.StarMap.CIN_BAND_SD;
    var bands = { near: svgEl("g", { class: "cin-band cin-near" }), mid: svgEl("g", { class: "cin-band cin-mid" }), far: svgEl("g", { class: "cin-band cin-far" }) };
    var focusBand = svgEl("g", { class: "cin-band cin-focus" });
    this.layer.appendChild(bands.near);
    this.layer.appendChild(bands.mid);
    this.layer.appendChild(bands.far);
    this.layer.appendChild(focusBand);
    var self = this;
    Object.keys(this._nodes).forEach(function (k) {
      var g = self._nodes[k];
      if (k === role) focusBand.appendChild(g);
      else if (sd[k] <= B.near) bands.near.appendChild(g);
      else if (sd[k] <= B.mid) bands.mid.appendChild(g);
      else bands.far.appendChild(g);
    });
    /* 画布预栅格化数据：近/中/远星点（屏幕坐标+颜色+尺寸）供转场 Canvas 图层一次性绘制；
       交互态仍保留 SVG 节点（可访问、可拖动、真实消息边），不改数据/布局/拖动。
       星点微光/景深模糊在预绘制时一次性烘焙，动画期间每帧只合成 transform/opacity。 */
    var mapRect = null;
    try { mapRect = this.canvas.getBoundingClientRect(); } catch (e) { mapRect = null; }
    var ms = 1, mox = 0, moy = 0, rectW = 0, rectH = 0;
    if (mapRect && mapRect.width > 0 && mapRect.height > 0) {
      rectW = mapRect.width; rectH = mapRect.height;
      ms = Math.min(rectW, rectH) / 360; /* 与 SVG preserveAspectRatio meet 一致 */
      mox = (rectW - 360 * ms) / 2;
      moy = (rectH - 360 * ms) / 2;
    }
    var zz2 = z > 0 ? z : 1;
    function toLocal(npx, npy) {
      return {
        x: mox + (180 + (npx - 180) * zz2) * ms,
        y: moy + (180 + (npy - 180) * zz2) * ms,
      };
    }
    var cssA = cssVarColor("--star-node-a", "#9aa7bd");
    var cssB = cssVarColor("--star-node-b", "#7fb2f5");
    var starData = { near: [], mid: [], far: [] };
    Object.keys(this._nodes).forEach(function (k) {
      if (k === role) return; /* 选星单独共享元素（starFly div），不进图层 */
      var g = self._nodes[k];
      var ii = self._nodeIndex[k];
      var np = ii !== undefined && self._physics ? self._physics.nodes[ii] : self.positions[ii];
      if (!np) return;
      var core = g.querySelector ? g.querySelector("circle.core") : null;
      var rAttr = core && core.getAttribute ? parseFloat(core.getAttribute("r")) : NaN;
      var rV = isFinite(rAttr) && rAttr > 0 ? rAttr : 3.2;
      var fill = core && core.getAttribute ? core.getAttribute("fill") : "";
      var isB = fill === "var(--star-node-b)";
      var lp = toLocal(np.x, np.y);
      var bandName = sd[k] <= B.near ? "near" : sd[k] <= B.mid ? "mid" : "far";
      starData[bandName].push({
        x: lp.x, y: lp.y,
        r: rV * ms * zz2,
        haloR: Math.max(8, rV * 2.8) * ms * zz2,
        color: isB ? cssB : cssA,
        halo: isB ? "rgb(140,190,255)" : "rgb(199,210,230)", /* 与 defs 光晕色一致 */
      });
    });
    focused.classList.add("focus-star");
    this._cin = {
      role: role, focused: focused, px: px, py: py, P: P, z: z,
      savedLayerTransform: this.layer.getAttribute("transform"),
      bands: bands, focusBand: focusBand, active: true,
      bandStars: starData,
      starLocal: toLocal(px, py),
      centerLocal: { x: rectW / 2, y: rectH / 2 },
      cam: null, camReady: false, legacy: false,
    };
    this.canvas.classList.add("focusing", "cinematic");
    this.container.classList.add("cinematic");
    if (this.tip) this._hideTip();
    this._setMotionStatus("转场中");
  };

  StarMap.prototype.applyCinematic = function (p, h, pressF) {
    var cin = this._cin;
    if (!cin || !cin.active) return;
    var z = cin.z;
    p = Math.max(0, Math.min(1, p || 0));
    h = Math.max(0, Math.min(1, h || 0));
    var caps = TV.motion.effTier ? TV.motion.effTier() : "high";
    var blurCap = caps === "high" ? 6 : caps === "mid" ? 4 : 0;
    if (cin.cam && cin.camReady) {
      /* 画布预栅格化路径：每帧只写 3 个有限图层的 transform/opacity（合成器层，无重栅格化）；
         星点模糊/微光已在预绘制时烘焙，不在每帧对大量 SVG 节点/大面积光晕重算 filter；
         SVG 节点层在转场期间隐藏（交互态数据保留），结束由 finishCinematic 恢复 */
      var sx = cin.starLocal.x + (cin.centerLocal.x - cin.starLocal.x) * p;
      var sy = cin.starLocal.y + (cin.centerLocal.y - cin.starLocal.y) * p;
      var s = 1 + 1.2 * p;
      var rot = h * 4;
      var bandConf = [
        ["near", 1, 1],
        ["mid", 0.85, 0.55],
        ["far", 0.62, 0.3],
      ];
      for (var i = 0; i < bandConf.length; i++) {
        var c = bandConf[i];
        var el = cin.cam[c[0]];
        if (!el) continue;
        var bs = 1 + (c[1] - 1) * p;
        bs *= 1 + 0.06 * h; /* 向心微拉伸（透镜视觉近似，非物理模拟） */
        var k = s * bs;
        el.style.transform = "translate(" + sx.toFixed(3) + "px, " + sy.toFixed(3) + "px) scale(" +
          k.toFixed(4) + ") rotate(" + rot.toFixed(3) + "deg) translate(" + (-sx).toFixed(3) + "px, " + (-sy).toFixed(3) + "px)";
        el.style.opacity = String((1 + (c[2] - 1) * p).toFixed(4));
      }
      return;
    }
    /* 兼容路径（无画布能力 / beginFocus 独立调用 / 预绘制未就绪的按压阶段）：保留原 SVG 分层变换 */
    /* 选星：按压 0.92→1（约 150ms）再放大变亮 */
    var press = 0.92 + 0.08 * Math.min(1, pressF || 0);
    var starScale = press * (1 + 0.7 * p);
    cin.focused.style.transform = "translate(" + cin.px + "px, " + cin.py + "px) scale(" + starScale.toFixed(4) + ")";
    cin.focused.style.filter = p > 0 ? "brightness(" + (1 + 0.45 * p).toFixed(4) + ")" : "";
    /* 世界层：镜头以选星为原点 scale 1→2.2，并平移到视图中心；黑洞期微旋（视觉近似） */
    var s = 1 + 1.2 * p;
    var shiftX = (180 - cin.P.x) * p;
    var shiftY = (180 - cin.P.y) * p;
    var rot = h * 4;
    this.layer.setAttribute("transform",
      "translate(" + shiftX.toFixed(3) + " " + shiftY.toFixed(3) + ") " +
      "translate(180 180) scale(" + z + ") translate(-180 -180) " +
      "translate(" + cin.px + " " + cin.py + ") scale(" + s.toFixed(4) + ") rotate(" + rot.toFixed(3) + ") translate(" + (-cin.px) + " " + (-cin.py) + ")");
    /* 距离分层：远者缩小/模糊/淡出，轻微视差；黑洞期向心微拉伸 */
    var bandConf = [
      ["near", 1, 1, 0],
      ["mid", 0.85, 0.55, blurCap * 0.5],
      ["far", 0.62, 0.3, blurCap],
    ];
    for (var i = 0; i < bandConf.length; i++) {
      var c = bandConf[i];
      var band = cin.bands[c[0]];
      if (!band) continue;
      var bs = 1 + (c[1] - 1) * p;
      bs *= 1 + 0.06 * h; /* 向心微拉伸（透镜视觉近似，非物理模拟） */
      band.setAttribute("transform",
        "translate(" + cin.px + " " + cin.py + ") scale(" + bs.toFixed(4) + ") translate(" + (-cin.px) + " " + (-cin.py) + ")");
      band.style.opacity = String((1 + (c[2] - 1) * p).toFixed(4));
      var blur = Math.round(c[3] * p * 10) / 10;
      band.style.filter = blur > 0.05 ? "blur(" + blur + "px)" : "";
    }
    /* 连线/标签淡出由 CSS 类处理；will-change 仅动画期间 */
    this.layer.style.willChange = "transform";
  };

  StarMap.prototype.finishCinematic = function () {
    var cin = this._cin;
    if (!cin) return;
    this._cin = null;
    var self = this;
    ["near", "mid", "far"].forEach(function (k) {
      var band = cin.bands[k];
      if (!band) return;
      var kids = [];
      for (var i = 0; i < band.children.length; i++) kids.push(band.children[i]);
      for (var j = 0; j < kids.length; j++) self.layer.appendChild(kids[j]);
      try { band.remove(); } catch (e) { /* 忽略 */ }
    });
    if (cin.focusBand) {
      var fkids = [];
      for (var m = 0; m < cin.focusBand.children.length; m++) fkids.push(cin.focusBand.children[m]);
      for (var n = 0; n < fkids.length; n++) self.layer.appendChild(fkids[n]);
      try { cin.focusBand.remove(); } catch (e) { /* 忽略 */ }
    }
    this.layer.setAttribute("transform", cin.savedLayerTransform);
    this.layer.style.willChange = "";
    this.layer.style.display = ""; /* 转场期间节点层让位给画布图层，结束恢复 SVG */
    if (cin.focused) {
      cin.focused.style.transform = "";
      cin.focused.style.filter = "";
      cin.focused.classList.remove("focus-star");
    }
    cin.cam = null;
    cin.camReady = false;
    cin.legacy = false;
    this.canvas.classList.remove("focusing", "cinematic");
    this.container.classList.remove("cinematic");
    this._setMotionStatus("静止");
  };

  /* 兼容接口：单用聚焦/还原（mini 时间线；测试与独立调用用） */
  StarMap.prototype.beginFocus = function (role, ms) {
    var self = this;
    this.prepareCinematic(role);
    var cin = this._cin;
    if (!cin) return;
    ms = ms > 0 ? ms : 0;
    if (ms <= 0) { this.applyCinematic(1, 0, 1); return; }
    var t0 = -1;
    function frame(ts) {
      if (!self._cin || self._cin !== cin || !self._cin.active) return;
      if (!(typeof ts === "number" && isFinite(ts) && ts >= 0)) ts = Date.now();
      if (t0 < 0) t0 = ts;
      var t = Math.min(ts - t0, ms);
      self.applyCinematic(t / ms, 0, Math.min(1, t / Math.max(1, (TV.motion && TV.motion.cinema ? TV.motion.cinema.pressMs : 150))));
      if (t < ms) raf(frame);
    }
    raf(frame);
  };

  StarMap.prototype.endFocus = function (role, ms, done) {
    var self = this;
    var cin = this._cin;
    if (!cin || !cin.active) { if (done) done(); return; }
    if (ms > 0) {
      var t0 = -1;
      function frame(ts) {
        if (!self._cin || self._cin !== cin) { return; }
        if (!(typeof ts === "number" && isFinite(ts) && ts >= 0)) ts = Date.now();
        if (t0 < 0) t0 = ts;
        var t = Math.min(ts - t0, ms);
        self.applyCinematic(1 - t / ms, 0, 1);
        if (t < ms) { raf(frame); return; }
        self.finishCinematic();
        if (done) done();
      }
      raf(frame);
    } else {
      this.finishCinematic();
      if (done) done();
    }
  };

  StarMap.prototype.screenPointOf = function (role) {
    var g = this._nodes[role];
    if (!g) return null;
    try {
      if (g.getScreenCTM) {
        var ctm = g.getScreenCTM();
        if (ctm && this.svg.createSVGPoint) {
          var pt = this.svg.createSVGPoint();
          pt.x = 0; pt.y = 0;
          var p = pt.matrixTransform(ctm);
          return { x: p.x, y: p.y };
        }
      }
    } catch (e) { /* 忽略 */ }
    var r = this.canvas.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  };

  /* ---------- 参数与性能采样面板（折叠；只存显示偏好） ---------- */
  StarMap.prototype._buildPanels = function () {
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

    /* ① 布局（拖动） */
    var d1 = TV.el("details", "map-details");
    d1.appendChild(TV.el("summary", null, "布局（拖动）"));
    var body1 = TV.el("div", "pd-body");

    var statusRow = TV.el("div", "pd-row");
    statusRow.appendChild(TV.el("span", "pd-label", "动画状态："));
    self._motionStatus = TV.el("span", "pd-value", "静止");
    statusRow.appendChild(self._motionStatus);
    body1.appendChild(statusRow);

    var modeRow = TV.el("div", "pd-row");
    var dynBtn = TV.el("button", "seg-btn" + (self._staticNow() ? "" : " on"), "动态");
    var staticBtn = TV.el("button", "seg-btn" + (self._staticNow() ? " on" : ""), "静止");
    dynBtn.type = "button"; staticBtn.type = "button";
    function setStatic(v) {
      TV.motion.setParam("staticLayout", v);
      dynBtn.classList.toggle("on", !v);
      staticBtn.classList.toggle("on", !!v);
      if (v) self.snapLayout();
    }
    dynBtn.addEventListener("click", function () { setStatic(false); });
    staticBtn.addEventListener("click", function () { setStatic(true); });
    modeRow.appendChild(TV.el("span", "pd-label", "布局："));
    modeRow.appendChild(dynBtn);
    modeRow.appendChild(staticBtn);
    modeRow.appendChild(TV.el("span", "faint",
      self._staticNow() ? "静止模式仍可点击进入详情；拖动不自动回弹。" : "拖动有弹性回弹；与轮次播放互不影响。"));
    body1.appendChild(modeRow);

    sliderRow("pull", "牵引", 0, 1, 0.05, "", body1);
    sliderRow("damping", "阻尼", 0.1, 0.95, 0.01, "", body1);

    var layoutBtnRow = TV.el("div", "pd-row");
    var resetBtn = TV.el("button", null, "重置布局");
    resetBtn.type = "button";
    resetBtn.addEventListener("click", function () { self.resetLayout(); });
    layoutBtnRow.appendChild(resetBtn);
    body1.appendChild(layoutBtnRow);
    d1.appendChild(body1);
    wrap.appendChild(d1);

    /* ② 电影转场（新审美：深空/黑洞/吸积盘；旧 tv.motionMs 偏好不再读取） */
    var d3 = TV.el("details", "map-details");
    d3.appendChild(TV.el("summary", null, "电影转场"));
    var body3 = TV.el("div", "pd-body");
    var ui = TV.motion.uiRanges || {};
    sliderRow("enterMs", "进入时长", ui.enterMs[0], ui.enterMs[1], 50, " ms", body3);
    sliderRow("exitMs", "退出时长", ui.exitMs[0], ui.exitMs[1], 50, " ms", body3);
    sliderRow("ring", "吸积盘强度", 0, 1, 0.05, "", body3);
    sliderRow("dust", "星尘密度", 0, 1, 0.05, "", body3);

    var tierRow = TV.el("div", "pd-row");
    tierRow.dataset.pkey = "tier";
    tierRow.appendChild(TV.el("span", "pd-label", "质量档："));
    var tierSel = document.createElement("select");
    tierSel.className = "ctl";
    ["auto", "high", "low"].forEach(function (t) {
      var opt = document.createElement("option");
      opt.value = t;
      opt.textContent = t === "auto" ? "自动" : t === "high" ? "高（完整 blur/粒子）" : "低（保留三阶段语义）";
      tierSel.appendChild(opt);
    });
    tierSel.value = TV.motion.params.tier;
    tierSel.addEventListener("change", function () {
      TV.motion.setParam("tier", tierSel.value);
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
      var defaults = { enterMs: 1800, exitMs: 1400, ring: 1, dust: 1, tier: "auto" };
      ["enterMs", "exitMs", "ring", "dust", "tier"].forEach(function (k) {
        TV.motion.setParam(k, defaults[k]);
      });
      body3.querySelectorAll("[data-pkey]").forEach(function (row) {
        var key = row.dataset.pkey;
        var inp = row.querySelector("input");
        if (!inp) return;
        var badge = row.querySelector(".pd-value");
        inp.value = String(TV.motion.params[key]);
        if (badge) badge.textContent = String(TV.motion.params[key]) + (key.indexOf("Ms") >= 0 ? " ms" : "");
      });
      tierSel.value = TV.motion.params.tier;
    });
    cinBtnRow.appendChild(replayBtn);
    cinBtnRow.appendChild(cinDefBtn);
    body3.appendChild(cinBtnRow);
    body3.appendChild(TV.el("span", "faint",
      "进入=镜头推进→黑洞扩张→详情浮现（1800ms 默认）；退出=真正反向同一路径（1400ms 默认）。"));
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
        layout: self._staticNow() ? "static" : "dynamic",
        reducedMotion: TV.motion.reduced(),
        zoom: Math.round(self.zoom * 100) / 100,
        nodes: 120,
        viewport: (typeof window.innerWidth === "number" ? window.innerWidth : "?") +
          "x" + (typeof window.innerHeight === "number" ? window.innerHeight : "?"),
        seconds: 10,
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

  StarMap.prototype._updatePerfPanel = function () {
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
      if (!x) return ["转场" + (mode === "enter" ? "进入" : "退出") + "：尚未记录"];
      var tierName = { high: "高", mid: "中", low: "低" };
      var state = x.aborted ? "被中断" : "完成";
      var ff = (typeof x.first_frame_ms === "number" && isFinite(x.first_frame_ms))
        ? x.first_frame_ms + " ms" : "—";
      var autoNote = x.auto_adjusted === "up" ? "；自动档实测升至「" + tierName[x.auto_next] + "」"
        : x.auto_adjusted === "down" ? "；自动档实测退至「" + tierName[x.auto_next] + "」" : "";
      return [
        "转场" + (mode === "enter" ? "进入" : "退出") + "（" + x.durationMs + "ms，" + state +
          autoNote + "）：rAF p50/p95/max = " +
          x.p50 + " / " + x.p95 + " / " + x.max + " ms",
        "  首帧间隔 " + ff + "；>16.7ms " + x.frames_over_16_7ms + " 帧；>32ms " + x.frames_over_32ms + " 帧；样本 " + x.sample_count,
        "  条件：" + JSON.stringify(x.conditions),
        "  " + x.note,
      ];
    }
    lines = lines.concat(trLines("enter")).concat(trLines("exit"));
    if (r) {
      lines = lines.concat([
        "手动 10 秒采样：rAF 间隔 p50/p95/max：" + r.p50 + " / " + r.p95 + " / " + r.max + " ms",
        ">32ms 帧数：" + r.frames_over_32ms + "，样本数：" + r.sample_count,
        "布局单帧耗时（含 physics 与 DOM 节点/边更新）p50/p95/max：" + r.layout_ms_p50 +
          " / " + r.layout_ms_p95 + " / " + r.layout_ms_max + " ms（步样本 " + r.step_samples + "）",
        "条件：" + JSON.stringify(r.conditions),
        r.note,
      ]);
    }
    if (lines.length) {
      this._perfOut.textContent = lines.join("\n");
      this._perfOut.classList.remove("hidden");
    }
  };

  StarMap.prototype.render = function (network, opts) {
    opts = opts || {};
    var self = this;
    this.network = network;
    this.filterRoles = opts.filterRoles || null;
    this.matchCount = (opts.matchCount !== undefined) ? opts.matchCount : null;
    while (this.layer.firstChild) this.layer.removeChild(this.layer.firstChild);
    this._edges = {};
    this._nodes = {};
    this._dimG = null;
    this._focusNode = null;
    this._focusPos = null;
    this._cin = null;
    this.canvas.classList.remove("focusing", "dragging");
    this._setMotionStatus("静止");
    this.cancelLoop();
    this._lastDragIdx = null;
    this._lastDragVx = 0;
    this._lastDragVy = 0;
    this._lastDragT = 0;

    var nodeIndex = {};
    network.nodes.forEach(function (n, i) { nodeIndex[n.role] = i; });
    this._nodeIndex = nodeIndex;

    /* 邻接（当前 seed/beta/t 的真实当轮边，无向）；只读，不改 network 对象 */
    var adj = {};
    function addAdj(a, b) {
      (adj[a] = adj[a] || []).push(b);
    }
    network.edges.forEach(function (edge) {
      addAdj(nodeIndex[edge.sender], nodeIndex[edge.receiver]);
      addAdj(nodeIndex[edge.receiver], nodeIndex[edge.sender]);
    });
    this._adj = adj;
    this._physics = TV.motion
      ? TV.motion.physics.create(this.positions, adj)
      : null;

    var dim = function (role) {
      return self.filterRoles && !self.filterRoles.has(role);
    };

    /* 边在节点下方；两端皆被淡化时整条淡化 */
    network.edges.forEach(function (edge) {
      var a = self.positions[nodeIndex[edge.sender]];
      var b = self.positions[nodeIndex[edge.receiver]];
      var line = svgEl("line", {
        class: "star-edge",
        x1: a.x, y1: a.y, x2: b.x, y2: b.y,
      });
      if (dim(edge.sender) && dim(edge.receiver)) line.classList.add("dimmed");
      line.dataset.from = edge.sender;
      line.dataset.to = edge.receiver;
      self._edges[edge.sender + ">" + edge.receiver] = line;
      self.layer.appendChild(line);
    });

    /* 节点：冷白/蓝白星点 + 多层柔和 glow（径向渐变光晕，无滤镜）；尺寸=信息量、颜色=票型 */
    network.nodes.forEach(function (node, i) {
      var pos = self.positions[i];
      var isB = node.vote === "B";
      var color = isB ? "var(--star-node-b)" : "var(--star-node-a)";
      var haloFill = isB ? "url(#starmap-halo-b)" : "url(#starmap-halo-a)";
      var r = 3.2 + Math.min(node.m, 8) * 0.35;
      var g = svgEl("g", {
        class: "star-node",
        tabindex: "0",
        role: "button",
        "aria-label": node.role + "，" + TV.label("m") + " " + node.m +
          "，收件 " + node.received + "，票 " + node.vote + "，可拖动或点按进入详情",
        transform: "translate(" + pos.x + " " + pos.y + ")",
      });
      if (dim(node.role)) g.classList.add("dimmed");
      g.dataset.role = node.role;
      g.appendChild(svgEl("circle", { class: "halo", r: Math.max(8, r * 2.8), fill: haloFill }));
      g.appendChild(svgEl("circle", { class: "core", r: r, fill: color, "fill-opacity": 0.95 }));
      var title = svgEl("title");
      title.textContent = node.role + " · m " + node.m + " · 收件 " + node.received + " · 票 " + node.vote;
      g.appendChild(title);
      g.addEventListener("mouseenter", function () {
        self.hoverRole = node.role;
        self._applyHighlight();
        self._showTip(node, g);
      });
      g.addEventListener("mouseleave", function () {
        self.hoverRole = null;
        self._applyHighlight();
        self._hideTip();
      });
      g.addEventListener("focus", function () {
        self.hoverRole = node.role;
        self._applyHighlight();
        self._showTip(node, g);
      });
      g.addEventListener("blur", function () {
        self.hoverRole = null;
        self._applyHighlight();
        self._hideTip();
      });
      g.addEventListener("click", function () {
        if (self._clickSuppress) { self._clickSuppress = false; return; }
        if (self._motionLocked()) return; /* 连续点击只导航一次 */
        if (self.onSelect) self.onSelect(node.role);
      });
      g.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          if (self._motionLocked()) return;
          if (self.onSelect) self.onSelect(node.role);
        }
      });
      self._nodes[node.role] = g;
      self.layer.appendChild(g);
    });

    this._applyTransform();
    this._applyHighlight();
    var matched = this.filterRoles ? countTrue(this._nodes, dim) : network.nodes.length;
    /* 群组 0 匹配：整图清楚淡化并标记，不显示为全量 */
    var empty = this.filterRoles && matched === 0;
    this.emptyBadge.classList.toggle("hidden", !empty);
    this.legend.textContent =
      "节点位置仅排版；连线是该轮实际消息，不代表社交关系。冷白点＝该轮投 A，蓝白点＝投 B，" +
      "星点大小＝信息量 m；可拖动节点（相邻节点柔和牵引，松手回弹）。" +
      (this.filterRoles
        ? (empty
          ? "当前筛选 0 匹配（120 人未变，仅筛选收窄；图中为淡化的背景星）。"
          : "淡化＝不符合当前筛选（匹配 " + matched + " 人）。")
        : "点节点看角色详情。");
  };

  function countTrue(nodes, dim) {
    var n = 0;
    for (var k in nodes) if (!dim(k)) n++;
    return n;
  }

  StarMap.prototype._applyHighlight = function () {
    var role = this.hoverRole || this.selectedRole;
    var self = this;
    for (var key in this._nodes) {
      var g = this._nodes[key];
      var isFocus = key === role;
      g.classList.toggle("focus-self", isFocus);
    }
    for (var edgeKey in this._edges) {
      var line = this._edges[edgeKey];
      var on = role && (line.dataset.from === role || line.dataset.to === role);
      line.classList.toggle("hi", !!on);
      line.setAttribute("stroke-opacity", on ? "1" : "0.55");
    }
  };

  StarMap.prototype.setSelected = function (role) {
    this.selectedRole = role;
    this._applyHighlight();
  };

  StarMap.prototype._tipContent = function (node) {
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

  /* 浮窗跟随缩放后的实际屏幕坐标 */
  StarMap.prototype._showTip = function (node, nodeEl) {
    this._tipContent(node);
    var tip = this.tip;
    tip.classList.remove("hidden");
    var canvasRect = this.canvas.getBoundingClientRect();
    var ctm = nodeEl.getScreenCTM();
    if (!ctm) return;
    var svgPt = this.svg.createSVGPoint();
    svgPt.x = 0;
    svgPt.y = 0;
    var screen = svgPt.matrixTransform(nodeEl.getScreenCTM());
    var left = screen.x - canvasRect.left + 12;
    var top = screen.y - canvasRect.top - 44;
    if (left + 250 > canvasRect.width) left = screen.x - canvasRect.left - 262;
    if (top < 4) top = 4;
    if (top + 130 > canvasRect.height) top = canvasRect.height - 134;
    tip.style.left = Math.max(4, left) + "px";
    tip.style.top = Math.max(4, top) + "px";
  };

  StarMap.prototype._hideTip = function () {
    this.tip.classList.add("hidden");
  };

  TV.StarMap = {
    create: function (container, opts) { return new StarMap(container, opts); },
    /* 电影镜头景深阈值：与选星的屏幕几何距离 / 视图边长（视觉景深与消息邻接无关） */
    CIN_BAND_SD: { near: 0.16, mid: 0.38 },
  };
})();
