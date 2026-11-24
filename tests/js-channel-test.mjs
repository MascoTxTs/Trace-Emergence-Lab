/* 資料鍵通道 + 真實互動測試：
   - 同頁並行（overview+network、seed+network、role+snapshot）、亂序完成；
   - 切頁後釋放 deferred fetch（成功與錯誤兩種）不進新頁；
   - 響應參數核對（缺失欄位、seed 不符）；
   - 首頁 radio 語意、β/t 切換、點星點進角色；
   - 群組多選真實 DOM 事件（清除→lost 21→gained 34→全選 120、圖表切換保持、0 匹配標記）；
   - 卡片頁邊綁定 child 投遞記錄（click/Enter 兩模式渲染）。
   執行：node tests/js-channel-test.mjs */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { makeDom, mockPayload } from "./jsdom-stub.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const STATIC = join(ROOT, "src", "viewer_static");
const scripts = ["app.js", "starmap-legacy.js", "starmap.js", "table.js", "role.js", "card.js", "sources.js", "motion.js"];

/* ---------- 延遲 fetch：可控制 resolve 順序/內容/錯誤 ---------- */
function makeDelayedFetch() {
  const pending = [];
  const fetch = function (url) {
    return new Promise((resolve) => {
      pending.push({ url, resolve, payload: mockPayload(url) });
    });
  };
  fetch.pending = pending;
  fetch._settle = function (p, data) {
    const i = pending.indexOf(p);
    if (i >= 0) pending.splice(i, 1);
    p.resolve({ ok: true, status: 200, json: () => Promise.resolve(data) });
  };
  fetch.settleError = function (p, message) {
    const i = pending.indexOf(p);
    if (i >= 0) pending.splice(i, 1);
    p.resolve({ ok: false, status: 500, json: () => Promise.resolve({ error: message }) });
  };
  fetch.resolveOne = function (pattern) {
    const i = pending.findIndex((p) => p.url.includes(pattern));
    if (i < 0) throw new Error("no pending request for " + pattern);
    const [p] = pending.splice(i, 1);
    fetch._settle(p, JSON.parse(JSON.stringify(p.payload)));
    return p;
  };
  fetch.resolveOneMutated = function (pattern, mutate) {
    const i = pending.findIndex((p) => p.url.includes(pattern));
    if (i < 0) throw new Error("no pending request for " + pattern);
    const [p] = pending.splice(i, 1);
    fetch._settle(p, mutate(JSON.parse(JSON.stringify(p.payload))));
    return p;
  };
  fetch.findPending = function (pattern) {
    return pending.find((p) => p.url.includes(pattern)) || null;
  };
  return fetch;
}

/* ---------- 環境 ---------- */
const { document, window, localStorage, globalObj } = makeDom();
globalThis.window = globalThis;
globalThis.document = document;
globalThis.localStorage = localStorage;
globalThis.location = window.location;
globalThis.matchMedia = window.matchMedia;
globalThis.innerWidth = window.innerWidth;
globalThis.scrollTo = window.scrollTo;
globalThis.addEventListener = window.addEventListener.bind(window);
globalThis.removeEventListener = window.removeEventListener.bind(window);
globalThis.setInterval = globalObj.setInterval;
globalThis.clearInterval = globalObj.clearInterval;

const fetch = makeDelayedFetch();
globalThis.fetch = fetch;

for (const name of scripts) {
  (0, eval)(readFileSync(join(STATIC, name), "utf-8"));
}
const TV = globalThis.TV;

