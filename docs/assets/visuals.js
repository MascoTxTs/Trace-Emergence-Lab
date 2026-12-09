/* Trace-Emergence-Lab — 精密星表风格节点渲染器 & SVG 折线图
 * 视觉规范：深炭黑底 (#0B0E14)，无发光光晕，低饱和黑白灰区分层级 + 单一克制冷蓝 (#6BA3D6) 标注投 B 节点。
 */
(function (root) {
  "use strict";

  var REDUCED_MOTION = typeof window !== "undefined" &&
    window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function detRand(i, salt) {
    var x = Math.sin((i + 1) * 12.9898 + (salt + 1) * 78.233) * 43758.5453;
    return x - Math.floor(x);
  }

  function easeOutCubic(t) {
    return 1 - Math.pow(1 - t, 3);
  }

  /* 120 节点的两种几何排布：
   * - galaxy：费马螺旋均匀星表（全连接网络）
   * - clusters：30 个 4 人局部圈层双环排布
   */
  function computePositions(N, width, height, mode) {
    var cx = width * 0.5;
    var cy = height * 0.5;
    var rx = Math.min(width * 0.42, height * 0.42 * 1.35);
    var ry = height * 0.41;
    var pts = new Array(N);

    if (mode === "clusters") {
      var clusterSize = 4;
      var nClusters = Math.floor(N / clusterSize);
      var innerCount = 12;
      var outerCount = nClusters - innerCount;
      for (var c = 0; c < nClusters; c++) {
        var isInner = c < innerCount;
        var ringIdx = isInner ? c : (c - innerCount);
        var ringTotal = isInner ? innerCount : outerCount;
        var angle = (ringIdx / ringTotal) * Math.PI * 2 - Math.PI / 2 + (isInner ? 0.14 : 0);
        var ringScale = isInner ? 0.48 : 0.88;
        var ccx = cx + Math.cos(angle) * rx * ringScale;
        var ccy = cy + Math.sin(angle) * ry * ringScale;
        var subR = Math.min(width, height) * 0.038;
        for (var m = 0; m < clusterSize; m++) {
          var idx = c * clusterSize + m;
          var a2 = (m / clusterSize) * Math.PI * 2 + Math.PI * 0.25;
          pts[idx] = {
            x: ccx + Math.cos(a2) * subR,
            y: ccy + Math.sin(a2) * subR,
            cluster: c,
          };
        }
      }
      return pts;
    }

    var goldenAngle = 2.399963229728653;
    for (var i = 0; i < N; i++) {
      var norm = Math.sqrt((i + 0.6) / N);
      var theta = i * goldenAngle + 0.35;
      var jx = (detRand(i, 1) - 0.5) * 3.0;
      var jy = (detRand(i, 2) - 0.5) * 3.0;
      pts[i] = {
        x: cx + Math.cos(theta) * rx * norm + jx,
        y: cy + Math.sin(theta) * ry * norm + jy,
        cluster: Math.floor(i / 4),
      };
    }
    return pts;
  }

  function clonePositions(pts) {
    var out = new Array(pts.length);
    for (var i = 0; i < pts.length; i++) {
      out[i] = { x: pts[i].x, y: pts[i].y, cluster: pts[i].cluster };
    }
    return out;
  }

  function ObservatoryCanvas(canvas, options) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.opts = options || {};
    this.layoutMode = this.opts.layoutMode || "galaxy";
    this.clusterRingAlpha = this.layoutMode === "clusters" ? 1 : 0;
    this.interactive = this.opts.interactive !== undefined
      ? !!this.opts.interactive
      : !!this.opts.onSelectRole;
    this.snapshot = null;
    this.highlightSet = null;
    this.selectedRole = null;
    this.hoveredRole = null;
    this.positions = [];
    this.pulseProgress = 1;
    this.pulseStart = null;
    this.layoutTween = null;
    this.rafId = null;
    this.width = 600;
    this.height = 350;

    var self = this;
    this._bindEvents();
    this.resize();

    if (typeof ResizeObserver !== "undefined") {
      this._ro = new ResizeObserver(function () {
        self.resize();
        self.draw();
      });
      this._ro.observe(canvas.parentElement || canvas);
    }
  }

  ObservatoryCanvas.prototype._bindEvents = function () {
    var self = this;
    if (!this.opts.onSelectRole) return;

    function hitTest(evt) {
      if (!self.interactive) return -1;
      var rect = self.canvas.getBoundingClientRect();
      var x = evt.clientX - rect.left;
      var y = evt.clientY - rect.top;

      var bestAny = -1;
      var bestAnyDist = 16;
      var bestHi = -1;
      var bestHiDist = 15;
      var hiSet = self.highlightSet;

      for (var i = 0; i < self.positions.length; i++) {
        var dx = self.positions[i].x - x;
        var dy = self.positions[i].y - y;
        var d = Math.sqrt(dx * dx + dy * dy);
        if (d < bestAnyDist) {
          bestAnyDist = d;
          bestAny = i;
        }
        if (hiSet && hiSet.has(i) && d < bestHiDist) {
          bestHiDist = d;
          bestHi = i;
        }
      }

      // 窄屏密集排布下优先吸附带细白外环的偏移节点，除非精确点中某普通节点圆心 (<5px)
      if (bestHi >= 0) {
        if (bestAny >= 0 && bestAny !== bestHi && bestAnyDist < 5 && bestAnyDist + 3 < bestHiDist) {
          return bestAny;
        }
        return bestHi;
      }
      return bestAny;
    }

    this.canvas.addEventListener("mousemove", function (evt) {
      var idx = hitTest(evt);
      if (idx !== self.hoveredRole) {
        self.hoveredRole = idx >= 0 ? idx : null;
        self.canvas.style.cursor = idx >= 0 ? "pointer" : "default";
        self.draw();
      }
    });

    this.canvas.addEventListener("mouseleave", function () {
      if (self.hoveredRole !== null) {
        self.hoveredRole = null;
        self.canvas.style.cursor = "default";
        self.draw();
      }
    });

    this.canvas.addEventListener("click", function (evt) {
      var idx = hitTest(evt);
      if (idx >= 0) {
        self.selectedRole = idx;
        self.draw();
        self.opts.onSelectRole(idx);
      }
    });
  };

  ObservatoryCanvas.prototype.resize = function () {
    var parent = this.canvas.parentElement;
    var w = parent ? parent.clientWidth : 600;
    var h = parent ? parent.clientHeight : 350;
    if (w < 10 || h < 10) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = w;
    this.height = h;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.layoutTween = null;
    this.clusterRingAlpha = this.layoutMode === "clusters" ? 1 : 0;
    var n = this.snapshot ? this.snapshot.roles.length : 120;
    this.positions = computePositions(n, w, h, this.layoutMode);
  };

  ObservatoryCanvas.prototype._ensureAnimLoop = function () {
    var self = this;
    if (this.rafId) return;
    var pulseDuration = 560;

    function tick(now) {
      var needMore = false;

      if (self.layoutTween) {
        var lt = self.layoutTween;
        var lp = Math.min(1, Math.max(0, (now - lt.start) / lt.duration));
        var ease = easeOutCubic(lp);
        for (var i = 0; i < lt.to.length; i++) {
          self.positions[i].x = lt.from[i].x + (lt.to[i].x - lt.from[i].x) * ease;
          self.positions[i].y = lt.from[i].y + (lt.to[i].y - lt.from[i].y) * ease;
        }
        self.clusterRingAlpha = lt.fromRing + (lt.toRing - lt.fromRing) * ease;
        if (lp < 1) {
          needMore = true;
        } else {
          self.positions = clonePositions(lt.to);
          self.clusterRingAlpha = lt.toRing;
          self.layoutTween = null;
        }
      }

      if (self.pulseStart !== null) {
        var pp = Math.min(1, Math.max(0, (now - self.pulseStart) / pulseDuration));
        self.pulseProgress = pp;
        if (pp < 1) {
          needMore = true;
        } else {
          self.pulseStart = null;
        }
      }

      self.draw();
      if (needMore) {
        self.rafId = requestAnimationFrame(tick);
      } else {
        self.rafId = null;
      }
    }

    this.rafId = requestAnimationFrame(tick);
  };

  ObservatoryCanvas.prototype.setLayoutMode = function (mode) {
    if (this.layoutMode === mode) return;
    this.layoutMode = mode;
    var n = this.snapshot ? this.snapshot.roles.length : 120;
    var target = computePositions(n, this.width, this.height, mode);
    var targetRing = mode === "clusters" ? 1 : 0;

    if (!REDUCED_MOTION && this.positions.length === n) {
      this.layoutTween = {
        from: clonePositions(this.positions),
        to: target,
        fromRing: this.clusterRingAlpha,
        toRing: targetRing,
        start: performance.now(),
        duration: 300,
      };
      this._ensureAnimLoop();
    } else {
      this.layoutTween = null;
      this.positions = target;
      this.clusterRingAlpha = targetRing;
    }
  };

  ObservatoryCanvas.prototype.setState = function (snapshot, options) {
    var o = options || {};
    this.snapshot = snapshot;
    if ("interactive" in o) {
      this.interactive = !!o.interactive;
      if (!this.interactive) {
        this.hoveredRole = null;
        if (this.canvas) this.canvas.style.cursor = "default";
      }
    }
    if (o.layoutMode) this.setLayoutMode(o.layoutMode);
    if ("highlightSet" in o) this.highlightSet = o.highlightSet;
    if ("selectedRole" in o) this.selectedRole = o.selectedRole;
    if (!this.positions.length) this.resize();

    if (o.animatePulse && !REDUCED_MOTION && snapshot && snapshot.messages && snapshot.messages.length) {
      this.pulseStart = performance.now();
      this.pulseProgress = 0;
      this._ensureAnimLoop();
    } else {
      // 显式取消任何在途脉冲动画，防止残留 rAF 覆盖静态快照
      this.pulseStart = null;
      this.pulseProgress = 1;
      if (!this.layoutTween && this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      this.draw();
    }
  };

  ObservatoryCanvas.prototype._drawReticleGrid = function (ctx, w, h) {
    var cx = w * 0.5;
    var cy = h * 0.5;
    var rx = Math.min(w * 0.42, h * 0.42 * 1.35);
    var ry = h * 0.41;

    ctx.save();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.038)";
    ctx.lineWidth = 1;

    [0.52, 0.92].forEach(function (scale) {
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx * scale, ry * scale, 0, 0, Math.PI * 2);
      ctx.stroke();
    });

    ctx.strokeStyle = "rgba(255, 255, 255, 0.05)";
    ctx.beginPath();
    ctx.moveTo(cx - 8, cy);
    ctx.lineTo(cx + 8, cy);
    ctx.moveTo(cx, cy - 8);
    ctx.lineTo(cx, cy + 8);
    ctx.stroke();
    ctx.restore();
  };

  ObservatoryCanvas.prototype.draw = function () {
    var ctx = this.ctx;
    var w = this.width;
    var h = this.height;
    ctx.clearRect(0, 0, w, h);

    // 1. 精密星表坐标参考环
    this._drawReticleGrid(ctx, w, h);

    if (!this.snapshot) return;
    var roles = this.snapshot.roles;
    var pts = this.positions;
    if (pts.length !== roles.length) {
      this.positions = computePositions(roles.length, w, h, this.layoutMode);
      pts = this.positions;
    }

    // 2. 小圈子模式下绘制极细圈层边界（支持平滑淡入淡出）
    if (this.clusterRingAlpha > 0.01) {
      ctx.save();
      ctx.strokeStyle = "rgba(255, 255, 255, " + (0.09 * this.clusterRingAlpha).toFixed(3) + ")";
      ctx.lineWidth = 0.8;
      for (var c = 0; c < roles.length; c += 4) {
        var cx = 0, cy = 0;
        for (var m = 0; m < 4; m++) {
          cx += pts[c + m].x;
          cy += pts[c + m].y;
        }
        cx /= 4; cy /= 4;
        ctx.beginPath();
        ctx.arc(cx, cy, Math.min(w, h) * 0.052, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 3. 当轮通信轨迹细丝
    var msgs = this.snapshot.messages || [];
    if (msgs.length > 0) {
      var p = this.pulseProgress;
      var stride = Math.max(1, Math.floor(msgs.length / 56));
      ctx.save();
      for (var i = 0; i < msgs.length; i += stride) {
        var msg = msgs[i];
        var p1 = pts[msg.sender];
        var p2 = pts[msg.receiver];
        if (!p1 || !p2) continue;

        var mx = (p1.x + p2.x) * 0.5;
        var my = (p1.y + p2.y) * 0.5;
        var dx = p2.x - p1.x;
        var dy = p2.y - p1.y;
        var bend = (i % 2 === 0 ? 1 : -1) * 0.12;
        var ctrlX = mx - dy * bend;
        var ctrlY = my + dx * bend;

        var isKeyB = msg.isPrivate && msg.isFirstThisRound;
        var fade = p < 1 ? (0.45 + 0.55 * Math.sin(p * Math.PI)) : 0.6;
        ctx.strokeStyle = isKeyB
          ? "rgba(107, 163, 214, " + (0.38 * fade).toFixed(3) + ")"
          : "rgba(148, 163, 184, " + (0.09 * fade).toFixed(3) + ")";
        ctx.lineWidth = isKeyB ? 0.95 : 0.6;
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.quadraticCurveTo(ctrlX, ctrlY, p2.x, p2.y);
        ctx.stroke();

        if (p < 1 && isKeyB) {
          var inv = 1 - p;
          var sx = inv * inv * p1.x + 2 * inv * p * ctrlX + p * p * p2.x;
          var sy = inv * inv * p1.y + 2 * inv * p * ctrlY + p * p * p2.y;
          ctx.fillStyle = "#BFD9F2";
          ctx.beginPath();
          ctx.arc(sx, sy, 1.4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }

    // 4. 120 个精密节点
    for (var r = 0; r < roles.length; r++) {
      var role = roles[r];
      var pt = pts[r];
      var isB = role.vote === "B";
      var isTracked = this.highlightSet && this.highlightSet.has(r);
      var isSelected = this.selectedRole === r;
      var isHovered = this.hoveredRole === r;

      var radius;
      if (isB) {
        radius = 3.3 + Math.max(0, role.m - 4) * 0.45;
        ctx.fillStyle = "#6BA3D6";
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
        ctx.fill();
      } else if (role.m <= 1) {
        radius = 2.3;
        ctx.strokeStyle = "rgba(148, 158, 172, 0.58)";
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        radius = role.m === 2 ? 2.5 : 2.9;
        ctx.fillStyle = role.m === 2
          ? "rgba(148, 158, 172, 0.46)"
          : "rgba(186, 194, 206, 0.68)";
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
        ctx.fill();
      }

      if (isTracked && !isSelected) {
        ctx.strokeStyle = "rgba(226, 232, 240, 0.72)";
        ctx.lineWidth = 0.95;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, radius + 2.8, 0, Math.PI * 2);
        ctx.stroke();
      }

      if (isSelected || isHovered) {
        var selR = radius + 3.6;
        ctx.strokeStyle = isSelected ? "#FFFFFF" : "rgba(226, 232, 240, 0.85)";
        ctx.lineWidth = 1.15;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, selR, 0, Math.PI * 2);
        ctx.stroke();

        if (isSelected) {
          var tickIn = selR + 1.5;
          var tickOut = selR + 4.2;
          ctx.beginPath();
          ctx.moveTo(pt.x - tickOut, pt.y); ctx.lineTo(pt.x - tickIn, pt.y);
          ctx.moveTo(pt.x + tickIn, pt.y); ctx.lineTo(pt.x + tickOut, pt.y);
          ctx.moveTo(pt.x, pt.y - tickOut); ctx.lineTo(pt.x, pt.y - tickIn);
          ctx.moveTo(pt.x, pt.y + tickIn); ctx.lineTo(pt.x, pt.y + tickOut);
          ctx.stroke();
        }
      }
    }
  };

  /* ---- 第 4 章：SVG 0–10 轮 B 票轨迹折线图 ---- */
  function renderComparisonChart(svgEl, comparison) {
    var W = 760;
    var H = 256;
    var padL = 46;
    var padR = 24;
    var padT = 22;
    var padB = 34;
    var plotW = W - padL - padR;
    var plotH = H - padT - padB;
    var N = comparison.baseline.parameters.N;
    var rounds = comparison.baseline.bVotesSeries.length;

    var baseSeries = [comparison.baseline.snapshots[0].bVotes].concat(comparison.baseline.bVotesSeries);
    var curSeries = [comparison.current.snapshots[0].bVotes].concat(comparison.current.bVotesSeries);

    function xAt(t) { return padL + (t / rounds) * plotW; }
    function yAt(v) { return padT + plotH - (v / N) * plotH; }

    function pathFor(arr) {
      var d = "";
      for (var i = 0; i < arr.length; i++) {
        d += (i === 0 ? "M" : "L") + xAt(i).toFixed(1) + "," + yAt(arr[i]).toFixed(1);
      }
      return d;
    }

    var lines = [];
    lines.push('<defs><linearGradient id="curArea" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="#6BA3D6" stop-opacity="0.16"/>' +
      '<stop offset="100%" stop-color="#6BA3D6" stop-opacity="0.0"/></linearGradient></defs>');

    // 水平参考线 0 / 30 / 60 / 90 / 120
    [0, 30, 60, 90, 120].forEach(function (val) {
      var y = yAt(val).toFixed(1);
      var isHalf = val === 60;
      lines.push('<line x1="' + padL + '" y1="' + y + '" x2="' + (W - padR) + '" y2="' + y + '" stroke="' +
        (isHalf ? 'rgba(226,232,240,0.32)' : 'rgba(255,255,255,0.07)') +
        '" stroke-dasharray="' + (isHalf ? '4 4' : 'none') + '" stroke-width="1"/>');
      lines.push('<text x="' + (padL - 8) + '" y="' + (Number(y) + 4) +
        '" text-anchor="end" fill="#8B95A5" font-size="11" font-family="Inter, sans-serif">' + val + '</text>');
    });

    // 多数门槛标注置于左端空旷区（t=0..1 曲线恒在底部 y≈222，完全避免与右侧终点重叠）
    lines.push('<text x="' + (padL + 6) + '" y="' + (yAt(60) - 6).toFixed(1) +
      '" text-anchor="start" fill="#94A3B8" font-size="11" font-family="Inter, sans-serif">多数门槛 (60)</text>');

    // X 轴轮次
    for (var t = 0; t <= rounds; t += 2) {
      var x = xAt(t).toFixed(1);
      lines.push('<text x="' + x + '" y="' + (H - 10) +
        '" text-anchor="middle" fill="#8B95A5" font-size="11" font-family="Inter, sans-serif">t=' + t + '</text>');
    }

    // 当前参数曲线下方极淡面积
    var areaD = pathFor(curSeries) + "L" + xAt(rounds).toFixed(1) + "," + yAt(0).toFixed(1) +
      "L" + xAt(0).toFixed(1) + "," + yAt(0).toFixed(1) + "Z";
    lines.push('<path d="' + areaD + '" fill="url(#curArea)"/>');

    // 基准组（中性灰虚线）
    lines.push('<path d="' + pathFor(baseSeries) +
      '" fill="none" stroke="#94A3B8" stroke-width="1.5" stroke-dasharray="5 4"/>');

    // 当前参数组（克制冷蓝实线）
    lines.push('<path d="' + pathFor(curSeries) +
      '" fill="none" stroke="#6BA3D6" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>');

    // 终态数据点：当两终点重叠或相距极近时，基准点自动扩为同心外环，避免被实心蓝点完全遮挡
    var endBaseY = yAt(baseSeries[rounds]);
    var endCurY = yAt(curSeries[rounds]);
    var endX = xAt(rounds);
    var isClose = Math.abs(endCurY - endBaseY) <= 4.5;
    if (isClose) {
      lines.push('<circle cx="' + endX.toFixed(1) + '" cy="' + endBaseY.toFixed(1) + '" r="5.4" fill="#0B0E14" stroke="#CBD5E1" stroke-width="1.4"/>');
      lines.push('<circle cx="' + endX.toFixed(1) + '" cy="' + endCurY.toFixed(1) + '" r="3.0" fill="#6BA3D6"/>');
    } else {
      lines.push('<circle cx="' + endX.toFixed(1) + '" cy="' + endBaseY.toFixed(1) + '" r="3.2" fill="#0B0E14" stroke="#94A3B8" stroke-width="1.5"/>');
      lines.push('<circle cx="' + endX.toFixed(1) + '" cy="' + endCurY.toFixed(1) + '" r="3.5" fill="#6BA3D6"/>');
    }

    svgEl.setAttribute("viewBox", "0 0 " + W + " " + H);
    svgEl.innerHTML = lines.join("");
  }

  root.TraceEssayVisuals = {
    ObservatoryCanvas: ObservatoryCanvas,
    renderComparisonChart: renderComparisonChart,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
