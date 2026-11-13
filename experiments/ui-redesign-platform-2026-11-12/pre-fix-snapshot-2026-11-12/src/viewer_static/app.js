/* Trace & Emergence Lab — 檢視頁核心：命名空間、狀態、路由、設定、fetch。 */
(function () {
  "use strict";

  var state = {
    seed: null, role: null, card: null,
    t: 10, beta: 0, view: "home",
    playing: false, playTimer: null,
    exploreData: null,
  };
  var fetchSeq = 0;

  /* ---------- 文字模式與主題 ---------- */
  function readPref(key, fallback) {
    try { return localStorage.getItem(key) || fallback; } catch (e) { return fallback; }
  }
  var textMode = readPref("tv.textMode", "readable");
  var theme = readPref("tv.theme", "system");

  function label(key) {
    if (textMode === "data") {
      var dataMap = { beta0: "β0", beta1: "β1", m: "m", receipt: "收件", diffP: "不同P差", t: "t" };
      return dataMap[key] || key;
    }
    var readableMap = {
      beta0: "均等取得", beta1: "資訊回饋", m: "不同分散資訊數",
      receipt: "收件", diffP: "不同分散資訊數差", t: "輪",
    };
    return readableMap[key] || key;
  }
  function roleLabel(role) {
    if (textMode === "data") return role;
    var n = role.replace(/^role-/, "");
    return "角色" + n + "（" + role + "）";
  }
  function roleShort(role) {
    return textMode === "data" ? role : "角色" + role.replace(/^role-/, "");
  }

  function applyTheme() {
    var effective = theme;
    if (theme === "system") {
      effective = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    }
    document.documentElement.setAttribute("data-theme", effective);
    document.querySelectorAll("[data-theme]").forEach(function (btn) {
      btn.classList.toggle("on", btn.dataset.theme === theme);
    });
  }
  function applyText() {
    document.documentElement.setAttribute("data-text", textMode);
    document.querySelectorAll("[data-text]").forEach(function (btn) {
      btn.classList.toggle("on", btn.dataset.text === textMode);
    });
  }

  /* ---------- DOM 工具 ---------- */
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function show(node, on) { if (node) node.classList.toggle("hidden", !on); }

  function diffEl(value, opts) {
    opts = opts || {};
    var text = (value > 0 ? "+" : "") + value;
    var cls = value > 0 ? "pos" : value < 0 ? "neg" : "zero";
    var span = el("span", "diff " + cls, text);
    span.title = opts.title || "β1 − β0";
    return span;
  }

  /* ---------- fetch（請求序號隔離，快速導航不混舊響應） ---------- */
  function api(path, opts) {
    opts = opts || {};
    var token = ++fetchSeq;
    return fetch(path).then(function (resp) {
      if (!resp.ok) {
        return resp.json().catch(function () { return {}; }).then(function (j) {
          throw new Error(j && j.error ? j.error : "HTTP " + resp.status);
        });
      }
      return resp.json();
    }).then(function (data) {
      if (opts.sticky) return data; /* 來源等不被其他請求取消 */
      if (token !== fetchSeq) throw new Error("stale");
      return data;
    });
  }

  function showErrorLine(container, message) {
    var box = el("div", "error-line", "載入失敗：" + message);
    container.insertBefore(box, container.firstChild);
  }

  /* ---------- 路由 ---------- */
  function parseHash() {
    var hash = (location.hash || "").replace(/^#\/?/, "");
    var parts = hash.split("/").filter(function (p) { return p.length > 0; });
    var parsed = { seed: null, role: null, card: null, view: "home" };
    if (parts[0] === "seed") {
      parsed.view = "explore";
      parsed.seed = parts[1] || null;
    } else if (parts[0] === "sources") {
      parsed.view = "sources";
      return parsed;
    }
    if (parts[2] === "role") {
      parsed.view = "role";
      parsed.role = parts[3] || null;
    }
    if (parts[4] && parts[4] !== "overview") {
      parsed.card = parts[4];
      parsed.view = "card";
    }
    return parsed;
  }

  function stopPlayback() {
    if (state.playTimer) { clearInterval(state.playTimer); state.playTimer = null; }
    state.playing = false;
  }

  function applyHash() {
    var parsed = parseHash();
    stopPlayback();
    state.seed = parsed.seed;
    state.role = parsed.role;
    state.card = parsed.card;
    state.view = parsed.view;
    state.exploreData = null;
    render();
  }

  function setHash(h) {
    if (location.hash === h) { applyHash(); return; }
    location.hash = h;
  }

  /* ---------- 渲染 ---------- */
  function render() {
    var viewEl = document.getElementById("view");
    clear(viewEl);
    if (!TV.views[state.view]) { TV.views.explore.render(viewEl); return; }
    TV.views[state.view].render(viewEl);
    updateNav();
    updateCrumb();
    window.scrollTo(0, 0);
  }

  function updateNav() {
    document.querySelectorAll("#nav-list a").forEach(function (a) {
      var isActive = false;
      if (state.view === "home" && a.dataset.view === "home") isActive = true;
      if (state.view === "explore" || state.view === "role" || state.view === "card") {
        if (a.dataset.view === "explore") isActive = true;
      }
      if (state.view === "sources" && a.dataset.view === "sources") isActive = true;
      a.classList.toggle("active", isActive);
    });
  }

  function updateCrumb() {
    var parts = ["Trace & Emergence Lab"];
    if (state.seed !== null) parts.push("種子 " + state.seed);
    if (state.role !== null) parts.push(roleShort(state.role));
    if (state.card !== null) parts.push(state.card);
    document.getElementById("crumb").textContent = parts.join(" / ");
  }

  /* ---------- 設定 ---------- */
  function openSettings() {
    var dialog = document.getElementById("pref-dialog");
    applyTheme(); applyText();
    if (dialog.showModal) { dialog.showModal(); } else { dialog.setAttribute("open", ""); }
  }

  function bindSettings() {
    document.getElementById("open-settings").addEventListener("click", openSettings);
    document.getElementById("topbar-settings").addEventListener("click", openSettings);
    document.getElementById("pref-close").addEventListener("click", function () {
      document.getElementById("pref-dialog").close();
    });
    document.getElementById("theme-row").addEventListener("click", function (ev) {
      var btn = ev.target.closest("[data-theme]");
      if (!btn) return;
      theme = btn.dataset.theme;
      try { localStorage.setItem("tv.theme", theme); } catch (e) { /* 忽略 */ }
      applyTheme();
    });
    document.getElementById("text-row").addEventListener("click", function (ev) {
      var btn = ev.target.closest("[data-text]");
      if (!btn) return;
      textMode = btn.dataset.text;
      try { localStorage.setItem("tv.textMode", textMode); } catch (e) { /* 忽略 */ }
      applyText();
      render();
    });
  }

  /* ---------- 導航與頁面事件 ---------- */
  function bindChrome() {
    var sidebar = document.getElementById("sidebar");
    var scrim = document.getElementById("scrim");
    document.getElementById("menu-toggle").addEventListener("click", function () {
      sidebar.classList.toggle("open");
      scrim.classList.toggle("hidden", !sidebar.classList.contains("open"));
    });
    scrim.addEventListener("click", function () {
      sidebar.classList.remove("open");
      scrim.classList.add("hidden");
    });
    document.getElementById("nav-list").addEventListener("click", function (ev) {
      var a = ev.target.closest("a");
      if (a && window.innerWidth <= 780) {
        sidebar.classList.remove("open");
        scrim.classList.add("hidden");
      }
    });
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) stopPlayback();
    });
    window.addEventListener("hashchange", applyHash);
    var mq = window.matchMedia("(prefers-color-scheme: dark)");
    if (mq.addEventListener) mq.addEventListener("change", function () {
      if (theme === "system") applyTheme();
    });
  }

  /* ---------- 首頁視圖（E 說明 → D 星雲與案例 → B 票差對比） ---------- */
  var homeState = { seed: "2", beta: 0, t: 10, map: null, caseSeed: 5 };

  TV.views.home = {
    render: function (viewEl) {
      viewEl.classList.add("fade-in");
      homeState.map = null;
      TV.state.role = null;
      TV.state.card = null;
      this._build(viewEl);
    },
  };

  var H = TV.views.home;

  H._build = function (viewEl) {
    var self = this;

    /* E：實驗比較什麼 */
    var secE = TV.el("section", "panel");
    var eHead = TV.el("div", "section-head");
    eHead.appendChild(TV.el("span", "idx", "E"));
    eHead.appendChild(TV.el("h2", null, "這個實驗比較什麼"));
    secE.appendChild(eHead);
    secE.appendChild(TV.el("p", "hero-para",
      "120 個規則角色在 10 輪內交換 9 張卡（3 張共同 + 6 張個人 P 卡）。" +
      "我們比較兩種條件：均等取得與資訊回饋——差別只在回饋條件下，資訊較多的人" +
      "每輪多一點機會被選為發送者，q=1 時收到新卡一律採納（合成假設）。" +
      "頁面只讀既有 20 個種子對的凍結結果，不重新運行模擬。"));
    viewEl.appendChild(secE);

    /* D：星雲概覽 + 少量角色 + 案例入口 */
    var secD = TV.el("section", "panel");
    var dHead = TV.el("div", "section-head");
    dHead.appendChild(TV.el("span", "idx", "D"));
    dHead.appendChild(TV.el("h2", null, "星雲概覽與案例入口"));
    secD.appendChild(dHead);

    var ctrl = TV.el("div", "filterbar");
    var seedSel = TV.el("select", "ctl");
    for (var s = 0; s < 20; s++) {
      var opt = document.createElement("option");
      opt.value = String(s);
      opt.textContent = "seed " + s;
      seedSel.appendChild(opt);
    }
    seedSel.value = homeState.seed;
    seedSel.addEventListener("change", function () {
      homeState.seed = seedSel.value;
      self._loadMap();
    });
    ctrl.appendChild(seedSel);
    var betaBtns = TV.el("div", "settings-row");
    [0, 1].forEach(function (b) {
      var btn = TV.el("button", "seg-btn" + (b === homeState.beta ? " on" : ""), TV.label("beta" + b));
      btn.type = "button";
      btn.addEventListener("click", function () {
        homeState.beta = b;
        betaBtns.querySelectorAll(".seg-btn").forEach(function (x) { x.classList.remove("on"); });
        btn.classList.add("on");
        self._loadMap();
      });
      betaBtns.appendChild(btn);
    });
    ctrl.appendChild(betaBtns);
    var tSel = TV.el("select", "ctl");
    for (var t2 = 0; t2 <= 10; t2++) {
      var topt = document.createElement("option");
      topt.value = String(t2);
      topt.textContent = "t" + t2;
      tSel.appendChild(topt);
    }
    tSel.value = String(homeState.t);
    tSel.addEventListener("change", function () {
      homeState.t = parseInt(tSel.value, 10);
      self._loadMap();
    });
    ctrl.appendChild(tSel);
    ctrl.appendChild(TV.el("span", "faint", "節點位置僅排版；連線是該輪實際訊息。"));
    secD.appendChild(ctrl);

    var mapBox = TV.el("div");
    mapBox.appendChild(TV.el("div", "loading-line", "載入星圖…"));
    secD.appendChild(mapBox);

    var miniHead = TV.el("h3", null, "少量角色（案例相關，可直接進詳情）");
    secD.appendChild(miniHead);
    var miniRoles = TV.el("div", "mini-roles");
    [
      ["2", "role-01", "負差案例角色"],
      ["5", "role-02", "正差案例角色"],
      ["13", "role-06", "零差案例角色"],
      ["19", "role-12", "seed19 案例角色"],
    ].forEach(function (pair) {
      var btn = TV.el("button", "mini-role");
      btn.type = "button";
      btn.appendChild(TV.el("span", null, "種子 " + pair[0] + " · " + TV.roleShort(pair[1])));
      btn.appendChild(document.createElement("br"));
      btn.appendChild(TV.el("span", "faint", pair[2]));
      btn.addEventListener("click", function () {
        TV.setHash("#/seed/" + pair[0] + "/role/" + pair[1]);
      });
      miniRoles.appendChild(btn);
    });
    secD.appendChild(miniRoles);

    var caseRow = TV.el("div", "case-row");
    var caseDefs = [
      ["pos", "正差", "seed 5", "49 → 57 B 票", 8],
      ["zero", "零差", "seed 13", "45 → 45 B 票", 0],
      ["neg", "負差", "seed 2", "64 → 56 B 票", -8],
    ];
    caseDefs.forEach(function (c) {
      var a = document.createElement("a");
      a.className = "case-card";
      a.href = "#/seed/" + c[2].split(" ")[1];
      a.appendChild(TV.el("div", "case-kind", c[0] === "pos" ? "正差" : c[0] === "neg" ? "負差" : "零差"));
      a.appendChild(TV.el("div", "case-title", c[2] + "（" + c[1] + "）"));
      a.appendChild(TV.el("div", "case-votes", c[3]));
      a.appendChild(TV.diffEl(c[4], { title: "B 票差" }));
      caseRow.appendChild(a);
    });
    secD.appendChild(TV.el("h3", null, "正／零／負案例並列入口（seed19 亦可於探索頁查閱）"));
    secD.appendChild(caseRow);
    viewEl.appendChild(secD);

    /* B：已選案例兩組 B 票 */
    var secB = TV.el("section", "panel");
    var bHead = TV.el("div", "section-head");
    bHead.appendChild(TV.el("span", "idx", "B"));
    bHead.appendChild(TV.el("h2", null, "案例兩組 B 票及差"));
    secB.appendChild(bHead);
    secB.appendChild(TV.el("p", "muted",
      "B 票差固定為回饋（β1）減均等（β0）；紅綠只辨方向，不代表現實好壞。"));
    var barBox = TV.el("div");
    secB.appendChild(barBox);
    viewEl.appendChild(secB);

    this.elements = { mapBox: mapBox, barBox: barBox };
    this._loadMap();
    this._loadOverview();
  };

  H._loadMap = function () {
    var self = this;
    var box = this.elements.mapBox;
    TV.clear(box);
    box.appendChild(TV.el("div", "loading-line", "載入星圖…"));
    TV.api("/api/network?seed=" + encodeURIComponent(homeState.seed) +
      "&beta=" + homeState.beta + "&t=" + homeState.t)
      .then(function (data) {
        TV.clear(box);
        var wrap = TV.el("div");
        box.appendChild(wrap);
        homeState.map = TV.StarMap.create(wrap, {
          onSelect: function (role) {
            TV.setHash("#/seed/" + homeState.seed + "/role/" + role);
          },
        });
        homeState.map.render(data);
      }).catch(function (err) {
        if (err.message === "stale") return;
        TV.clear(box);
        TV.showErrorLine(box, err.message);
      });
  };

  H._loadOverview = function () {
    var self = this;
    TV.api("/api/overview").then(function (data) {
      var box = self.elements.barBox;
      TV.clear(box);
      data.case_entries.forEach(function (entry) {
        var seedRow = null;
        data.seeds.forEach(function (s) { if (s.seed === entry.seed) seedRow = s; });
        if (!seedRow) return;
        var row = TV.el("div", "bar-row");
        row.appendChild(TV.el("span", "bar-label", "seed " + seedRow.seed +
          " · " + TV.label("beta0")));
        var track = TV.el("div", "bar-track");
        var f0 = TV.el("div", "bar-fill-b0");
        f0.style.width = Math.max(seedRow.B_votes_beta0 / 1.2, 1) + "%";
        var f1 = TV.el("div", "bar-fill-b1");
        f1.style.width = Math.max(seedRow.B_votes_beta1 / 1.2, 1) + "%";
        track.appendChild(f0);
        track.appendChild(f1);
        row.appendChild(track);
        var value = TV.el("span", "bar-value",
          seedRow.B_votes_beta0 + " → " + seedRow.B_votes_beta1);
        row.appendChild(value);
        row.appendChild(TV.diffEl(seedRow.net_B_votes, { title: "B 票差" }));
        box.appendChild(row);
      });
      var legend = TV.el("p", "faint",
        "灰色＝" + TV.label("beta0") + "，藍色＝" + TV.label("beta1") + "（票數按 120 人比例）。");
      box.appendChild(legend);
    }).catch(function (err) {
      if (err.message === "stale") return;
      TV.showErrorLine(self.elements.barBox, err.message);
    });
  };

  /* ---------- 公共 API ---------- */
  window.TV = {
    state: state,
    label: label,
    roleLabel: roleLabel,
    roleShort: roleShort,
    textMode: function () { return textMode; },
    theme: function () { return theme; },
    el: el, clear: clear, show: show,
    diffEl: diffEl,
    api: api,
    showErrorLine: showErrorLine,
    setHash: setHash,
    stopPlayback: stopPlayback,
    views: {},
    refresh: function () { render(); },
  };

  document.addEventListener("DOMContentLoaded", function () {
    applyTheme();
    applyText();
    bindChrome();
    bindSettings();
    applyHash();
    var footer = document.getElementById("footer-note");
    footer.textContent = "收到不等於現實相信；q=1 收到新卡皆採納是合成模型假設。節點位置僅排版，連線是該輪實際訊息，不代表社交關係。";
  });
})();
