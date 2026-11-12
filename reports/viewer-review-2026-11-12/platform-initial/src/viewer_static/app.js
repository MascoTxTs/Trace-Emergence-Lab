/* Trace & Emergence Lab — 只讀檢視頁腳本（原生 JS，無框架，textContent 渲染） */
(function () {
  "use strict";

  var state = { seed: null, role: null, card: null, seedData: null, roleData: null };
  var fetchSeq = 0;
  var overviewData = null;

  /* ---------- 小工具 ---------- */
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function show(id) {
    ["overview-panel", "seed-panel", "role-panel"].forEach(function (panelId) {
      document.getElementById(panelId).classList.toggle("hidden", panelId !== id);
    });
  }

  function showError(containerId, message) {
    var box = el("div", "error-box", "載入失敗：" + message);
    var container = document.getElementById(containerId);
    container.insertBefore(box, container.firstChild);
  }

  function api(path) {
    var token = ++fetchSeq;
    return fetch(path).then(function (resp) {
      if (!resp.ok) {
        return resp.json().catch(function () { return {}; }).then(function (j) {
          throw new Error(j && j.error ? j.error : "HTTP " + resp.status);
        });
      }
      return resp.json();
    }).then(function (data) {
      if (token !== fetchSeq) throw new Error("stale"); // 過期響應丟棄，不混入其他 seed
      return data;
    });
  }

  function tag(text, cls) { return el("span", "tag " + cls, text); }

  /* ---------- 路由 ---------- */
  function setHash(path) {
    if (location.hash === path) { applyHash(); return; }
    location.hash = path;
  }

  function applyHash() {
    var hash = (location.hash || "").replace(/^#\/?/, "");
    var parts = hash.split("/").filter(function (p) { return p.length > 0; });
    // 期望 #/seed/5 | #/seed/5/role-01 | #/seed/5/role-01/P2-L1
    state.seed = null; state.role = null; state.card = null;
    if (parts[0] === "seed" && parts[1] !== undefined) {
      state.seed = parts[1];
    }
    if (parts[2] === "role" && parts[3] !== undefined) {
      state.role = parts[3];
    }
    if (parts[4] !== undefined) {
      state.card = parts[4];
    }
    render();
  }

  /* ---------- 總渲染 ---------- */
  function render() {
    if (state.seed === null) {
      show("overview-panel");
      return;
    }
    if (state.role === null) {
      show("seed-panel");
      loadSeed(state.seed);
      return;
    }
    show("role-panel");
    loadRole(state.seed, state.role);
  }

  /* ---------- Overview ---------- */
  function loadOverview() {
    api("/api/overview").then(function (data) {
      overviewData = data;
      renderLimits(data.limits);
      renderDirectionLine(data);
      renderSeedTable(data.seeds);
    }).catch(function (err) {
      if (err.message === "stale") return;
      showError("overview-panel", err.message);
    });
  }

  function renderLimits(limits) {
    var list = document.getElementById("limits-list");
    clear(list);
    limits.forEach(function (item) { list.appendChild(el("li", null, item)); });
  }

  function renderDirectionLine(data) {
    var node = document.getElementById("direction-line");
    node.textContent = "方向分布：正差 " + data.direction_counts.positive +
      " / 零差 " + data.direction_counts.zero +
      " / 負差 " + data.direction_counts.negative +
      "（全部 20 對保留，不隱藏零差與負差；零差亦保留角色更替）。";
  }

  function renderSeedTable(seeds) {
    var tbody = document.getElementById("seed-tbody");
    clear(tbody);
    seeds.forEach(function (row) {
      var tr = document.createElement("tr");
      tr.tabIndex = 0;
      tr.setAttribute("aria-label", "seed " + row.seed);
      var dirText = row.direction === "positive" ? "正差" : row.direction === "negative" ? "負差" : "零差";
      var cells = [
        String(row.seed),
        String(row.B_votes_beta0),
        String(row.B_votes_beta1),
        String(row.lost),
        String(row.gained),
        (row.net_B_votes > 0 ? "+" : "") + String(row.net_B_votes),
        dirText,
        row.choice_beta0 + "→" + row.choice_beta1,
        (row.delta_new_P > 0 ? "+" : "") + String(row.delta_new_P),
      ];
      cells.forEach(function (text, idx) {
        var td;
        if (idx === 5) {
          td = document.createElement("td");
          td.appendChild(tag(text, "tag-" + row.direction));
        } else if (idx === 6) {
          td = document.createElement("td");
          td.appendChild(tag(dirText, "tag-" + row.direction));
        } else {
          td = el("td", null, text);
        }
        tr.appendChild(td);
      });
      tr.addEventListener("click", function () { setHash("#/seed/" + row.seed); });
      tr.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          setHash("#/seed/" + row.seed);
        }
      });
      tbody.appendChild(tr);
    });
  }

  /* ---------- Seed ---------- */
  function loadSeed(seedValue) {
    clear(document.getElementById("role-grid"));
    clear(document.getElementById("seed-summary-line"));
    clear(document.getElementById("role-view"));
    state.seedData = null;
    api("/api/seed?seed=" + encodeURIComponent(seedValue)).then(function (data) {
      state.seedData = data;
      var title = document.getElementById("seed-title");
      title.textContent = "種子 " + data.seed + "：120 個角色";
      var summary = document.getElementById("seed-summary-line");
      var s = data.summary;
      summary.textContent = "β0 B 票 " + s.B_votes_beta0 + " → β1 B 票 " + s.B_votes_beta1 +
        "（差 " + (s.net_B_votes > 0 ? "+" : "") + s.net_B_votes + "）；流失 " + s.lost +
        "、補入 " + s.gained + "、兩組B " + s.stable_B + "、兩組A " + s.stable_A +
        "；群體選擇 " + s.choice_beta0 + "→" + s.choice_beta1 + "。";
      document.getElementById("role-filter").value = "all";
      renderRoleGrid();
    }).catch(function (err) {
      if (err.message === "stale") return;
      showError("seed-panel", err.message);
    });
  }

  function renderRoleGrid() {
    var grid = document.getElementById("role-grid");
    clear(grid);
    var filter = document.getElementById("role-filter").value;
    state.seedData.roles.forEach(function (row) {
      if (filter !== "all" && row.group !== filter) return;
      var li = document.createElement("li");
      var btn = el("button", "role-btn");
      btn.type = "button";
      btn.setAttribute("aria-label", row.role);
      var votePair = el("span", "vote-pair",
        row.vote_beta0 + "→" + row.vote_beta1 + " · m " + row.m_beta0 + "/" + row.m_beta1);
      btn.appendChild(el("span", null, row.role));
      btn.appendChild(document.createTextNode(" "));
      btn.appendChild(tag(row.group, "tag-" + (row.group === "stable_B" ? "B" : "A")));
      btn.appendChild(document.createElement("br"));
      btn.appendChild(votePair);
      btn.addEventListener("click", function () {
        setHash("#/seed/" + state.seed + "/role/" + row.role);
      });
      li.appendChild(btn);
      grid.appendChild(li);
    });
  }

  /* ---------- Role ---------- */
  function loadRole(seedValue, roleValue) {
    clear(document.getElementById("role-conditions"));
    clear(document.getElementById("timeline-tbody"));
    clear(document.getElementById("card-view"));
    clear(document.getElementById("card-picker"));
    clear(document.getElementById("role-badge"));
    state.roleData = null;
    state.card = null;
    api("/api/role?seed=" + encodeURIComponent(seedValue) + "&role=" + encodeURIComponent(roleValue))
      .then(function (data) {
        state.roleData = data;
        var rc = data.comparison;
        document.getElementById("role-title").textContent =
          "種子 " + data.seed + " · 角色 " + data.role;
        var badge = document.getElementById("role-badge");
        badge.appendChild(tag(rc.group, "tag-" + (rc.group === "stable_B" ? "B" : "A")));
        badge.appendChild(el("span", null,
          " β0 票 " + rc.vote_beta0 + "（m=" + rc.m_beta0 + "）· β1 票 " + rc.vote_beta1 +
          "（m=" + rc.m_beta1 + "）· 收件 " + rc.received_beta0 + "/" + rc.received_beta1));
        renderConditions(data);
        renderTimeline(data);
        renderCardPicker();
      }).catch(function (err) {
        if (err.message === "stale") return;
        showError("role-panel", err.message);
      });
  }

  function condCard(betaKey, rc, timeline) {
    var beta = betaKey === "beta0" ? 0 : 1;
    var last = timeline[timeline.length - 1];
    var m = rc["m_" + betaKey];
    var card = el("div", "cond-card");
    var label = beta === 0 ? "β0 均等（參考）" : "β1 回饋（對比）";
    card.appendChild(el("h4", null, label));
    var dl = document.createElement("dl");
    var scoreB = 3 + 2 * m;
    var items = [
      ["收件", String(rc["received_" + betaKey])],
      ["新不同 P", String(rc["P_" + betaKey].split(";").filter(Boolean).length)],
      ["m", String(m)],
      ["A 分數", "10"],
      ["B 分數", String(scoreB)],
      ["C 分數", "4"],
      ["末輪票", String(last["vote_" + betaKey])],
    ];
    items.forEach(function (pair) {
      dl.appendChild(el("dt", null, pair[0]));
      dl.appendChild(el("dd", null, pair[1]));
    });
    card.appendChild(dl);
    return card;
  }

  function renderConditions(data) {
    var container = document.getElementById("role-conditions");
    var rc = data.comparison;
    var timeline = data.timeline;
    container.appendChild(condCard("beta0", rc, timeline));
    container.appendChild(condCard("beta1", rc, timeline));
  }

  function renderTimeline(data) {
    var tbody = document.getElementById("timeline-tbody");
    data.timeline.forEach(function (row) {
      var tr = document.createElement("tr");
      [
        String(row.t), String(row.m_beta0), row.vote_beta0,
        String(row.m_beta1), row.vote_beta1,
        String(row.received_beta0), String(row.received_beta1),
        String(row.new_P_beta0), String(row.new_P_beta1),
      ].forEach(function (text) {
        var td = el("td", null, text);
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
  }

  /* ---------- Card ---------- */
  var CARD_IDS = ["C1-L1", "C2-L1", "C3-L1", "P1-L1", "P2-L1", "P3-L1", "P4-L1", "P5-L1", "P6-L1"];

  function renderCardPicker() {
    var picker = document.getElementById("card-picker");
    clear(picker);
    CARD_IDS.forEach(function (sourceId) {
      var btn = el("button", "card-btn", sourceId);
      btn.type = "button";
      btn.addEventListener("click", function () {
        setHash("#/seed/" + state.seed + "/role/" + state.role + "/" + sourceId);
      });
      picker.appendChild(btn);
    });
  }

  function loadCard(seedValue, roleValue, cardValue) {
    var view = document.getElementById("card-view");
    clear(view);
    document.querySelectorAll(".card-btn").forEach(function (btn) {
      btn.classList.toggle("selected", btn.textContent === cardValue);
    });
    api("/api/card?seed=" + encodeURIComponent(seedValue) + "&role=" +
      encodeURIComponent(roleValue) + "&source_id=" + encodeURIComponent(cardValue))
      .then(function (data) {
        renderCard(view, data);
      }).catch(function (err) {
        if (err.message === "stale") return;
        showError("card-view", err.message);
      });
  }

  function chainNodeText(node) {
    if (node.kind === "initialization") {
      return node.role + "（t0 初始化持有人）";
    }
    return node.role + " t" + node.t + "（" + node.sender + " 投遞）";
  }

  function renderChainBlock(container, title, condition) {
    var block = el("div", "chain-block");
    block.appendChild(el("h5", null, title));
    if (!condition.contacted) {
      var note = el("div", "never-note");
      note.textContent = condition.never_contacted_note ||
        "10 輪內未接觸該卡（未補造路徑）。";
      block.appendChild(note);
      container.appendChild(block);
      return;
    }
    var chain = el("div", "chain");
    condition.path.forEach(function (node, idx) {
      if (idx > 0) chain.appendChild(el("span", "chain-arrow", "→"));
      var nodeEl = el("span", "chain-node" + (node.kind === "initialization" ? " init" : ""),
        chainNodeText(node));
      chain.appendChild(nodeEl);
    });
    block.appendChild(chain);
    condition.path.forEach(function (node) {
      if (node.kind !== "first_delivery" || !node.counterpart) return;
      var details = el("details", "edge-details");
      var summary = el("summary", null,
        node.sender + "@t" + node.t + " 投遞此卡給 " + node.role + "（展開看另一條件同 slot）");
      details.appendChild(summary);
      var body = el("div", "edge-body");
      var c = node.counterpart;
      var dl = document.createElement("dl");
      var pairs = [
        ["本條件", "sender " + node.sender + " → " + node.role + "，卡 " + node.source_id],
        ["另一條件（β" + c.other_beta + "）同 slot", "sender " + node.sender + " → " + c.receiver +
          "，卡 " + c.source_id],
        ["另一條件是否重複", c.new ? "否（當輪新卡）" : "是（當輪重複）"],
        ["另一條件 sender k / receiver k", c.sender_k + " / " + c.receiver_k],
        ["另一條件選中機率", String(c.p_selected)],
      ];
      pairs.forEach(function (pair) {
        dl.appendChild(el("dt", null, pair[0]));
        dl.appendChild(el("dd", null, pair[1]));
      });
      body.appendChild(dl);
      body.appendChild(el("div", "loc", "來源 trace：" + node.trace_location));
      details.appendChild(body);
      block.appendChild(details);
    });
    if (condition.first_arrival_t !== null && condition.first_arrival_t > 0) {
      block.appendChild(el("p", "hint",
        "首次到達輪次 t" + condition.first_arrival_t +
        "（父節點取得時間均早於投遞輪次）。"));
    }
    container.appendChild(block);
  }

  function renderCard(view, data) {
    var meta = data.card_meta;
    var sharedNote = meta.shared
      ? "共同卡：全體 t0 初始化持有。"
      : "P 卡：初始持有人 " + meta.initial_holders.join("、") + "。";
    view.appendChild(el("p", null, "卡片 " + meta.source_id + "（" + meta.clue_id +
      "，向量 A" + meta.vector.A + "/B" + meta.vector.B + "/C" + meta.vector.C + "）。" + sharedNote));
    renderChainBlock(view, "β0 均等", data.conditions.beta0);
    renderChainBlock(view, "β1 回饋", data.conditions.beta1);
    view.appendChild(el("p", "hint", data.witness_note));
  }

  /* ---------- Provenance ---------- */
  function loadProvenance() {
    var content = document.getElementById("provenance-content");
    if (content.dataset.loaded === "1") return;
    api("/api/provenance").then(function (data) {
      content.dataset.loaded = "1";
      var cfg = data.config;
      content.appendChild(el("h3", null, "配置與凍結錨點"));
      var cfgList = el("ul", "prov-list");
      [
        "正式 q 配置 SHA256：" + cfg.sha256,
        "凍結錨點：8419662aaa667a79156c09c776f8bcdd84b03f0a17493342d5558c37d8049cdf",
        "freeze commit：" + cfg.freeze_commit,
        "模型 SHA256：" + cfg.model_sha256,
        "材料 SHA256：" + cfg.material_sha256,
        "配置狀態：" + cfg.status,
      ].forEach(function (text) { cfgList.appendChild(el("li", null, text)); });
      content.appendChild(cfgList);
      content.appendChild(el("h3", null, "原批次與復驗"));
      var batchNote = el("p", null, data.original_batch.note);
      content.appendChild(batchNote);
      content.appendChild(el("h3", null, "來源核對（啟動時逐項 sha256）"));
      var verList = el("ul", "prov-list");
      data.verifications.forEach(function (v) {
        var li = el("li");
        li.appendChild(el("span", v.ok ? "ok-mark" : "bad-mark", v.ok ? "✓ " : "✗ "));
        li.appendChild(el("span", null, v.path + "  " + (v.sha256 || v.error || "")));
        verList.appendChild(li);
      });
      content.appendChild(verList);
      content.appendChild(el("p", "hint",
        "檢視器 model_calls=" + data.viewer.model_calls +
        "；來源索引 totals：" + JSON.stringify(data.source_index.totals) + "。"));
    }).catch(function (err) {
      if (err.message === "stale") return;
      showError("provenance-content", err.message);
    });
  }

  /* ---------- 事件 ---------- */
  document.addEventListener("DOMContentLoaded", function () {
    loadOverview();
    document.getElementById("back-to-overview").addEventListener("click", function () {
      setHash("#/");
    });
    document.getElementById("back-to-seed").addEventListener("click", function () {
      setHash("#/seed/" + state.seed);
    });
    document.getElementById("role-filter").addEventListener("change", renderRoleGrid);
    document.querySelectorAll(".case-btn").forEach(function (btn) {
      btn.addEventListener("click", function () {
        setHash("#/seed/" + btn.dataset.seed);
      });
    });
    document.getElementById("provenance-box").addEventListener("toggle", function (ev) {
      if (ev.target.open) loadProvenance();
    });
    window.addEventListener("hashchange", applyHash);
    applyHash();
  });
})();
