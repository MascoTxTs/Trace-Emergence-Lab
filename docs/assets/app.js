/* Trace-Emergence-Lab — 交互状态与实验记录更新逻辑 */
(function () {
  "use strict";

  var E = window.TraceEssayEngine;
  var V = window.TraceEssayVisuals;
  if (!E || !V) return;

  function $(id) { return document.getElementById(id); }

  /* ---- 0. 顶部阅读进度细线 ---- */
  var progressEl = $("reading-progress");
  function updateProgress() {
    var doc = document.documentElement;
    var scrollTop = window.scrollY || doc.scrollTop || 0;
    var maxScroll = Math.max(1, doc.scrollHeight - window.innerHeight);
    var pct = Math.min(100, Math.max(0, (scrollTop / maxScroll) * 100));
    if (progressEl) progressEl.style.width = pct.toFixed(1) + "%";
  }
  window.addEventListener("scroll", updateProgress, { passive: true });
  updateProgress();

  /* ---- 1. 首屏直觉预测（不剧透具体票数） ---- */
  var pollBtns = document.querySelectorAll("#intuition-poll .poll-btn");
  var pollFeedback = $("poll-feedback");
  pollBtns.forEach(function (btn) {
    btn.addEventListener("click", function () {
      pollBtns.forEach(function (b) {
        b.classList.remove("selected");
        b.setAttribute("aria-pressed", "false");
      });
      btn.classList.add("selected");
      btn.setAttribute("aria-pressed", "true");
      var guess = btn.getAttribute("data-guess");
      if (guess === "faster") {
        pollFeedback.textContent =
          "已记录预测：投 B 人数更多。继续向下先看第 01 章均等交流基准，再在第 02 章同屏回放检验这一判断。";
      } else {
        pollFeedback.textContent =
          "已记录预测：投 B 人数更少。继续向下先看第 01 章均等交流基准，再在第 02 章同屏回放核对两侧差异。";
      }
      pollFeedback.classList.add("visible");
    });
  });

  /* ---- 2. 第 01 章：均等交流基准（seed=2, beta=0, q=1.0） ---- */
  var ch1Sim = E.runSimulation({ N: 120, rounds: 10, seed: 2, beta: 0.0, q: 1.0, topology: "all_to_all" });
  var ch1Canvas = new V.ObservatoryCanvas($("ch1-canvas"), { layoutMode: "galaxy" });
  var ch1Round = 0;
  var ch1Timer = null;

  function renderCh1(animatePulse) {
    var snap = ch1Sim.snapshots[ch1Round];
    ch1Canvas.setState(snap, { animatePulse: !!animatePulse });
    $("ch1-round-text").textContent = ch1Round + " / 10";
    $("ch1-a-votes").textContent = String(snap.aVotes);
    $("ch1-b-votes").textContent = String(snap.bVotes);
    $("ch1-new-p").textContent = String(snap.totalNewP);
    $("ch1-gini").textContent = snap.giniK.toFixed(3);

    var badge = $("ch1-badge");
    var isBWin = snap.bVotes > snap.aVotes;
    badge.textContent = "多数投票：" + (isBWin ? "B" : "A") + "（B " + snap.bVotes + " : A " + snap.aVotes + "）";
    badge.className = "observatory-badge tabular " + (isBWin ? "choice-b" : "choice-a");

    var cap = $("ch1-caption");
    if (ch1Round === 0) {
      cap.textContent = "初始状态：每人仅持有 1 块私有线索，120 人全投选项 A。";
    } else if (ch1Round < 10) {
      cap.textContent = "第 " + ch1Round + " 轮：本轮新增送达 " + snap.totalNewP + " 次私有线索，已有 " + snap.bVotes + " 人凑齐 4 块并改投 B。";
    } else {
      cap.textContent = "第 10 轮终态：均等交流下共 64 人改投 B（超过 60 票半数线），群体多数选出更优的选项 B。";
    }
    syncCh1Buttons();
  }

  function syncCh1Buttons() {
    $("ch1-step").disabled = ch1Round >= 10;
    if (ch1Timer) {
      $("ch1-play").textContent = "暂停";
    } else if (ch1Round === 0) {
      $("ch1-play").textContent = "播放 10 轮";
    } else if (ch1Round >= 10) {
      $("ch1-play").textContent = "重播 10 轮";
    } else {
      $("ch1-play").textContent = "继续播放";
    }
  }

  function stopCh1Play() {
    if (ch1Timer) {
      clearInterval(ch1Timer);
      ch1Timer = null;
    }
    syncCh1Buttons();
  }

  $("ch1-step").addEventListener("click", function () {
    stopCh1Play();
    if (ch1Round < 10) {
      ch1Round++;
      renderCh1(true);
    }
  });

  $("ch1-reset").addEventListener("click", function () {
    stopCh1Play();
    ch1Round = 0;
    renderCh1(false);
  });

  $("ch1-play").addEventListener("click", function () {
    if (ch1Timer) {
      stopCh1Play();
      return;
    }
    if (ch1Round >= 10) {
      ch1Round = 0;
      renderCh1(false);
    }
    ch1Timer = setInterval(function () {
      if (ch1Round >= 10) {
        stopCh1Play();
        return;
      }
      ch1Round++;
      renderCh1(true);
      if (ch1Round >= 10) stopCh1Play();
    }, 600);
    syncCh1Buttons();
  });

  renderCh1(false);

  /* ---- 3. 第 02 章：左右并排同屏对比（初始停在 t=0，不提前剧透，播放/直达终态后揭晓） ---- */
  var ch2Cmp = E.runComparison({ N: 120, rounds: 10, seed: 2, beta: 1.0, q: 1.0, topology: "all_to_all" });
  var ch2LostSet = new Set(ch2Cmp.lostRoles);
  var ch2Round = 0;
  var ch2Selected = null;
  var ch2Timer = null;

  var ch2Left = new V.ObservatoryCanvas($("ch2-left-canvas"), {
    layoutMode: "galaxy",
    onSelectRole: function (idx) { selectCh2Role(idx); },
  });
  var ch2Right = new V.ObservatoryCanvas($("ch2-right-canvas"), {
    layoutMode: "galaxy",
    onSelectRole: function (idx) { selectCh2Role(idx); },
  });

  function cumulativeDuplicates(sim, upToRound) {
    var sum = 0;
    for (var t = 1; t <= upToRound; t++) sum += sim.snapshots[t].totalDuplicates;
    return sum;
  }

  function renderCh2Inspector(roleIdx) {
    var inspector = $("ch2-inspector");
    if (roleIdx === null || roleIdx === undefined) {
      inspector.hidden = true;
      return;
    }
    inspector.hidden = false;

    var diag = E.diagnoseRole(ch2Cmp, roleIdx);
    var titleEl = $("ch2-role-title");
    var metaEl = $("ch2-role-meta");
    var storyEl = $("ch2-role-story");
    var chipsEl = $("ch2-role-clues");

    metaEl.textContent = diag.roleId + " · 10 轮收信：" + diag.baseline.totalReceived + " 条（均等）→ " + diag.current.totalReceived + " 条（集中）";

    if (diag.status === "lost_B") {
      titleEl.innerHTML = diag.roleId + ' <span class="hl-trace">偏移个案：均等投 B → 集中投 A</span>';
      var firstMiss = diag.missedClues[0];
      var missClause = firstMiss
        ? "均等组中该节点在第 " + firstMiss.roundInBaseline + " 轮收到「" + firstMiss.label + "」，集中组中未收到。"
        : "";
      storyEl.textContent =
        "均等收信下，该节点末轮攒齐 " + diag.baseline.m + " 块私有线索并改投 B；" +
        "向高信息节点集中后，末轮仅持有 " + diag.current.m + " 块（未达 4 块门槛），停留在 A。" + missClause;
    } else if (diag.status === "gained_B") {
      titleEl.innerHTML = diag.roleId + ' <span class="hl-b">补入个案：均等投 A → 集中投 B</span>';
      storyEl.textContent =
        "集中模式下该节点共收到 " + diag.current.totalReceived + " 条消息（均等组为 " + diag.baseline.totalReceived +
        " 条），攒齐 " + diag.current.m + " 块私有线索改投 B。全群此类补入共 13 人，少于流失的 21 人。";
    } else if (diag.status === "stable_B") {
      titleEl.innerHTML = diag.roleId + ' <span class="hl-b">两组均投 B</span>';
      storyEl.textContent =
        "该节点在两侧均凑齐至少 4 块私有线索（均等 " + diag.baseline.m + " 块 / 集中 " + diag.current.m + " 块）。可点击带细白外环的节点查看偏移个案。";
    } else {
      titleEl.innerHTML = diag.roleId + ' <span class="hl-a">两组均投 A</span>';
      storyEl.textContent =
        "该节点在两侧均未凑齐 4 块私有线索（均等 " + diag.baseline.m + " 块 / 集中 " + diag.current.m + " 块）。可点击带细白外环的节点查看偏移个案。";
    }

    chipsEl.innerHTML = "";
    if (diag.missedClues.length) {
      diag.missedClues.forEach(function (mc) {
        var span = document.createElement("span");
        span.className = "clue-chip";
        span.textContent = "集中组漏收：" + mc.sourceId + " " + mc.label + "（均等组第 " + mc.roundInBaseline + " 轮收到）";
        chipsEl.appendChild(span);
      });
    }
  }

  function selectCh2Role(idx) {
    if (ch2Round < 10) return;
    stopCh2Play();
    ch2Selected = idx;
    renderCh2(false);
    renderCh2Inspector(idx);
  }

  function syncCh2Buttons() {
    if (ch2Timer) {
      $("ch2-play").textContent = "暂停";
    } else if (ch2Round === 0) {
      $("ch2-play").textContent = "同步回放 10 轮";
    } else if (ch2Round >= 10) {
      $("ch2-play").textContent = "重播 10 轮";
    } else {
      $("ch2-play").textContent = "继续回放";
    }
  }

  function renderCh2(animatePulse) {
    var bSnap = ch2Cmp.baseline.snapshots[ch2Round];
    var cSnap = ch2Cmp.current.snapshots[ch2Round];
    var isTerminal = ch2Round === 10;
    var showLostRing = isTerminal ? ch2LostSet : null;

    ch2Left.setState(bSnap, {
      animatePulse: !!animatePulse,
      highlightSet: showLostRing,
      selectedRole: isTerminal ? ch2Selected : null,
      interactive: isTerminal,
    });
    ch2Right.setState(cSnap, {
      animatePulse: !!animatePulse,
      highlightSet: showLostRing,
      selectedRole: isTerminal ? ch2Selected : null,
      interactive: isTerminal,
    });

    $("ch2-round-text").textContent = ch2Round + " / 10";
    var lb = $("ch2-left-badge");
    var rb = $("ch2-right-badge");
    var leftBWin = bSnap.bVotes > bSnap.aVotes;
    var rightBWin = cSnap.bVotes > cSnap.aVotes;
    lb.textContent = "B: " + bSnap.bVotes + " · 多数选 " + (leftBWin ? "B" : "A");
    lb.className = "observatory-badge tabular " + (leftBWin ? "choice-b" : "choice-a");
    rb.textContent = "B: " + cSnap.bVotes + " · 多数选 " + (rightBWin ? "B" : "A");
    rb.className = "observatory-badge tabular " + (rightBWin ? "choice-b" : "choice-a");

    var leftDup = cumulativeDuplicates(ch2Cmp.baseline, ch2Round);
    var rightDup = cumulativeDuplicates(ch2Cmp.current, ch2Round);
    $("ch2-left-dup").textContent = String(leftDup);
    $("ch2-right-dup").textContent = String(rightDup);
    $("ch2-left-gini").textContent = bSnap.giniK.toFixed(3);
    $("ch2-right-gini").textContent = cSnap.giniK.toFixed(3);

    var sumEl = $("ch2-summary");
    if (ch2Round === 0) {
      sumEl.textContent = "两侧起点完全相同（B 票均为 0）。点击「同步回放 10 轮」观察分叉过程。";
    } else if (ch2Round < 10) {
      var diffNow = cSnap.bVotes - bSnap.bVotes;
      sumEl.textContent = "第 " + ch2Round + " 轮对照：左侧均等组 B 票 " + bSnap.bVotes + "，右侧集中组 B 票 " + cSnap.bVotes +
        "（差值 " + (diffNow > 0 ? "+" : "") + diffNow + "；右侧重复消息累计 " + rightDup + " 条）。";
    } else {
      sumEl.textContent = "第 10 轮终态揭晓：右侧集中组重复消息升至 " + rightDup + " 条，B 票由左侧的 64 票降至 56 票（流失 21 人、补入 13 人），群体多数由 B 退回 A。点击画布中带细白外环的节点可查看漏收详情。";
      if (ch2Selected === null) {
        ch2Selected = ch2Cmp.lostRoles[0];
        ch2Left.setState(bSnap, { animatePulse: false, highlightSet: showLostRing, selectedRole: ch2Selected, interactive: true });
        ch2Right.setState(cSnap, { animatePulse: false, highlightSet: showLostRing, selectedRole: ch2Selected, interactive: true });
        renderCh2Inspector(ch2Selected);
      }
    }
    syncCh2Buttons();
  }

  function stopCh2Play() {
    if (ch2Timer) {
      clearInterval(ch2Timer);
      ch2Timer = null;
    }
    syncCh2Buttons();
  }

  $("ch2-play").addEventListener("click", function () {
    if (ch2Timer) {
      stopCh2Play();
      return;
    }
    if (ch2Round >= 10) {
      ch2Round = 0;
      ch2Selected = null;
      renderCh2Inspector(null);
      renderCh2(false);
    }
    ch2Timer = setInterval(function () {
      if (ch2Round >= 10) {
        stopCh2Play();
        return;
      }
      ch2Round++;
      renderCh2(true);
      if (ch2Round >= 10) stopCh2Play();
    }, 600);
    syncCh2Buttons();
  });

  $("ch2-jump").addEventListener("click", function () {
    stopCh2Play();
    ch2Round = 10;
    renderCh2(false);
  });

  var ch2LostCursor = -1;
  $("ch2-pick-lost").addEventListener("click", function () {
    stopCh2Play();
    ch2Round = 10;
    ch2LostCursor = (ch2LostCursor + 1) % ch2Cmp.lostRoles.length;
    selectCh2Role(ch2Cmp.lostRoles[ch2LostCursor]);
  });

  renderCh2(false);

  /* ---- 4. 第 03 章：局部连接拓扑对照 ---- */
  var ch3Canvas = new V.ObservatoryCanvas($("ch3-canvas"), { layoutMode: "galaxy" });
  var ch3Tabs = document.querySelectorAll("#ch3-topo-tabs .seg-btn");

  var TOPO_DESC = {
    all_to_all: {
      name: "全连接网络",
      layout: "galaxy",
      bridgeText: "全员互为候选接收者",
      explain: "全连接下线索可跨全群直接传递。",
    },
    small_world_medium: {
      name: "小圈子 · 中桥接",
      layout: "clusters",
      bridgeText: "30 个 4 人圈 + 跨圈桥接率 0.50",
      explain: "保留一半跨圈连接时，线索仍能跨圈流动，但扩散速度受邻居集合约束。",
    },
    small_world_low: {
      name: "小圈子 · 低桥接",
      layout: "clusters",
      bridgeText: "30 个 4 人圈 + 跨圈桥接率 0.10",
      explain: "跨圈桥接率降至 0.10 后，大部分消息在 4 人圈内循环，两侧终局 B 票同步下降。",
    },
  };

  function renderCh3(topoKey) {
    var info = TOPO_DESC[topoKey];
    var cmp = E.runComparison({ N: 120, rounds: 10, seed: 2, beta: 1.0, q: 1.0, topology: topoKey });
    var finalSnap = cmp.current.snapshots[10];

    ch3Canvas.setState(finalSnap, { layoutMode: info.layout, animatePulse: true });
    $("ch3-title").textContent = info.name + " · 第 10 轮终态（β = 1）";
    $("ch3-topo-meta").textContent = "桥接概率 " + cmp.current.network.bridgeRatio.toFixed(2);
    $("ch3-bridge-count").textContent = info.bridgeText;

    var badge = $("ch3-badge");
    var isB = cmp.current.final.choice === "B";
    badge.textContent = "多数投票：" + cmp.current.final.choice;
    badge.className = "observatory-badge tabular " + (isB ? "choice-b" : "choice-a");

    $("ch3-base-b").textContent = String(cmp.baseline.final.bVotes);
    $("ch3-cur-b").textContent = String(cmp.current.final.bVotes);
    var d = cmp.diff.bVotes;
    $("ch3-diff-b").textContent = (d > 0 ? "+" : "") + d;
    $("ch3-gini").textContent = cmp.current.final.giniK.toFixed(3);
    $("ch3-caption").textContent = info.explain +
      "（seed = 2, q = 1.0：均等组 B 票 " + cmp.baseline.final.bVotes + " → 集中组 " + cmp.current.final.bVotes + "）。";
  }

  ch3Tabs.forEach(function (tab) {
    tab.addEventListener("click", function () {
      ch3Tabs.forEach(function (t) { t.classList.remove("active"); });
      tab.classList.add("active");
      renderCh3(tab.getAttribute("data-topo"));
    });
  });

  renderCh3("all_to_all");

  /* ---- 5. 第 04 章：多参数实验台 ---- */
  var COCOON_LEVELS = [
    { label: "全连接", topology: "all_to_all", bridgeRatio: 1.0 },
    { label: "桥接 0.50", topology: "small_world_medium", bridgeRatio: 0.5 },
    { label: "桥接 0.10", topology: "small_world_low", bridgeRatio: 0.1 },
    { label: "桥接 0.04", topology: "small_world_low", bridgeRatio: 0.04 },
  ];

  var labSeed = 2;
  var sliderBeta = $("slider-beta");
  var sliderQ = $("slider-q");
  var sliderCocoon = $("slider-cocoon");

  function runLab() {
    var beta = parseFloat(sliderBeta.value);
    var q = parseFloat(sliderQ.value);
    var cocoon = COCOON_LEVELS[parseInt(sliderCocoon.value, 10)] || COCOON_LEVELS[0];

    $("val-beta").textContent = beta.toFixed(1);
    $("val-q").textContent = q.toFixed(2);
    $("val-cocoon").textContent = cocoon.label;
    $("lab-seed-num").textContent = String(labSeed);

    var t0 = performance.now();
    var cmp = E.runComparison({
      N: 120,
      rounds: 10,
      seed: labSeed,
      beta: beta,
      q: q,
      topology: cocoon.topology,
      bridgeRatio: cocoon.bridgeRatio,
    });
    var elapsed = performance.now() - t0;

    V.renderComparisonChart($("lab-chart"), cmp);
    $("lab-elapsed").textContent = "本地耗时：" + elapsed.toFixed(1) + " ms";
    $("lab-base-b").textContent = String(cmp.baseline.final.bVotes);
    $("lab-cur-b").textContent = String(cmp.current.final.bVotes);
    $("lab-gini").textContent = cmp.current.final.giniK.toFixed(3);

    var choiceEl = $("lab-choice");
    choiceEl.textContent = cmp.current.final.choice;
    choiceEl.className = "metric-value " + (cmp.current.final.choice === "B" ? "val-b" : "val-a");

    var diffB = cmp.diff.bVotes;
    var diffGini = cmp.diff.giniK;
    if (beta === 0) {
      $("lab-caption").textContent = "seed = " + labSeed + "，β = 0.0（与基准重合）：终局 B 票 " +
        cmp.current.final.bVotes + "，多数选 " + cmp.current.final.choice + "。向右拖动 β 可对比集中效应。";
    } else {
      $("lab-caption").textContent = "seed = " + labSeed + "，β = " + beta.toFixed(1) + "，q = " + q.toFixed(2) + "（" + cocoon.label + "）：" +
        "B 票 " + cmp.baseline.final.bVotes + " → " + cmp.current.final.bVotes +
        "（差值 " + (diffB > 0 ? "+" : "") + diffB + "，流失 " + cmp.lostRoles.length + " / 补入 " + cmp.gainedRoles.length + "），" +
        "k-Gini 变化 " + (diffGini >= 0 ? "+" : "") + diffGini.toFixed(3) + "。";
    }
  }

  sliderBeta.addEventListener("input", runLab);
  sliderQ.addEventListener("input", runLab);
  sliderCocoon.addEventListener("input", runLab);
  $("lab-rerun").addEventListener("click", runLab);
  $("lab-next-seed").addEventListener("click", function () {
    labSeed = (labSeed + 1) % 20;
    runLab();
  });

  runLab();
})();
