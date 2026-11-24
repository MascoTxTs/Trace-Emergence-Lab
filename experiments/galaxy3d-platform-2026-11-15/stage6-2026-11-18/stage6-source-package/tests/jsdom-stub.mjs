/* 最小 DOM stub：讓檢視頁 7 個 JS 檔可在 Node 中載入並互動（不做真實排版）。 */
export function makeDom() {
  const listeners = {};

  class ClassList {
    constructor() { this._set = new Set(); }
    add(...names) { names.forEach((n) => this._set.add(n)); }
    remove(...names) { names.forEach((n) => this._set.delete(n)); }
    toggle(name, on) {
      if (on === undefined) {
        if (this._set.has(name)) { this._set.delete(name); return false; }
        this._set.add(name); return true;
      }
      if (on) this._set.add(name); else this._set.delete(name);
      return !!on;
    }
    contains(name) { return this._set.has(name); }
    toString() { return [...this._set].join(" "); }
  }

  class El {
    constructor(tag) {
      this.tagName = (tag || "div").toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.classList = new ClassList();
      this.dataset = {};
      this.style = {};
      this.attributes = {};
      this.listeners = {};
      this._text = "";
      this.value = "";
      this.checked = false;
      this.type = "button";
      this._name = "";
      this.tabIndex = -1;
      this.open = false;
      this.min = ""; this.max = ""; this.step = "";
      this._scrollHeight = undefined;   /* 可手动设置以模拟内容自然高度（stub 不做真实布局） */
      this._offsetHeight = undefined;
    }
    get scrollHeight() { return this._scrollHeight !== undefined ? this._scrollHeight : (this._offsetHeight !== undefined ? this._offsetHeight : 0); }
    set scrollHeight(v) { this._scrollHeight = v; }
    get offsetHeight() { return this._offsetHeight !== undefined ? this._offsetHeight : (this._scrollHeight !== undefined ? this._scrollHeight : 0); }
    set offsetHeight(v) { this._offsetHeight = v; }
    set name(v) { this._name = String(v); this.attributes.name = String(v); }
    get name() { return this.attributes.name !== undefined ? this.attributes.name : this._name; }
    set className(v) {
      this.attributes.class = v;
      this.classList = new ClassList();
      String(v).split(/\s+/).filter(Boolean).forEach((c) => this.classList._set.add(c));
    }
    get className() { return this.attributes.class || ""; }
    set textContent(v) {
      this._text = String(v);
      this.children = [];
    }
    get textContent() { return this._text; }
    setAttribute(k, v) {
      this.attributes[k] = String(v);
      if (k === "class") {
        this.classList = new ClassList();
        String(v).split(/\s+/).filter(Boolean).forEach((c) => this.classList._set.add(c));
      }
    }
    getAttribute(k) { return k in this.attributes ? this.attributes[k] : null; } /* DOM 语义：不存在返回 null（此前 undefined 会让 === null 判定失真） */
    hasAttribute(k) { return k in this.attributes; }
    removeAttribute(k) { delete this.attributes[k]; }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    insertBefore(child, ref) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      const idx = ref ? this.children.indexOf(ref) : -1;
      if (idx >= 0) this.children.splice(idx, 0, child);
      else this.children.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) this.children.splice(idx, 1);
      child.parentNode = null;
      return child;
    }
    remove() { if (this.parentNode) this.parentNode.removeChild(this); }
    get firstChild() { return this.children[0] || null; }
    get nextSibling() {
      const p = this.parentNode;
      if (!p) return null;
      const i = p.children.indexOf(this);
      return (i >= 0 && i + 1 < p.children.length) ? p.children[i + 1] : null;
    }
    get previousSibling() {
      const p = this.parentNode;
      if (!p) return null;
      const i = p.children.indexOf(this);
      return i > 0 ? p.children[i - 1] : null;
    }
    addEventListener(type, fn) {
      (this.listeners[type] = this.listeners[type] || []).push(fn);
    }
    dispatch(type, ev) {
      const fns = this.listeners[type] || [];
      fns.forEach((fn) => fn(ev || { target: this, preventDefault() {}, stopPropagation() {} }));
    }
    contains(other) {
      let cur = other;
      while (cur) { if (cur === this) return true; cur = cur.parentNode; }
      return false;
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.matches && cur.matches(sel)) return cur;
        cur = cur.parentNode;
      }
      return null;
    }
    matches(sel) {
      if (sel && sel.startsWith(".")) return this.classList.contains(sel.slice(1));
      if (sel && sel.startsWith("#")) return this.attributes.id === sel.slice(1);
      if (sel && sel.startsWith("[")) {
        const m = sel.match(/^\[([a-z-]+)(="([^"]*)")?\]$/);
        if (m) return m[3] === undefined
          ? this.attributes[m[1]] !== undefined || this.dataset[m[1]] !== undefined
          : (this.attributes[m[1]] || this.dataset[m[1]]) === m[3];
      }
      return this.tagName.toLowerCase() === (sel || "").toLowerCase();
    }
    querySelector(sel) { return findOne(this, sel); }
    querySelectorAll(sel) { return findAll(this, sel); }
    scrollIntoView() {}
    focus() {
      if (document) {
        document._lastFocus = this;      /* 兼容旧测试断言 */
        document.activeElement = this;   /* 真实 DOM 语义：focus() 更新 activeElement */
      }
    }
    blur() {
      if (document && document.activeElement === this) document.activeElement = document.body;
    }
    setPointerCapture() {}
    releasePointerCapture() {}
    getBoundingClientRect() { return { width: 800, height: 600, left: 0, top: 0, right: 800, bottom: 600 }; }
    getScreenCTM() { return null; }
    createSVGPoint() { return { x: 0, y: 0, matrixTransform: () => ({ x: 0, y: 0 }) }; }
    showModal() { this.open = true; }
    close() { this.open = false; }
    setAttributeNS() {}
    /* Canvas 2D 桩：覆盖 motion.js 预栅格化所需调用（仅记录调用，不做真实绘制） */
    getContext(type) { return type === "2d" ? makeFakeCtx2D() : null; }
  }

  function makeFakeCtx2D() {
    const grad = { addColorStop() {} };
    return {
      canvas: null,
      setTransform() {}, save() {}, restore() {}, clearRect() {},
      beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, fill() {}, stroke() {},
      fillRect() {}, strokeRect() {}, translate() {}, rotate() {}, scale() {}, drawImage() {},
      createRadialGradient: () => grad,
      createConicGradient: () => grad,
      createLinearGradient: () => grad,
      filter: "none", fillStyle: "", strokeStyle: "", lineWidth: 1,
      shadowBlur: 0, shadowColor: "", globalAlpha: 1, globalCompositeOperation: "source-over",
    };
  }

  function walk(el, out) {
    for (const c of el.children) { out.push(c); walk(c, out); }
    return out;
  }
  function all(el) { return [el].concat(walk(el, [])); }
  function findOne(el, sel) { return all(el).find((n) => n.matches(sel)) || null; }
  function findAll(el, sel) { return all(el).filter((n) => n.matches(sel)); }

  const byId = new Map();
  const document = {
    documentElement: new El("html"),
    body: new El("body"),
    _lastFocus: null,
    createElement: (tag) => new El(tag),
    createElementNS: (ns, tag) => new El(tag),
    createTextNode: (text) => { const n = new El("#text"); n._text = String(text); return n; },
    getElementById: (id) => byId.get(id) || null,
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener(type, fn) {
      const arr = listeners[type] || [];
      const i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
    },
    dispatch(type, ev) { (listeners[type] || []).forEach((fn) => fn(ev)); },
    querySelectorAll: (sel) => {
      const out = [];
      byId.forEach((el) => { findAll(el, sel).forEach((n) => out.push(n)); });
      return out;
    },
    querySelector: (sel) => {
      for (const el of byId.values()) {
        const found = findOne(el, sel);
        if (found) return found;
      }
      return null;
    },
    hidden: false,
    registerId(id) { if (!byId.has(id)) byId.set(id, new El("div")); return byId.get(id); },
  };
  /* 真实 DOM 语义：初始焦点在 body；focus()/blur() 更新 activeElement */
  document.activeElement = document.body;
  /* index.html 引用的 id 預先註冊 */
  ["sidebar", "scrim", "nav-list", "seed-nav", "seed-index-list", "seed-index-total",
   "open-settings", "topbar-settings", "menu-toggle",
   "crumb", "view", "footer-note", "pref-dialog", "pref-close", "theme-row", "text-row",
   "set-theme-label", "set-text-label"].forEach((id) => document.registerId(id));

  const window = {
    matchMedia: () => ({
      get matches() { return !!window._reducedMotion; },
      addEventListener(type, fn) {
        (window._mqHandlers = window._mqHandlers || []).push(fn);
      },
    }),
    _reducedMotion: false,
    _mqHandlers: [],
    innerWidth: 1200,
    scrollY: 0,
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener(type, fn) {
      const arr = listeners[type] || [];
      const i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
    },
    dispatch(type, ev) { (listeners[type] || []).forEach((fn) => fn(ev)); },
    scrollTo(x, y) { this.scrollY = typeof y === "number" ? y : x; },
    location: { hash: "" },
    history: {
      stack: [null],
      pushState(state) { this.stack.push(state); },
      back() {
        if (this.stack.length > 1) {
          this.stack.pop();
          window.dispatch("popstate", { state: this.stack[this.stack.length - 1] || null });
        }
      },
    },
  };

  const storage = new Map();
  const localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
  };

  let intervalId = 0;
  const timers = new Map();
  let rafId = 0;
  const rafQueue = new Map();
  const globalObj = {
    setInterval: (fn, ms) => { timers.set(++intervalId, fn); return intervalId; },
    clearInterval: (id) => { timers.delete(id); },
    timers,
    requestAnimationFrame: (fn) => { rafQueue.set(++rafId, fn); return rafId; },
    cancelAnimationFrame: (id) => { rafQueue.delete(id); },
    rafQueue,
    stepRaf(ts) {
      const due = [...rafQueue.values()];
      rafQueue.clear();
      due.forEach((fn) => fn(ts === undefined ? 0 : ts));
      return due.length;
    },
    pendingRafCount() { return rafQueue.size; },
  };

  return { document, window, localStorage, globalObj, El };
}

