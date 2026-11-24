/* 卡片傳播視圖：當前卡/選中角色的首次到達鏈（SVG 可橫滑）+ 文字路徑 + 邊對照詳情。
   每條邊的點擊/Enter 對應到自己的 details；展開顯示原始 message JSON 與 hash。 */
(function () {
  "use strict";

  var NS = "http://www.w3.org/2000/svg";
  var CARD_IDS = ["C1-L1", "C2-L1", "C3-L1", "P1-L1", "P2-L1", "P3-L1", "P4-L1", "P5-L1", "P6-L1"];

  function svgEl(tag, attrs) {
    var node = document.createElementNS(NS, tag);
    for (var k in attrs) node.setAttribute(k, attrs[k]);
    return node;
  }

  TV.views.card = {
    render: function (viewEl, ctx, opts) {
      viewEl.classList.add("fade-in");
      this.ctx = ctx;
      this.data = null;
      opts = opts || {};
      /* 沉浸模式（TV.motion）传入明确 seed/role/card；普通路由沿用全局状态 */
      this.seed = opts.seed !== undefined && opts.seed !== null ? opts.seed : TV.state.seed;
      this.role = opts.role !== undefined && opts.role !== null ? opts.role : TV.state.role;
      this.card = opts.card !== undefined && opts.card !== null ? opts.card : TV.state.card;
      this._build(viewEl);
    },
  };

  var V = TV.views.card;

  V._build = function (viewEl) {
    var self = this;
    var seed = this.seed;
    var role = this.role;
    var card = this.card;
    if (seed === null || role === null || card === null) {
      TV.setHash("#/seed/" + (seed || "2"));
      return;
    }

    var back = TV.el("button", "ghost", "← 回角色");
    back.type = "button";
    back.addEventListener("click", function () {
      if (TV.motion && TV.motion.active()) { TV.motion.backToRole(); }
      else { TV.setHash("#/seed/" + seed + "/role/" + role); }
    });

    var title = TV.el("h2", null, "卡片 " + card + " · " + TV.roleShort(role) + " · 种子 " + seed);
    var meta = TV.el("div", "note-line", "加载中…");
    var picker = TV.el("div", "card-list");
    var chainArea = TV.el("div", "section");

    viewEl.appendChild(back);
    viewEl.appendChild(title);
    viewEl.appendChild(meta);
    viewEl.appendChild(picker);
    viewEl.appendChild(chainArea);

    CARD_IDS.forEach(function (sourceId) {
      var btn = TV.el("button", "card-chip" + (sourceId === card ? " sel" : ""), sourceId);
      btn.type = "button";
      btn.addEventListener("click", function () {
        if (TV.motion && TV.motion.active()) { TV.motion.openCard(sourceId); }
        else { TV.setHash("#/seed/" + seed + "/role/" + role + "/" + sourceId); }
      });
      picker.appendChild(btn);
    });

    this.elements = { meta: meta, chainArea: chainArea };
    this._load();
  };

  V._load = function () {
    var self = this;
    var ctx = this.ctx;
    ctx.api("/api/card?seed=" + encodeURIComponent(this.seed) +
      "&role=" + encodeURIComponent(this.role) +
      "&source_id=" + encodeURIComponent(this.card), "card",
      { seed: this.seed, role: this.role, source_id: this.card },
      function (data) {
        self.data = data;
        self._render();
      }, function (err) {
        TV.showErrorLine(self.elements.chainArea, err.message);
      });
  };

  V._render = function () {
    var data = this.data;
    this._pendingDetails = [];
    var meta = this.elements.meta;
    TV.clear(meta);
    var cm = data.card_meta;
    meta.textContent = "卡片 " + cm.source_id + "（" + cm.clue_id + "，向量 A" +
      cm.vector.A + "/B" + cm.vector.B + "/C" + cm.vector.C + "）。初始持有人 " +
      (cm.shared ? "全部 120 个角色（t0 共同初始化）" : cm.initial_holder_count + " 人") +
      "。首次到达链是一条观察见证，根是合成初始化持有人，不是唯一必要因果链。";

    var area = this.elements.chainArea;
    TV.clear(area);
    area.appendChild(TV.el("div", "note-line",
      "只画当前卡与选中角色的首次到达链（两条件分开）；点箭头/边看同轮同 sender 另一条件对照。"));

    var self = this;
    ["beta0", "beta1"].forEach(function (betaKey) {
      var cond = data.conditions[betaKey];
      var block = TV.el("div", "section");
      block.appendChild(TV.el("h3", null, TV.label(betaKey)));
      if (!cond.contacted) {
        var backendNote = cond.never_contacted_note || "";
        /* 展示层本地化：后端只读 API 的这一条已知说明映射为简中；未知串照原文显示 */
        var noteZh = { "10 輪內未接觸該卡，未補造路徑": "10 轮内未接触该卡，未补造路径" }[backendNote];
        block.appendChild(TV.el("div", "error-line",
          noteZh || backendNote || "10 轮内未接触该卡，未补造路径。"));
      } else {
        block.appendChild(self._chainSvg(cond.path, betaKey));
        block.appendChild(self._textPath(cond.path));
        cond.path.forEach(function (node) {
          if (node.kind !== "first_delivery") return;
          block.appendChild(self._edgeDetail(node, data.seed));
        });
      }
      area.appendChild(block);
    });
  };

  V._textPath = function (path) {
    var row = TV.el("div", "chain-row");
    path.forEach(function (node, i) {
      if (i > 0) row.appendChild(TV.el("span", "chain-arrow", "→"));
      var text = node.kind === "initialization"
        ? TV.roleShort(node.role) + "@t0（初始化持有人）"
        : TV.roleShort(node.role) + "@t" + node.t + "（" + TV.roleShort(node.sender) + " 投递）";
      row.appendChild(TV.el("span",
        "chain-node-el" + (node.kind === "initialization" ? " root" : ""), text));
    });
    var wrap = TV.el("div", "section");
    wrap.appendChild(TV.el("p", "muted", "文字路径备援（可访问）："));
    wrap.appendChild(row);
    return wrap;
  };

  V._chainSvg = function (path, betaKey) {
    var width = Math.max(320, path.length * 150 + 40);
    var svg = svgEl("svg", {
      viewBox: "0 0 " + width + " 120",
      width: width,
      role: "img",
      "aria-label": "首次到达链：" + path.map(function (n) {
        return TV.roleShort(n.role) + "@t" + n.t;
      }).join(" → "),
    });
    var positions = [];
    var x0 = 40;
    var gap = Math.min(150, (width - 80) / Math.max(path.length - 1, 1));
    path.forEach(function (node, i) {
      positions.push({ x: x0 + i * gap, y: 60 });
    });
    /* 邊（含箭頭）：投遞記錄在 child（to）節點——init 根沒有 sender，
       不為根建立投遞 details；每條邊綁定自己 child 的 details。 */
    var self = this;
    path.forEach(function (from, i) {
      if (i >= path.length - 1) return;
      var to = path[i + 1];
      var a = positions[i];
      var b = positions[i + 1];
      var g = svgEl("g", {
        class: "chain-edge",
        tabindex: "0",
        role: "button",
        "aria-label": TV.roleShort(from.role) + "@t" + from.t + " 投递给 " +
          TV.roleShort(to.role) + "@t" + to.t + "（点击看对照）",
      });
      g.appendChild(svgEl("line", {
        x1: a.x + 16, y1: a.y, x2: b.x - 16, y2: b.y,
        stroke: "var(--accent)", "stroke-width": 2,
      }));
      g.appendChild(svgEl("polygon", {
        points: (b.x - 22) + "," + (b.y - 5) + " " + (b.x - 22) + "," + (b.y + 5) +
          " " + (b.x - 12) + "," + b.y,
        fill: "var(--accent)",
      }));
      var detailsEl = self._detailsForNode(to);
      g.dataset.detailRole = to.role;
      g.dataset.detailT = String(to.t);
      (function (edgeG) {
        function open() {
          detailsEl.open = true;
          detailsEl.scrollIntoView({ block: "nearest" });
        }
        edgeG.addEventListener("click", open);
        edgeG.addEventListener("keydown", function (ev) {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            open();
          }
        });
      })(g);
      svg.appendChild(g);
    });
    /* 節點 */
    path.forEach(function (node, i) {
      var pos = positions[i];
      var g = svgEl("g", { tabindex: "0", role: "button",
        "aria-label": TV.roleShort(node.role) + "@t" + node.t });
      g.appendChild(svgEl("circle", {
        cx: pos.x, cy: pos.y, r: 12,
        fill: "var(--accent)",
        "fill-opacity": node.kind === "initialization" ? 0.28 : 0.85,
        stroke: "var(--accent)", "stroke-width": 1.5,
      }));
      var roleText = svgEl("text", {
        x: pos.x, y: pos.y + 3, "text-anchor": "middle",
        fill: "var(--ink)", "font-size": 9,
      });
      roleText.textContent = TV.roleShort(node.role);
      g.appendChild(roleText);
      var tText = svgEl("text", {
        x: pos.x, y: pos.y + 30, "text-anchor": "middle",
        fill: "var(--muted)", "font-size": 9,
      });
      tText.textContent = "t" + node.t;
      g.appendChild(tText);
      svg.appendChild(g);
    });
    /* 窄螢幕長路徑可橫滑 */
    var scroll = TV.el("div", "table-scroll");
    scroll.appendChild(svg);
    var wrap = TV.el("div", "section");
    wrap.appendChild(scroll);
    return wrap;
  };

  /* 先建立所有 details（用於邊事件對應與順序呈現） */
  V._detailsForNode = function (node) {
    var details = TV.el("details", "edge-detail");
    details.appendChild(TV.el("summary", null,
      TV.roleShort(node.sender) + "@t" + node.t + " 投递 " + node.source_id + " 给 " +
      TV.roleShort(node.role) + "（展开看对照与原始消息）"));
    var body = TV.el("div", "coll-body");
    details.appendChild(body);
    details.dataset.sender = node.sender;
    details.dataset.t = String(node.t);
    this._pendingDetails = this._pendingDetails || [];
    this._pendingDetails.push({ node: node, details: details });
    return details;
  };

  V._edgeDetail = function (node) {
    var pending = (this._pendingDetails || []).find(function (p) {
      return p.node === node;
    });
    if (!pending) return TV.el("div", "edge-detail", "（无对照数据）");
    var details = pending.details;
    var body = details.querySelector(".coll-body");
    var c = node.counterpart || {};
    var dl = document.createElement("dl");
    var rows = [
      ["本条件", "sender " + node.sender + " → " + node.role + "，卡 " + node.source_id],
      ["另一条件（" + TV.label("beta" + (c.other_beta !== undefined ? c.other_beta : "?")) + "）同 slot",
       "sender " + node.sender + " → " + (c.receiver || "—") + "，卡 " + (c.source_id || "—")],
      ["另一条件是否当轮重复", (c.new === undefined ? "—" : (c.new ? "否（当轮新卡）" : "是（当轮重复）"))],
      ["另一条件 sender k / receiver k",
       (c.sender_k === undefined ? "—" : c.sender_k + " / " + c.receiver_k)],
      ["另一条件选中概率", c.p_selected === undefined ? "—" : String(c.p_selected)],
      ["本条件 sender 轮初持卡池", (node.sender_pool || []).join(" · ")],
      ["另一条件 sender 轮初持卡池", (c.sender_pool || []).join(" · ")],
    ];
    rows.forEach(function (pair) {
      dl.appendChild(TV.el("dt", null, pair[0]));
      dl.appendChild(TV.el("dd", null, pair[1]));
    });
    body.appendChild(dl);

    var srcBlock = TV.el("div", "section");
    srcBlock.appendChild(TV.el("p", "muted", "来源与原始消息（只读既有 trace）："));
    var srcDl = document.createElement("dl");
    var srcRows = [
      ["本条件 trace", String(node.trace_location || "—")],
      ["本条件位置", String(node.trace_pointer || "—")],
      ["本条件 gzip", String(node.gzip_sha256 || "—")],
      ["本条件 raw", String(node.raw_json_sha256 || "—")],
      ["另一条件 trace", String(c.trace_location || "—")],
      ["另一条件位置", String(c.trace_pointer || "—")],
      ["另一条件 gzip", String(c.gzip_sha256 || "—")],
      ["另一条件 raw", String(c.raw_json_sha256 || "—")],
    ];
    srcRows.forEach(function (pair) {
      srcDl.appendChild(TV.el("dt", null, pair[0]));
      srcDl.appendChild(TV.el("dd", "loc", pair[1]));
    });
    srcBlock.appendChild(srcDl);

    /* 原始 message JSON（textContent 安全呈現） */
    var msgWrap = TV.el("div", "section");
    msgWrap.appendChild(TV.el("p", "muted", "本条件原始消息 JSON："));
    var pre1 = TV.el("pre", "mono", JSON.stringify(node.message || null, null, 2));
    pre1.style.cssText = "max-height:200px;overflow:auto;border:1px solid var(--line);border-radius:6px;padding:8px;";
    msgWrap.appendChild(pre1);
    msgWrap.appendChild(TV.el("p", "muted", "另一条件同 slot 原始消息 JSON："));
    var pre2 = TV.el("pre", "mono", JSON.stringify(c.message || null, null, 2));
    pre2.style.cssText = pre1.style.cssText;
    msgWrap.appendChild(pre2);

    body.appendChild(srcBlock);
    body.appendChild(msgWrap);
    return details;
  };
})();
