/* 角色詳情視圖：以所選時點 t 的快照為主視圖（兩條件對齊），
   末輪跨條件比較與逐輪表收在可展開區；累計收件與當輪收件清楚區分。 */
(function () {
  "use strict";

  var CARD_IDS = ["C1-L1", "C2-L1", "C3-L1", "P1-L1", "P2-L1", "P3-L1", "P4-L1", "P5-L1", "P6-L1"];

  TV.views.role = {
    render: function (viewEl, ctx, opts) {
      viewEl.classList.add("fade-in");
      this.ctx = ctx;
      this.roleData = null;
      this.snap = null;
      opts = opts || {};
      /* 沉浸模式（TV.motion）传入明确 seed/role/t；普通路由沿用全局状态。
         初始时点与进入时所选轮一致，不固定 t10。 */
      this.seed = opts.seed !== undefined && opts.seed !== null ? opts.seed : TV.state.seed;
      this.role = opts.role !== undefined && opts.role !== null ? opts.role : TV.state.role;
      this.t = opts.t !== undefined && opts.t !== null ? opts.t : 10;
      this.imm = !!opts.imm; /* 沉浸场景：去重标题/返回按钮/群组行；来源说明与详细表下收 */
      this.metricsEl = opts.metricsEl || null; /* 阶段3：摘要指标条容器（.imm-metrics，4 块等宽 m/票/当轮收件/k，β0→β1） */
      this._build(viewEl);
    },
  };

  var V = TV.views.role;

  V._build = function (viewEl) {
    var self = this;
    var seed = this.seed;
    var role = this.role;
    var imm = this.imm;
    if (seed === null || role === null) { TV.setHash("#/"); return; }

    var back = TV.el("button", "ghost", "← 回种子探索");
    back.type = "button";
    back.addEventListener("click", function () {
      if (TV.motion && TV.motion.active()) { TV.motion.exit(false); }
      else { TV.setHash("#/seed/" + seed); }
    });

    var title = TV.el("h2", null, TV.roleTitle(role) + " · 种子 " + seed);
    var badge = TV.el("div", "note-line", "加载中…");

    var tRow = TV.el("div", "playbar");
    tRow.appendChild(TV.el("span", "muted", "查看时点："));
    var tSlider = document.createElement("input");
    tSlider.type = "range";
    tSlider.min = "0"; tSlider.max = "10"; tSlider.step = "1";
    tSlider.value = String(this.t); /* 初始时点＝进入时所选轮（沉浸）或 t10（普通路由） */
    tSlider.setAttribute("aria-label", "时点滑杆 t0..t10");
    var tBadge = TV.el("span", "round-badge", "t" + this.t);
    tSlider.addEventListener("input", function () {
      self.t = parseInt(tSlider.value, 10);
      tBadge.textContent = "t" + self.t;
      self._loadSnapshot();
    });
    tRow.appendChild(tSlider);
    tRow.appendChild(tBadge);

    /* 主視圖：所選時點兩條件快照 */
    var condGrid = TV.el("div", "cond-grid");
    var condBeta0 = TV.el("div", "cond-col");
    var condBeta1 = TV.el("div", "cond-col");
    condGrid.appendChild(condBeta0);
    condGrid.appendChild(condBeta1);
    var snapNote = TV.el("div", "note-line",
      "当轮收件＝该轮新收到则数；累计收件＝截至 t 的总收件。q=1 收到新卡皆采纳是合成模型假设。");
    var knownArea = TV.el("div", "section");

    var ruleNote = TV.el("div", "warn-line");
    var thresholdNote = TV.el("div", "note-line",
      "共同卡合计 A10／B3／C4；每张新 P 卡 +B2（B = 3 + 2" +
      (TV.textMode() === "data" ? "m" : "×不同分散信息数") +
      "）；个人 " + TV.label("m") + " ≥ 4 才投 B；群体需 ≥ 61 B 票。");

    /* 末輪跨條件比較（可展開） */
    var finalCompare = TV.el("details", "collapsible");
    finalCompare.appendChild(TV.el("summary", null, "末轮（t10）跨条件比较"));
    var finalBody = TV.el("div", "coll-body");
    finalCompare.appendChild(finalBody);

    /* 逐輪表（可展開） */
    var timeline = TV.el("details", "collapsible");
    timeline.appendChild(TV.el("summary", null, "11 个时点（t0 初始 + 10 轮）逐轮表"));
    var timelineBody = TV.el("div", "coll-body");
    timeline.appendChild(timelineBody);

    var cardHead = TV.el("h3", null, "卡片首次到达（可选任何卡；共同卡显示 t0 初始化）");
    var cardPicker = TV.el("div", "card-list");
    var cardView = TV.el("div", "section");

    /* 沉浸模式去重：覆盖层头部已有「返回星图」按钮与角色标题（语义 heading），
       内容区不再重复 back/h2/群组行；群组与关键对照在 hero 单行呈现。
       普通路由保持原结构。 */
    if (!imm) {
      viewEl.appendChild(back);
      viewEl.appendChild(title);
      viewEl.appendChild(badge);
    }
    viewEl.appendChild(tRow);
    viewEl.appendChild(condGrid);
    if (imm) {
      /* 来源说明与详细表下收为细线展开；功能不丢 */
      var knownWrap = TV.el("details", "collapsible");
      knownWrap.appendChild(TV.el("summary", null, "已知／已采纳卡（所选时点）"));
      var knownBody = TV.el("div", "coll-body");
      knownBody.appendChild(knownArea);
      knownWrap.appendChild(knownBody);
      var notes = TV.el("details", "collapsible");
      notes.appendChild(TV.el("summary", null, "规则与说明（来源口径）"));
      var notesBody = TV.el("div", "coll-body");
      notesBody.appendChild(snapNote);
      notesBody.appendChild(thresholdNote);
      notesBody.appendChild(ruleNote);
      notes.appendChild(notesBody);
      viewEl.appendChild(knownWrap);
      viewEl.appendChild(finalCompare);
      viewEl.appendChild(timeline);
      viewEl.appendChild(cardHead);
      viewEl.appendChild(cardPicker);
      viewEl.appendChild(cardView);
      viewEl.appendChild(notes);
      this.knownWrap = knownWrap;
    } else {
      viewEl.appendChild(snapNote);
      viewEl.appendChild(knownArea);
      viewEl.appendChild(ruleNote);
      viewEl.appendChild(thresholdNote);
      viewEl.appendChild(finalCompare);
      viewEl.appendChild(timeline);
      viewEl.appendChild(cardHead);
      viewEl.appendChild(cardPicker);
      viewEl.appendChild(cardView);
    }

    CARD_IDS.forEach(function (sourceId) {
      var btn = TV.el("button", "card-chip", sourceId);
      btn.type = "button";
      btn.addEventListener("click", function () {
        if (TV.motion && TV.motion.active()) { TV.motion.openCard(sourceId); }
        else { TV.setHash("#/seed/" + seed + "/role/" + role + "/" + sourceId); }
      });
      cardPicker.appendChild(btn);
    });

    this.elements = {
      badge: badge, condBeta0: condBeta0, condBeta1: condBeta1,
      knownArea: knownArea, finalBody: finalBody, timelineBody: timelineBody,
      ruleNote: ruleNote,
    };
    this._renderCondCols(); /* 初始即顯示兩列「載入中」，資料到達再逐欄更新 */
    this._renderMetricsBar(); /* 阶段3：摘要指标条骨架（数据未到显示「—」shimmer） */
    this._loadRole();
    this._loadSnapshot();
  };

  V._loadRole = function () {
    var self = this;
    var ctx = this.ctx;
    ctx.api("/api/role?seed=" + encodeURIComponent(this.seed) +
      "&role=" + encodeURIComponent(this.role), "role",
      { seed: this.seed, role: this.role },
      function (data) {
        self.roleData = data;
        self._renderBadge();
        self._renderFinalCompare();
        self._renderTimeline();
        /* role 資料到達：重繪快照列，讓「累計收件」用真值更新（先前可能顯示載入中） */
        self._renderCondCols();
        /* 电影转场 hero 用同一份数据（不加新请求）；展示层说明来自真实 comparison */
        if (TV.motion && TV.motion.onRoleLoaded) TV.motion.onRoleLoaded(data);
      }, function (err) {
        if (TV.motion && TV.motion.active() && TV.motion.onRoleError) {
          /* 沉浸模式：错误显示在 hero（失败仍可退），不重复群组/标题行 */
          TV.motion.onRoleError(err.message);
        } else if (self.elements.badge && self.elements.badge.parentNode) {
          TV.showErrorLine(self.elements.badge.parentNode, err.message);
        }
      });
  };

  V._loadSnapshot = function () {
    var self = this;
    var ctx = this.ctx;
    ctx.api("/api/snapshot?seed=" + encodeURIComponent(this.seed) +
      "&role=" + encodeURIComponent(this.role) + "&t=" + this.t, "snapshot",
      { seed: this.seed, role: this.role, t: this.t },
      function (data) {
        self.snap = data;
        self._renderCondCols();
        self._renderMetricsBar();
        self._renderKnown();
        /* 沉浸模式：snapshot 晚到可能改变内容高度 → 通知 motion 按事件重测高度过渡 */
        if (TV.motion && TV.motion.onSnapshotLoaded) TV.motion.onSnapshotLoaded(data);
      }, function (err) {
        if (self.knownWrap) self.knownWrap.open = true; /* 沉浸收折时出错：展开可见 */
        TV.showErrorLine(self.elements.knownArea, err.message);
      });
  };

  V._cumulativeReceived = function (betaKey) {
    /* 截至 t 的累計收件（timeline 的 received 為當輪值）。
       資料未到回 null，渲染層顯示「—」，不補 0 假裝數值。 */
    if (!this.roleData) return null;
    var total = 0;
    this.roleData.timeline.forEach(function (row) {
      if (row.t <= this.t) total += row["received_" + betaKey];
    }, this);
    return total;
  };

  /* 阶段3：摘要指标条——4 块等宽 m / 票 / 当轮收件 / k（含 β0 → β1 对照）。
     数据未到显示「—」+ 骨架 shimmer；数据到达后填充真值并移除 loading。 */
  V._renderMetricsBar = function () {
    if (!this.metricsEl) return;
    var cond0 = this.snap ? this.snap.conditions.beta0 : null;
    var cond1 = this.snap ? this.snap.conditions.beta1 : null;
    var metrics = [
      { key: "m", label: "m" },
      { key: "vote", label: "票" },
      { key: "received", label: "当轮收件" },
      { key: "k", label: "k" },
    ];
    if (!cond0 && !cond1) this.metricsEl.classList.add("loading");
    else this.metricsEl.classList.remove("loading");
    TV.clear(this.metricsEl);
    metrics.forEach(function (m) {
      var v0 = cond0 ? String(cond0[m.key]) : "—";
      var v1 = cond1 ? String(cond1[m.key]) : "—";
      var bar = TV.el("div", "imm-metric");
      bar.appendChild(TV.el("span", "imm-metric-name", m.label));
      var vals = TV.el("span", "imm-metric-vals");
      var b0 = TV.el("span", "imm-metric-b0", "β0 " + v0);
      var arrow = TV.el("span", "imm-metric-arrow", "→");
      var b1 = TV.el("span", "imm-metric-b1", "β1 " + v1);
      vals.appendChild(b0);
      vals.appendChild(arrow);
      vals.appendChild(b1);
      bar.appendChild(vals);
      this.metricsEl.appendChild(bar);
    }, this);
  };

  V._condCol = function (betaKey) {
    var snap = this.snap ? this.snap.conditions[betaKey] : null;
    var cumulative = this._cumulativeReceived(betaKey);
    var col = TV.el("div", "cond-col");
    col.appendChild(TV.el("h4", null, TV.label(betaKey) + "（t" + this.t + "）"));
    var dl = document.createElement("dl");
    if (snap) {
      var m = snap.m;
      var scoreB = 3 + 2 * m;
      var rows = [
        ["当轮收件", String(snap.received)],
        ["累计收件（截至 t" + this.t + "）", cumulative === null ? "—" : String(cumulative)],
        ["已接触不同信息（k）", String(snap.k)],
        ["已采纳（b）", String(snap.b)],
        [TV.label("m"), String(m)],
        ["A 分数", "10"],
        ["B 分数", String(scoreB)],
        ["C 分数", "4"],
        ["t" + this.t + " 票", snap.vote],
      ];
      rows.forEach(function (pair) {
        dl.appendChild(TV.el("dt", null, pair[0]));
        dl.appendChild(TV.el("dd", null, pair[1]));
      });
    } else {
      dl.appendChild(TV.el("dt", null, "状态"));
      dl.appendChild(TV.el("dd", null, "加载中…"));
    }
    col.appendChild(dl);
    return col;
  };

  V._renderCondCols = function () {
    TV.clear(this.elements.condBeta0);
    TV.clear(this.elements.condBeta1);
    this.elements.condBeta0.appendChild(this._condCol("beta0"));
    this.elements.condBeta1.appendChild(this._condCol("beta1"));
  };

  V._renderKnown = function () {
    var area = this.elements.knownArea;
    TV.clear(area);
    if (!this.snap) return;
    var snap = this.snap;
    ["beta0", "beta1"].forEach(function (betaKey) {
      var cond = snap.conditions[betaKey];
      var block = TV.el("div", "section");
      block.appendChild(TV.el("h3", null, TV.label(betaKey) + " 已知／已采纳卡（t" + snap.t + "）"));
      block.appendChild(TV.el("p", "muted",
        "已知：" + cond.K.join(" · ") + "；已采纳：" + cond.B.join(" · ") + "。"));
      area.appendChild(block);
    }, this);
  };

  V._renderBadge = function () {
    if (this.imm) return; /* 沉浸模式群组在 hero 单行呈现，内容区不重复 */
    var rc = this.roleData.comparison;
    var badge = this.elements.badge;
    TV.clear(badge);
    badge.textContent = "群组：" + (
      { lost: "流失（β0 B → β1 A）", gained: "补入（β0 A → β1 B）",
        stable_B: "两组 B", stable_A: "两组 A" }[rc.group] || rc.group
    ) + "（末轮比较；上方为所选时点快照）。";
  };

  V._renderFinalCompare = function () {
    var rc = this.roleData.comparison;
    var body = this.elements.finalBody;
    TV.clear(body);
    var scroll = TV.el("div", "table-scroll");
    var table = document.createElement("table");
    table.className = "grid";
    var thead = document.createElement("thead");
    var tr = document.createElement("tr");
    ["字段", TV.label("beta0"), TV.label("beta1")].forEach(function (h) {
      var th = TV.el("th", null, h);
      th.scope = "col";
      tr.appendChild(th);
    });
    thead.appendChild(tr);
    table.appendChild(thead);
    var tbody = document.createElement("tbody");
    var rows = [
      ["收件（10 轮累计）", rc.received_beta0, rc.received_beta1],
      [TV.label("m"), rc.m_beta0, rc.m_beta1],
      ["票", rc.vote_beta0, rc.vote_beta1],
      ["B 分数", String(3 + 2 * parseInt(rc.m_beta0, 10)), String(3 + 2 * parseInt(rc.m_beta1, 10))],
      ["仅 β0 有的 P 卡", rc.present_only_beta0 || "—", rc.present_only_beta1 || "—"],
    ];
    rows.forEach(function (row) {
      var r = document.createElement("tr");
      r.appendChild(TV.el("td", null, String(row[0])));
      r.appendChild(TV.el("td", null, String(row[1])));
      r.appendChild(TV.el("td", null, String(row[2])));
      tbody.appendChild(r);
    });
    table.appendChild(tbody);
    scroll.appendChild(table);
    body.appendChild(scroll);

    /* 規則角色說明（用實際數值） */
    var rule = this.elements.ruleNote;
    TV.clear(rule);
    var m0 = parseInt(rc.m_beta0, 10);
    var m1 = parseInt(rc.m_beta1, 10);
    rule.textContent = "目前为规则角色：依已采纳信息计分，没有生成内心独白。末轮 " +
      TV.label("beta0") + " B 分数 = 3 + 2×" + m0 + " = " + (3 + 2 * m0) +
      "，投 " + rc.vote_beta0 + "；" + TV.label("beta1") + " B 分数 = 3 + 2×" + m1 +
      " = " + (3 + 2 * m1) + "，投 " + rc.vote_beta1 + "。决策为固定规则计算，不是 LLM 推理。";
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
    this.roleData.timeline.forEach(function (row) {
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
})();