/* fetch mock：依 URL 回傳最小資料 */
export function makeFetch() {
  return function fetch(url) {
    const data = mockPayload(url);
    return Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve(JSON.parse(JSON.stringify(data))),
    });
  };
}

/* 可延迟 fetch mock：测试真实异步生命周期（请求在换入后/动画结束后才到、晚到、失败时机）。
   返回的函数就是 fetch；其 .pending 记录未决请求，.resolve/.reject 按 url 子串命中并落定。
   落定后需 await 一个 microtask（tick）让 ctx.api 的 Promise 链回调执行。 */
export function makeDeferredFetch() {
  const pending = [];
  const fn = function fetch(url) {
    return new Promise((resolve, reject) => {
      pending.push({ url, resolve, reject });
    });
  };
  fn.pending = pending;
  fn._settle = function (urlSubstr, payload, isError) {
    const hits = pending.filter((p) => p.url.indexOf(urlSubstr) >= 0);
    hits.forEach((p) => {
      if (isError) p.reject(new Error(payload || "boom"));
      else {
        const data = payload !== undefined ? payload : mockPayload(p.url);
        p.resolve({ ok: true, status: 200, json: () => Promise.resolve(JSON.parse(JSON.stringify(data))) });
      }
    });
    return hits.length;
  };
  fn.resolve = function (urlSubstr, payload) { return fn._settle(urlSubstr, payload, false); };
  fn.reject = function (urlSubstr, message) { return fn._settle(urlSubstr, message, true); };
  fn.resolveAll = function () { return fn._settle("", undefined, false); };
  fn.rejectAll = function (message) { return fn._settle("", message, true); };
  return fn;
}

