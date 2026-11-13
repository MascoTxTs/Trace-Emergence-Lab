/* 卡片傳播視圖：當前卡/選中角色的首次到達鏈（SVG）+ 文字路徑 + 邊對照詳情。 */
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
    render: function (viewEl) {
      viewEl.classList.add("fade-in");
      this.data = null;
      this._build(viewEl);
    },
  };

  var V = TV.views.card;

  V._build = function (viewEl) {
    var self = this;
    var seed = TV.state.seed;
    var role = TV.state.role;
    var card = TV.state.card;
    if (seed === null || role === null || card === null) {
      TV.setHash("#/seed/" + (seed || "2"));
      return;
    }

    var back = TV.el("button", "ghost", "← 回角色");
    back.type = "button";
    back.addEventListener("click", function () {
      TV.setHash("#/seed/" + seed + "/role/" + role);
    });

    var title = TV.el("h2", null, "卡片 " + card + " · " + TV.roleShort(role) + " · 種子 " + seed);
    var meta = TV.el("div", "note-line", "載入中…");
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
        TV.setHash("#/seed/" + seed + "/role/" + role + "/" + sourceId);
      });
      picker.appendChild(btn);
    });

    this.elements = { meta: meta, chainArea: chainArea };
    this._load();
  };

  V._load = function () {
    var self = this;
    var seed = TV.state.seed;
    var role = TV.state.role;
    var card = TV.state.card;
    TV.api("/api/card?seed=" + encodeURIComponent(seed) + "&role=" +
      encodeURIComponent(role) + "&source_id=" + encodeURIComponent(card))
      .then(function (data) {
        self.data = data;
        self._render();
      }).catch(function (err) {
        if (err.message === "stale") return;
        TV.showErrorLine(self.elements.chainArea, err.message);
      });
  };

  V._render = function () {
    var data = this.data;
    var meta = this.elements.meta;
    TV.clear(meta);
    var cm = data.card_meta;
    meta.textContent = "卡片 " + cm.source_id + "（" + cm.clue_id + "，向量 A" +
      cm.vector.A + "/B" + cm.vector.B + "/C" + cm.vector.C + "）。初始持有人 " +
      (cm.shared ? "全部 120 個角色（t0 共同初始化）" : cm.initial_holders.length + " 人") +
      "。首次到達鏈是一條觀察見證，根是合成初始化持有人，不是唯一必要因果鏈。";

    var area = this.elements.chainArea;
    TV.clear(area);
    var note = TV.el("div", "note-line",
      "只畫當前卡與選中角色的首次到達鏈（兩條件分開）；點箭頭/邊看同輪同 sender 另一條件對照。");
    area.appendChild(note);

    var self = this;
    ["beta0", "beta1"].forEach(function (betaKey) {
      var cond = data.conditions[betaKey];
      var block = TV.el("div", "section");
      block.appendChild(TV.el("h3", null, TV.label(betaKey)));
      if (!cond.contacted) {
        var empty = TV.el("div", "error-line",
          cond.never_contacted_note || "10 輪內未接觸該卡，未補造路徑。");
        block.appendChild(empty);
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
        : TV.roleShort(node.role) + "@t" + node.t + "（" + TV.roleShort(node.sender) + " 投遞）";
      var chip = TV.el("span", "chain-node-el" + (node.kind === "initialization" ? " root" : ""), text);
      row.appendChild(chip);
    });
    var wrap = TV.el("div", "section");
    wrap.appendChild(TV.el("p", "muted", "文字路徑備援（可存取）："));
    wrap.appendChild(row);
    return wrap;
  };

  V._chainSvg = function (path, betaKey) {
    var width = Math.max(320, path.length * 150 + 40);
    var svg = svgEl("svg", {
      viewBox: "0 0 " + width + " 120",
      width: Math.min(width, 900),
      role: "img",
      "aria-label": "首次到達鏈：" + path.map(function (n) {
        return TV.roleShort(n.role) + "@t" + n.t;
      }).join(" → "),
    });
    svg.setAttribute("style", "max-width:100%;height:auto;");
    var positions = [];
    var x0 = 40;
    var gap = Math.min(150, (width - 80) / Math.max(path.length - 1, 1));
    path.forEach(function (node, i) {
      positions.push({ x: x0 + i * gap, y: 60 });
    });
    /* 邊（含箭頭），置於節點下層 */
    for (var i = 0; i < path.length - 1; i++) {
      var from = path[i];
      var to = path[i + 1];
      var a = positions[i];
      var b = positions[i + 1];
      var g = svgEl("g", {
        class: "chain-edge",
        tabindex: "0",
        role: "button",
        "aria-label": TV.roleShort(from.role) + "@t" + from.t + " 投遞給 " +
          TV.roleShort(to.role) + "@t" + to.t + "（點擊看對照）",
      });
      g.dataset.edgeIndex = String(i);
      g.appendChild(svgEl("line", {
        x1: a.x + 16, y1: a.y, x2: b.x - 16, y2: b.y,
        stroke: "var(--accent)", "stroke-width": 2,
      }));
      g.appendChild(svgEl("polygon", {
        points: (b.x - 22) + "," + (b.y - 5) + " " + (b.x - 22) + "," + (b.y + 5) +
          " " + (b.x - 12) + "," + b.y,
        fill: "var(--accent)",
      }));
      g.addEventListener("click", function () {
        var idx = parseInt(g.dataset.edgeIndex, 10);
        V._scrollToEdge(idx);
      });
      g.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          var idx = parseInt(g.dataset.edgeIndex, 10);
          V._scrollToEdge(idx);
        }
      });
      svg.appendChild(g);
    }
    /* 節點 */
    path.forEach(function (node, i) {
      var pos = positions[i];
      var g = svgEl("g", { tabindex: "0", role: "button",
        "aria-label": TV.roleShort(node.role) + "@t" + node.t });
      g.appendChild(svgEl("circle", {
        cx: pos.x, cy: pos.y, r: 12,
        fill: node.kind === "initialization" ? "var(--accent)" : "var(--accent)",
        "fill-opacity": node.kind === "initialization" ? 0.28 : 0.85,
        stroke: "var(--accent)", "stroke-width": 1.5,
      }));
      g.appendChild(svgEl("text", {
        x: pos.x, y: pos.y + 3, "text-anchor": "middle",
        fill: "var(--ink)", "font-size": 9,
      }));
      g.querySelector("text").textContent = TV.roleShort(node.role);
      g.appendChild(svgEl("text", {
        x: pos.x, y: pos.y + 30, "text-anchor": "middle",
        fill: "var(--muted)", "font-size": 9,
      }));
      g.querySelectorAll("text")[1].textContent = "t" + node.t;
      svg.appendChild(g);
    });
    var wrap = TV.el("div", "section");
    wrap.appendChild(svg);
    return wrap;
  };

  V._scrollToEdge = function (index) {
    var details = this.elements.chainArea.querySelectorAll(".edge-detail");
    var target = details[index];
    if (target) {
      target.open = true;
      target.scrollIntoView({ block: "nearest" });
    }
  };

  V._edgeDetail = function (node, seed) {
    var details = TV.el("details", "edge-detail");
    var summary = TV.el("summary", null,
      TV.roleShort(node.sender) + "@t" + node.t + " 投遞 " + node.source_id + " 給 " +
      TV.roleShort(node.role) + "（展開看另一條件同 slot 對照）");
    details.appendChild(summary);
    var body = TV.el("div", "coll-body");
    var c = node.counterpart || {};
    var dl = document.createElement("dl");
    var rows = [
      ["本條件", "sender " + node.sender + " → " + node.role + "，卡 " + node.source_id],
      ["另一條件（" + TV.label("beta" + (c.other_beta !== undefined ? c.other_beta : "?")) + "）同 slot",
       "sender " + node.sender + " → " + (c.receiver || "—") + "，卡 " + (c.source_id || "—")],
      ["另一條件是否當輪重複", (c.new === undefined ? "—" : (c.new ? "否（當輪新卡）" : "是（當輪重複）"))],
      ["另一條件 sender k / receiver k",
       (c.sender_k === undefined ? "—" : c.sender_k + " / " + c.receiver_k)],
      ["另一條件選中機率", c.p_selected === undefined ? "—" : String(c.p_selected)],
      ["本訊息輪初持卡池", (node.sender_pool || []).join(" · ")],
      ["另一條件輪初持卡池", (c.sender_pool || []).join(" · ")],
    ];
    rows.forEach(function (pair) {
      dl.appendChild(TV.el("dt", null, pair[0]));
      dl.appendChild(TV.el("dd", null, pair[1]));
    });
    body.appendChild(dl);
    if (node.trace_location) {
      body.appendChild(TV.el("div", "loc",
        "本條件來源：" + node.trace_location + "  " + node.trace_pointer +
        "\n" + "gzip " + node.gzip_sha256));
    }
    if (c.trace_location) {
      body.appendChild(TV.el("div", "loc",
        "另一條件來源：" + c.trace_location + "  " + c.trace_pointer +
        "\n" + "gzip " + c.gzip_sha256));
    }
    details.appendChild(body);
    return details;
  };
})();
