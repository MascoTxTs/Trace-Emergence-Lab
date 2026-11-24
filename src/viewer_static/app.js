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

  /* ---------- 阶段⑥ QA 显式验证注入层（仅 imm-debug=qa 且显式 sessionStorage 标记时生效；正常用户零影响） ----------
     目的：区分「debug 注入」与「实际 OS/硬件」。注入层只改变环境输入
       （canvas.getContext 返回 null = 设备无 WebGL；matchMedia 受控返回 = 系统 prefers-reduced-motion），
     生产分支（starmap.js 工厂回退 createLegacy / motion.js initReduced→applyReduced）完全不感知来源，
     真实 OS/硬件条件走完全相同的生产代码路径。 */
  var QA_INJECT = { noWebgl: false, reducedSim: false };
  (function qaInjectInit() {
    try {
      var isQa = /[?&]imm-debug=qa([&#]|$)/.test(String(location.href));
      if (!isQa) return;
      var mk = false, mr = false;
      try { mk = sessionStorage.getItem("tv-qa-no-webgl") === "1"; } catch (e1) { /* 忽略 */ }
      try { mr = sessionStorage.getItem("tv-qa-reduced-sim") === "1"; } catch (e2) { /* 忽略 */ }
      QA_INJECT.noWebgl = !!mk;
      QA_INJECT.reducedSim = !!mr;
      if (mk) {
        var origGetCtx = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (type) {
          var t = String(type || "");
          if (t === "webgl" || t === "webgl2" || t === "experimental-webgl") return null; /* 设备无 WebGL 同款环境输入 */
          return origGetCtx.apply(this, arguments);
        };
      }
      if (mr) {
        /* 受控 prefers-reduced-motion：motion.js initReduced（本文件之后加载）拿到的 mq 为受控对象，
           注册的 change 监听由 __tvQaSetReduced 派发 → 生产 applyReduced 链路与真实 OS 切换完全一致 */
        var realMM = window.matchMedia ? window.matchMedia.bind(window) : null;
        var rq = "(prefers-reduced-motion: reduce)";
        var ctl = { matches: realMM ? !!(realMM(rq) && realMM(rq).matches) : false, listeners: [] };
        ctl.mql = {
          matches: ctl.matches, media: rq,
          addEventListener: function (type, fn) { if (type === "change") ctl.listeners.push(fn); },
          removeEventListener: function (type, fn) {
            if (type !== "change") return;
            var i = ctl.listeners.indexOf(fn); if (i >= 0) ctl.listeners.splice(i, 1);
          },
        };
        window.matchMedia = function (q) {
          if (String(q) === rq) return ctl.mql; /* 受控查询 */
          return realMM ? realMM(q) : { matches: false, media: String(q), addEventListener: function () {}, removeEventListener: function () {} };
        };
        window.__tvQaSetReduced = function (on) {
          on = !!on;
          if (ctl.mql.matches === on) return false;
          ctl.mql.matches = on;
          for (var i = 0; i < ctl.listeners.length; i++) {
            try { ctl.listeners[i]({ matches: on, media: rq }); } catch (e3) { /* 忽略 */ }
          }
          return true;
        };
      }
    } catch (e) { /* QA 注入失败不阻断页面 */ }
    try { window.__tvQaInjectState = { noWebgl: QA_INJECT.noWebgl, reducedSim: QA_INJECT.reducedSim }; } catch (e5) { /* 忽略 */ }
  })();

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

    /* 首屏导览条：收起/展开，状态记 localStorage（tv.onboard，默认展开） */
    var onboard = document.getElementById("onboard");
    var onboardToggle = document.getElementById("onboard-toggle");
    if (onboard && onboardToggle) {
      function setOnboardCollapsed(collapsed) {
        onboard.classList.toggle("collapsed", collapsed);
        onboardToggle.setAttribute("aria-expanded", collapsed ? "false" : "true");
        onboardToggle.setAttribute("aria-label", collapsed ? "展开导览" : "收起导览");
        onboardToggle.textContent = collapsed ? "展开 ▾" : "收起 ▴";
      }
      setOnboardCollapsed(readPref("tv.onboard", "") === "0");
      onboardToggle.addEventListener("click", function () {
        var next = !onboard.classList.contains("collapsed");
        setOnboardCollapsed(next);
        try { localStorage.setItem("tv.onboard", next ? "0" : "1"); } catch (e) { /* 忽略 */ }
      });
    }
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
          "冷白点＝该轮投 A，蓝白点＝投 B。拖拽旋转视角、滚轮缩放、右键拖拽平移、双击复位。";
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
    /* 调试验收面板复用真实总览 map（须在 map 创建后立即接线，不能在 onSelect 内，否则首次点击前无 map） */
    if (TV.motion && TV.motion.setOverviewMap) TV.motion.setOverviewMap(this.map);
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
  /* ========================================================================
     阶段⑥ QA 诊断面板（brief 第6项；仅显式 URL ?imm-debug=qa 或 #imm-debug=qa 创建，默认不存在）：
     - 可见只读诊断：renderer.info.memory / 当前相机 / 首 90 帧校准摘要 / 真实转场 perf 结果；
     - 「20 轮真实进出基线」：首轮前取基线，固定中档 + cinema full，真实 rAF 转场播放（不冻结/非调试采样），
       逐轮记录 renderer.info.memory，结束判定 geometries/textures 是否回到基线；
     - 「真实 context loss」：forceContextLoss 真实事件路径 → legacy 回退 + 接口代理自检。
     面板仅供外部只读验收操作与结果读取；正常页面不加载本面板，rAF 不受影响。 */
  function qaPanelEnabled() {
    try {
      var q = String((window.location && window.location.search) || "");
      var h = String((window.location && window.location.hash) || "");
      return q.indexOf("imm-debug=qa") >= 0 || h.indexOf("imm-debug=qa") >= 0;
    } catch (e) { return false; }
  }
  var qaPanelCreated = false; /* 创建标志：与 querySelector 双保险，防止重复创建（正常页面仅 boot 调一次） */
  function initQaPanel() {
    if (qaPanelCreated || document.querySelector(".tv-qa-panel")) return;
    qaPanelCreated = true;
    var panel = document.createElement("div");
    panel.className = "tv-qa-panel";
    panel.setAttribute("data-qa-panel", "stage6");
    panel.setAttribute("role", "group");
    panel.setAttribute("aria-label", "阶段⑥ QA 诊断面板（只读）");
    function el(tag, cls, text) {
      var d = document.createElement(tag);
      if (cls) d.className = cls;
      if (text != null) d.textContent = text;
      panel.appendChild(d);
      return d;
    }
    el("div", "tv-qa-title", "阶段⑥ QA 诊断（只读；imm-debug=qa）");
    var infoBox = el("div", "tv-qa-info");
    infoBox.setAttribute("data-role", "qa-info");
    var btnRow = el("div", "tv-qa-row");
    var btnBase = document.createElement("button");
    btnBase.className = "tv-qa-btn";
    btnBase.setAttribute("data-role", "qa-baseline");
    btnBase.textContent = "20 轮真实进出基线";
    btnRow.appendChild(btnBase);
    var btnLoss = document.createElement("button");
    btnLoss.className = "tv-qa-btn";
    btnLoss.setAttribute("data-role", "qa-contextloss");
    btnLoss.textContent = "真实 context loss";
    btnRow.appendChild(btnLoss);
    var btnRefresh = document.createElement("button");
    btnRefresh.className = "tv-qa-btn";
    btnRefresh.setAttribute("data-role", "qa-refresh");
    btnRefresh.textContent = "刷新诊断";
    btnRow.appendChild(btnRefresh);
    var btnGpu = document.createElement("button");
    btnGpu.className = "tv-qa-btn";
    btnGpu.setAttribute("data-role", "qa-gpufinish");
    btnGpu.textContent = "GPU finish 探针: 关";
    btnRow.appendChild(btnGpu);
    var btnNoWebgl = document.createElement("button");
    btnNoWebgl.className = "tv-qa-btn";
    btnNoWebgl.setAttribute("data-role", "qa-nowebgl");
    btnNoWebgl.textContent = QA_INJECT.noWebgl ? "清除无 WebGL 模拟（刷新）" : "模拟启动无 WebGL（刷新）";
    btnRow.appendChild(btnNoWebgl);
    var btnReduced = document.createElement("button");
    btnReduced.className = "tv-qa-btn";
    btnReduced.setAttribute("data-role", "qa-reducedsim");
    btnReduced.textContent = QA_INJECT.reducedSim ? "切换 reduced 模拟（运行时）" : "开启 reduced 注入（刷新）";
    btnRow.appendChild(btnReduced);
    /* 阶段1 交付步①：连线强度滑杆（edgeAlpha），实时生效 */
    var edgeRow = document.createElement("div");
    edgeRow.className = "tv-qa-row";
    var edgeLbl = document.createElement("span");
    edgeLbl.className = "tv-qa-label";
    edgeLbl.textContent = "连线强度 edgeAlpha：";
    edgeRow.appendChild(edgeLbl);
    var edgeSlider = document.createElement("input");
    edgeSlider.type = "range";
    edgeSlider.min = "0.04";
    edgeSlider.max = "1.0";
    edgeSlider.step = "0.01";
    edgeSlider.value = String((TV.motion && TV.motion.params && TV.motion.params.edgeAlpha) || 0.22);
    edgeSlider.setAttribute("data-role", "qa-edgealpha");
    edgeSlider.setAttribute("aria-label", "连线强度 edgeAlpha");
    var edgeVal = document.createElement("span");
    edgeVal.className = "tv-qa-value";
    edgeVal.textContent = edgeSlider.value;
    edgeSlider.addEventListener("input", function () {
      var v = TV.motion.setParam("edgeAlpha", parseFloat(edgeSlider.value));
      edgeSlider.value = String(v);
      edgeVal.textContent = String(v);
      var m = getMap();
      if (m && m.applyEdgeStrength) m.applyEdgeStrength();
    });
    edgeRow.appendChild(edgeSlider);
    edgeRow.appendChild(edgeVal);
    panel.appendChild(edgeRow);
    /* 阶段2 交付步②：方块大小滑杆（boxScale），实时缩放关系方块 + 触发小场景 resize */
    var boxRow = document.createElement("div");
    boxRow.className = "tv-qa-row";
    var boxLbl = document.createElement("span");
    boxLbl.className = "tv-qa-label";
    boxLbl.textContent = "方块大小 boxScale：";
    boxRow.appendChild(boxLbl);
    var boxSlider = document.createElement("input");
    boxSlider.type = "range";
    boxSlider.min = "0.7";
    boxSlider.max = "1.3";
    boxSlider.step = "0.05";
    boxSlider.value = String((TV.motion && TV.motion.params && TV.motion.params.boxScale) || 1.0);
    boxSlider.setAttribute("data-role", "qa-boxscale");
    boxSlider.setAttribute("aria-label", "方块大小 boxScale");
    var boxVal = document.createElement("span");
    boxVal.className = "tv-qa-value";
    boxVal.textContent = boxSlider.value;
    boxSlider.addEventListener("input", function () {
      var v = TV.motion.setParam("boxScale", parseFloat(boxSlider.value));
      boxSlider.value = String(v);
      boxVal.textContent = String(v);
      var m = getMap();
      if (m && m.applyBoxScale) m.applyBoxScale();
    });
    boxRow.appendChild(boxSlider);
    boxRow.appendChild(boxVal);
    panel.appendChild(boxRow);
    var logBox = el("pre", "tv-qa-log");
    logBox.setAttribute("data-role", "qa-log");
    document.body.appendChild(panel);
    /* 阶段⑥分阶段 profile：QA 面板存在即开启（lag/直方图/长帧归因/渲染帧分阶段计时）；stopQaPanel 恢复 */
    if (TV.motion && TV.motion.perf) TV.motion.perf.qaProfile = true;
    function getMap() {
      try { return TV.views && TV.views.home && TV.views.home.map ? TV.views.home.map : null; } catch (e) { return null; }
    }
    function log(msg) {
      var line = "[" + new Date().toISOString().slice(11, 23) + "] " + msg;
      logBox.textContent += line + "\n";
      logBox.scrollTop = logBox.scrollHeight;
      try { console.log("[qa] " + msg); } catch (e) { /* 忽略 */ }
    }
    function fmtPerf(p) {
      if (!p) return "无";
      return "frames=" + p.sample_count + " p50=" + p.p50 + "ms p95=" + p.p95 + "ms max=" + p.max + "ms >32ms=" + p.frames_over_32ms;
    }
    function refresh() {
      var map = getMap();
      var M = TV.motion;
      var rows = [];
        rows.push("渲染模式: " + (map ? (map._fallbackDone ? "legacy-fallback（已回退）" : "three3d") : "map 未就绪"));
        rows.push("QA注入: no-webgl=" + (QA_INJECT.noWebgl ? "ON（canvas.getContext(webgl*)→null，仅环境输入）" : "off")
          + " | reduced-sim=" + (QA_INJECT.reducedSim ? "ON（受控 matchMedia，生产 applyReduced 链路）" : "off")
          + "（注入层只改环境输入；生产回退/reduced 分支与真实 OS/硬件共用，不感知来源）");
        if (QA_INJECT.noWebgl && map) {
          var rm = "", fr = "";
          try { rm = map.container ? map.container.dataset.renderMode : ""; } catch (e1) { /* 忽略 */ }
          try { fr = map.container ? (map.container.dataset.fallbackReason || "") : ""; } catch (e2) { /* 忽略 */ }
          rows.push("启动无WebGL验证: 渲染模式=" + (rm || (map._fallbackDone ? "legacy-fallback" : "three3d"))
            + (fr ? " | 回退原因=" + fr : "")
            + " | motion.legacyFallback=" + (TV.motion && TV.motion.legacyFallback ? TV.motion.legacyFallback() : "不可读"));
        }
      rows.push("tier: eff=" + M.effTier() + " param=" + M.params.tier + "（QA 基线固定 mid）| cinema=" + M.params.cinema + " | reduced=" + M.reduced());
      var vw = (typeof window !== "undefined" && window.innerWidth) || 0, vh = (typeof window !== "undefined" && window.innerHeight) || 0;
      var dpr = (typeof window !== "undefined" && typeof window.devicePixelRatio === "number") ? window.devicePixelRatio : "n/a";
      rows.push("viewport: " + vw + "x" + vh + " DPR=" + dpr);
      if (map) {
        var ri = map.resourceInfo ? map.resourceInfo() : null;
        rows.push("renderer.info.memory: " + (ri ? ("geometries=" + ri.geometries + " textures=" + ri.textures) : "不可用（已回退/无渲染器）"));
        try {
          var gl = map.renderer && map.renderer.getContext ? map.renderer.getContext() : null;
          if (gl && gl.getParameter) {
            var dbg = gl.getExtension ? gl.getExtension("WEBGL_debug_renderer_info") : null;
            rows.push("WebGL: " + (gl.getParameter(gl.VERSION) || "未知版本") +
              (dbg ? " | " + gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) + " / " + gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : "（renderer 信息不可用）") +
              " | maxTextureSize=" + gl.getParameter(gl.MAX_TEXTURE_SIZE));
          }
        } catch (e) { rows.push("WebGL: 环境信息不可读"); }
        try {
          var cam = map.camera;
          if (cam) rows.push("相机: pos=(" + cam.position.x.toFixed(2) + "," + cam.position.y.toFixed(2) + "," + cam.position.z.toFixed(2) + ") zoom=" + map.zoom);
        } catch (e) { rows.push("相机: 不可用"); }
        try {
          var c = map.calibration();
          var s = c.summary;
          rows.push("首90帧校准: done=" + c.done + " collected=" + c.collected + (s ? (" p50=" + s.p50 + "ms p95=" + s.p95 + "ms max=" + s.max + "ms tier=" + s.tier + "（" + s.note + "）") : ""));
        } catch (e) { rows.push("首90帧校准: 不可用"); }
      }
      try {
        var tr = M.perf.transitionResults;
        rows.push("perf.enter: " + fmtPerf(tr.enter));
        rows.push("perf.exit: " + fmtPerf(tr.exit));
        rows.push("perf.travel: " + fmtPerf(tr.travel));
        var cs = TV.motion.curtainStats || { draws: 0, skipped: 0, ms: 0 };
        rows.push("curtain(真实计时): draws=" + cs.draws + " skipped=" + cs.skipped + " ms=" + Number(cs.ms).toFixed(1) + " avg=" + (cs.draws ? (cs.ms / cs.draws).toFixed(2) : "0") + "ms（幕布 ≤60fps 限频；rAF 采样保持原始频率）");
      } catch (e) { rows.push("perf: 不可用"); }
      try {
        var P = M.perf;
        var pctOf = function (arr, p) {
          if (!arr.length) return 0;
          var s = arr.slice().sort(function (a, b) { return a - b; });
          return Math.round(s[Math.min(s.length - 1, Math.floor(s.length * p))] * 100) / 100;
        };
        if (P && P.frameStages && P.frameStages.hist.length) {
          var h = P.frameStages.hist;
          var pickf = function (k) { return h.map(function (x) { return x[k]; }).filter(function (v) { return typeof v === "number"; }); };
          var drv = pickf("t_drive"), prj = pickf("t_proj"), rnd = pickf("t_render"), dom = pickf("t_dom");
          rows.push("profile(转场渲染帧分阶段CPU): n=" + h.length +
            " | drive p50=" + pctOf(drv, 0.5) + "/p95=" + pctOf(drv, 0.95) +
            " | proj p50=" + pctOf(prj, 0.5) + "/p95=" + pctOf(prj, 0.95) +
            " | render提交 p50=" + pctOf(rnd, 0.5) + "/p95=" + pctOf(rnd, 0.95) + "/max=" + pctOf(rnd, 1) +
            " | dom p50=" + pctOf(dom, 0.5) + "/p95=" + pctOf(dom, 0.95));
          var gpuF = h.filter(function (x) { return x.t_gpu != null; }).map(function (x) { return x.t_gpu; });
          rows.push("gpu(finish探针): " + (gpuF.length
            ? ("n=" + gpuF.length + " p50=" + pctOf(gpuF, 0.5) + "/p95=" + pctOf(gpuF, 0.95) + "/max=" + pctOf(gpuF, 1) + "ms（含CPU提交+GPU完成；探针期间数据不作正式perf结论）")
            : "未开启（点「GPU finish 探针」按钮后重跑转场采样）"));
        } else {
          rows.push("profile: 转场期间暂无渲染帧分阶段数据（跑一次转场后显示）");
        }
        var lf = (P && P.longframes) ? P.longframes : [];
        rows.push("longframes(>32ms归因,最近3条): " + (lf.length
          ? JSON.stringify(lf.slice(-3))
          : "无（本页加载以来尚无 >32ms 转场间隔）"));
        try {
          var gq = map && map.renderer && map.renderer.getContext
            ? map.renderer.getContext().getExtension("EXT_disjoint_timer_query_webgl2") : null;
          rows.push("GPU timer query: " + (gq ? "EXT_disjoint_timer_query_webgl2 可用" : "EXT_disjoint_timer_query_webgl2 不可用（用 GPU finish 探针归因）"));
        } catch (e2) { rows.push("GPU timer query: 不可读"); }
      } catch (e) { rows.push("profile: 不可用"); }
      infoBox.textContent = rows.join("\n");
      return map;
    }
    function waitFor(cond, timeoutMs) {
      return new Promise(function (resolve) {
        var t0 = Date.now();
        (function poll() {
          var ok = false;
          try { ok = !!cond(); } catch (e) { ok = false; }
          if (ok) return resolve(true);
          if (Date.now() - t0 > (timeoutMs || 15000)) return resolve(false);
          setTimeout(poll, 100);
        })();
      });
    }
    var running = false;
    btnRefresh.addEventListener("click", refresh);
    btnGpu.addEventListener("click", function () {
      if (!TV.motion || !TV.motion.perf) { log("perf 不可用，GPU 探针失败"); return; }
      var P = TV.motion.perf;
      P.gpuFinishProbe = !P.gpuFinishProbe;
      btnGpu.textContent = "GPU finish 探针: " + (P.gpuFinishProbe ? "开" : "关");
      log("GPU finish 探针 " + (P.gpuFinishProbe
        ? "开启：此后每个渲染帧 render 后强制 gl.finish()，量化真实 GPU 帧耗（含提交）。注意：探针期间正式 perf 会变慢，其数据只作归因，不作通过/失败结论。"
        : "关闭：渲染恢复异步提交（正常路径）。"));
    });
    btnNoWebgl.addEventListener("click", function () {
      /* 启动无 WebGL 验证：注入层只把 canvas.getContext(webgl*) 置 null（与设备无 WebGL 同款环境输入），
         生产 starmap.js 工厂 → _initThree 抛错 → createLegacy 回退走真实分支（不感知来源） */
      try {
        if (QA_INJECT.noWebgl) {
          sessionStorage.removeItem("tv-qa-no-webgl");
          log("已清除无 WebGL 模拟标记，刷新后恢复 3D 渲染（生产分支不感知注入）");
        } else {
          sessionStorage.setItem("tv-qa-no-webgl", "1");
          log("已设置无 WebGL 模拟标记，刷新后以「设备无 WebGL」同款环境输入启动 → 走生产回退分支");
        }
        location.reload();
      } catch (e) { log("无 WebGL 模拟切换失败: " + (e && e.message)); }
    });
    btnReduced.addEventListener("click", function () {
      if (!QA_INJECT.reducedSim) {
        try {
          sessionStorage.setItem("tv-qa-reduced-sim", "1");
          log("已开启 reduced 注入标记，刷新后 motion.js initReduced 拿到受控 mq；再点本按钮可运行时切换（生产 applyReduced 链路）");
          location.reload();
        } catch (e) { log("reduced 注入开启失败: " + (e && e.message)); }
        return;
      }
      if (typeof window.__tvQaSetReduced !== "function") { log("受控 mq 不可用（注入未生效）"); return; }
      /* 即时派发（r12）：转场进行中也立即触发生产 change（initReduced→applyReduced 走 jumpToEnd
         语义，与真实 OS 转场中切换完全一致）——不延迟到动画完成，可验收「转场进行中开启」。
         操作建议：焦点置按钮后用 Enter 键触发，避免点按引入快进干扰。 */
      var cur = !!(window.matchMedia("(prefers-reduced-motion: reduce)") || {}).matches;
      var changed = window.__tvQaSetReduced(!cur);
      btnReduced.textContent = "切换 reduced 模拟（运行时, 当前:" + (changed ? (!cur ? "on" : "off") : cur) + "）";
      log("reduced 模拟切换 " + (changed ? "→ " + (!cur ? "on：生产 initReduced change 监听→applyReduced（300ms 淡入淡出、动态停、转场中走 jumpToEnd）" : "→ off：恢复全动效") : "未变化"));
    });
    btnBase.addEventListener("click", function () {
      if (running) { log("已有 QA 任务运行中，忽略重复点击"); return; }
      var map = getMap();
      if (!map) { log("map 未就绪，稍后重试"); return; }
      if (map._fallbackDone) { log("已回退 legacy，3D 基线不可用（刷新诊断可看 legacy 状态）"); return; }
      running = true;
      btnBase.disabled = true;
      Promise.resolve().then(function () {
        var M = TV.motion;
        /* 首次基线门槛：本页面必须没有任何进入记录（当前处于详情中，或已有 enter 转场采样，都算“已进入过”） */
        if (M.active() || (M.perf && M.perf.transitionResults && M.perf.transitionResults.enter)) {
          log("基线中止：当前页面已有进入详情记录，不再是“首次进入前”基线。请刷新页面（保留 ?imm-debug=qa）后重新点击本按钮。");
          running = false;
          btnBase.disabled = false;
          return;
        }
        /* 固定中档（brief：避免自动档改变资源混淆）+ cinema full；等 mid 实际生效并完成一次正常渲染后再取基线 */
        M.setParam("tier", "mid");
        M.setParam("cinema", "full");
        waitFor(function () { return M.effTier() === "mid"; }, 8000).then(function (tierOk) {
          if (!tierOk) { log("tier=mid 未在 8s 内生效，中止"); running = false; btnBase.disabled = false; return; }
          requestAnimationFrame(function () {
            requestAnimationFrame(function () {
              var base = map.resourceInfo();
              log("基线（首次进入前，tier=mid 已生效并渲染一帧后，cinema=full）: " + JSON.stringify(base));
              var roles = (map.network && map.network.nodes || []).map(function (n) { return n.role; });
              if (!roles.length) { log("network 无节点，中止"); running = false; btnBase.disabled = false; return; }
              var rounds = [];
              var i = 0;
              function step() {
                if (i >= 20) {
                  var last = rounds[rounds.length - 1];
                  var p95over = 0, maxEnterP95 = 0, maxExitP95 = 0;
                  rounds.forEach(function (r) {
                    if ((r.enter && r.enter.p95 > 32) || (r.exit && r.exit.p95 > 32)) p95over++;
                    if (r.enter) maxEnterP95 = Math.max(maxEnterP95, r.enter.p95 || 0);
                    if (r.exit) maxExitP95 = Math.max(maxExitP95, r.exit.p95 || 0);
                  });
                  var result = {
                    baseline_before_first_enter: base,
                    rounds: rounds,
                    last_after_20: last,
                    geometries_back_to_baseline: !!last && !!base && last.geometries === base.geometries,
                    textures_back_to_baseline: !!last && !!base && last.textures === base.textures,
                    p95_over_32ms_rounds: p95over,
                    max_enter_p95_ms: maxEnterP95,
                    max_exit_p95_ms: maxExitP95,
                    fixed_tier: "mid",
                    cinema: "full",
                    note: "真实 rAF 20 轮 full 进入/退出（真实转场时长播放，未冻结/非调试采样），首轮前取基线；每轮记录真实 enter/exit 转场摘要，perf 如实记录、不修改 32ms 阈值",
                  };
                  log("RESULT-BASELINE " + JSON.stringify(result));
                  log("结论: geometries 回基线=" + result.geometries_back_to_baseline + "，textures 回基线=" + result.textures_back_to_baseline + "；真实 perf: enter 最大 p95=" + maxEnterP95 + "ms、exit 最大 p95=" + maxExitP95 + "ms、p95>32ms 轮数 " + p95over + "/20（如实记录，不改阈值）");
                  running = false;
                  btnBase.disabled = false;
                  refresh();
                  return;
                }
                var role = roles[i % roles.length];
                i += 1;
                /* enter 成功路径无返回值（undefined）：完成与否以真实状态为准（active 且非 busy），仅显式 false / 异常算同步失败 */
                var syncFail = false;
                try { syncFail = (M.enter(map, role) === false); } catch (e) { syncFail = true; log("第 " + i + " 轮 enter 异常: " + (e && e.message)); }
                if (syncFail) { log("第 " + i + " 轮 enter 同步失败，中止"); running = false; btnBase.disabled = false; return; }
                waitFor(function () { return M.active() && !M.busy(); }, 15000).then(function (entered) {
                  if (!entered) { log("第 " + i + " 轮进入未在 15s 内完成，中止"); running = false; btnBase.disabled = false; return; }
                  var pe = (M.perf && M.perf.transitionResults) ? M.perf.transitionResults.enter : null; /* 本场 enter 真实摘要（exit 开始前取，无覆盖竞态） */
                  M.exit(false);
                  waitFor(function () { return !M.active() && !M.busy(); }, 15000).then(function (exited) {
                    if (!exited) { log("第 " + i + " 轮退出未在 15s 内完成，中止"); running = false; btnBase.disabled = false; return; }
                    var px = (M.perf && M.perf.transitionResults) ? M.perf.transitionResults.exit : null; /* 本场 exit 真实摘要 */
                    var info = map.resourceInfo();
                    var pick = function (s) { return s ? { sample_count: s.sample_count, p50: s.p50, p95: s.p95, max: s.max, frames_over_32ms: s.frames_over_32ms } : null; };
                    /* 阶段⑥分阶段归因（QA profile）：每轮转场后输出 lag/直方图/长帧明细（只读事实，不预设结论） */
                    var attr = function (s, name) {
                      if (!s) return;
                      var parts = [];
                      if (s.lag_p50 != null) parts.push("lag p50=" + s.lag_p50 + "/p95=" + s.lag_p95 + "/max=" + s.lag_max);
                      if (s.interval_hist_ms) parts.push("hist[" + s.interval_hist_ms.join(" ") + "]");
                      if (s.longframes && s.longframes.length) parts.push("longframes=" + JSON.stringify(s.longframes.slice(0, 4)));
                      if (parts.length) log("第 " + i + " 轮 " + name + " 归因: " + parts.join(" | "));
                    };
                    attr(pe, "enter"); attr(px, "exit");
                    var rec = { round: i, geometries: info.geometries, textures: info.textures, enter: pick(pe), exit: pick(px) };
                    rounds.push(rec);
                    log("第 " + i + "/20 轮完成: " + JSON.stringify(rec));
                    setTimeout(step, 150);
                  });
                });
              }
              step();
            });
          });
        });
      });
    });
    btnLoss.addEventListener("click", function () {
      if (running) { log("已有 QA 任务运行中，忽略重复点击"); return; }
      var map = getMap();
      if (!map) { log("map 未就绪"); return; }
      if (map._fallbackDone) { log("已处于 legacy-fallback，无需再次触发"); return; }
      running = true;
      btnLoss.disabled = true;
      var before = { renderMode: "three3d", resource: map.resourceInfo(), calib: (map.calibration() || {}).summary || null };
      log("触发前状态: " + JSON.stringify(before));
      var ok = map.forceLoseContext();
      log("forceContextLoss: " + ok + "（真实 WebGL context loss 事件路径）");
      waitFor(function () { return !!map._legacyInst; }, 8000).then(function (fb) {
        setTimeout(function () {
          var wrapEl = document.querySelector(".home-map-wrap");
          var checks = {
            renderMode: wrapEl && wrapEl.dataset ? (wrapEl.dataset.renderMode || "") : "unknown",
            fallbackReason: wrapEl && wrapEl.dataset ? (wrapEl.dataset.fallbackReason || "") : "",
            motionLegacyFallback: TV.motion.legacyFallback(),
            motionCleared: !TV.motion.active() && !TV.motion.busy(),
            bodyUnlocked: !document.body.classList.contains("imm-lock"),
            proxyRenderOk: (function () { try { map.render(map.network, {}); return true; } catch (e) { return false; } })(),
            proxySelectOk: (function () { try { map.setSelected((map.network.nodes[0] || {}).role || null); return true; } catch (e) { return false; } })(),
            proxyFocusOk: (function () { try { var r = (map.network.nodes[0] || {}).role; map.beginFocus(r, 0); map.endFocus(r, 0, null); return true; } catch (e) { return false; } })(),
            threeCanvasRemoved: !map._oldCanvas || !map._oldCanvas.parentNode, /* 回退后 map.canvas 已指向 legacy 画布，旧 3D 画布用 _oldCanvas 区分 */
            legacyCanvasUsable: !!(map.canvas && map._legacyInst && map.canvas === map._legacyInst.canvas && map.canvas.parentNode), /* 公开 canvas 现指连接中的 legacy 画布 */
            fallbackDone: !!map._fallbackDone,
          };
          log("RESULT-CONTEXTLOSS " + JSON.stringify(checks));
          log("回退自检: " + (checks.proxyRenderOk && checks.proxySelectOk && checks.proxyFocusOk && checks.threeCanvasRemoved && checks.legacyCanvasUsable && checks.motionLegacyFallback ? "全部通过" : "存在未通过项，见上行 JSON"));
          running = false;
          btnLoss.disabled = false;
          refresh();
        }, 500);
      });
    });
    refresh();
    var qaTimer = setInterval(refresh, 1000);
    /* 测试/清理用：停止诊断刷新并移除面板（正常页面流程不调用） */
    TV.stopQaPanel = function () {
      try { clearInterval(qaTimer); } catch (e) { /* 忽略 */ }
      try { if (panel.parentNode) panel.parentNode.removeChild(panel); } catch (e) { /* 忽略 */ }
      /* 复位创建标志：面板已移除，允许后续再建（测试/诊断反复开关的幂等语义） */
      qaPanelCreated = false;
      /* 恢复 profile 状态：QA 面板移除后渲染路径回到零开销 */
      try {
        if (TV.motion && TV.motion.perf) { TV.motion.perf.qaProfile = false; TV.motion.perf.gpuFinishProbe = false; }
      } catch (e) { /* 忽略 */ }
    };
    log("QA 面板就绪：点击「20 轮真实进出基线」或「真实 context loss」；诊断区每秒刷新。");
  }
  TV.initQaPanel = initQaPanel;

  document.addEventListener("DOMContentLoaded", function () {
    applyTheme();
    applyText();
    bindChrome();
    bindSettings();
    renderSeedIndex(); /* 側欄索引外殼（overview 到達後填充） */
    loadOverviewGlobal();
    applyHash();
    if (qaPanelEnabled()) initQaPanel(); /* 阶段⑥ QA 诊断面板：仅显式 ?imm-debug=qa / #imm-debug=qa 加载 */
    var footer = document.getElementById("footer-note");
    footer.textContent = "收到不等于现实相信；q=1 收到新卡皆采纳是合成模型假设。节点位置仅排版，连线是该轮实际消息，不代表社交关系。";
  });
})();
