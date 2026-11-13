/* 資料鍵通道測試：同頁並行不互殺、亂序完成、切頁舊回覆不落地、
   響應參數核對、群組 0 匹配標記、累計收件到達後重繪。
   執行：node tests/js-channel-test.mjs */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { makeDom, mockPayload } from "./jsdom-stub.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const STATIC = join(ROOT, "src", "viewer_static");
const scripts = ["app.js", "starmap.js", "table.js", "role.js", "card.js", "sources.js"];

/* ---------- 延遲 fetch：可控制 resolve 順序/內容 ---------- */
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
  fetch.resolveAll = function () {
    pending.splice(0).forEach((p) => fetch._settle(p, JSON.parse(JSON.stringify(p.payload))));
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

/* ========== 1. 首頁：overview 單通道完成，新佈局齊全 ========== */
document.dispatch("DOMContentLoaded", {});
await tick();
check("home: overview request issued", fetch.pending.some((p) => p.url.includes("/api/overview")));
fetch.resolveOne("/api/overview");
await tick(); await tick();
const homeText = textAll(view());
check("home: seed index has 20 items",
  countTag(view(), "BUTTON") >= 20 &&
  (view().querySelectorAll(".seed-item").length === 20));
check("home: index total shows 4/3/13", /正 4\s*\/\s*零 3\s*\/\s*負 13/.test(homeText));
check("home: map svg rendered", view().querySelectorAll(".home-seed-dot").length === 20);
check("home: B-vote dual bars present",
  view().querySelectorAll(".bar-fill-b0").length === 1 &&
  view().querySelectorAll(".bar-fill-b1").length === 1);
check("home: 20-row table collapsed inside details", countTag(view(), "TR") === 21);
check("home: only one data key was used",
  fetch.pending.length === 0); /* overview 之外不該再發其他請求 */

/* ========== 2. 探索：seed+network 並行、亂序完成 ========== */
TV.setHash("#/seed/2");
document.dispatch("hashchange", {});
await tick();
const explorePending = fetch.pending.length;
check("explore: seed AND network issued in parallel (2 distinct keys)",
  explorePending === 2 &&
  fetch.pending.some((p) => p.url.includes("/api/seed")) &&
  fetch.pending.some((p) => p.url.includes("/api/network")));
/* 亂序：先 network 後 seed */
fetch.resolveOne("/api/network");
await tick();
check("explore: map rendered even before seed data", view().querySelectorAll(".starmap-canvas").length === 1);
fetch.resolveOne("/api/seed");
await tick(); await tick();
check("explore: table has 120 rows after seed arrives (late data still lands)",
  countTag(view(), "TR") >= 121); /* 1 表頭 + 120 列 */
check("explore: viewSwitch holds 星圖/表格 buttons (appended into DOM)",
  (function () {
    const sw = view().querySelector(".view-switch");
    if (!sw) return false;
    const labels = sw.children.filter((c) => c.tagName === "BUTTON").map((c) => c._text);
    return labels.length === 2 && labels.join(" ").includes("星圖") && labels.join(" ").includes("表格");
  })());
check("explore: mapToolbar holds 3 zoom buttons",
  (function () {
    const tb = view().querySelector(".map-toolbar");
    if (!tb) return false;
    return tb.children.filter((c) => c.tagName === "BUTTON").length === 3;
  })());
check("explore: match count 120/120", /匹配 120 \/ 120/.test(textAll(view())));

/* ========== 3. 群組全清除 → 0 匹配：表格 no-match + 星圖淡化標記 ========== */
const E = TV.views.explore;
Object.keys(E.filter.groups).forEach((g) => { E.filter.groups[g] = false; });
if (E.table) {
  E.filter.groups.lost = false; E.filter.groups.gained = false;
  E.filter.groups.stable_B = false; E.filter.groups.stable_A = false;
  E.table.render();
  E._applyFilter();
}
await tick();
check("explore: 0-match shows table no-match row",
  /沒有符合條件的角色/.test(textAll(view())));
check("explore: 0-match shows match count 0/120", /匹配 0 \/ 120/.test(textAll(view())));
const badge = view().querySelector(".map-empty-badge");
check("explore: starmap 0-match badge visible",
  !!badge && !badge.classList.contains("hidden"));
const legendText = textAll(view());
check("explore: 0-match legend explains dimmed background",
  /0 匹配/.test(legendText));

/* ========== 4. 角色：snapshot 先到（累計未到顯示 —），role 後到重繪累計 ========== */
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
  /累計收件/.test(afterSnap) && /累計收件（截至 t10） —/.test(afterSnap.replace(/\s+/g, " ")));
fetch.resolveOne("/api/role");
await tick(); await tick();
const afterRole = textAll(view()).replace(/\s+/g, " ");
/* mock timeline：每輪 received_beta0=1、received_beta1=1，共 11 輪 → 累計 11 */
check("role: after role arrives cumulative redraws to 11 (both columns)",
  /累計收件（截至 t10） 11/.test(afterRole));
check("role: badge shows group (lost)", /群組：流失/.test(afterRole));

/* ========== 5. 切頁後舊回覆不落地 ========== */
TV.setHash("#/seed/2");
document.dispatch("hashchange", {});
await tick();
const staleSeed = fetch.pending.find((p) => p.url.includes("/api/seed"));
const staleNet = fetch.pending.find((p) => p.url.includes("/api/network"));
check("stale: explore issued seed+network again", !!staleSeed && !!staleNet);
/* 尚未 resolve 就切回首頁 */
TV.setHash("#/");
document.dispatch("hashchange", {});
await tick();
check("stale: home overview re-issued", fetch.pending.some((p) => p.url.includes("/api/overview")));
/* 此刻把上一頁的 seed/network 回覆放行（舊 session） */
fetch._settle(staleSeed, JSON.parse(JSON.stringify(staleSeed.payload)));
fetch._settle(staleNet, JSON.parse(JSON.stringify(staleNet.payload)));
await tick(); await tick();
const afterStale = textAll(view());
check("stale: old explore responses did NOT render into home view",
  !/種子探索/.test(afterStale) && view().querySelectorAll(".starmap-canvas").length === 0);
/* 首頁自己的 overview 正常落地 */
fetch.resolveOne("/api/overview");
await tick(); await tick();
check("stale: home still renders own overview",
  view().querySelectorAll(".seed-item").length === 20);

/* ========== 6. 響應參數核對：seed 不符 → 錯誤行且不畫圖 ========== */
TV.setHash("#/seed/2");
document.dispatch("hashchange", {});
await tick();
fetch.resolveOneMutated("/api/network", (d) => { d.seed = 7; return d; });
await tick(); await tick();
const mismatchText = textAll(view());
check("mismatch: error line shown for wrong-seed network response",
  /資料與請求不符/.test(mismatchText) || /載入失敗/.test(mismatchText));
fetch.resolveOne("/api/seed");
await tick(); await tick();
check("mismatch: seed data (correct) still renders table",
  countTag(view(), "TR") >= 121);

console.log(failures === 0 ? "ALL CHANNEL TESTS PASSED" : failures + " FAILURES");
process.exit(failures === 0 ? 0 : 1);
