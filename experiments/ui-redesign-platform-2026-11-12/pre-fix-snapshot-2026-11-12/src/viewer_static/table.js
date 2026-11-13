/* 種子探索視圖：星圖 + 播放 + 表格切換；表格含排序/搜尋/數值條件/群組多選。 */
(function () {
  "use strict";

  function groupLabel(group) {
    if (TV.textMode() === "data") return group;
    return { lost: "流失", gained: "補入", stable_B: "兩組B", stable_A: "兩組A" }[group] || group;
  }

  /* ---------- 表格元件 ---------- */
  function Table(container, rows, opts) {
    opts = opts || {};
    this.container = container;
    this.rows = rows;
    this.onSelect = opts.onSelect || null;
    this.sortKey = "role";
    this.sortDir = 1;
    this.searchText = "";
    this.condition = "all";
    this.groups = { lost: true, gained: true, stable_B: true, stable_A: true };
    this._build();
  }

  Table.prototype._build = function () {
    var self = this;
    TV.clear(this.container);

    var bar = TV.el("div", "filterbar");
    var search = document.createElement("input");
    search.type = "search";
    search.className = "search-input";
    search.placeholder = "搜尋角色／群組…";
    search.setAttribute("aria-label", "搜尋角色或群組");
    search.addEventListener("input", function () {
      self.searchText = search.value.trim().toLowerCase();
      self.render();
    });
    bar.appendChild(search);

    /* 數值條件 */
    var cond = TV.el("select", "ctl");
    var condOptions = [
      ["all", "數值條件：全部"],
      ["dm_neg", TV.label("m") + " 差 < 0"],
      ["m_thresh", TV.label("m") + " 達投 B 門檻（任一條件 ≥4）"],
      ["recv_diff", "收件差 ≠ 0"],
    ];
    condOptions.forEach(function (pair) {
      var opt = document.createElement("option");
      opt.value = pair[0];
      opt.textContent = pair[1];
      cond.appendChild(opt);
    });
    cond.addEventListener("change", function () {
      self.condition = cond.value;
      self.render();
    });
    bar.appendChild(cond);

    /* 群組多選（Excel 式） */
    var gf = TV.el("div", "group-filter");
    var gfBtn = TV.el("button", null, "群組篩選 ▾");
    gfBtn.type = "button";
    gfBtn.setAttribute("aria-haspopup", "true");
    var pop = TV.el("div", "group-pop hidden");
    var groupIds = ["lost", "gained", "stable_B", "stable_A"];
    groupIds.forEach(function (g) {
      var lab = TV.el("label");
      var cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = self.groups[g];
      cb.addEventListener("change", function () {
        self.groups[g] = cb.checked;
        self.render();
      });
      lab.appendChild(cb);
      lab.appendChild(document.createTextNode(groupLabel(g)));
      pop.appendChild(lab);
    });
    var actions = TV.el("div", "pop-actions");
    var allBtn = TV.el("button", null, "全選");
    allBtn.type = "button";
    allBtn.addEventListener("click", function () {
      groupIds.forEach(function (g) { self.groups[g] = true; });
      pop.querySelectorAll("input").forEach(function (cb) { cb.checked = true; });
      self.render();
    });
    var clearBtn = TV.el("button", null, "清除");
    clearBtn.type = "button";
    clearBtn.addEventListener("click", function () {
      groupIds.forEach(function (g) { self.groups[g] = false; });
      pop.querySelectorAll("input").forEach(function (cb) { cb.checked = false; });
      self.render();
    });
    actions.appendChild(allBtn);
    actions.appendChild(clearBtn);
    pop.appendChild(actions);
    gf.appendChild(gfBtn);
    gf.appendChild(pop);
    gfBtn.addEventListener("click", function (ev) {
      ev.stopPropagation();
      pop.classList.toggle("hidden");
    });
    document.addEventListener("click", function (ev) {
      if (!gf.contains(ev.target)) pop.classList.add("hidden");
    });
    bar.appendChild(gf);

    this.matchCount = TV.el("span", "match-count", "");
    bar.appendChild(this.matchCount);
    this.container.appendChild(bar);

    var scroll = TV.el("div", "table-scroll");
    this.tableEl = document.createElement("table");
    this.tableEl.className = "grid";
    this.tableEl.setAttribute("aria-label", "120 角色比較表");
    scroll.appendChild(this.tableEl);
    this.container.appendChild(scroll);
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
        case "recv1":
          va = a.received_beta1; vb = b.received_beta1;
          break;
        case "dm":
          va = a.m_beta1 - a.m_beta0; vb = b.m_beta1 - b.m_beta0;
          break;
        case "votes":
          va = (a.vote_beta0 === "B" ? 1 : 0) * 2 + (a.vote_beta1 === "B" ? 1 : 0);
          vb = (b.vote_beta0 === "B" ? 1 : 0) * 2 + (b.vote_beta1 === "B" ? 1 : 0);
          break;
        default:
          va = a[key]; vb = b[key];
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
    return this.rows.filter(function (row) {
      if (!self.groups[row.group]) return false;
      if (self.searchText) {
        var hay = (row.role + " " + row.group + " " + groupLabel(row.group)).toLowerCase();
        if (hay.indexOf(self.searchText) < 0) return false;
      }
      switch (self.condition) {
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
    }).sort(this._sortFn());
  };

  Table.prototype.render = function () {
    var self = this;
    var thead = TV.el("thead");
    var headCells = [
      ["role", "角色", false],
      ["group", "群組", false],
      ["recv0", "收件 " + TV.label("beta0"), false],
      ["recv1", "收件 " + TV.label("beta1"), true],
      ["m0", TV.label("m") + " " + TV.label("beta0"), false],
      ["m1", TV.label("m") + " " + TV.label("beta1"), false],
      ["dm", TV.label("m") + " 差", true],
      ["votes", "票型", true],
    ];
    var tr = document.createElement("tr");
    headCells.forEach(function (cell) {
      var th = TV.el("th", null, cell[1]);
      th.scope = "col";
      if (cell[2]) {
        th.classList.add("sortable");
        th.setAttribute("aria-sort", self.sortKey === cell[0]
          ? (self.sortDir > 0 ? "ascending" : "descending") : "none");
        th.addEventListener("click", function () {
          if (self.sortKey === cell[0]) {
            self.sortDir = -self.sortDir;
          } else {
            self.sortKey = cell[0];
            self.sortDir = 1;
          }
          self.render();
        });
        if (self.sortKey === cell[0]) {
          th.appendChild(TV.el("span", "sort-mark", self.sortDir > 0 ? "▲" : "▼"));
        }
      }
      tr.appendChild(th);
    });
    thead.appendChild(tr);

    var filtered = this._filtered();
    var tbody = document.createElement("tbody");
    if (!filtered.length) {
      var empty = document.createElement("tr");
      var td = TV.el("td", "no-match", "沒有符合條件的角色（120 人全量未變，僅篩選收窄）。");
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
        if (i === 6) td.appendChild(TV.diffEl(dm, { title: "β1 減 β0 的不同分散資訊數" }));
        if (i === 7) td.appendChild(TV.diffEl(
          (row.vote_beta1 === "B" ? 1 : 0) - (row.vote_beta0 === "B" ? 1 : 0),
          { title: "票型變化" }));
        r.appendChild(td);
      });
      r.addEventListener("click", function () {
        if (self.onSelect) self.onSelect(row.role);
      });
      r.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          if (self.onSelect) self.onSelect(row.role);
        }
      });
      tbody.appendChild(r);
    });

    var table = this.tableEl;
    TV.clear(table);
    table.appendChild(thead);
    table.appendChild(tbody);
    this.matchCount.textContent = "匹配 " + filtered.length + " / " + this.rows.length;
  };

  /* ---------- 探索視圖 ---------- */
  TV.views.explore = {
    render: function (viewEl) {
      viewEl.classList.add("fade-in");
      var seed = TV.state.seed !== null ? TV.state.seed : "2";
      TV.state.seed = seed;
      TV.state.role = null;
      TV.state.card = null;
      TV.state.beta = 0;
      TV.state.t = 10;
      this.seedData = null;
      this.network = null;
      this.table = null;
      this.map = null;
      this._build(viewEl, seed);
    },
  };

  var E = TV.views.explore;

  E._build = function (viewEl, seed) {
    var self = this;

    /* 種子選擇列 */
    var headRow = TV.el("div", "panel-title-row");
    headRow.appendChild(TV.el("h2", null, "種子探索 · 120 個角色"));
    var seedSel = TV.el("select", "ctl");
    for (var s = 0; s < 20; s++) {
      var opt = document.createElement("option");
      opt.value = String(s);
      opt.textContent = "seed " + s;
      seedSel.appendChild(opt);
    }
    seedSel.value = seed;
    seedSel.setAttribute("aria-label", "選擇種子");
    seedSel.addEventListener("change", function () {
      TV.state.seed = seedSel.value;
      TV.state.t = 10;
      TV.stopPlayback();
      self._reload();
    });
    headRow.appendChild(seedSel);

    /* 條件切換 */
    var betaRow = TV.el("div", "settings-row");
    [0, 1].forEach(function (b) {
      var btn = TV.el("button", "seg-btn", TV.label("beta" + b));
      btn.type = "button";
      btn.addEventListener("click", function () {
        TV.state.beta = b;
        betaRow.querySelectorAll(".seg-btn").forEach(function (x) { x.classList.remove("on"); });
        btn.classList.add("on");
        self._loadNetwork();
      });
      if (b === TV.state.beta) btn.classList.add("on");
      betaRow.appendChild(btn);
    });

    /* 播放列 */
    var playbar = TV.el("div", "playbar");
    var playBtn = TV.el("button", null, "播放 ▶");
    playBtn.type = "button";
    var roundBadge = TV.el("span", "round-badge", "t10");
    var slider = document.createElement("input");
    slider.type = "range";
    slider.min = "0";
    slider.max = "10";
    slider.step = "1";
    slider.value = "10";
    slider.setAttribute("aria-label", "輪次滑桿 t0..t10");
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
      TV.state.playing = true;
      playBtn.textContent = "暫停 ⏸";
      TV.state.playTimer = setInterval(function () {
        var next = (TV.state.t + 1) % 11;
        slider.value = String(next);
        self._setT(next);
      }, 1500);
    });
    playbar.appendChild(playBtn);
    playbar.appendChild(slider);
    playbar.appendChild(roundBadge);

    /* 檢視切換 */
    var viewSwitch = TV.el("div", "settings-row");
    var mapBtn = TV.el("button", "seg-btn on", "星圖");
    var tabBtn = TV.el("button", "seg-btn", "表格");
    mapBtn.type = "button"; tabBtn.type = "button";
    viewSwitch.appendChild(mapBtn);
    viewSwitch.appendChild(tabBtn);

    var mapToolbar = TV.el("div", "map-toolbar");
    var zoomOut = TV.el("button", null, "縮小 −");
    var zoomReset = TV.el("button", null, "重置");
    var zoomIn = TV.el("button", null, "放大 +");
    [zoomOut, zoomReset, zoomIn].forEach(function (b) { b.type = "button"; });

    var noteLine = TV.el("div", "note-line",
      "這是合成 q=1 固定批次；" + TV.label("beta0") + "與" + TV.label("beta1") +
      "兩條件同步比較。" + TV.label("m") + " ≥ 4 才投 B，群體需 ≥ 61 B 票。");

    var panel = TV.el("div", "panel");
    panel.appendChild(headRow);
    panel.appendChild(noteLine);
    panel.appendChild(betaRow);
    panel.appendChild(viewSwitch);
    panel.appendChild(playbar);
    panel.appendChild(mapToolbar);

    var mapBox = TV.el("div", "starmap-target");
    var tableBox = TV.el("div", "table-target");
    panel.appendChild(mapBox);
    panel.appendChild(tableBox);
    viewEl.appendChild(panel);

    var mapInfo = TV.el("div", "note-line", "載入中…");
    mapBox.appendChild(mapInfo);

    /* 事件 */
    mapBtn.addEventListener("click", function () {
      mapBtn.classList.add("on"); tabBtn.classList.remove("on");
      TV.show(mapBox, true); TV.show(tableBox, false); TV.show(mapToolbar, true);
      self._loadNetwork();
    });
    tabBtn.addEventListener("click", function () {
      tabBtn.classList.add("on"); mapBtn.classList.remove("on");
      TV.show(mapBox, false); TV.show(tableBox, true); TV.show(mapToolbar, false);
      self._loadSeed();
    });
    zoomIn.addEventListener("click", function () {
      if (self.map) self.map.setZoom(Math.min(3.2, self.map.zoom * 1.25));
    });
    zoomOut.addEventListener("click", function () {
      if (self.map) self.map.setZoom(Math.max(0.55, self.map.zoom / 1.25));
    });
    zoomReset.addEventListener("click", function () {
      if (self.map) self.map.setZoom(1);
    });

    this.elements = {
      mapBox: mapBox, tableBox: tableBox, slider: slider, roundBadge: roundBadge,
      playBtn: playBtn, mapToolbar: mapToolbar, mapBtn: mapBtn, tabBtn: tabBtn,
    };
    TV.show(tableBox, false);
    this._loadSeed();
    this._loadNetwork();
  };

  E._reload = function () {
    var self = this;
    this.seedData = null;
    this.network = null;
    if (this.table) { this.table = null; }
    if (this.map) { this.map = null; }
    this._loadSeed();
    this._loadNetwork();
  };

  E._setT = function (t) {
    TV.state.t = t;
    this.elements.roundBadge.textContent = "t" + t;
    this._loadNetwork();
  };

  E._loadSeed = function () {
    var self = this;
    var seed = TV.state.seed;
    TV.api("/api/seed?seed=" + encodeURIComponent(seed)).then(function (data) {
      self.seedData = data;
      self._renderTable();
    }).catch(function (err) {
      if (err.message === "stale") return;
      TV.showErrorLine(self.elements.tableBox, err.message);
    });
  };

  E._renderTable = function () {
    var self = this;
    if (!this.seedData) return;
    TV.clear(this.elements.tableBox);
    var rows = this.seedData.roles;
    this.table = new Table(this.elements.tableBox, rows, {
      onSelect: function (role) {
        TV.setHash("#/seed/" + TV.state.seed + "/role/" + role);
      },
    });
  };

  E._loadNetwork = function () {
    var self = this;
    var seed = TV.state.seed;
    var beta = TV.state.beta;
    var t = TV.state.t;
    var box = this.elements.mapBox;
    var loading = box.querySelector(".loading-line") || TV.el("div", "loading-line", "載入星圖資料…");
    if (!loading.parentNode) {
      var existing = box.querySelector(".starmap-wrap");
      if (existing) existing.remove();
      box.appendChild(loading);
    }
    TV.api("/api/network?seed=" + encodeURIComponent(seed) + "&beta=" + beta + "&t=" + t)
      .then(function (data) {
        if (loading.parentNode) loading.remove();
        if (!self.map) {
          var wrap = TV.el("div");
          box.appendChild(wrap);
          self.map = TV.StarMap.create(wrap, {
            onSelect: function (role) {
              TV.setHash("#/seed/" + TV.state.seed + "/role/" + role);
            },
          });
        }
        self.network = data;
        self.map.render(data);
      }).catch(function (err) {
        if (err.message === "stale") return;
        if (loading.parentNode) loading.remove();
        TV.showErrorLine(box, err.message);
      });
  };
})();
