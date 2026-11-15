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
    return { beta0: "均等获取", beta1: "信息反馈", m: "不同分散信息数", t: "轮" }[key] || key;
  }
  function roleLabel(role) {
    if (textMode === "data") return role;
    return "角色" + role.replace(/^role-/, "") + "（" + role + "）";
  }
  function roleShort(role) {
    return textMode === "data" ? role : "角色" + role.replace(/^role-/, "");
  }
  function roleTitle(role) {
    /* 标题用名称（展示层去重，不改 ID/证据）：文字模式「角色41」，数据模式「角色 role-41」 */
    return textMode === "data" ? "角色 " + role : roleShort(role);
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
    span.title = opts.title || "反馈减均等";
    return span;
  }

  /* ---------- 頁面會話與資料鍵通道 ---------- */
  /* 每個 ctx 有獨立即時的 closed 生命週期；render() 關閉所有存活 ctx（真正切頁）。
     overlay（沉浸詳情）用 newContext(pageSession) 建「同會話」ctx：不遞增 pageSession、
     不關閉源頁 ctx——源頁保留 DOM，其後續請求照常有效；overlay 自身 token/通道仍有效。
     沉浸期間源頁在途請求由 motion 在 enter 時逐通道作廢，不會偷偷改布局。 */
  var liveCtxs = [];

  function closeAllCtxs() {
    liveCtxs.forEach(function (c) { c.closed = true; });
    liveCtxs = [];
  }

  function newContext(sessionOverride) {
    var ctx = {
      session: (sessionOverride === undefined || sessionOverride === null) ? ++pageSession : sessionOverride,
      closed: false,
      channels: {},
      api: function (path, key, expect, ok, fail) {
        if (!key) throw new Error("ctx.api requires a data key");
        var ch = ctx.channels[key];
        if (ch) ch.valid = false; /* 同 key 重複請求：舊回覆作廢 */
        ch = { valid: true, session: ctx.session };
        ctx.channels[key] = ch;
        return fetch(path).then(function (resp) {
          if (!resp.ok) {
            return resp.json().catch(function () { return {}; }).then(function (j) {
              throw new Error(j && j.error ? j.error : "HTTP " + resp.status);
            });
          }
          return resp.json();
        }).then(function (data) {
          /* 真正校驗當前頁面生命週期：ctx 被切頁/退出關閉，或同 key 已重發，即作廢 */
          if (ctx.closed) throw new Error("stale");
          if (!ch.valid || ch.session !== ctx.session) throw new Error("stale");
          if (expect) {
            for (var k in expect) {
              if (data[k] === undefined) {
                throw new Error("数据缺少字段：" + k);
              }
              if (String(data[k]) !== String(expect[k])) {
                throw new Error("数据与请求不符：" + k + " 回 " + data[k] + " ≠ 请求 " + expect[k]);
              }
            }
          }
          return data;
        }).then(ok).catch(function (err) {
          if (err.message === "stale") return;
          /* 失敗也同樣只落到當前存活 ctx */
          if (!ctx.closed && ch.valid && ch.session === ctx.session && fail) fail(err);
        });
      },
    };
    liveCtxs.push(ctx);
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
    var box = el("div", "error-line", "加载失败：" + message);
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
    if (TV.motion) { try { TV.motion.cleanup(); } catch (e) { /* 忽略 */ } }
    closeAllCtxs(); /* 舊頁面（含 overlay ctx）所有在途回覆全部作廢 */
    pageSession++; /* 真正切頁生命週期 */
    var viewEl = document.getElementById("view");
    clear(viewEl);
    var view = TV.views[state.view] || TV.views.home;
    view.render(viewEl, newContext());
    updateSeedIndexHighlight();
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
    if (state.seed !== null) parts.push("种子 " + state.seed);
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
      closeMobileNav(); /* 遮罩關閉時立刻隱藏（display:none），不會擋住後續點擊 */
    });
    document.getElementById("nav-list").addEventListener("click", function (ev) {
      var a = ev.target.closest("a");
      if (a && window.innerWidth <= 780) closeMobileNav();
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
    roleTitle: roleTitle,
    textMode: function () { return textMode; },
    theme: function () { return theme; },
    el: el, clear: clear, show: show,
    diffEl: diffEl,
    api: api,
    newContext: newContext,
    sessionNow: function () { return pageSession; },
    closeContext: function (ctx) {
      if (!ctx) return;
      ctx.closed = true;
      var i = liveCtxs.indexOf(ctx);
      if (i >= 0) liveCtxs.splice(i, 1);
    },
    invalidateCtxChannels: function (ctx) {
      if (!ctx || !ctx.channels) return;
      for (var k in ctx.channels) ctx.channels[k].valid = false;
    },
    stopPlayback: stopPlayback,
    createChannel: createChannel,
    invalidateChannels: invalidateChannels,
    setHash: setHash,
    stopPlayback: stopPlayback,
    reducedMotion: reducedMotion,
    showErrorLine: showErrorLine,
    views: {},
    refresh: render,
  };

  /* ---------- 全局 20 種子索引（側欄，單一左索引） ----------
     掛在全局 #sidebar 導航下方（長列表獨立可捲動）；/api/overview 只取一次，
     首頁與側欄共用同一份。首頁點選同步圖/票；其他頁點選進對應探索；
     每次 render 依當前頁面/種子同步高亮，切頁不留下錯 seed 高亮。 */
  var overviewState = { data: null, promise: null, error: null };

  function currentSeedHighlight() {
    if (state.view === "home") return homeState.seed;
    if (state.seed !== null && state.seed !== undefined && state.seed !== "") return state.seed;
    return null;
  }

  function renderSeedIndex() {
    var list = document.getElementById("seed-index-list");
    if (!list) return;
    TV.clear(list);
    var selSeed = currentSeedHighlight();
    if (!overviewState.data) {
      list.appendChild(TV.el("div", "loading-line", "加载中…"));
      return;
    }
    var savedScroll = list.scrollTop || 0;
    overviewState.data.seeds.forEach(function (s) {
      var isSel = String(s.seed) === String(selSeed);
      var lab = TV.el("label", "seed-item" + (isSel ? " sel" : ""));
      var inp = document.createElement("input");
      inp.type = "radio";
      inp.name = "seed-select";
      inp.value = String(s.seed);
      inp.checked = isSel;
      inp.setAttribute("aria-label", "种子 " + s.seed);
      inp.addEventListener("change", function () {
        if (!inp.checked) return;
        onSidebarSeed(String(s.seed));
      });
      lab.appendChild(inp);
      lab.appendChild(TV.el("span", "seed-item-no", String(s.seed)));
      lab.appendChild(TV.el("span", "seed-item-votes", s.B_votes_beta0 + " → " + s.B_votes_beta1));
      lab.appendChild(TV.diffEl(s.net_B_votes, { title: "B 票差（β1 − β0）" }));
      list.appendChild(lab);
    });
    if (list.scrollTop !== undefined) list.scrollTop = savedScroll;
    var total = document.getElementById("seed-index-total");
    TV.clear(total);
    var d = overviewState.data.direction_counts;
    total.appendChild(TV.el("span", "diff pos", "正 " + d.positive));
    total.appendChild(document.createTextNode(" / "));
    total.appendChild(TV.el("span", "diff zero", "零 " + d.zero));
    total.appendChild(document.createTextNode(" / "));
    total.appendChild(TV.el("span", "diff neg", "负 " + d.negative));
  }

  function updateSeedIndexHighlight() {
    if (!overviewState.data) return;
    var selSeed = currentSeedHighlight();
    var list = document.getElementById("seed-index-list");
    if (!list) return;
    list.querySelectorAll(".seed-item").forEach(function (lab) {
      var inp = lab.querySelector("input");
      var isSel = inp && String(inp.value) === String(selSeed);
      lab.classList.toggle("sel", !!isSel);
      if (inp) inp.checked = !!isSel;
    });
  }

  function loadOverviewGlobal() {
    if (overviewState.promise) return overviewState.promise;
    overviewState.error = null;
    var ch = createChannel();
    overviewState.promise = api("/api/overview", ch).then(function (data) {
      overviewState.data = data;
      renderSeedIndex();
      return data;
    }).catch(function (err) {
      overviewState.error = err;
      overviewState.promise = null; /* 失敗後可重試 */
      var list = document.getElementById("seed-index-list");
      if (list) {
        TV.clear(list);
        list.appendChild(TV.el("div", "error-line", "种子索引加载失败：" + err.message));
      }
      throw err;
    });
    return overviewState.promise;
  }

  function closeMobileNav() {
    var sidebar = document.getElementById("sidebar");
    var scrim = document.getElementById("scrim");
    if (!sidebar) return;
    sidebar.classList.remove("open");
    if (scrim) scrim.classList.add("hidden");
  }

  function onSidebarSeed(seed) {
    if (typeof window.innerWidth === "number" && window.innerWidth <= 780) closeMobileNav();
    if (state.view === "home") {
      homeState.seed = String(seed);
      renderSeedIndex();
      if (TV.views.home._onSeedSelect) TV.views.home._onSeedSelect();
    } else {
      TV.setHash("#/seed/" + seed);
    }
  }

  /* ---------- 首頁視圖 ----------
     桌面：短說明（兩三行）置頂；主區「角色星圖｜當前 seed 末輪 B 票比較」左右並排
     （只有窄頁才上下堆）；下方克制快捷入口（三案例 + 四個固定角色）；20 對總表預設收起。
     20 種子單選索引在全局 #sidebar（不再在右內容放第二根左欄）。 */
  var homeState = { seed: "2", beta: 0, t: 10 };

  TV.views.home = {
    render: function (viewEl, ctx) {
      viewEl.classList.add("fade-in");
      homeState.seed = "2";
      homeState.beta = 0;
      homeState.t = 10;
      this.ctx = ctx;
      this.overview = null;
      this.network = null;
      this.map = null;
      this.mapWrap = null;
      this._build(viewEl);
    },
  };

  var H = TV.views.home;

  H._build = function (viewEl) {
    var self = this;

    /* 短說明（兩三行） */
    var hero = TV.el("section", "home-hero");
    hero.appendChild(TV.el("h2", null, "20 个种子对的冻结只读总览"));
    hero.appendChild(TV.el("p", "hero-para",
      "120 个规则角色在 10 轮内交换 9 张卡；比较均等获取与信息反馈两种条件。" +
      "q=1 是合成假设：收到新卡一律采纳，不等于现实相信。" +
      "本页只读既有 20 个种子对的冻结结果，不重新运行模拟。"));
    viewEl.appendChild(hero);

    /* 主區：角色星圖 | 當前 seed 末輪 B 票比較（桌面左右並排） */
    var main = TV.el("section", "panel home-main");

    /* 角色訊息網卡 */
    var mapCard = TV.el("div", "home-card");
    var mapTitleRow = TV.el("div", "panel-title-row");
    mapTitleRow.appendChild(TV.el("h2", null, "所选 seed 的角色消息网（真实 trace）"));
    mapCard.appendChild(mapTitleRow);

    var netCtl = TV.el("div", "settings-row");
    var betaBtns = [];
    [0, 1].forEach(function (b) {
      var btn = TV.el("button", "seg-btn" + (b === homeState.beta ? " on" : ""), TV.label("beta" + b));
      btn.type = "button";
      btn.setAttribute("aria-pressed", b === homeState.beta ? "true" : "false");
      btn.addEventListener("click", function () {
        homeState.beta = b;
        betaBtns.forEach(function (x) {
          var on = x === btn;
          x.classList.toggle("on", on);
          x.setAttribute("aria-pressed", on ? "true" : "false");
        });
        self._loadNetwork();
      });
      betaBtns.push(btn);
      netCtl.appendChild(btn);
    });
    var tSlider = document.createElement("input");
    tSlider.type = "range";
    tSlider.min = "0"; tSlider.max = "10"; tSlider.step = "1"; tSlider.value = String(homeState.t);
    tSlider.setAttribute("aria-label", "首页轮次滑杆 t0..t10");
    tSlider.addEventListener("input", function () {
      homeState.t = parseInt(tSlider.value, 10);
      self.elements.netRoundBadge.textContent = "t" + homeState.t;
      self._loadNetwork();
    });
    var netRoundBadge = TV.el("span", "round-badge", "t" + homeState.t);
    netCtl.appendChild(tSlider);
    netCtl.appendChild(netRoundBadge);
    netCtl.appendChild(TV.el("span", "faint", "点星点进该角色详情"));
    mapCard.appendChild(netCtl);

    var mapBox = TV.el("div", "home-map");
    mapCard.appendChild(mapBox);
    mapCard.appendChild(TV.el("div", "map-legend", "加载中…"));

    /* B 票對照卡（固定 t10 末輪） */
    var votesCard = TV.el("div", "home-card");
    var votesTitleRow = TV.el("div", "panel-title-row");
    votesTitleRow.appendChild(TV.el("h2", null, "B 票对照（t10 末轮，不随上方时点变动）"));
    votesCard.appendChild(votesTitleRow);
    var votesBox = TV.el("div", "home-votes");
    votesCard.appendChild(votesBox);

    main.appendChild(mapCard);
    main.appendChild(votesCard);
    viewEl.appendChild(main);

    /* 快捷入口（克制）：三案例 + 四個固定角色 */
    var quick = TV.el("section", "panel home-quick");
    quick.appendChild(TV.el("h2", null, "快捷入口"));
    var quickRow = TV.el("div", "quick-row");
    quick.appendChild(quickRow);
    viewEl.appendChild(quick);

    /* 20 對總表：預設收起 */
    var tableWrap = TV.el("details", "collapsible");
    var summary = TV.el("summary", null, "20 对总表（加载后显示正／零／负统计）");
    tableWrap.appendChild(summary);
    var tableBody = TV.el("div", "coll-body");
    tableWrap.appendChild(tableBody);
    viewEl.appendChild(tableWrap);

    this.elements = {
      mapBox: mapBox, votesBox: votesBox, quickRow: quickRow,
      tableBody: tableBody, tableSummary: summary,
      netRoundBadge: netRoundBadge, tSlider: tSlider, mapLegend: mapCard.querySelector(".map-legend"),
    };
    this._loadOverview();
    this._loadNetwork();
  };

  /* 首頁與側欄共用全局 overview（只取一次）；頁面已切走時只保留側欄、不渲染已卸載 DOM */
  H._loadOverview = function () {
    var self = this;
    var session = this.ctx.session;
    loadOverviewGlobal().then(function (data) {
      if (session !== pageSession) return;
      self.overview = data;
      self._renderVotes();
      self._renderQuick();
      self._renderTable();
    }).catch(function (err) {
      if (session !== pageSession) return;
      TV.showErrorLine(self.elements.votesBox, err.message);
    });
  };

  /* 側欄點選種子（首頁路徑）：同步 B 票對照 + 重新取真實 network */
  H._onSeedSelect = function () {
    this._renderVotes();
    this._loadNetwork();
  };

  H._loadNetwork = function () {
    var self = this;
    var ctx = this.ctx;
    var want = { seed: homeState.seed, beta: homeState.beta, t: homeState.t };
    /* 在途目标：与已渲染 map 不符时禁止进入，防「控件 t0 而旧地图进 t0」 */
    self._pendingNetwork = want;
    ctx.api("/api/network?seed=" + encodeURIComponent(homeState.seed) +
      "&beta=" + homeState.beta + "&t=" + homeState.t, "network", want,
      function (data) {
        if (self._pendingNetwork === want) self._pendingNetwork = null;
        self.network = data;
        self._ensureMap();
        self.map.render(data, {});
        self.elements.mapLegend.textContent =
          "节点位置仅排版；连线是 t" + data.t + " 该轮实际消息，不代表社交关系。" +
          "冷白点＝该轮投 A，蓝白点＝投 B。";
      }, function (err) {
        if (self._pendingNetwork === want) self._pendingNetwork = null;
        self.elements.mapLegend.textContent = "";
        TV.showErrorLine(self.elements.mapBox, err.message);
      });
  };

  H._ensureMap = function () {
    if (this.map) return;
    var self = this;
    this.mapWrap = TV.el("div", "home-map-wrap");
    this.elements.mapBox.appendChild(this.mapWrap);
    this.map = TV.StarMap.create(this.mapWrap, {
      onSelect: function (role) {
        /* 星图单击：页内沉浸转场（motion 协调）；无 motion 时退回普通路由 */
        if (TV.motion && TV.motion.enter) {
          var pending = self._pendingNetwork;
          var rendered = self.map && self.map.network;
          if (pending && rendered &&
              (String(pending.seed) !== String(rendered.seed) ||
               String(pending.beta) !== String(rendered.beta) ||
               String(pending.t) !== String(rendered.t))) {
            /* 切轮/切条件网络在途：禁止从旧地图错误进入新时点（锁定显示旧时点） */
            self.elements.mapLegend.textContent = "轮次/条件切换中，请稍候再点星点。";
            return;
          }
          TV.motion.enter(self.map, role);
        }
        else { TV.setHash("#/seed/" + homeState.seed + "/role/" + role); }
      },
    });
  };

  /* 選中種子 B 票對照（t10 末輪固定）：0–120 尺度兩條獨立灰階條 + 條件名/票數 + 紅綠差 */
  H._renderVotes = function () {
    var box = this.elements.votesBox;
    TV.clear(box);
    var bySeed = {};
    this.overview.seeds.forEach(function (s) { bySeed[s.seed] = s; });
    var s = bySeed[homeState.seed];
    if (!s) { box.appendChild(TV.el("div", "loading-line", "无此种子数据")); return; }
    var head = TV.el("div", "bar-head");
    head.appendChild(TV.el("span", "bar-seed-name", "seed " + s.seed + "（t10）"));
    head.appendChild(TV.el("span", "bar-seed-votes",
      s.B_votes_beta0 + " → " + s.B_votes_beta1 + " B 票"));
    head.appendChild(TV.diffEl(s.net_B_votes, { title: "B 票差（β1 − β0）" }));
    box.appendChild(head);

    var row0 = TV.el("div", "bar-row-dual");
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
      "两条灰阶条各自独立、对齐同一 0–120 尺度；差值红绿只辨方向，不代表现实好坏。"));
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
      var kind = entry.kind === "positive" ? "正差" : entry.kind === "negative" ? "负差" : "零差";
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
      ["2", "role-01", "负差案例"],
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
    summary.textContent = "20 对总表（正 " + d.positive + " / 零 " + d.zero +
      " / 负 " + d.negative + "）— 点行进种子探索";
    var scroll = TV.el("div", "table-scroll");
    var table = document.createElement("table");
    table.className = "grid";
    table.setAttribute("aria-label", "20 对种子摘要");
    var thead = document.createElement("thead");
    var tr = document.createElement("tr");
    ["seed", "均等获取 B 票", "信息反馈 B 票", "B 票差", "方向", "群体选择"].forEach(function (h) {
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
      var dirText = s.direction === "positive" ? "正差" : s.direction === "negative" ? "负差" : "零差";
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
    renderSeedIndex(); /* 側欄索引外殼（overview 到達後填充） */
    loadOverviewGlobal();
    applyHash();
    var footer = document.getElementById("footer-note");
    footer.textContent = "收到不等于现实相信；q=1 收到新卡皆采纳是合成模型假设。节点位置仅排版，连线是该轮实际消息，不代表社交关系。";
  });
})();
