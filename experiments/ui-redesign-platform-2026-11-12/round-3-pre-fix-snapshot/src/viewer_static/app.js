/* Trace & Emergence Lab — 檢視頁核心：命名空間、狀態、路由、設定、頁面生命週期與資料鍵通道。
   通道語義：
   - 每次 render()（含切頁/換種子路由重建）建立新頁面會話（pageSession）。
   - 每個視圖經 ctx.api(path, key, expect, ok, fail) 取資料：
     * 同一頁內不同 key 並行，互不取消；
     * 同一 key 重複呼叫時舊請求作廢（例如滑桿快速拖動、播放換輪）；
     * 舊頁面（session 不符）的回覆一律丟棄，錯誤也不落地；
     * expect 逐欄核對 seed/role/card/beta/t，不符視為錯誤。 */
(function () {
  "use strict";

  /* ---------- 全域狀態 ---------- */
  var state = {
    seed: null, role: null, card: null,
    t: 10, beta: 0, view: "home",
    playing: false, playTimer: null,
  };
  var pageSession = 0;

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

  /* ---------- 頁面會話與資料鍵通道 ---------- */
  function newContext() {
    var ctx = {
      session: ++pageSession,
      channels: {},
      api: function (path, key, expect, ok, fail) {
        if (!key) throw new Error("ctx.api requires a data key");
        var ch = ctx.channels[key];
        if (ch) ch.valid = false; /* 同 key 重複請求：舊回覆作廢 */
        ch = { valid: true, session: ctx.session };
        ctx.channels[key] = ch;
        var session = ctx.session;
        return fetch(path).then(function (resp) {
          if (!resp.ok) {
            return resp.json().catch(function () { return {}; }).then(function (j) {
              throw new Error(j && j.error ? j.error : "HTTP " + resp.status);
            });
          }
          return resp.json();
        }).then(function (data) {
          if (!ch.valid || ch.session !== session) throw new Error("stale");
          if (expect) {
            for (var k in expect) {
              if (data[k] !== undefined && String(data[k]) !== String(expect[k])) {
                throw new Error("資料與請求不符：" + k + " 回 " + data[k] + " ≠ 請求 " + expect[k]);
              }
            }
          }
          return data;
        }).then(ok).catch(function (err) {
          if (err.message === "stale") return;
          if (ch.valid && ch.session === session && fail) fail(err);
        });
      },
    };
    return ctx;
  }

  /* 舊介面（相容保留）：全域通道表，供外部測試與舊程式使用。
     新版視圖一律使用 ctx.api。 */
  var channels = [];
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
    stopPlayback();
    pageSession++; /* 舊頁面所有在途回覆全部作廢 */
    var viewEl = document.getElementById("view");
    clear(viewEl);
    var view = TV.views[state.view] || TV.views.home;
    view.render(viewEl, newContext());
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

  /* ---------- 首頁視圖 ----------
     桌面：短說明置頂；左欄 20 種子索引；右區星圖與選中種子 B 票比較並列；
     下方克制快捷入口（三案例 + 四個固定角色）；20 對總表預設收起。 */
  var homeState = { seed: "2" };

  TV.views.home = {
    render: function (viewEl, ctx) {
      viewEl.classList.add("fade-in");
      homeState.seed = "2";
      this.elements = {};
      this._build(viewEl, ctx);
    },
  };

  var H = TV.views.home;

  H._build = function (viewEl, ctx) {
    var self = this;

    /* 短說明（兩三行） */
    var hero = TV.el("section", "home-hero");
    hero.appendChild(TV.el("h2", null, "20 個種子對的凍結只讀總覽"));
    hero.appendChild(TV.el("p", "hero-para",
      "120 個規則角色在 10 輪內交換 9 張卡（3 張共同 + 6 張個人 P 卡），每人每輪固定發送 1 則。"));
    var explain = TV.el("p", "hero-para");
    explain.textContent =
      "比較兩種條件：均等取得（每個人作為接收者的機率相同）與資訊回饋（已接觸資訊較多的人，" +
      "每輪作為「接收者」的機率提高）。q=1 是合成假設：收到新卡一律採納，不等於現實相信。" +
      "本頁只讀既有 20 個種子對的凍結結果，不重新運行模擬。";
    hero.appendChild(explain);
    viewEl.appendChild(hero);

    /* 主區：左索引 + 右（星圖 | 票比較） */
    var main = TV.el("section", "panel home-main");
    var indexCol = TV.el("aside", "seed-index");
    indexCol.appendChild(TV.el("div", "seed-index-head", "20 個種子（點選）"));
    var indexList = TV.el("div", "seed-index-list");
    indexCol.appendChild(indexList);
    var indexTotal = TV.el("div", "seed-index-total");
    indexCol.appendChild(indexTotal);

    var right = TV.el("div", "home-right");
    var mapCard = TV.el("div", "home-card");
    mapCard.appendChild(TV.el("div", "panel-title-row",
      TV.el("h2", null, "種子散布（點＝1 個種子，位置僅排版）")));
    var mapBox = TV.el("div", "home-map");
    mapCard.appendChild(mapBox);
    var votesCard = TV.el("div", "home-card");
    votesCard.appendChild(TV.el("div", "panel-title-row",
      TV.el("h2", null, "當前所選種子的 B 票比較（0–120 共用尺度）")));
    var votesBox = TV.el("div", "home-votes");
    votesCard.appendChild(votesBox);
    right.appendChild(mapCard);
    right.appendChild(votesCard);
    main.appendChild(indexCol);
    main.appendChild(right);
    viewEl.appendChild(main);

    /* 快捷入口（克制）：三案例 + 四個固定角色 */
    var quick = TV.el("section", "panel home-quick");
    quick.appendChild(TV.el("h2", null, "快捷入口"));
    var quickRow = TV.el("div", "quick-row");
    quick.appendChild(quickRow);
    viewEl.appendChild(quick);

    /* 20 對總表：預設收起 */
    var tableWrap = TV.el("details", "collapsible");
    var summary = TV.el("summary", null, "20 對總表（載入後顯示正／零／負統計）");
    tableWrap.appendChild(summary);
    var tableBody = TV.el("div", "coll-body");
    tableWrap.appendChild(tableBody);
    viewEl.appendChild(tableWrap);

    this.elements = {
      indexList: indexList, indexTotal: indexTotal,
      mapBox: mapBox, votesBox: votesBox, quickRow: quickRow,
      tableBody: tableBody, tableSummary: summary,
    };
    this.overview = null;
    this._loadOverview(ctx);
  };

  H._loadOverview = function (ctx) {
    var self = this;
    ctx.api("/api/overview", "overview", null, function (data) {
      self.overview = data;
      self._renderIndex();
      self._renderMap();
      self._renderVotes();
      self._renderQuick();
      self._renderTable();
    }, function (err) {
      TV.showErrorLine(self.elements.mapBox, err.message);
      TV.showErrorLine(self.elements.votesBox, err.message);
    });
  };

  /* 左欄：20 種子索引（差值 + 選中態 + 正/零/負統計） */
  H._renderIndex = function () {
    var self = this;
    var list = this.elements.indexList;
    TV.clear(list);
    var bySeed = {};
    this.overview.seeds.forEach(function (s) { bySeed[s.seed] = s; });
    this.overview.seeds.forEach(function (s) {
      var btn = TV.el("button", "seed-item" + (String(s.seed) === homeState.seed ? " sel" : ""));
      btn.type = "button";
      btn.setAttribute("aria-label", "選擇種子 " + s.seed);
      btn.setAttribute("aria-pressed", String(s.seed) === homeState.seed ? "true" : "false");
      btn.appendChild(TV.el("span", "seed-item-no", String(s.seed)));
      btn.appendChild(TV.el("span", "seed-item-votes",
        s.B_votes_beta0 + " → " + s.B_votes_beta1));
      btn.appendChild(TV.diffEl(s.net_B_votes, { title: "B 票差（β1 − β0）" }));
      btn.addEventListener("click", function () {
        homeState.seed = String(s.seed);
        self._renderIndex();
        self._renderMap();
        self._renderVotes();
      });
      list.appendChild(btn);
    });
    var d = this.overview.direction_counts;
    TV.clear(this.elements.indexTotal);
    this.elements.indexTotal.appendChild(TV.el("span", "diff pos", "正 " + d.positive));
    this.elements.indexTotal.appendChild(document.createTextNode(" / "));
    this.elements.indexTotal.appendChild(TV.el("span", "diff zero", "零 " + d.zero));
    this.elements.indexTotal.appendChild(document.createTextNode(" / "));
    this.elements.indexTotal.appendChild(TV.el("span", "diff neg", "負 " + d.negative));
  };

  /* 種子散布圖：20 個點，方向著色，選中高亮；點擊同步 B 票比較 */
  H._renderMap = function () {
    var self = this;
    var box = this.elements.mapBox;
    TV.clear(box);
    var NS = "http://www.w3.org/2000/svg";
    function svgEl(tag, attrs) {
      var node = document.createElementNS(NS, tag);
      for (var k in attrs) node.setAttribute(k, attrs[k]);
      return node;
    }
    var svg = svgEl("svg", {
      viewBox: "0 0 360 220",
      preserveAspectRatio: "xMidYMid meet",
      role: "img",
      "aria-label": "20 個種子散布；點位置僅排版，紅＝負差、綠＝正差、灰＝零差，藍圈＝目前選中",
    });
    /* 20 點自然散布（phyllotaxis，位置僅排版） */
    var GOLDEN = Math.PI * (3 - Math.sqrt(5));
    var spots = [];
    for (var i = 0; i < 20; i++) {
      var r = 14 + Math.sqrt(i + 0.5) * 26;
      var ang = i * GOLDEN;
      spots.push({ x: 180 + r * Math.cos(ang), y: 110 + r * Math.sin(ang) });
    }
    this.overview.seeds.forEach(function (s, i) {
      var p = spots[i];
      var g = svgEl("g", {
        class: "home-seed-dot",
        tabindex: "0", role: "button",
        "aria-label": "seed " + s.seed + "，B 票 " + s.B_votes_beta0 + " → " +
          s.B_votes_beta1 + "，差 " + s.net_B_votes,
        transform: "translate(" + p.x.toFixed(1) + " " + p.y.toFixed(1) + ")",
      });
      var color = s.net_B_votes > 0 ? "var(--pos)" : s.net_B_votes < 0 ? "var(--neg)" : "var(--muted)";
      g.appendChild(svgEl("circle", {
        r: 7, fill: color, "fill-opacity": "0.85",
        stroke: String(s.seed) === homeState.seed ? "var(--accent)" : "transparent",
        "stroke-width": String(s.seed) === homeState.seed ? "3" : "0",
      }));
      var t = svgEl("text", { x: 0, y: 17, "text-anchor": "middle", fill: "var(--ink)", "font-size": 8.5 });
      t.textContent = String(s.seed);
      g.appendChild(t);
      g.addEventListener("click", function () {
        homeState.seed = String(s.seed);
        self._renderIndex();
        self._renderMap();
        self._renderVotes();
      });
      g.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          homeState.seed = String(s.seed);
          self._renderIndex();
          self._renderMap();
          self._renderVotes();
        }
      });
      svg.appendChild(g);
    });
    var wrap = TV.el("div", "home-map-svg");
    wrap.appendChild(svg);
    box.appendChild(wrap);
  };

  /* 選中種子 B 票比較：0–120 尺度兩條獨立灰階條 + 條件名/票數 + 紅綠差 */
  H._renderVotes = function () {
    var box = this.elements.votesBox;
    TV.clear(box);
    var bySeed = {};
    this.overview.seeds.forEach(function (s) { bySeed[s.seed] = s; });
    var s = bySeed[homeState.seed];
    if (!s) { box.appendChild(TV.el("div", "loading-line", "無此種子資料")); return; }
    var head = TV.el("div", "bar-head");
    head.appendChild(TV.el("span", "bar-seed-name", "seed " + s.seed));
    head.appendChild(TV.el("span", "bar-seed-votes",
      s.B_votes_beta0 + " → " + s.B_votes_beta1 + " B 票"));
    head.appendChild(TV.diffEl(s.net_B_votes, { title: "B 票差（β1 − β0）" }));
    box.appendChild(head);

    var row0 = TV.el("div", "bar-row-dual" + (false ? " sel" : ""));
    row0.appendChild(TV.el("span", "bar-cond", TV.label("beta0")));
    var fill0 = TV.el("div", "bar-fill-b0");
    fill0.style.width = (s.B_votes_beta0 / 120 * 100) + "%";
    fill0.setAttribute("aria-label", TV.label("beta0") + " " + s.B_votes_beta0 + " 票");
    row0.appendChild(fill0);
    row0.appendChild(TV.el("span", "bar-num", String(s.B_votes_beta0)));
    box.appendChild(row0);

    var row1 = TV.el("div", "bar-row-dual");
    row1.appendChild(TV.el("span", "bar-cond", TV.label("beta1")));
    var fill1 = TV.el("div", "bar-fill-b1");
    fill1.style.width = (s.B_votes_beta1 / 120 * 100) + "%";
    fill1.setAttribute("aria-label", TV.label("beta1") + " " + s.B_votes_beta1 + " 票");
    row1.appendChild(fill1);
    row1.appendChild(TV.el("span", "bar-num", String(s.B_votes_beta1)));
    box.appendChild(row1);

    var scale = TV.el("div", "bar-scale");
    [0, 30, 60, 90, 120].forEach(function (v) {
      scale.appendChild(TV.el("span", null, String(v)));
    });
    box.appendChild(scale);
    box.appendChild(TV.el("p", "faint",
      "兩條灰階條各自獨立、對齊同一 0–120 尺度；差值紅綠只辨方向，不代表現實好壞。"));
  };

  /* 快捷入口：三案例（標 seed）+ 四個固定案例角色（標 seed） */
  H._renderQuick = function () {
    var self = this;
    var row = this.elements.quickRow;
    TV.clear(row);
    var bySeed = {};
    this.overview.seeds.forEach(function (s) { bySeed[s.seed] = s; });
    this.overview.case_entries.forEach(function (entry) {
      var s = bySeed[entry.seed];
      var a = document.createElement("a");
      a.className = "case-card";
      a.href = "#/seed/" + entry.seed;
      var kind = entry.kind === "positive" ? "正差" : entry.kind === "negative" ? "負差" : "零差";
      a.appendChild(TV.el("div", "case-kind", kind + " · seed " + entry.seed));
      a.appendChild(TV.el("div", "case-title", "seed " + entry.seed));
      a.appendChild(TV.el("div", "case-votes",
        s.B_votes_beta0 + " → " + s.B_votes_beta1 + " B 票"));
      a.appendChild(TV.diffEl(s.net_B_votes, { title: "B 票差（β1 − β0）" }));
      row.appendChild(a);
    });
    var rolesHead = TV.el("div", "quick-roles");
    rolesHead.appendChild(TV.el("span", "faint", "案例角色："));
    [
      ["2", "role-01", "負差案例"],
      ["5", "role-02", "正差案例"],
      ["13", "role-06", "零差案例"],
      ["19", "role-12", "seed19 案例"],
    ].forEach(function (pair) {
      var btn = TV.el("button", "mini-role");
      btn.type = "button";
      btn.appendChild(TV.el("span", null, "seed " + pair[0] + " · " + TV.roleShort(pair[1])));
      btn.appendChild(document.createElement("br"));
      btn.appendChild(TV.el("span", "faint", pair[2]));
      btn.addEventListener("click", function () {
        TV.setHash("#/seed/" + pair[0] + "/role/" + pair[1]);
      });
      rolesHead.appendChild(btn);
    });
    row.appendChild(rolesHead);
  };

  /* 20 對總表（預設收起） */
  H._renderTable = function () {
    var box = this.elements.tableBody;
    var summary = this.elements.tableSummary;
    TV.clear(box);
    var d = this.overview.direction_counts;
    summary.textContent = "20 對總表（正 " + d.positive + " / 零 " + d.zero +
      " / 負 " + d.negative + "）— 點列進種子探索";
    var scroll = TV.el("div", "table-scroll");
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
    this.overview.seeds.forEach(function (s) {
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
    scroll.appendChild(table);
    box.appendChild(scroll);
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
