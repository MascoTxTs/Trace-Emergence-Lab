/* 角色詳情視圖：兩條件對齊比較、逐輪表、已知/已採納卡、決策門檻、卡片入口。 */
(function () {
  "use strict";

  var CARD_IDS = ["C1-L1", "C2-L1", "C3-L1", "P1-L1", "P2-L1", "P3-L1", "P4-L1", "P5-L1", "P6-L1"];

  TV.views.role = {
    render: function (viewEl) {
      viewEl.classList.add("fade-in");
      this.data = null;
      this.snap = null;
      this.t = 10;
      this._build(viewEl);
    },
  };

  var V = TV.views.role;

  V._build = function (viewEl) {
    var self = this;
    var seed = TV.state.seed;
    var role = TV.state.role;
    if (seed === null || role === null) {
      TV.setHash("#/");
      return;
    }

    var back = TV.el("button", "ghost", "← 回種子探索");
    back.type = "button";
    back.addEventListener("click", function () {
      TV.setHash("#/seed/" + seed);
    });

    var title = TV.el("h2", null, "角色 " + TV.roleShort(role) + " · 種子 " + seed);
    var badge = TV.el("div", "note-line", "載入中…");
    var tRow = TV.el("div", "playbar");
    var tBadge = TV.el("span", "round-badge", "t10");
    var tSlider = document.createElement("input");
    tSlider.type = "range";
    tSlider.min = "0"; tSlider.max = "10"; tSlider.step = "1"; tSlider.value = "10";
    tSlider.setAttribute("aria-label", "時點滑桿 t0..t10");
    tSlider.addEventListener("input", function () {
      self.t = parseInt(tSlider.value, 10);
      tBadge.textContent = "t" + self.t;
      self._loadSnapshot();
    });
    tRow.appendChild(TV.el("span", "muted", "檢視時點："));
    tRow.appendChild(tSlider);
    tRow.appendChild(tBadge);

    var condGrid = TV.el("div", "cond-grid");
    var condBeta0 = TV.el("div", "cond-col");
    var condBeta1 = TV.el("div", "cond-col");
    condGrid.appendChild(condBeta0);
    condGrid.appendChild(condBeta1);

    var snapArea = TV.el("div", "section");
    var snapNote = TV.el("div", "note-line",
      "已知 K／已採納 B 為 t 時點同步快照；q=1 收到新卡皆採納是合成模型假設。");
    snapArea.appendChild(snapNote);

    var ruleNote = TV.el("div", "warn-line",
      "目前為規則角色：依已採納資訊計分，沒有生成內心獨白。決策為固定規則計算，不是 LLM 推理。");
    var thresholdNote = TV.el("div", "note-line",
      "共同卡合計 A10／B3／C4；每張新 P 卡 +B2（B = 3 + 2" +
      (TV.textMode() === "data" ? "m" : "×不同分散資訊數") +
      "）；個人 " + TV.label("m") + " ≥ 4 才投 B；群體需 ≥ 61 B 票。");

    var timeline = TV.el("details", "collapsible");
    timeline.appendChild(TV.el("summary", null, "11 個時點（t0 初始 + 10 輪）逐輪表"));
    var timelineBody = TV.el("div", "coll-body");
    timeline.appendChild(timelineBody);

    var cardHead = TV.el("h3", null, "卡片首次到達（可選任何卡；共同卡顯示 t0 初始化）");
    var cardPicker = TV.el("div", "card-list");
    var cardView = TV.el("div", "section");

    viewEl.appendChild(back);
    viewEl.appendChild(title);
    viewEl.appendChild(badge);
    viewEl.appendChild(tRow);
    viewEl.appendChild(condGrid);
    viewEl.appendChild(snapArea);
    viewEl.appendChild(ruleNote);
    viewEl.appendChild(thresholdNote);
    viewEl.appendChild(timeline);
    viewEl.appendChild(cardHead);
    viewEl.appendChild(cardPicker);
    viewEl.appendChild(cardView);

    CARD_IDS.forEach(function (sourceId) {
      var btn = TV.el("button", "card-chip", sourceId);
      btn.type = "button";
      btn.addEventListener("click", function () {
        TV.setHash("#/seed/" + seed + "/role/" + role + "/" + sourceId);
      });
      cardPicker.appendChild(btn);
    });

    this.elements = {
      badge: badge, condBeta0: condBeta0, condBeta1: condBeta1,
      snapArea: snapArea, timelineBody: timelineBody,
    };
    this._loadData();
  };

  V._loadData = function () {
    var self = this;
    var seed = TV.state.seed;
    var role = TV.state.role;
    TV.api("/api/role?seed=" + encodeURIComponent(seed) + "&role=" + encodeURIComponent(role))
      .then(function (data) {
        self.data = data;
        self._renderComparison();
        self._renderTimeline();
        self._loadSnapshot();
      }).catch(function (err) {
        if (err.message === "stale") return;
        TV.showErrorLine(self.elements.badge.parentNode, err.message);
      });
  };

  V._condCol = function (betaKey, rc, snap) {
    var b = betaKey === "beta0" ? 0 : 1;
    var col = TV.el("div", "cond-col");
    col.appendChild(TV.el("h4", null, TV.label(betaKey)));
    var dl = document.createElement("dl");
    var m = parseInt(rc["m_" + betaKey], 10);
    var scoreB = 3 + 2 * m;
    var rows = [
      ["收件（10 輪累計）", String(rc["received_" + betaKey])],
      [TV.label("m"), String(m)],
      ["A 分數", "10"],
      ["B 分數", String(scoreB)],
      ["C 分數", "4"],
      ["末輪票", rc["vote_" + betaKey]],
    ];
    if (snap) {
      rows.push(
        ["t" + self.t + " 已知卡數", String(snap["k"])],
        ["t" + self.t + " 已採納卡數", String(snap["b"])]
      );
    }
    rows.forEach(function (pair) {
      dl.appendChild(TV.el("dt", null, pair[0]));
      dl.appendChild(TV.el("dd", null, pair[1]));
    });
    col.appendChild(dl);
    return col;
  };

  V._renderComparison = function () {
    var rc = this.data.comparison;
    TV.clear(this.elements.condBeta0);
    TV.clear(this.elements.condBeta1);
    this.elements.condBeta0.appendChild(this._condCol("beta0", rc, null));
    this.elements.condBeta1.appendChild(this._condCol("beta1", rc, null));
    var badge = this.elements.badge;
    TV.clear(badge);
    badge.textContent = "群組：" + (
      { lost: "流失（β0 B → β1 A）", gained: "補入（β0 A → β1 B）",
        stable_B: "兩組 B", stable_A: "兩組 A" }[rc.group] || rc.group
    ) + "。收件 " + rc.received_beta0 + " / " + rc.received_beta1 +
      "；" + TV.label("m") + " " + rc.m_beta0 + " / " + rc.m_beta1 +
      "；票 " + rc.vote_beta0 + " → " + rc.vote_beta1 + "。";
    this._renderComparisonCond();
  };

  V._renderComparisonCond = function () {
    var self = this;
    if (!this.snap) return;
    TV.clear(this.elements.condBeta0);
    TV.clear(this.elements.condBeta1);
    this.elements.condBeta0.appendChild(this._condCol("beta0", this.data.comparison, this.snap.conditions.beta0));
    this.elements.condBeta1.appendChild(this._condCol("beta1", this.data.comparison, this.snap.conditions.beta1));
  };

  V._renderTimeline = function () {
    var body = this.elements.timelineBody;
    TV.clear(body);
    var scroll = TV.el("div", "table-scroll");
    var table = document.createElement("table");
    table.className = "grid";
    var thead = document.createElement("thead");
    var tr = document.createElement("tr");
    ["t", TV.label("m") + " β0", "票 β0", TV.label("m") + " β1", "票 β1",
     "收件 β0", "收件 β1", "新P β0", "新P β1"].forEach(function (h) {
      var th = TV.el("th", null, h);
      th.scope = "col";
      tr.appendChild(th);
    });
    thead.appendChild(tr);
    table.appendChild(thead);
    var tbody = document.createElement("tbody");
    this.data.timeline.forEach(function (row) {
      var r = document.createElement("tr");
      [row.t, row.m_beta0, row.vote_beta0, row.m_beta1, row.vote_beta1,
       row.received_beta0, row.received_beta1, row.new_P_beta0, row.new_P_beta1
      ].forEach(function (v) { r.appendChild(TV.el("td", null, String(v))); });
      tbody.appendChild(r);
    });
    table.appendChild(tbody);
    scroll.appendChild(table);
    body.appendChild(scroll);
  };

  V._loadSnapshot = function () {
    var self = this;
    var seed = TV.state.seed;
    var role = TV.state.role;
    TV.api("/api/snapshot?seed=" + encodeURIComponent(seed) + "&role=" +
      encodeURIComponent(role) + "&t=" + this.t)
      .then(function (data) {
        self.snap = data;
        self._renderKnown();
      }).catch(function (err) {
        if (err.message === "stale") return;
        TV.showErrorLine(self.elements.snapArea, err.message);
      });
  };

  V._renderKnown = function () {
    var snap = this.snap;
    TV.clear(this.elements.snapArea);
    var note = TV.el("div", "note-line",
      "已知 K／已採納 B 為 t" + this.t + " 時點同步快照；q=1 收到新卡皆採納是合成模型假設。");
    this.elements.snapArea.appendChild(note);

    ["beta0", "beta1"].forEach(function (betaKey) {
      var cond = snap.conditions[betaKey];
      var block = TV.el("div", "section");
      block.appendChild(TV.el("h3", null, TV.label(betaKey) + "（t" + snap.t + "）"));
      block.appendChild(TV.el("p", "muted",
        "已知 " + cond.K.join(" · ") + "；已採納 " + cond.B.join(" · ") + "。"));
      var dl = document.createElement("dl");
      dl.style.cssText = "display:grid;grid-template-columns:auto 1fr;gap:2px 12px;font-size:13px;";
      [
        ["k（已接觸不同資訊）", cond.k],
        ["b（已採納）", cond.b],
        [TV.label("m"), cond.m],
        ["當輪收件", cond.received],
        ["當輪新不同", cond.new_distinct],
        ["票", cond.vote],
      ].forEach(function (pair) {
        dl.appendChild(TV.el("dt", "muted", pair[0]));
        dl.appendChild(TV.el("dd", null, String(pair[1])));
      });
      block.appendChild(dl);
      this.elements.snapArea.appendChild(block);
    }, this);
  };
})();
