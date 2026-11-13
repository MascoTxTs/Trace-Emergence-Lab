/* Trace & Emergence Lab — 檢視頁核心：命名空間、狀態、路由、設定、通道隔離 fetch。 */
(function () {
  "use strict";

  /* ---------- 全域狀態 ---------- */
  var state = {
    seed: null, role: null, card: null,
    t: 10, beta: 0, view: "home",
    playing: false, playTimer: null,
  };
  var channels = [];

  /* ---------- 偏好（localStorage） ---------- */
  function readPref(key, fallback) {
    try { return localStorage.getItem(key) || fallback; } catch (e) { return fallback; }
  }
  var textMode = readPref("tv.textMode", "readable");
  var theme = readPref("tv.theme", "system");

  function label(key) {
    if (textMode === "data") {
      return { beta0: "β0", beta1: "β1", m: "m", t: "t" }[key] || key;
    }
    return { beta0: "均等取得", beta1: "資訊回饋", m: "不同分散資訊數", t: "輪" }[key] || key;
  }
  function roleLabel(role) {
    if (textMode === "data") return role;
    return "角色" + role.replace(/^role-/, "") + "（" + role + "）";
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
    document.querySelectorAll("#theme-row [data-theme]").forEach(function (btn) {
      btn.classList.toggle("on", btn.dataset.theme === theme);
    });
  }
  function applyText() {
    document.documentElement.setAttribute("data-text", textMode);
    document.querySelectorAll("#text-row [data-text]").forEach(function (btn) {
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
    var span = el("span", "diff " + (value > 0 ? "pos" : value < 0 ? "neg" : "zero"),
      (value > 0 ? "+" : "") + value);
    span.title = opts.title || "回饋減均等";
    return span;
  }

  /* ---------- 通道隔離 fetch ----------
     每個視圖持有自己的 channel；切頁/重繪時 invalidate 全部通道，
     舊響應回來時因通道失效被丟棄，不會更新新視圖的 elements。 */
  function createChannel() {
    var ch = { token: 0, valid: true };
    channels.push(ch);
    return ch;
  }
  function invalidateChannels() {
    channels.forEach(function (ch) { ch.valid = false; ch.token += 1; });
    channels = [];
  }
  function api(path, channel) {
    if (!channel) throw new Error("api requires a channel");
    var token = ++channel.token;
    return fetch(path).then(function (resp) {
      if (!resp.ok) {
        return resp.json().catch(function () { return {}; }).then(function (j) {
          throw new Error(j && j.error ? j.error : "HTTP " + resp.status);
        });
      }
      return resp.json();
    }).then(function (data) {
      if (!channel.valid || token !== channel.token) throw new Error("stale");
      return data;
    });
  }

  function showErrorLine(container, message) {
    var box = el("div", "error-line", "載入失敗：" + message);
    container.insertBefore(box, container.firstChild);
  }

  /* ---------- 播放 ---------- */
  function stopPlayback() {
    if (state.playTimer) { clearInterval(state.playTimer); state.playTimer = null; }
    state.playing = false;
  }
  function reducedMotion() {
    return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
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

  function applyHash() {
    var parsed = parseHash();
    state.seed = parsed.seed;
    state.role = parsed.role;
    state.card = parsed.card;
    state.view = parsed.view;
    state.beta = 0;
    state.t = 10;
    render();
  }

  function setHash(h) {
    if (location.hash === h) { applyHash(); return; }
    location.hash = h;
  }

  /* ---------- 渲染 ---------- */
  function render() {
    invalidateChannels();
    stopPlayback();
    var viewEl = document.getElementById("view");
    clear(viewEl);
    var view = TV.views[state.view] || TV.views.home;
    view.render(viewEl);
    updateNav();
    updateCrumb();
    window.scrollTo(0, 0);
  }

  function updateNav() {
    document.querySelectorAll("#nav-list a").forEach(function (a) {
      var isActive = false;
      if (state.view === "home" && a.dataset.view === "home") isActive = true;
      if ((state.view === "explore" || state.view === "role" || state.view === "card")
          && a.dataset.view === "explore") isActive = true;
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

  /* ---------- 介面事件 ---------- */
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

  /* ---------- 公共 API（先建立，供本檔後段與後續腳本使用） ---------- */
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
    createChannel: createChannel,
    invalidateChannels: invalidateChannels,
    setHash: setHash,
    stopPlayback: stopPlayback,
    reducedMotion: reducedMotion,
    showErrorLine: showErrorLine,
    views: {},
    refresh: render,
  };

  /* ---------- 首頁視圖 ---------- */
  var homeState = { seed: "2", beta: 0, t: 10, map: null };

  TV.views.home = {
    render: function (viewEl) {
      viewEl.classList.add("fade-in");
      homeState.map = null;
      this.channel = TV.createChannel();
      this._build(viewEl);
    },
  };

  var H = TV.views.home;

  H._build = function (viewEl) {
    var self = this;

    /* 說明（第一優先）：實驗比較什麼 */
    var secIntro = TV.el("section", "panel");
    secIntro.appendChild(TV.el("h2", null, "實驗比較什麼"));
    secIntro.appendChild(TV.el("p", "hero-para",
      "120 個規則角色在 10 輪內交換 9 張卡（3 張共同 + 6 張個人 P 卡），每人每輪固定發送 1 則。"));
    var explain = TV.el("p", "hero-para");
    explain.textContent =
      "比較兩種條件：均等取得（每個人作為接收者的機率相同）與資訊回饋（已接觸資訊較多的人，" +
      "每輪作為「接收者」的機率提高）。q=1 是合成假設：收到新卡一律採納，不等於現實相信。" +
      "本頁只讀既有 20 個種子對的凍結結果，不重新運行模擬。";
    secIntro.appendChild(explain);
    viewEl.appendChild(secIntro);

    /* 星雲與案例入口（第二優先） */
    var secMap = TV.el("section", "panel");
    var mapHead = TV.el("div", "panel-title-row");
    mapHead.appendChild(TV.el("h2", null, "星雲概覽"));
    mapHead.appendChild(TV.el("span", "muted", "種子 " + homeState.seed));
    secMap.appendChild(mapHead);

    var ctrl = TV.el("div", "filterbar");
    var seedSel = TV.el("select", "ctl");
    for (var s = 0; s < 20; s++) {
      var opt = document.createElement("option");
      opt.value = String(s);
      opt.textContent = "seed " + s;
      seedSel.appendChild(opt);
    }
    seedSel.value = homeState.seed;
    seedSel.setAttribute("aria-label", "首頁星圖選擇種子");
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
    tSel.setAttribute("aria-label", "首頁星圖選擇輪次");
    tSel.addEventListener("change", function () {
      homeState.t = parseInt(tSel.value, 10);
      self._loadMap();
    });
    ctrl.appendChild(tSel);
    ctrl.appendChild(TV.el("span", "faint", "節點位置僅排版；連線是該輪實際訊息。"));
    secMap.appendChild(ctrl);

    var mapBox = TV.el("div");
    mapBox.appendChild(TV.el("div", "loading-line", "載入星圖…"));
    secMap.appendChild(mapBox);

    var miniHead = TV.el("h3", null, "少量角色（案例相關，可直接進詳情）");
    secMap.appendChild(miniHead);
    var miniRoles = TV.el("div", "mini-roles");
    [
      ["2", "role-01", "負差案例"],
      ["5", "role-02", "正差案例"],
      ["13", "role-06", "零差案例"],
      ["19", "role-12", "seed19 案例"],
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
    secMap.appendChild(miniRoles);
    viewEl.appendChild(secMap);

    /* 案例與 20 對總覽 + B 票比較（第三優先） */
    var secCases = TV.el("section", "panel");
    secCases.appendChild(TV.el("h2", null, "案例與 20 對總覽"));
    secCases.appendChild(TV.el("p", "muted",
      "B 票差固定為回饋（β1）減均等（β0）；紅綠只辨方向，不代表現實好壞。"));
    var caseRow = TV.el("div", "case-row");
    var barBox = TV.el("div", "section");
    var tableBox = TV.el("div", "table-scroll");
    secCases.appendChild(caseRow);
    secCases.appendChild(barBox);
    secCases.appendChild(tableBox);
    viewEl.appendChild(secCases);

    this.elements = { mapBox: mapBox, caseRow: caseRow, barBox: barBox, tableBox: tableBox };
    this._loadMap();
    this._loadOverview();
  };

  H._loadMap = function () {
    var self = this;
    var box = this.elements.mapBox;
    TV.clear(box);
    box.appendChild(TV.el("div", "loading-line", "載入星圖…"));
    TV.api("/api/network?seed=" + encodeURIComponent(homeState.seed) +
      "&beta=" + homeState.beta + "&t=" + homeState.t, this.channel)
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
    TV.api("/api/overview", this.channel).then(function (data) {
      self._renderCases(data);
      self._renderBars(data);
      self._renderAllSeedsTable(data);
    }).catch(function (err) {
      if (err.message === "stale") return;
      TV.showErrorLine(self.elements.caseRow, err.message);
    });
  };

  H._renderCases = function (data) {
    var row = this.elements.caseRow;
    TV.clear(row);
    var bySeed = {};
    data.seeds.forEach(function (s) { bySeed[s.seed] = s; });
    data.case_entries.forEach(function (entry) {
      var s = bySeed[entry.seed];
      var a = document.createElement("a");
      a.className = "case-card";
      a.href = "#/seed/" + entry.seed;
      var kind = entry.kind === "positive" ? "正差" : entry.kind === "negative" ? "負差" : "零差";
      a.appendChild(TV.el("div", "case-kind", kind));
      a.appendChild(TV.el("div", "case-title", "seed " + entry.seed));
      a.appendChild(TV.el("div", "case-votes",
        s.B_votes_beta0 + " → " + s.B_votes_beta1 + " B 票"));
      a.appendChild(TV.diffEl(s.net_B_votes, { title: "B 票差（β1 − β0）" }));
      row.appendChild(a);
    });
    var note = TV.el("p", "faint", "正／零／負案例並列入口；seed19 及其他種子可在探索頁查閱。");
    row.appendChild(note);
  };

  H._renderBars = function (data) {
    var box = this.elements.barBox;
    TV.clear(box);
    box.appendChild(TV.el("h3", null, "案例 B 票比較（0–120 共用尺度）"));
    var bySeed = {};
    data.seeds.forEach(function (s) { bySeed[s.seed] = s; });
    data.case_entries.forEach(function (entry) {
      var s = bySeed[entry.seed];
      var barRow = TV.el("div", "bar-row");
      barRow.appendChild(TV.el("span", "bar-label", "seed " + s.seed));
      var track = TV.el("div", "bar-track");
      var f0 = TV.el("div", "bar-fill-b0");
      f0.style.width = (s.B_votes_beta0 / 120 * 100) + "%";
      f0.setAttribute("aria-label", "均等取得 " + s.B_votes_beta0 + " 票");
      var f1 = TV.el("div", "bar-fill-b1");
      f1.style.width = (s.B_votes_beta1 / 120 * 100) + "%";
      f1.setAttribute("aria-label", "資訊回饋 " + s.B_votes_beta1 + " 票");
      track.appendChild(f0);
      track.appendChild(f1);
      barRow.appendChild(track);
      barRow.appendChild(TV.el("span", "bar-value",
        s.B_votes_beta0 + " → " + s.B_votes_beta1));
      barRow.appendChild(TV.diffEl(s.net_B_votes, { title: "B 票差" }));
      box.appendChild(barRow);
    });
    box.appendChild(TV.el("p", "faint",
      "灰色＝" + TV.label("beta0") + "，藍色＝" + TV.label("beta1") +
      "；條寬按票數／120 共用尺度並排，可比較。"));
  };

  H._renderAllSeedsTable = function (data) {
    var box = this.elements.tableBox;
    TV.clear(box);
    box.appendChild(TV.el("h3", null,
      "20 對總覽（正 " + data.direction_counts.positive + " / 零 " +
      data.direction_counts.zero + " / 負 " + data.direction_counts.negative + "）"));
    var table = document.createElement("table");
    table.className = "grid";
    table.setAttribute("aria-label", "20 對種子摘要");
    var thead = document.createElement("thead");
    var tr = document.createElement("tr");
    ["seed", "均等取得 B 票", "資訊回饋 B 票", "B 票差", "方向", "群體選擇"].forEach(function (h) {
      var th = TV.el("th", null, h);
      th.scope = "col";
      tr.appendChild(th);
    });
    thead.appendChild(tr);
    table.appendChild(thead);
    var tbody = document.createElement("tbody");
    data.seeds.forEach(function (s) {
      var r = document.createElement("tr");
      r.tabIndex = 0;
      r.setAttribute("aria-label", "seed " + s.seed);
      r.appendChild(TV.el("td", null, String(s.seed)));
      r.appendChild(TV.el("td", null, String(s.B_votes_beta0)));
      r.appendChild(TV.el("td", null, String(s.B_votes_beta1)));
      var tdDiff = document.createElement("td");
      tdDiff.appendChild(TV.diffEl(s.net_B_votes));
      r.appendChild(tdDiff);
      var dirText = s.direction === "positive" ? "正差" : s.direction === "negative" ? "負差" : "零差";
      r.appendChild(TV.el("td", null, dirText));
      r.appendChild(TV.el("td", null, s.choice_beta0 + "→" + s.choice_beta1));
      r.addEventListener("click", function () { TV.setHash("#/seed/" + s.seed); });
      r.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          TV.setHash("#/seed/" + s.seed);
        }
      });
      tbody.appendChild(r);
    });
    table.appendChild(tbody);
    box.appendChild(table);
  };

  /* ---------- 初始化 ---------- */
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
