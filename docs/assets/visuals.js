/* Trace-Emergence-Lab — 深空观测窗星图渲染器 & SVG 曲线
 * 在 #070A14 深空画布内以发光星点（A=暖琥珀 / B=冰青蓝）与流动光丝呈现 120 人信息传播。
 */
(function (root) {
  "use strict";

  var REDUCED_MOTION = typeof window !== "undefined" &&
    window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* 确定性伪随机，仅用于星空背景尘埃与轻微视觉抖动（不影响任何模拟数据） */
  function detRand(i, salt) {
    var x = Math.sin((i + 1) * 12.9898 + (salt + 1) * 78.233) * 43758.5453;
    return x - Math.floor(x);
  }

  /* 120 个星点的两种布局：
   * - galaxy：黄金角螺旋星盘（全员互聊）
   * - clusters：30 个 4 人小圈子沿双环星团排布（小圈子模式）
   */
  function computePositions(N, width, height, mode) {
    var cx = width * 0.5;
    var cy = height * 0.5;
    var rx = Math.min(width * 0.43, height * 0.43 * 1.38);
    var ry = height * 0.42;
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
        var subR = Math.min(width, height) * 0.042;
        for (var m = 0; m < clusterSize; m++) {
          var idx = c * clusterSize + m;
          var a2 = (m / clusterSize) * Math.PI * 2 + c * 0.4;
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
      var norm = Math.sqrt((i + 0.65) / N);
      var theta = i * goldenAngle + 0.35;
      var jitterX = (detRand(i, 1) - 0.5) * 6;
      var jitterY = (detRand(i, 2) - 0.5) * 6;
      pts[i] = {
        x: cx + Math.cos(theta) * rx * norm + jitterX,
        y: cy + Math.sin(theta) * ry * norm + jitterY,
        cluster: Math.floor(i / 4),
      };
    }
    return pts;
  }

  function ObservatoryCanvas(canvas, options) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.opts = options || {};
    this.layoutMode = this.opts.layoutMode || "galaxy";
    this.snapshot = null;
    this.highlightSet = null;
    this.selectedRole = null;
    this.hoveredRole = null;
    this.positions = [];
    this.bgStars = [];
    this.pulseProgress = 1;
    this.rafId = null;
    this.width = 600;
    this.height = 360;

    for (var i = 0; i < 64; i++) {
      this.bgStars.push({
        u: detRand(i, 11),
        v: detRand(i, 23),
        r: 0.5 + detRand(i, 37) * 1.1,
        a: 0.12 + detRand(i, 51) * 0.28,
      });
    }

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
      var rect = self.canvas.getBoundingClientRect();
      var x = evt.clientX - rect.left;
      var y = evt.clientY - rect.top;
      var best = -1;
      var bestDist = 18;
      for (var i = 0; i < self.positions.length; i++) {
        var dx = self.positions[i].x - x;
        var dy = self.positions[i].y - y;
        var d = Math.sqrt(dx * dx + dy * dy);
        if (d < bestDist) {
          bestDist = d;
          best = i;
        }
      }
      return best;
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
    var h = parent ? parent.clientHeight : 360;
    if (w < 10 || h < 10) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = w;
    this.height = h;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var n = this.snapshot ? this.snapshot.roles.length : 120;
    this.positions = computePositions(n, w, h, this.layoutMode);
  };

  ObservatoryCanvas.prototype.setLayoutMode = function (mode) {
    if (this.layoutMode !== mode) {
      this.layoutMode = mode;
      var n = this.snapshot ? this.snapshot.roles.length : 120;
      this.positions = computePositions(n, this.width, this.height, mode);
    }
  };

  ObservatoryCanvas.prototype.setState = function (snapshot, options) {
    var o = options || {};
    this.snapshot = snapshot;
    if (o.layoutMode) this.setLayoutMode(o.layoutMode);
    if ("highlightSet" in o) this.highlightSet = o.highlightSet;
    if ("selectedRole" in o) this.selectedRole = o.selectedRole;
    if (!this.positions.length) this.resize();

    if (o.animatePulse && !REDUCED_MOTION && snapshot && snapshot.messages && snapshot.messages.length) {
      this._startPulse();
    } else {
      this.pulseProgress = 1;
      this.draw();
    }
  };

  ObservatoryCanvas.prototype._startPulse = function () {
    var self = this;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    var start = performance.now();
    var duration = 640;

    function tick(now) {
      var p = Math.min(1, (now - start) / duration);
      self.pulseProgress = p;
      self.draw();
      if (p < 1) {
        self.rafId = requestAnimationFrame(tick);
      } else {
        self.rafId = null;
      }
    }
    this.rafId = requestAnimationFrame(tick);
  };

  ObservatoryCanvas.prototype.draw = function () {
    var ctx = this.ctx;
    var w = this.width;
    var h = this.height;
    ctx.clearRect(0, 0, w, h);

    // 1. 极微弱远景星尘
    for (var s = 0; s < this.bgStars.length; s++) {
      var st = this.bgStars[s];
      ctx.fillStyle = "rgba(226, 232, 240, " + st.a.toFixed(2) + ")";
      ctx.beginPath();
      ctx.arc(st.u * w, st.v * h, st.r, 0, Math.PI * 2);
      ctx.fill();
    }

    if (!this.snapshot) return;
    var roles = this.snapshot.roles;
    var pts = this.positions;
    if (pts.length !== roles.length) {
      this.positions = computePositions(roles.length, w, h, this.layoutMode);
      pts = this.positions;
    }

    // 2. 小圈子模式下绘制极淡圈内星团轮廓
    if (this.layoutMode === "clusters") {
      ctx.save();
      ctx.strokeStyle = "rgba(148, 163, 184, 0.14)";
      ctx.lineWidth = 1;
      for (var c = 0; c < roles.length; c += 4) {
        var cx = 0, cy = 0;
        for (var m = 0; m < 4; m++) {
          cx += pts[c + m].x;
          cy += pts[c + m].y;
        }
        cx /= 4; cy /= 4;
        ctx.beginPath();
        ctx.arc(cx, cy, Math.min(w, h) * 0.058, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 3. 流动光丝（展示本轮抽样消息传播，最多绘制 54 条保持星图通透高级）
    var msgs = this.snapshot.messages || [];
    if (msgs.length > 0) {
      var p = this.pulseProgress;
      var stride = Math.max(1, Math.floor(msgs.length / 54));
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
        var bend = (i % 2 === 0 ? 1 : -1) * 0.14;
        var ctrlX = mx - dy * bend;
        var ctrlY = my + dx * bend;

        var isKeyB = msg.isPrivate && msg.isFirstThisRound;
        var baseAlpha = isKeyB ? 0.34 : 0.11;
        var fade = p < 1 ? (0.4 + 0.6 * Math.sin(p * Math.PI)) : 0.55;
        ctx.strokeStyle = isKeyB
          ? "rgba(56, 189, 248, " + (baseAlpha * fade).toFixed(3) + ")"
          : "rgba(245, 158, 11, " + (baseAlpha * fade).toFixed(3) + ")";
        ctx.lineWidth = isKeyB ? 1.25 : 0.75;
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.quadraticCurveTo(ctrlX, ctrlY, p2.x, p2.y);
        ctx.stroke();

        // 流动光点沿二次贝塞尔曲线滑动
        if (p < 1 && isKeyB) {
          var inv = 1 - p;
          var sx = inv * inv * p1.x + 2 * inv * p * ctrlX + p * p * p2.x;
          var sy = inv * inv * p1.y + 2 * inv * p * ctrlY + p * p * p2.y;
          ctx.fillStyle = "rgba(186, 230, 253, 0.92)";
          ctx.beginPath();
          ctx.arc(sx, sy, 1.9, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }

    // 4. 120 颗发光星点（A=暖琥珀 / B=冰青蓝）
    for (var r = 0; r < roles.length; r++) {
      var role = roles[r];
      var pt = pts[r];
      var isB = role.vote === "B";
      var isDrifted = this.highlightSet && this.highlightSet.has(r);
      var isSelected = this.selectedRole === r;
      var isHovered = this.hoveredRole === r;

      // 星点大小随已采纳关键线索数 m 轻微增大
      var coreR = 2.6 + Math.min(role.m, 6) * 0.42;
      if (isSelected || isHovered) coreR += 1.4;

      var glowR = coreR * (isB ? 3.5 : 2.9);
      var grad = ctx.createRadialGradient(pt.x, pt.y, 0.4, pt.x, pt.y, glowR);
      if (isB) {
        grad.addColorStop(0, "rgba(224, 242, 254, 0.98)");
        grad.addColorStop(0.32, "rgba(56, 189, 248, 0.85)");
        grad.addColorStop(1, "rgba(56, 189, 248, 0)");
      } else {
        grad.addColorStop(0, "rgba(254, 243, 199, 0.95)");
        grad.addColorStop(0.32, "rgba(245, 158, 11, 0.82)");
        grad.addColorStop(1, "rgba(245, 158, 11, 0)");
      }

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, glowR, 0, Math.PI * 2);
      ctx.fill();

      // 核心亮核
      ctx.fillStyle = isB ? "#E0F2FE" : "#FEF3C7";
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, Math.max(1.6, coreR * 0.56), 0, Math.PI * 2);
      ctx.fill();

      // 被拖偏角色外环（引导点击）
      if (isDrifted) {
        ctx.strokeStyle = isSelected ? "#FFFFFF" : "rgba(244, 114, 182, 0.9)";
        ctx.lineWidth = isSelected ? 2.1 : 1.3;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, coreR + 3.6, 0, Math.PI * 2);
        ctx.stroke();
      } else if (isSelected || isHovered) {
        ctx.strokeStyle = "rgba(255, 255, 255, 0.88)";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, coreR + 3.2, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  };

  /* ---- 第 4 章：SVG 1–10 轮 B 票走势曲线 ---- */
  function renderComparisonChart(svgEl, comparison) {
    var W = 760;
    var H = 260;
    var padL = 48;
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
      '<stop offset="0%" stop-color="#38BDF8" stop-opacity="0.28"/>' +
      '<stop offset="100%" stop-color="#38BDF8" stop-opacity="0.01"/></linearGradient></defs>');

    // 水平刻度线 0 / 30 / 60 / 90 / 120
    [0, 30, 60, 90, 120].forEach(function (val) {
      var y = yAt(val).toFixed(1);
      var isHalf = val === 60;
      lines.push('<line x1="' + padL + '" y1="' + y + '" x2="' + (W - padR) + '" y2="' + y + '" stroke="' +
        (isHalf ? 'rgba(245,158,11,0.55)' : 'rgba(148,163,184,0.16)') +
        '" stroke-dasharray="' + (isHalf ? '5 4' : 'none') + '" stroke-width="' + (isHalf ? '1.3' : '1') + '"/>');
      lines.push('<text x="' + (padL - 8) + '" y="' + (Number(y) + 4) +
        '" text-anchor="end" fill="#94A3B8" font-size="11.5" font-family="Inter, sans-serif">' + val + '</text>');
    });

    // 60 票过半线标签
    lines.push('<text x="' + (W - padR) + '" y="' + (yAt(60) - 6).toFixed(1) +
      '" text-anchor="end" fill="#FCD34D" font-size="11" font-weight="600">过半线（60 票）</text>');

    // X 轴轮次
    for (var t = 0; t <= rounds; t += 2) {
      var x = xAt(t).toFixed(1);
      lines.push('<text x="' + x + '" y="' + (H - 10) +
        '" text-anchor="middle" fill="#94A3B8" font-size="11.5" font-family="Inter, sans-serif">第 ' + t + ' 轮</text>');
    }

    // 当前设定下方柔光面积
    var areaD = pathFor(curSeries) + "L" + xAt(rounds).toFixed(1) + "," + yAt(0).toFixed(1) +
      "L" + xAt(0).toFixed(1) + "," + yAt(0).toFixed(1) + "Z";
    lines.push('<path d="' + areaD + '" fill="url(#curArea)"/>');

    // 人人平等基准（虚线浅白）
    lines.push('<path d="' + pathFor(baseSeries) +
      '" fill="none" stroke="#CBD5E1" stroke-width="2.2" stroke-dasharray="6 4"/>');

    // 当前设定（实线冰青蓝）
    lines.push('<path d="' + pathFor(curSeries) +
      '" fill="none" stroke="#38BDF8" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>');

    // 终点圆点与标注
    var endBaseY = yAt(baseSeries[rounds]);
    var endCurY = yAt(curSeries[rounds]);
    var endX = xAt(rounds);
    lines.push('<circle cx="' + endX.toFixed(1) + '" cy="' + endBaseY.toFixed(1) + '" r="4.5" fill="#E2E8F0"/>');
    lines.push('<circle cx="' + endX.toFixed(1) + '" cy="' + endCurY.toFixed(1) + '" r="5" fill="#38BDF8" stroke="#070A14" stroke-width="1.5"/>');

    svgEl.setAttribute("viewBox", "0 0 " + W + " " + H);
    svgEl.innerHTML = lines.join("");
  }

  root.TraceEssayVisuals = {
    ObservatoryCanvas: ObservatoryCanvas,
    renderComparisonChart: renderComparisonChart,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
