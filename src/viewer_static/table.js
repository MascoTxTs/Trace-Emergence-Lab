/* 種子探索視圖：星圖 + 播放 + 表格切換。
   共享篩選狀態（搜尋/數值條件/群組）圖表一致；表格全列可排序；
   群組多選在列標題小三角；星圖對匹配角色高亮、其餘淡化。 */
(function () {
  "use strict";

  function groupLabel(group) {
    if (TV.textMode() === "data") return group;
    return { lost: "流失", gained: "补入", stable_B: "两组B", stable_A: "两组A" }[group] || group;
  }

  function matchesFilter(row, filter) {
    if (!filter.groups[row.group]) return false;
    if (filter.search) {
      var hay = (row.role + " " + row.group + " " + groupLabel(row.group)).toLowerCase();
      if (hay.indexOf(filter.search) < 0) return false;
    }
    switch (filter.condition) {
      case "dm_neg":
        if (!(row.m_beta1 - row.m_beta0 < 0)) return false;
        break;
      case "m_thresh":
        if (!(row.m_beta0 >= 4 || row.m_beta1 >= 4)) return false;
        break;
      case "recv_diff":
        if (!(row.received_beta1 !== row.received_beta0)) return false;
        break;
    }
    return true;
  }

  var popupCloseBound = false;
  function closeOpenPopup() {
    document.querySelectorAll(".group-pop").forEach(function (pop) {
      if (!pop.classList.contains("hidden")) pop.classList.add("hidden");
    });
  }
  function ensurePopupCloseBound() {
    if (popupCloseBound) return;
    popupCloseBound = true;
    document.addEventListener("click", function (ev) {
      var inTrig = ev.target.closest(".th-filter");
      var inPop = ev.target.closest(".group-pop");
      if (!inTrig && !inPop) closeOpenPopup();
    });
  }

  /* ---------- 表格元件（共享 filter 對象） ---------- */
  function Table(container, rows, filter, opts) {
    opts = opts || {};
    this.container = container;
    this.rows = rows;
    this.filter = filter;
    this.onSelect = opts.onSelect || null;
    this.sortKey = "role";
    this.sortDir = 1;
    this._build();
  }

  Table.prototype._build = function () {
    ensurePopupCloseBound();
    /* 群組多選彈窗是持久控件：掛在表格外層，不隨 thead 重繪重建，
       勾選/清除/全選期間彈窗保持穩定，只點外面或再按小三角才關閉。 */
    var wrap = TV.el("div", "table-wrap");
    var scroll = TV.el("div", "table-scroll");
    this.tableEl = document.createElement("table");
    this.tableEl.className = "grid";
    this.tableEl.setAttribute("aria-label", "120 角色比较表");
    scroll.appendChild(this.tableEl);
    wrap.appendChild(scroll);
    this.groupPop = this._buildGroupPop();
    this.groupPop.classList.add("hidden");
    wrap.appendChild(this.groupPop);
    TV.clear(this.container);
    this.container.appendChild(wrap);
    this.render();
  };

  Table.prototype._sortFn = function () {
    var self = this;
    var key = this.sortKey;
    return function (a, b) {
      var va, vb;
      switch (key) {
        case "role":
          va = parseInt(a.role.replace("role-", ""), 10);
          vb = parseInt(b.role.replace("role-", ""), 10);
          break;
        case "recv0": va = a.received_beta0; vb = b.received_beta0; break;
        case "recv1": va = a.received_beta1; vb = b.received_beta1; break;
        case "m0": va = a.m_beta0; vb = b.m_beta0; break;
        case "m1": va = a.m_beta1; vb = b.m_beta1; break;
        case "dm": va = a.m_beta1 - a.m_beta0; vb = b.m_beta1 - b.m_beta0; break;
        case "votes":
          va = (a.vote_beta0 === "B" ? 1 : 0) * 2 + (a.vote_beta1 === "B" ? 1 : 0);
          vb = (b.vote_beta0 === "B" ? 1 : 0) * 2 + (b.vote_beta1 === "B" ? 1 : 0);
          break;
        case "group": va = a.group; vb = b.group; break;
        default: va = a[key]; vb = b[key];
      }
      if (va === vb) {
        var na = parseInt(a.role.replace("role-", ""), 10);
        var nb = parseInt(b.role.replace("role-", ""), 10);
        return (na - nb) * self.sortDir;
      }
      return (va > vb ? 1 : -1) * self.sortDir;
    };
  };

  Table.prototype._filtered = function () {
    var self = this;
    return this.rows.filter(function (row) { return matchesFilter(row, self.filter); })
      .sort(this._sortFn());
  };

  Table.prototype.render = function () {
    var self = this;
    var thead = TV.el("thead");
    var headDefs = [
      ["role", "角色", true],
      ["group", "群组", true],
      ["recv0", "收件 " + TV.label("beta0"), true],
      ["recv1", "收件 " + TV.label("beta1"), true],
      ["m0", TV.label("m") + " " + TV.label("beta0"), true],
      ["m1", TV.label("m") + " " + TV.label("beta1"), true],
      ["dm", TV.label("m") + " 差", true],
      ["votes", "票型", true],
    ];
    var tr = document.createElement("tr");
    headDefs.forEach(function (def) {
      var th = TV.el("th", null, def[1]);
      th.scope = "col";
      th.classList.add("sortable");
      th.setAttribute("aria-sort", self.sortKey === def[0]
        ? (self.sortDir > 0 ? "ascending" : "descending") : "none");
      th.addEventListener("click", function () {
        if (self.sortKey === def[0]) { self.sortDir = -self.sortDir; }
        else { self.sortKey = def[0]; self.sortDir = 1; }
        self.render();
      });
      if (self.sortKey === def[0]) {
        th.appendChild(TV.el("span", "sort-mark", self.sortDir > 0 ? "▲" : "▼"));
      }
      /* 群組列：Excel 式多選小三角（只開關持久彈窗，不參與排序） */
      if (def[0] === "group") {
        th.appendChild(self._groupTriggerButton());
      }
      tr.appendChild(th);
    });
    thead.appendChild(tr);
    this._syncGroupPop();

    var filtered = this._filtered();
    var tbody = document.createElement("tbody");
    if (!filtered.length) {
      var empty = document.createElement("tr");
      var td = TV.el("td", "no-match", "没有符合条件的角色（120 人全量未变，仅筛选收窄）。");
      td.colSpan = 8;
      empty.appendChild(td);
      tbody.appendChild(empty);
    }
    filtered.forEach(function (row) {
      var r = document.createElement("tr");
      r.tabIndex = 0;
      r.setAttribute("aria-label", row.role);
      var dm = row.m_beta1 - row.m_beta0;
      var cells = [
        TV.roleShort(row.role),
        groupLabel(row.group),
        String(row.received_beta0),
        String(row.received_beta1),
        String(row.m_beta0),
        String(row.m_beta1),
        null,
        row.vote_beta0 + "→" + row.vote_beta1,
      ];
      cells.forEach(function (text, i) {
        var td = TV.el("td", null, text === null ? "" : text);
        if (i === 6) td.appendChild(TV.diffEl(dm, { title: "反馈减均等的不同分散信息数" }));
        if (i === 7) td.appendChild(TV.diffEl(
          (row.vote_beta1 === "B" ? 1 : 0) - (row.vote_beta0 === "B" ? 1 : 0),
          { title: "票型变化" }));
        r.appendChild(td);
      });
      r.addEventListener("click", function () { if (self.onSelect) self.onSelect(row.role); });
      r.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          if (self.onSelect) self.onSelect(row.role);
        }
      });
      tbody.appendChild(r);
    });

    TV.clear(this.tableEl);
    this.tableEl.appendChild(thead);
    this.tableEl.appendChild(tbody);
    return filtered.length;
  };

  Table.prototype._buildGroupPop = function () {
    var self = this;
    var pop = TV.el("div", "group-pop");
    pop.setAttribute("role", "group");
    pop.setAttribute("aria-label", "群组多选筛选");
    /* 彈窗內所有點擊與表頭排序隔離：不冒泡到 th，避免誤觸排序或重繪關閉 */
    pop.addEventListener("click", function (ev) {
      ev.stopPropagation();
    });
    var groupIds = ["lost", "gained", "stable_B", "stable_A"];
    groupIds.forEach(function (g) {
      var lab = TV.el("label");
      lab.dataset.group = g;
      var cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = !!self.filter.groups[g];
      cb.setAttribute("aria-label", "群组 " + groupLabel(g));
      cb.addEventListener("change", function () {
        self.filter.groups[g] = cb.checked;
        self.render();
        if (self.onFilterChange) self.onFilterChange();
      });
      lab.appendChild(cb);
      lab.appendChild(document.createTextNode(groupLabel(g)));
      pop.appendChild(lab);
    });
    var actions = TV.el("div", "pop-actions");
    var allBtn = TV.el("button", null, "全选");
    allBtn.type = "button";
    allBtn.addEventListener("click", function () {
      groupIds.forEach(function (g) { self.filter.groups[g] = true; });
      pop.querySelectorAll("input").forEach(function (cb) { cb.checked = true; });
      self.render();
      if (self.onFilterChange) self.onFilterChange();
    });
    var clearBtn = TV.el("button", null, "清除");
    clearBtn.type = "button";
    clearBtn.addEventListener("click", function () {
      groupIds.forEach(function (g) { self.filter.groups[g] = false; });
      pop.querySelectorAll("input").forEach(function (cb) { cb.checked = false; });
      self.render();
      if (self.onFilterChange) self.onFilterChange();
    });
    actions.appendChild(allBtn);
    actions.appendChild(clearBtn);
    pop.appendChild(actions);
    return pop;
  };

  Table.prototype._groupTriggerButton = function () {
    var self = this;
    var btn = TV.el("button", "th-filter", " ▾");
    btn.type = "button";
    btn.setAttribute("aria-label", "群组筛选");
    btn.setAttribute("aria-haspopup", "true");
    btn.setAttribute("aria-expanded", "false");
    btn.addEventListener("click", function (ev) {
      /* 隔離：不觸發表頭排序 */
      ev.stopPropagation();
      var opening = self.groupPop.classList.contains("hidden");
      closeOpenPopup();
      self.groupPop.classList.toggle("hidden", !opening);
      btn.setAttribute("aria-expanded", opening ? "true" : "false");
    });
    return btn;
  };

  Table.prototype._syncGroupPop = function () {
    var self = this;
    if (!this.groupPop) return;
    this.groupPop.querySelectorAll("input").forEach(function (cb) {
      var g = cb.parentNode.dataset.group;
      if (g !== undefined) cb.checked = !!self.filter.groups[g];
    });
  };

  /* ---------- 探索視圖 ---------- */
  TV.Table = Table;
  TV.filterMatches = matchesFilter;
  TV.groupLabel = groupLabel;

  TV.views.explore = {
    render: function (viewEl, ctx) {
      viewEl.classList.add("fade-in");
      this.ctx = ctx;
      this.filter = {
        search: "", condition: "all",
        groups: { lost: true, gained: true, stable_B: true, stable_A: true },
      };
      this.seedData = null;
      this.network = null;
      this.map = null;
      this.table = null;
      this._build(viewEl);
    },
  };

  var E = TV.views.explore;

  E._build = function (viewEl) {
    var self = this;
    var seed = TV.state.seed !== null ? TV.state.seed : "2";

    var headRow = TV.el("div", "panel-title-row");
    headRow.appendChild(TV.el("h2", null, "种子探索 · 120 个角色"));
    var seedSel = TV.el("select", "ctl");
    for (var s = 0; s < 20; s++) {
      var opt = document.createElement("option");
      opt.value = String(s);
      opt.textContent = "seed " + s;
      seedSel.appendChild(opt);
    }
    seedSel.value = seed;
    seedSel.setAttribute("aria-label", "选择种子");
    seedSel.addEventListener("change", function () {
      /* 換種子走路由重建，slider/輪次/URL/播放按鈕全部同步重置 */
      TV.setHash("#/seed/" + seedSel.value);
    });
    headRow.appendChild(seedSel);

    var noteLine = TV.el("div", "note-line",
      "合成 q=1 固定批次；" + TV.label("beta0") + "与" + TV.label("beta1") +
      "两条件同步比较。" + TV.label("m") + " ≥ 4 才投 B，群体需 ≥ 61 B 票。");

    /* 條件切換 */
    var betaRow = TV.el("div", "settings-row");
    [0, 1].forEach(function (b) {
      var btn = TV.el("button", "seg-btn" + (b === TV.state.beta ? " on" : ""), TV.label("beta" + b));
      btn.type = "button";
      btn.addEventListener("click", function () {
        TV.state.beta = b;
        betaRow.querySelectorAll(".seg-btn").forEach(function (x) { x.classList.remove("on"); });
        btn.classList.add("on");
        self._loadNetwork();
      });
      betaRow.appendChild(btn);
    });

    /* 檢視切換（按鈕真正掛進容器） */
    var viewSwitch = TV.el("div", "settings-row view-switch");
    var mapBtn = TV.el("button", "seg-btn on", "星图");
    var tabBtn = TV.el("button", "seg-btn", "表格");
    mapBtn.type = "button"; tabBtn.type = "button";
    viewSwitch.appendChild(mapBtn);
    viewSwitch.appendChild(tabBtn);

    /* 共享篩選（圖/表一致） */
    var filterBar = TV.el("div", "filterbar");
    var search = document.createElement("input");
    search.type = "search";
    search.className = "search-input";
    search.placeholder = "搜索角色／群组…";
    search.setAttribute("aria-label", "搜索角色或群组");
    search.addEventListener("input", function () {
      self.filter.search = search.value.trim().toLowerCase();
      self._applyFilter();
    });
    filterBar.appendChild(search);
    var cond = TV.el("select", "ctl");
    [
      ["all", "数值条件：全部"],
      ["dm_neg", TV.label("m") + " 差 < 0"],
      ["m_thresh", TV.label("m") + " 达投 B 门槛（任一条件 ≥4）"],
      ["recv_diff", "收件差 ≠ 0"],
    ].forEach(function (pair) {
      var o = document.createElement("option");
      o.value = pair[0];
      o.textContent = pair[1];
      cond.appendChild(o);
    });
    cond.setAttribute("aria-label", "数值条件筛选");
    cond.addEventListener("change", function () {
      self.filter.condition = cond.value;
      self._applyFilter();
    });
    filterBar.appendChild(cond);
    var matchCount = TV.el("span", "match-count", "");
    filterBar.appendChild(matchCount);
    filterBar.appendChild(TV.el("span", "faint", "筛选图表共用；群组多选在表格「群组」列小三角。"));

    /* 播放 */
    var playbar = TV.el("div", "playbar");
    var playBtn = TV.el("button", null, "播放 ▶");
    playBtn.type = "button";
    var roundBadge = TV.el("span", "round-badge", "t10");
    var slider = document.createElement("input");
    slider.type = "range";
    slider.min = "0"; slider.max = "10"; slider.step = "1"; slider.value = "10";
    slider.setAttribute("aria-label", "轮次滑杆 t0..t10");
    slider.addEventListener("input", function () {
      TV.stopPlayback();
      playBtn.textContent = "播放 ▶";
      self._setT(parseInt(slider.value, 10));
    });
    playBtn.addEventListener("click", function () {
      if (TV.state.playing) {
        TV.stopPlayback();
        playBtn.textContent = "播放 ▶";
        return;
      }
      if (TV.reducedMotion()) {
        /* 減少動態：不自動輪播，每點一次前進一輪 */
        var next = (TV.state.t + 1) % 11;
        slider.value = String(next);
        self._setT(next);
        return;
      }
      TV.state.playing = true;
      playBtn.textContent = "暂停 ⏸";
      TV.state.playTimer = setInterval(function () {
        var nxt = (TV.state.t + 1) % 11;
        slider.value = String(nxt);
        self._setT(nxt);
      }, 1500);
    });
    playbar.appendChild(playBtn);
    playbar.appendChild(slider);
    playbar.appendChild(roundBadge);
    playbar.appendChild(TV.el("span", "faint",
      TV.reducedMotion() ? "已启用减少动态：播放改为逐轮前进。" : ""));

    /* 縮放（按鈕真正掛進工具列） */
    var mapToolbar = TV.el("div", "map-toolbar");
    var zoomOut = TV.el("button", null, "缩小 −");
    var zoomReset = TV.el("button", null, "重置");
    var zoomIn = TV.el("button", null, "放大 +");
    [zoomOut, zoomReset, zoomIn].forEach(function (b) { b.type = "button"; });
    mapToolbar.appendChild(zoomOut);
    mapToolbar.appendChild(zoomReset);
    mapToolbar.appendChild(zoomIn);

    var panel = TV.el("div", "panel");
    panel.appendChild(headRow);
    panel.appendChild(noteLine);
    panel.appendChild(betaRow);
    panel.appendChild(viewSwitch);
    panel.appendChild(filterBar);
    panel.appendChild(playbar);
    panel.appendChild(mapToolbar);
    var mapBox = TV.el("div", "map-target");
    var tableBox = TV.el("div", "table-target");
    panel.appendChild(mapBox);
    panel.appendChild(tableBox);
    viewEl.appendChild(panel);
    mapBox.appendChild(TV.el("div", "loading-line", "加载星图…"));
    tableBox.appendChild(TV.el("div", "loading-line", "加载角色数据…"));

    /* 事件 */
    mapBtn.addEventListener("click", function () {
      mapBtn.classList.add("on"); tabBtn.classList.remove("on");
      TV.show(mapBox, true); TV.show(tableBox, false); TV.show(mapToolbar, true);
      self._ensureMap();
    });
    tabBtn.addEventListener("click", function () {
      tabBtn.classList.add("on"); mapBtn.classList.remove("on");
      TV.show(mapBox, false); TV.show(tableBox, true); TV.show(mapToolbar, false);
      self._ensureTable();
    });
    zoomIn.addEventListener("click", function () { if (self.map) self.map.setZoom(Math.min(3.2, self.map.zoom * 1.25)); });
    zoomOut.addEventListener("click", function () { if (self.map) self.map.setZoom(Math.max(0.55, self.map.zoom / 1.25)); });
    zoomReset.addEventListener("click", function () { if (self.map) self.map.setZoom(1); });

    this.elements = {
      mapBox: mapBox, tableBox: tableBox, slider: slider, roundBadge: roundBadge,
      playBtn: playBtn, mapToolbar: mapToolbar, matchCount: matchCount,
      mapBtn: mapBtn, tabBtn: tabBtn,
    };
    TV.show(tableBox, false);
    TV.show(mapToolbar, true);
    this._loadSeed();
    this._loadNetwork();
  };

  E._setT = function (t) {
    TV.state.t = t;
    this.elements.roundBadge.textContent = "t" + t;
    this._loadNetwork();
  };

  E._ensureMap = function () {
    if (!this.map && this.network) this._createMap();
  };
  E._ensureTable = function () {
    if (!this.table && this.seedData) this._createTable();
  };

  E._loadSeed = function () {
    var self = this;
    var ctx = this.ctx;
    ctx.api("/api/seed?seed=" + encodeURIComponent(TV.state.seed), "seed",
      { seed: TV.state.seed },
      function (data) {
        self.seedData = data;
        self._ensureTable();
        self._applyFilter();
      }, function (err) {
        TV.showErrorLine(self.elements.tableBox, err.message);
      });
  };

  E._createTable = function () {
    var self = this;
    TV.clear(this.elements.tableBox);
    this.table = new Table(this.elements.tableBox, this.seedData.roles, this.filter, {
      onSelect: function (role) {
        TV.setHash("#/seed/" + TV.state.seed + "/role/" + role);
      },
    });
    this.table.onFilterChange = function () { self._applyFilter(); };
    this._applyFilter();
  };

  E._loadNetwork = function () {
    var self = this;
    var ctx = this.ctx;
    var box = this.elements.mapBox;
    var loading = box.querySelector(".loading-line") || TV.el("div", "loading-line", "加载星图…");
    if (!loading.parentNode) { box.appendChild(loading); }
    ctx.api("/api/network?seed=" + encodeURIComponent(TV.state.seed) +
      "&beta=" + TV.state.beta + "&t=" + TV.state.t, "network",
      { seed: TV.state.seed, beta: TV.state.beta, t: TV.state.t },
      function (data) {
        if (loading.parentNode) loading.remove();
        self.network = data;
        self._ensureMap();
        self._applyFilter();
      }, function (err) {
        if (loading.parentNode) loading.remove();
        TV.showErrorLine(box, err.message);
      });
  };

  E._createMap = function () {
    var self = this;
    /* 星圖容器持久存在，不因換 t/條件被移除 */
    if (!this.mapWrap) {
      this.mapWrap = TV.el("div");
      this.elements.mapBox.appendChild(this.mapWrap);
    }
    this.map = TV.StarMap.create(this.mapWrap, {
      onSelect: function (role) {
        /* 星图单击：页内沉浸转场；表格行仍是直接路由（简短淡入，不造原点） */
        if (TV.motion && TV.motion.enter) { TV.motion.enter(self.map, role); }
        else { TV.setHash("#/seed/" + TV.state.seed + "/role/" + role); }
      },
    });
    this.map.render(this.network, this._filterRolesOption());
  };

  E._filterRolesOption = function () {
    if (!this.seedData) return {};
    var self = this;
    var set = new Set();
    this.seedData.roles.forEach(function (row) {
      if (matchesFilter(row, self.filter)) set.add(row.role);
    });
    return { filterRoles: set, matchCount: set.size };
  };

  E._applyFilter = function () {
    /* 表格重渲染 + 星圖重渲染（zoom/選中保留）；匹配數更新；
       群組 0 匹配時星圖顯示 0 匹配標記（全部淡化背景星）。 */
    var matched = 0;
    if (this.seedData) {
      if (this.table) matched = this.table.render();
      else matched = this.seedData.roles.filter(function (r) {
        return matchesFilter(r, this.filter);
      }, this).length;
    }
    if (this.network && this.map) {
      var opt = this._filterRolesOption();
      opt.matchCount = matched;
      this.map.render(this.network, opt);
    }
    this.elements.matchCount.textContent = "匹配 " + matched + " / " + 120;
  };
})();
