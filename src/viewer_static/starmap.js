/* 星圖元件：SVG 節點+邊。位置僅排版（同 seed 佈局不變）；邊是所選輪實際訊息。
   支援 hover 邊高亮、縮放、浮窗（跟隨實際螢幕座標）、篩選淡化。 */
(function () {
  "use strict";

  var NS = "http://www.w3.org/2000/svg";

  function svgEl(tag, attrs) {
    var node = document.createElementNS(NS, tag);
    for (var k in attrs) node.setAttribute(k, attrs[k]);
    return node;
  }

  /* 自然散布：phyllotaxis（黃金角 + 平方根半徑）。
     位置只為排版：確定性、穩定、低重疊；不反映任何訊息或關係。
     用與 120 互質的步長把連續編號打散到螺旋上，避免編號相鄰的角色擠在一起。 */
  function layoutPositions(count) {
    var positions = [];
    var GOLDEN = Math.PI * (3 - Math.sqrt(5));
    var STEP = 73; /* 與 120 互質 */
    for (var i = 0; i < count; i++) {
      var k = (i * STEP) % count;
      var r = 6 + Math.sqrt(k + 0.5) * 15;
      var ang = k * GOLDEN;
      positions.push({
        x: 180 + r * Math.cos(ang),
        y: 180 + r * Math.sin(ang),
      });
    }
    return positions;
  }

  function StarMap(container, opts) {
    opts = opts || {};
    this.container = container;
    this.zoom = 1;
    this.selectedRole = null;
    this.hoverRole = null;
    this.filterRoles = null;
    this.onSelect = opts.onSelect || null;
    this.positions = layoutPositions(120);
    this._buildDom();
  }

  StarMap.prototype._buildDom = function () {
    this.container.classList.add("starmap-wrap");
    var canvas = TV.el("div", "starmap-canvas");
    this.canvas = canvas;
    this.svg = svgEl("svg", {
      viewBox: "0 0 360 360",
      preserveAspectRatio: "xMidYMid meet",
      role: "img",
      "aria-label": "120 人星图；节点位置仅排版，连线是所选轮实际消息",
    });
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

  StarMap.prototype.render = function (network, opts) {
    opts = opts || {};
    var self = this;
    this.network = network;
    this.filterRoles = opts.filterRoles || null;
    this.matchCount = (opts.matchCount !== undefined) ? opts.matchCount : null;
    while (this.layer.firstChild) this.layer.removeChild(this.layer.firstChild);
    this._edges = {};
    this._nodes = {};

    var nodeIndex = {};
    network.nodes.forEach(function (n, i) { nodeIndex[n.role] = i; });

    var dim = function (role) {
      return self.filterRoles && !self.filterRoles.has(role);
    };

    /* 邊在節點下方；兩端皆被淡化時整條淡化 */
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

    /* 節點 */
    network.nodes.forEach(function (node, i) {
      var pos = self.positions[i];
      var isB = node.vote === "B";
      var color = isB ? "var(--star-node-b)" : "var(--star-node-a)";
      var r = 3.2 + Math.min(node.m, 8) * 0.35;
      var g = svgEl("g", {
        class: "star-node",
        tabindex: "0",
        role: "button",
        "aria-label": node.role + "，" + TV.label("m") + " " + node.m +
          "，收件 " + node.received + "，票 " + node.vote,
        transform: "translate(" + pos.x + " " + pos.y + ")",
      });
      if (dim(node.role)) g.classList.add("dimmed");
      g.dataset.role = node.role;
      g.appendChild(svgEl("circle", { r: r, fill: color, "fill-opacity": 0.92 }));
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
        if (self.onSelect) self.onSelect(node.role);
      });
      g.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          if (self.onSelect) self.onSelect(node.role);
        }
      });
      self._nodes[node.role] = g;
      self.layer.appendChild(g);
    });

    this._applyTransform();
    this._applyHighlight();
    var matched = this.filterRoles ? countTrue(this._nodes, dim) : network.nodes.length;
    /* 群組 0 匹配：整圖清楚淡化並標記，不顯示為全量 */
    var empty = this.filterRoles && matched === 0;
    this.emptyBadge.classList.toggle("hidden", !empty);
    this.legend.textContent =
      "节点位置仅排版；连线是该轮实际消息，不代表社交关系。蓝点＝该轮投 B，灰点＝投 A；" +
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

  /* 浮窗跟隨縮放後的實際螢幕座標 */
  StarMap.prototype._showTip = function (node, nodeEl) {
    this._tipContent(node);
    var tip = this.tip;
    tip.classList.remove("hidden");
    var canvasRect = this.canvas.getBoundingClientRect();
    var ctm = nodeEl.getScreenCTM();
    if (!ctm) return;
    var pt = this.svg.createSVGPoint();
    pt.x = 180;
    pt.y = 180;
    /* 用節點自身的變換原點：節點已 translate 到自身位置，取 g 原點（0,0）變換 */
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
  };
})();