function mockPayload(url) {
  const roles = [];
  for (let i = 0; i < 120; i++) {
    /* 對齊真實 seed2 群組基數：lost 21、gained 13、其餘 stable（B 43 / A 43） */
    const g = i < 21 ? "lost" : i < 34 ? "gained" : i < 77 ? "stable_B" : "stable_A";
    roles.push({
      role: "role-" + String(i).padStart(2, "0"),
      group: g,
      m_beta0: i % 9, m_beta1: (i + 2) % 9,
      vote_beta0: "A", vote_beta1: "B",
      received_beta0: 5, received_beta1: 7,
      margin_B_minus_A_beta0: -1, margin_B_minus_A_beta1: 1,
      present_only_beta0: "", present_only_beta1: "",
    });
  }
  const seeds = [];
  for (let s = 0; s < 20; s++) {
    seeds.push({
      seed: s, B_votes_beta0: 40 + s, B_votes_beta1: 40 + s,
      net_B_votes: s === 5 ? 8 : s === 2 ? -8 : 0,
      choice_beta0: "A", choice_beta1: "A", direction: "zero",
      delta_new_P: 0, delta_receiver_gini: 0, delta_final_k_gini: 0,
    });
  }
  const nodes = roles.map((r, i) => ({
    role: r.role, k: i % 9, b: i % 9, m: i % 6,
    vote: "A", received: 1, new_distinct: 1, duplicates: 0, adopted_new: 1,
    scores: { A: 10, B: 5, C: 4 },
  }));
  const edges = [];
  for (let i = 0; i < 120; i++) {
    edges.push({
      sender: roles[i].role, receiver: roles[(i + 1) % 120].role,
      source_id: "C1-L1", clue_id: "clue-00", k_sender: 1, k_receiver: 1,
      p_selected: 0.01, was_new: false, is_first: false, adopt_outcome: null,
      message_index: i, trace_location: "x.gz", trace_pointer: "rounds[0].messages[0]",
    });
  }
  if (url.includes("/api/overview")) {
    return {
      header: {}, threshold: {},
      direction_counts: { positive: 4, zero: 3, negative: 13 },
      seeds,
      case_entries: [
        { kind: "positive", seed: 5, net: 8 },
        { kind: "zero", seed: 13, net: 0 },
        { kind: "negative", seed: 2, net: -8 },
      ],
      note_seed19_queryable: true, limits: [],
    };
  }
  if (url.includes("/api/network")) {
    const t = Number((url.match(/t=(\d+)/) || [])[1] || 10);
    const seed = Number((url.match(/seed=(\d+)/) || [])[1] || 2);
    const beta = Number((url.match(/beta=(\d+)/) || [])[1] || 0);
    return {
      seed, beta, t, population: 120, rounds: 10,
      nodes, edges: t === 0 ? [] : edges,
      B_votes: 50, position_note: "", trace_location: "x.gz",
    };
  }
  if (url.includes("/api/seed")) {
    return {
      seed: 2,
      summary: { seed: 2, B_votes_beta0: 64, B_votes_beta1: 56, net_B_votes: -8 },
      groups: { lost: [], gained: [], stable_B: [], stable_A: [] },
      roles,
    };
  }
  if (url.includes("/api/role")) {
    const role = String((url.match(/role=([^&]+)/) || [])[1] || "role-01");
    const timeline = [];
    for (let t = 0; t <= 10; t++) {
      timeline.push({
        t, m_beta0: 2, m_beta1: 3, vote_beta0: "A", vote_beta1: "A",
        received_beta0: 1, received_beta1: 1, new_P_beta0: 0, new_P_beta1: 0,
        margin_B_minus_A_beta0: -3, margin_B_minus_A_beta1: -1,
      });
    }
    return {
      seed: 2, role: role,
      comparison: {
        seed: 2, role: role, group: "lost",
        m_beta0: 4, m_beta1: 3, vote_beta0: "B", vote_beta1: "A",
        received_beta0: 12, received_beta1: 12,
        present_only_beta0: "P2-L1", present_only_beta1: "",
        margin_B_minus_A_beta0: 1, margin_B_minus_A_beta1: -1,
        P_beta0: "", P_beta1: "",
      },
      timeline,
      scores_note: {},
    };
  }
  if (url.includes("/api/snapshot")) {
    const t = Number((url.match(/t=(\d+)/) || [])[1] || 10);
    const role = String((url.match(/role=([^&]+)/) || [])[1] || "role-01");
    return {
      seed: 2, role: role, t,
      conditions: {
        beta0: { k: 7, b: 7, m: 4, scores: { A: 10, B: 11, C: 4 }, vote: "B", received: 1, new_distinct: 1, duplicates: 0, adopted_new: 1, K: ["C1-L1", "P2-L1"], B: ["C1-L1", "P2-L1"], trace_location: "x.gz" },
        beta1: { k: 6, b: 6, m: 3, scores: { A: 10, B: 9, C: 4 }, vote: "A", received: 0, new_distinct: 0, duplicates: 1, adopted_new: 0, K: ["C1-L1"], B: ["C1-L1"], trace_location: "x.gz" },
      },
      note: "",
    };
  }
  if (url.includes("/api/card")) {
    return {
      seed: 2, role: "role-01", source_id: "P2-L1",
      card_meta: { source_id: "P2-L1", clue_id: "clue-05", vector: { A: 0, B: 2, C: 0 }, shared: false, initial_holders: [], initial_holder_count: 20 },
      conditions: {
        beta0: {
          contacted: true, initial_holder: false, first_arrival_t: 6,
          first_arrival_sender: "role-84", first_arrival_message_index: 84,
          path: [
            { t: 0, role: "role-36", kind: "initialization", clue_id: "clue-05", source_id: "P2-L1" },
            { t: 5, role: "role-84", sender: "role-36", kind: "first_delivery", clue_id: "clue-05", source_id: "P2-L1", message_index: 36, parent_obtained_t: 0, counterpart: { other_beta: 1, receiver: "role-83", source_id: "P5-L1", new: true, sender_k: 5, receiver_k: 6, p_selected: 0.01, trace_location: "y.gz", trace_pointer: "rounds[4].messages[36]", gzip_sha256: "g1", raw_json_sha256: "r1", message: { t: 5, sender: "role-36" }, sender_pool: [] }, trace_location: "x.gz", trace_pointer: "rounds[4].messages[36]", gzip_sha256: "g0", raw_json_sha256: "r0", message: { t: 5, sender: "role-36" }, sender_pool: [] },
            { t: 6, role: "role-01", sender: "role-84", kind: "first_delivery", clue_id: "clue-05", source_id: "P2-L1", message_index: 84, parent_obtained_t: 5, counterpart: { other_beta: 1, receiver: "role-01", source_id: "C3-L1", new: false, sender_k: 6, receiver_k: 6, p_selected: 0.01, trace_location: "y.gz", trace_pointer: "rounds[5].messages[84]", gzip_sha256: "g1", raw_json_sha256: "r1", message: { t: 6, sender: "role-84" }, sender_pool: [] }, trace_location: "x.gz", trace_pointer: "rounds[5].messages[84]", gzip_sha256: "g0", raw_json_sha256: "r0", message: { t: 6, sender: "role-84" }, sender_pool: [] },
          ],
          never_contacted_note: null,
        },
        beta1: { contacted: false, initial_holder: false, first_arrival_t: null, first_arrival_sender: null, first_arrival_message_index: null, path: [], never_contacted_note: "10 輪內未接觸該卡，未補造路徑" },
      },
      witness_note: "",
    };
  }
  if (url.includes("/api/provenance")) {
    return {
      viewer: { model_calls: 0 },
      config: { sha256: "abc", frozen_anchor: "anchor", freeze_commit: "c", model_sha256: "m", material_sha256: "x", status: "FROZEN" },
      source_index: { totals: {} },
      original_batch: { first_validation_exit_code: 1, note: "note" },
      verifications: [{ path: "x", ok: true, sha256: "s", expected_from: "e" }],
      limits: [],
    };
  }
  return {};
}

export { mockPayload };
