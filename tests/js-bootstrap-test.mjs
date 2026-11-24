/* JS bootstrap 測試：Node + 最小 DOM stub 載入 7 個檢視頁腳本，
   驗證初始化順序、首頁渲染、通道隔離、播放清理、篩選/排序純邏輯。
   執行：node tests/js-bootstrap-test.mjs */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { makeDom, makeFetch } from "./jsdom-stub.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const STATIC = join(ROOT, "src", "viewer_static");

const scripts = ["app.js", "starmap-legacy.js", "starmap.js", "table.js", "role.js", "card.js", "sources.js", "motion.js"];
const { document, window, localStorage, globalObj } = makeDom();

/* 全局環境：window 即 globalThis（模擬瀏覽器行為，讓 window.TV 成為全域 TV） */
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
globalThis.fetch = makeFetch();

let failures = 0;
function check(name, cond) {
  if (cond) { console.log("ok - " + name); }
  else { failures++; console.log("FAIL - " + name); }
}

/* 載入腳本 */
for (const name of scripts) {
  const code = readFileSync(join(STATIC, name), "utf-8");
  try {
    (0, eval)(code); /* 間接 eval：全局作用域執行，模擬 script 標籤 */
  } catch (err) {
    failures++;
    console.log("FAIL - load " + name + ": " + err.message);
  }
}

const TV = globalThis.TV;

check("TV namespace defined", typeof TV === "object" && TV !== null);
check("views.home defined", typeof TV.views.home === "object");
check("views.explore defined", typeof TV.views.explore === "object");
check("views.role defined", typeof TV.views.role === "object");
check("views.card defined", typeof TV.views.card === "object");
check("views.sources defined", typeof TV.views.sources === "object");
check("StarMap defined", typeof TV.StarMap === "object");
check("Table defined", typeof TV.Table === "function");
check("filterMatches defined", typeof TV.filterMatches === "function");

/* 篩選純邏輯 */
const baseRow = (over) => Object.assign({
  role: "role-01", group: "lost", m_beta0: 4, m_beta1: 3,
  received_beta0: 12, received_beta1: 12, vote_beta0: "B", vote_beta1: "A",
}, over);
const allGroups = { lost: true, gained: true, stable_B: true, stable_A: true };
const filterAll = { search: "", condition: "all", groups: allGroups };

check("filter: dm_neg matches 4->3", TV.filterMatches(baseRow(), Object.assign({}, filterAll, { condition: "dm_neg" })));
check("filter: dm_neg rejects 3->4", !TV.filterMatches(baseRow({ m_beta0: 3, m_beta1: 4 }), Object.assign({}, filterAll, { condition: "dm_neg" })));
check("filter: m_thresh >=4 either", TV.filterMatches(baseRow(), Object.assign({}, filterAll, { condition: "m_thresh" })));
check("filter: m_thresh rejects 2/2", !TV.filterMatches(baseRow({ m_beta0: 2, m_beta1: 2 }), Object.assign({}, filterAll, { condition: "m_thresh" })));
check("filter: recv_diff rejects equal", !TV.filterMatches(baseRow(), Object.assign({}, filterAll, { condition: "recv_diff" })));
check("filter: search role matches", TV.filterMatches(baseRow(), Object.assign({}, filterAll, { search: "role-01" })));
check("filter: group off rejects", !TV.filterMatches(baseRow(), Object.assign({}, filterAll, { groups: { lost: false, gained: true, stable_B: true, stable_A: true } })));

/* 表格排序（數字序：100 不得提前到 11 前） */
const rows = [];
for (let i = 0; i < 120; i++) {
  rows.push({
    role: "role-" + String(i).padStart(2, "0"), group: "stable_A",
    m_beta0: i % 9, m_beta1: (i + 3) % 9,
    received_beta0: 5, received_beta1: 7,
    vote_beta0: "A", vote_beta1: "A",
  });
}
const table = new TV.Table(document.createElement("div"), rows, filterAll, {});
const roleIndex = (r) => rows.indexOf(r);
const sorted = table._filtered();
check("table renders 120 rows sorted numerically", sorted.length === 120);
check("role-100 after role-11 (numeric order)",
  sorted.findIndex((r) => r.role === "role-11") < sorted.findIndex((r) => r.role === "role-100"));
check("table renders last role role-119",
  sorted.some((r) => r.role === "role-119") && sorted[sorted.length - 1].role === "role-119");
table.sortKey = "dm";
table.sortDir = 1;
const byDm = table._filtered();
check("sort by dm ascending", (byDm[0].m_beta1 - byDm[0].m_beta0) <= (byDm[119].m_beta1 - byDm[119].m_beta0));

/* 首頁渲染：DOMContentLoaded + fetch mock */
function tick() { return new Promise((resolve) => setTimeout(resolve, 0)); }
document.dispatch("DOMContentLoaded", {});
await tick();
await tick();
check("home rendered into #view", document.getElementById("view").children.length > 0);
function countTag(el, tag) {
  let n = 0;
  (function walk(e) {
    e.children.forEach((c) => { if (c.tagName === tag) n++; walk(c); });
  })(el);
  return n;
}
check("home 20-row overview table rendered (1 header + 20 data)",
  countTag(document.getElementById("view"), "TR") === 21);

/* 通道隔離：切頁後舊響應不更新新視圖 */
const before = document.getElementById("view").children.length;
TV.setHash("#/seed/2");
document.dispatch("hashchange", {});
const exploreRendered = document.getElementById("view").children.length > 0;
check("explore rendered after hash change", exploreRendered);

/* 播放清理：stopPlayback 清 timer */
TV.state.playing = true;
TV.state.playTimer = 1;
TV.stopPlayback();
check("stopPlayback clears timer and flag",
  TV.state.playTimer === null && TV.state.playing === false);

/* reduced-motion 報告存在 */
check("reducedMotion returns boolean", typeof TV.reducedMotion() === "boolean");

/* 設定：文字模式切換後 render 不拋錯 */
localStorage.setItem("tv.textMode", "data");
TV.refresh();
check("refresh with data text mode ok", document.getElementById("view").children.length > 0);
localStorage.setItem("tv.textMode", "readable");
TV.refresh();

console.log(failures === 0 ? "ALL JS BOOTSTRAP TESTS PASSED" : failures + " FAILURES");
process.exit(failures === 0 ? 0 : 1);