let failures = 0;
function check(name, cond) {
  if (cond) { console.log("ok - " + name); }
  else { failures++; console.log("FAIL - " + name); }
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const view = () => document.getElementById("view");
function countTag(el, tag) {
  let n = 0;
  (function walk(e) {
    e.children.forEach((c) => { if (c.tagName === tag) n++; walk(c); });
  })(el);
  return n;
}
function textAll(el) {
  let out = "";
  (function walk(e) {
    if (e._text) out += e._text + " ";
    e.children.forEach(walk);
  })(el);
  return out;
}
function noBadText(name) {
  const t = textAll(view());
  check(name + ": no [object]/undefined/NaN in rendered text",
    t.indexOf("[object") < 0 && t.indexOf("undefined") < 0 && t.indexOf("NaN") < 0);
}
function click(el) { el.dispatch("click", { target: el, preventDefault() {}, stopPropagation() {} }); }
/* 側欄選中種子（stub 不支援複合選擇器，用 classList 過濾） */
function sidebarSelLabs() {
  return document.querySelectorAll(".seed-item").filter((lab) => lab.classList.contains("sel"));
}
function sidebarSelValue() {
  const labs = sidebarSelLabs();
  if (labs.length !== 1) return null;
  const inp = labs[0].querySelector("input");
  return inp ? inp.value : null;
}
function toggleCheckbox(cb) {
  /* 模擬瀏覽器 checkbox 點擊默認行為 + change */
  cb.checked = !cb.checked;
  cb.dispatch("click", { target: cb, preventDefault() {}, stopPropagation() {} });
  cb.dispatch("change", { target: cb, preventDefault() {}, stopPropagation() {} });
}
function pickRadio(inp) {
  inp.checked = true;
  inp.dispatch("click", { target: inp, preventDefault() {}, stopPropagation() {} });
  inp.dispatch("change", { target: inp, preventDefault() {}, stopPropagation() {} });
}

/* ========== 1. 首頁：overview+network 並行、側欄 radio 語意、無壞字串 ========== */
document.dispatch("DOMContentLoaded", {});
await tick();
check("home: overview AND network issued in parallel (2 keys)",
  fetch.pending.length === 2 &&
  fetch.pending.some((p) => p.url.includes("/api/overview")) &&
  fetch.pending.some((p) => p.url.includes("/api/network")));
fetch.resolveOne("/api/overview");
await tick(); await tick();
check("home: sidebar seed index has 20 radio items",
  document.querySelectorAll(".seed-item").length === 20);
const radios = document.querySelectorAll("input").filter((r) => r.type === "radio");
check("home: 20 native radios with shared name + exactly one checked",
  radios.length === 20 &&
  radios.every((r) => r.getAttribute("name") === "seed-select") &&
  radios.filter((r) => r.checked).length === 1);
const seedNav = document.getElementById("seed-nav");
check("home: index total shows 4/3/13",
  /正 4\s*\/\s*零 3\s*\/\s*负 13/.test(textAll(document.getElementById("seed-index-total"))));
check("home: B-vote dual bars present (t10 fixed)",
  view().querySelectorAll(".bar-fill-b0").length === 1 &&
  view().querySelectorAll(".bar-fill-b1").length === 1 &&
  /t10 末轮/.test(textAll(view())));
check("home: 20-row table collapsed inside details", countTag(view(), "TR") === 21);
noBadText("home");
fetch.resolveOne("/api/network");
await tick(); await tick();
check("home: StarMap rendered 120 real star nodes",
  view().querySelectorAll(".star-node").length === 120);
check("home: no fake seed-scatter dots", view().querySelectorAll(".home-seed-dot").length === 0);
check("home: all requests settled", fetch.pending.length === 0);

/* 1b. 側欄 radio 選種子 → B 票對照與網路同步 */
pickRadio(radios[5]);
await tick();
check("home: radio select triggers new network request for seed5",
  fetch.pending.some((p) => p.url.includes("/api/network") && p.url.includes("seed=5")));
fetch.resolveOne("/api/network");
await tick(); await tick();
check("home: B-vote header now shows seed 5 (t10)", /seed 5（t10）/.test(textAll(view())));
check("home: exactly one radio still checked after select",
  document.querySelectorAll("input").filter((r) => r.type === "radio" && r.checked).length === 1);
check("home: sidebar highlight follows seed 5",
  sidebarSelLabs().length === 1 && sidebarSelValue() === "5");

/* 1c. 首頁 β/t 切換 → 重新取真實 network */
const betaBtns = view().querySelectorAll(".seg-btn");
click(betaBtns[1]);
await tick();
check("home: beta switch issues network with beta=1",
  fetch.pending.some((p) => p.url.includes("beta=1")));
fetch.resolveOne("/api/network");
await tick(); await tick();
check("home: map legend shows t10 round", /t10 该轮实际消息/.test(textAll(view())));
const homeSlider = view().querySelectorAll("input").filter((r) => r.type === "range")[0];
homeSlider.value = "6";
homeSlider.dispatch("input", { target: homeSlider, preventDefault() {}, stopPropagation() {} });
await tick();
check("home: t slider issues network t=6",
  fetch.pending.some((p) => p.url.includes("t=6")));
fetch.resolveOne("/api/network");
await tick(); await tick();
check("home: round badge shows t6", /t6/.test(textAll(view().querySelector(".round-badge"))));

/* 1d. 首頁點星點 → 页内沉浸转场（hash 不变；overlay 出现；退出还原） */
TV.motion.setParam("enterMs", 120);
TV.motion.setParam("exitMs", 120); /* 加速测试转场（时间线走真实时钟） */
const hashBefore = location.hash; /* 进入前后 hash 不变（原首页无 hash 时为空串） */
const firstNode = document.querySelectorAll(".star-node")
  .filter((n) => n.dataset.role === "role-01")[0];
check("home: target role-01 node present for immersive test", !!firstNode);
click(firstNode);
await new Promise((r) => setTimeout(r, 260)); /* 电影进入时间线（120ms）完成 */
check("home: star click opens immersive overlay WITHOUT hash change",
  TV.motion.active() === true && location.hash === hashBefore &&
  document.body.querySelector(".imm-overlay") !== null);
fetch.resolveOne("/api/role");
fetch.resolveOne("/api/snapshot");
await tick(); await tick();
check("home: overlay renders role detail content (two-condition + cumulative)",
  /角色01 · 种子/.test(textAll(document.body)) && /累计收件/.test(textAll(document.body)));
TV.motion.exit(true);
await new Promise((r) => setTimeout(r, 420));
check("home: exit removes overlay, unlocks, restores star map and hash",
  document.body.querySelector(".imm-overlay") === null &&
  TV.motion.active() === false && TV.motion.busy() === false &&
  location.hash === hashBefore &&
  view().querySelectorAll(".star-node").length === 120);
/* 回到首頁乾淨狀態繼續 */
TV.setHash("#/");
document.dispatch("hashchange", {});
await tick();
fetch.pending.splice(0); /* 清掉切頁殘留（模擬 resolve 前切走；splice(0) 無 deleteCount 即全清） */
while (fetch.pending.length) {
  const p = fetch.pending[0];
  fetch._settle(p, JSON.parse(JSON.stringify(p.payload)));
}
await tick(); await tick();

/* ========== 1e. 全流程回归（外部浏览器首轮缺陷修复验证）：
   进入→卡片→回角色→退出→切 beta+t0→网络实际生效（0 边/正确时点）→再次进入为 t0；
   aria-pressed 同步；滚动/布局保留；切轮在途禁止进入（锁定旧时点）。 ========== */
TV.motion.setParam("enterMs", 120);
TV.motion.setParam("exitMs", 120);
/* 上面的重置块用 splice(0) 有意弃置了首页 network；这里真正重渲染并完整 drain */
TV.setHash("#/");
await tick();
while (fetch.pending.length) {
  const p = fetch.pending[0];
  fetch._settle(p, JSON.parse(JSON.stringify(p.payload)));
}
await tick(); await tick();
window.scrollY = 240; /* 进入/退出不得重置滚动 */
const flowMap = TV.views.home.map;
check("1e: home map rendered t10 with 120 edges before flow",
  !!flowMap && flowMap.network && flowMap.network.t === 10 &&
  view().querySelectorAll(".star-edge").length === 120);
const snapTransforms = {};
["role-01", "role-02", "role-60"].forEach((r) => {
  const n = document.querySelectorAll(".star-node").filter((x) => x.dataset.role === r)[0];
  snapTransforms[r] = n ? n.getAttribute("transform") : null;
});
function findStar(role) {
  return document.querySelectorAll(".star-node").filter((n) => n.dataset.role === role)[0];
}
/* 进入 */
click(findStar("role-01"));
await new Promise((r) => setTimeout(r, 260));
check("1e: enter opens overlay", TV.motion.active() === true &&
  document.body.querySelector(".imm-overlay") !== null);
fetch.resolveOne("/api/role");
fetch.resolveOne("/api/snapshot");
await tick(); await tick();
check("1e: overlay role detail rendered", /角色01 · 种子/.test(textAll(document.body)));
/* 进入卡片（overlay 在 body 子树，用 body 作用域查询） */
const chipP2 = document.body.querySelectorAll(".card-chip").filter((c) => c._text === "P2-L1")[0];
check("1e: card chip P2-L1 present in overlay", !!chipP2);
click(chipP2);
await tick();
fetch.resolveOne("/api/card");
await tick(); await tick();
check("1e: overlay card view rendered (P2 chain edges)",
  document.body.querySelectorAll(".chain-edge").length === 2);
/* 回角色 */
const backToRoleBtn = document.body.querySelectorAll("button").filter((b) => b._text === "← 回角色")[0];
check("1e: card back button present", !!backToRoleBtn);
click(backToRoleBtn);
await tick();
fetch.resolveOne("/api/role");
fetch.resolveOne("/api/snapshot");
await tick(); await tick();
check("1e: back to role renders role detail again (shown restored)",
  /角色01 · 种子/.test(textAll(document.body)));
/* 退出：overlay 生命周期不得作废源页 */
TV.motion.exit(true);
await new Promise((r) => setTimeout(r, 420));
check("1e: exit cleans overlay", document.body.querySelector(".imm-overlay") === null &&
  TV.motion.active() === false && TV.motion.busy() === false);
check("1e: scroll preserved after enter/exit", window.scrollY === 240);
check("1e: node transforms preserved after enter/exit",
  snapTransforms["role-01"] !== null &&
  ["role-01", "role-02", "role-60"].every((r) => {
    const n = findStar(r);
    return !!n && n.getAttribute("transform") === snapTransforms[r];
  }));
/* 切 beta=1：必须实际生效（核心缺陷回归：源页 ctx 不得被 overlay 作废） */
const flowBetaBtns = view().querySelectorAll(".seg-btn");
click(flowBetaBtns[1]);
check("1e: beta switch syncs aria-pressed on both buttons",
  flowBetaBtns[1].getAttribute("aria-pressed") === "true" &&
  flowBetaBtns[0].getAttribute("aria-pressed") === "false" &&
  flowBetaBtns[1].classList.contains("on") && !flowBetaBtns[0].classList.contains("on"));
await tick();
fetch.resolveOne("/api/network");
await tick(); await tick();
check("1e: beta1 network actually applied to rendered map",
  TV.views.home.map.network.beta === 1);
/* 切 t0：在途时禁止进入；落地后 0 边 + legend t0 */
const flowSlider = view().querySelectorAll("input").filter((r) => r.type === "range")[0];
flowSlider.value = "0";
flowSlider.dispatch("input", { target: flowSlider, preventDefault() {}, stopPropagation() {} });
await tick();
check("1e: t0 network request issued", fetch.pending.some((p) => p.url.includes("t=0")));
click(findStar("role-01"));
check("1e: entering during round-switch in flight is blocked (locked to old map)",
  TV.motion.active() === false && TV.motion.busy() === false &&
  /轮次\/条件切换中/.test(textAll(view())));
fetch.resolveOne("/api/network");
await tick(); await tick();
check("1e: t0 network applied: 0 edges + legend t0",
  TV.views.home.map.network.t === 0 &&
  view().querySelectorAll(".star-edge").length === 0 &&
  /t0 该轮实际消息/.test(textAll(view())));
/* 再次进入：详情必须为 t0（与所见地图一致），overlay 滑杆/徽标同步 t0 */
click(findStar("role-01"));
await new Promise((r) => setTimeout(r, 260));
check("1e: re-enter after t0 opens overlay", TV.motion.active() === true);
const flowSnapReq = fetch.findPending("/api/snapshot");
check("1e: re-enter snapshot request uses t=0",
  !!flowSnapReq && flowSnapReq.url.includes("t=0"));
fetch.resolveOne("/api/role");
fetch.resolveOne("/api/snapshot");
await tick(); await tick();
const overlayPlaybar = document.body.querySelectorAll(".playbar")[0];
const overlaySlider = overlayPlaybar
  ? overlayPlaybar.querySelectorAll("input").filter((i) => i.type === "range")[0]
  : null;
check("1e: overlay round slider + badge show t0 (no t10 mismatch)",
  !!overlaySlider && overlaySlider.value === "0" &&
  /查看时点： t0/.test(textAll(document.body.querySelector(".imm-overlay")).replace(/\s+/g, " ")));
TV.motion.exit(true);
await new Promise((r) => setTimeout(r, 420));
check("1e: final exit clean with scroll preserved",
  document.body.querySelector(".imm-overlay") === null &&
  TV.motion.active() === false && window.scrollY === 240);

/* ========== 2. 探索：seed+network 並行、亂序完成 ========== */
TV.setHash("#/seed/2");
document.dispatch("hashchange", {});
await tick();
check("explore: seed AND network issued in parallel (2 distinct keys)",
  fetch.pending.length === 2 &&
  fetch.pending.some((p) => p.url.includes("/api/seed")) &&
  fetch.pending.some((p) => p.url.includes("/api/network")));
fetch.resolveOne("/api/network");
await tick();
check("explore: map rendered even before seed data",
  view().querySelectorAll(".starmap-canvas").length === 1 &&
  view().querySelectorAll(".star-node").length === 120);
fetch.resolveOne("/api/seed");
await tick(); await tick();
check("explore: table has 120 rows after seed arrives (late data still lands)",
  countTag(view(), "TR") >= 121);
check("explore: viewSwitch holds 星图/表格 buttons (appended into DOM)",
  (function () {
    const sw = view().querySelector(".view-switch");
    if (!sw) return false;
    const labels = sw.children.filter((c) => c.tagName === "BUTTON").map((c) => c._text);
    return labels.length === 2 && labels.join(" ").includes("星图") && labels.join(" ").includes("表格");
  })());
check("explore: mapToolbar holds 3 zoom buttons",
  (function () {
    const tb = view().querySelector(".map-toolbar");
    if (!tb) return false;
    return tb.children.filter((c) => c.tagName === "BUTTON").length === 3;
  })());
check("explore: match count 120/120", /匹配 120 \/ 120/.test(textAll(view())));
check("sidebar: explore highlights seed 2",
  sidebarSelLabs().length === 1 && sidebarSelValue() === "2");

/* ========== 3. 群組多選：真實 DOM 事件（隔離排序、彈窗穩定） ========== */
const trig = view().querySelector(".th-filter");
click(trig);
const pop = view().querySelector(".group-pop");
check("group: trigger opens persistent popup", pop && !pop.classList.contains("hidden"));
const clearBtn = Array.prototype.find.call(pop.children, (c) => c.tagName === "DIV" && c.className.indexOf("pop-actions") >= 0)
  .children[1];
click(clearBtn);
await tick();
check("group: 清除 → match 0/120", /匹配 0 \/ 120/.test(textAll(view())));
check("group: popup stays open after 清除 (no rebuild/close)",
  !pop.classList.contains("hidden"));
const roleTh = view().querySelectorAll("th")[0];
check("group: 清除 did NOT trigger group-header sort (role col still aria-sort ascending)",
  roleTh && roleTh.getAttribute("aria-sort") === "ascending");
const checkboxes = pop.querySelectorAll("input").filter((i) => i.type === "checkbox");
check("group: popup has 4 checkboxes", checkboxes.length === 4);
toggleCheckbox(checkboxes[0]); /* lost */
await tick();
check("group: lost(21) → match 21/120", /匹配 21 \/ 120/.test(textAll(view())));
check("group: popup still open after checkbox change",
  !pop.classList.contains("hidden") && checkboxes[0].checked === true);
toggleCheckbox(checkboxes[1]); /* gained */
await tick();
check("group: lost+gained → match 34/120", /匹配 34 \/ 120/.test(textAll(view())));
const allBtn = Array.prototype.find.call(pop.children, (c) => c.tagName === "DIV" && c.className.indexOf("pop-actions") >= 0).children[0];
click(allBtn);
await tick();
check("group: 全選 → match 120/120", /匹配 120 \/ 120/.test(textAll(view())));
check("group: popup still open after 全選", !pop.classList.contains("hidden"));
/* 圖表切換保持狀態與匹配數 */
const E2 = TV.views.explore;
const tabBtn = view().querySelector(".view-switch").children[1];
click(tabBtn);
await tick();
check("group: switch to table keeps match 120/120", /匹配 120 \/ 120/.test(textAll(view())));
const mapBtn = view().querySelector(".view-switch").children[0];
click(mapBtn);
await tick();
check("group: switch back to map keeps match 120/120", /匹配 120 \/ 120/.test(textAll(view())));
click(clearBtn);
await tick();
const badge = view().querySelector(".map-empty-badge");
check("group: 0-match shows starmap badge + dimmed background",
  !!badge && !badge.classList.contains("hidden"));
check("group: 0-match match count", /匹配 0 \/ 120/.test(textAll(view())));
/* 點外面關閉彈窗 */
document.dispatch("click", { target: view(), preventDefault() {}, stopPropagation() {} });
check("group: click outside closes popup", pop.classList.contains("hidden"));

/* ========== 4. 角色：snapshot 先到（累計顯示 —），role 後到重繪 ========== */
TV.setHash("#/seed/2/role/role-01");
document.dispatch("hashchange", {});
await tick();
check("role: role AND snapshot issued in parallel",
  fetch.pending.length === 2 &&
  fetch.pending.some((p) => p.url.includes("/api/role")) &&
  fetch.pending.some((p) => p.url.includes("/api/snapshot")));
fetch.resolveOne("/api/snapshot");
await tick();
const afterSnap = textAll(view());
check("role: after snapshot only, cumulative shows placeholder (not 0)",
  /累计收件/.test(afterSnap) && /累计收件（截至 t10） —/.test(afterSnap.replace(/\s+/g, " ")));
fetch.resolveOne("/api/role");
await tick(); await tick();
const afterRole = textAll(view()).replace(/\s+/g, " ");
check("role: after role arrives cumulative redraws to 11 (both columns)",
  /累计收件（截至 t10） 11/.test(afterRole));
check("role: badge shows group (lost)", /群组：流失/.test(afterRole));
noBadText("role");

/* ========== 5. 卡片頁：邊綁定 child 投遞記錄，click/Enter，兩模式 ========== */
TV.setHash("#/seed/2/role/role-01/P2-L1");
document.dispatch("hashchange", {});
await tick();
check("card: card request issued", fetch.pending.some((p) => p.url.includes("/api/card")));
fetch.resolveOne("/api/card");
await tick(); await tick();
noBadText("card");
const edges = view().querySelectorAll(".chain-edge");
check("card: P2 chain has 2 edges", edges.length === 2);
check("card: backend never-contacted note localized to simplified at display layer",
  /10 轮内未接触该卡，未补造路径/.test(textAll(view())) && !/未接觸/.test(textAll(view())));
check("card: both edges bind their child delivery record",
  edges[0].dataset.detailRole === "role-84" && edges[0].dataset.detailT === "5" &&
  edges[1].dataset.detailRole === "role-01" && edges[1].dataset.detailT === "6");
click(edges[0]);
const details0 = view().querySelector(".edge-detail");
check("card: click edge0 opens its own details (t5 sender 角色36 → 角色84)",
  details0 && details0.open === true &&
  /@t5 投递 P2-L1 给 角色84/.test(details0.querySelector("summary").textContent.replace(/\s+/g, " ")));
const details1 = view().querySelectorAll(".edge-detail")[1];
edges[1].dispatch("keydown", { key: "Enter", preventDefault() {}, stopPropagation() {} });
check("card: Enter on edge1 opens its own details (t6 sender 角色84 → 角色01)",
  details1 && details1.open === true &&
  /@t6 投递 P2-L1 给 角色01/.test(details1.querySelector("summary").textContent.replace(/\s+/g, " ")));
const d0text = textAll(details0);
check("card: edge0 details carry counterpart + dual hashes",
  /另一条件/.test(d0text) && /g0/.test(d0text) && /r0/.test(d0text) && /g1/.test(d0text));
const d1text = textAll(details1);
check("card: edge1 (t6) counterpart is C3 with dual hashes",
  /C3-L1/.test(d1text) && /g0/.test(d1text) && /r0/.test(d1text));
check("card: root t0 has no delivery details (no sender replace crash)",
  d0text.indexOf("undefined") < 0 && details0.querySelector("summary").textContent.indexOf("undefined") < 0);
/* 資料模式渲染（同 hash：setHash 內部直接 applyHash，不再另派 hashchange 避免雙重 render） */
localStorage.setItem("tv.textMode", "data");
TV.setHash("#/seed/2/role/role-01/P2-L1");
await tick();
fetch.resolveOne("/api/card");
await tick(); await tick();
noBadText("card-data-mode");
const edgesD = view().querySelectorAll(".chain-edge");
check("card data-mode: 2 edges again", edgesD.length === 2);
click(edgesD[0]);
const d0d = view().querySelector(".edge-detail");
check("card data-mode: click edge0 opens details with raw message JSON",
  d0d && d0d.open === true && textAll(d0d).indexOf("rounds[4].messages[36]") >= 0);
localStorage.setItem("tv.textMode", "readable");

/* ========== 6. 切頁後舊回覆不落地（成功路徑） ========== */
TV.setHash("#/seed/2");
document.dispatch("hashchange", {});
await tick();
const staleSeed = fetch.findPending("/api/seed");
const staleNet = fetch.findPending("/api/network");
check("stale: explore issued seed+network again", !!staleSeed && !!staleNet);
TV.setHash("#/");
document.dispatch("hashchange", {});
await tick();
check("stale: home network re-issued (global overview shared, no refetch)",
  fetch.pending.some((p) => p.url.includes("/api/network")) &&
  !fetch.pending.some((p) => p.url.includes("/api/overview")));
fetch._settle(staleSeed, JSON.parse(JSON.stringify(staleSeed.payload)));
fetch._settle(staleNet, JSON.parse(JSON.stringify(staleNet.payload)));
await tick(); await tick();
const afterStale = textAll(view());
check("stale: old explore responses did NOT render into home view",
  !/种子探索 · 120 个角色/.test(afterStale) && view().querySelectorAll(".starmap-canvas").length === 0);
fetch.resolveOne("/api/network");
await tick(); await tick();
check("stale: home still renders own map + sidebar index intact",
  document.querySelectorAll(".seed-item").length === 20 &&
  view().querySelectorAll(".star-node").length === 120);

/* ========== 7. 切頁後舊「錯誤」回覆不落地（錯誤路徑） ========== */
TV.setHash("#/seed/2");
document.dispatch("hashchange", {});
await tick();
const errSeed = fetch.findPending("/api/seed");
check("err-stale: explore issued seed", !!errSeed);
TV.setHash("#/");
document.dispatch("hashchange", {});
await tick();
fetch.settleError(errSeed, "HTTP 500");
await tick(); await tick();
check("err-stale: old error did NOT land on home (no error-line)",
  view().querySelectorAll(".error-line").length === 0);
fetch.resolveOne("/api/network"); /* 舊探索 network（stale 丟棄） */
fetch.resolveOne("/api/network"); /* 首頁自己的 network */
await tick(); await tick();
check("err-stale: home renders cleanly after own responses",
  document.querySelectorAll(".seed-item").length === 20);

/* ========== 8. 響應參數核對：seed 不符 / 缺失欄位 → 錯誤行且不渲染 ========== */
/* 清掉前面段落殘留的 pending（舊 ctx 請求），讓本段請求可精準定位 */
while (fetch.pending.length) {
  const p = fetch.pending[0];
  fetch._settle(p, JSON.parse(JSON.stringify(p.payload)));
}
await tick(); await tick();
TV.setHash("#/seed/2");
document.dispatch("hashchange", {});
await tick();
fetch.resolveOneMutated("/api/network", (d) => { d.seed = 7; return d; });
await tick(); await tick();
check("mismatch: error line shown for wrong-seed network response",
  /数据与请求不符/.test(textAll(view())));
fetch.resolveOne("/api/seed");
await tick(); await tick();
check("mismatch: correct seed data still renders table",
  countTag(view(), "TR") >= 121);
/* 缺失欄位也要報錯（而不是跳過檢查）；同 hash 由 setHash 內部 applyHash，不再另派 hashchange */
TV.setHash("#/seed/2");
await tick();
fetch.resolveOneMutated("/api/network", (d) => { delete d.seed; return d; });
await tick(); await tick();
check("mismatch: missing field reported as error",
  /数据缺少字段：seed/.test(textAll(view())));
fetch.resolveOne("/api/seed");
await tick(); await tick();

/* ========== 9. 側欄索引：非首頁點選進對應探索；切頁不高亮錯種子 ========== */
TV.setHash("#/seed/2/role/role-01");
document.dispatch("hashchange", {});
await tick();
while (fetch.pending.length) {
  const p = fetch.pending[0];
  fetch._settle(p, JSON.parse(JSON.stringify(p.payload)));
}
await tick(); await tick();
check("sidebar: role page highlights seed 2",
  sidebarSelLabs().length === 1 && sidebarSelValue() === "2");
const sbRadios = document.querySelectorAll("input").filter((r) => r.type === "radio");
check("sidebar: 20 radios persist on role page", sbRadios.length === 20);
pickRadio(sbRadios[13]);
await tick();
check("sidebar: picking seed 13 on role page navigates to explore seed13",
  location.hash === "#/seed/13");
document.dispatch("hashchange", {});
await tick();
while (fetch.pending.length) {
  const p = fetch.pending[0];
  fetch._settle(p, JSON.parse(JSON.stringify(p.payload)));
}
await tick(); await tick();
check("sidebar: explore seed13 highlights seed 13",
  sidebarSelLabs().length === 1 && sidebarSelValue() === "13");
TV.setHash("#/");
document.dispatch("hashchange", {});
await tick();
while (fetch.pending.length) {
  const p = fetch.pending[0];
  fetch._settle(p, JSON.parse(JSON.stringify(p.payload)));
}
await tick(); await tick();
check("sidebar: home highlights seed 2 again (no stale seed13)",
  sidebarSelLabs().length === 1 && sidebarSelValue() === "2");
check("sidebar: 20 radios persist across page switches",
  document.querySelectorAll(".seed-item").length === 20);

console.log(failures === 0 ? "ALL CHANNEL TESTS PASSED" : failures + " FAILURES");
process.exit(failures === 0 ? 0 : 1);
