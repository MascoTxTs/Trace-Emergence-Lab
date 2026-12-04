/* Trace-Emergence-Lab — 互动科普长文交互逻辑 */
(function () {
  "use strict";

  var E = window.TraceEssayEngine;
  var V = window.TraceEssayVisuals;
  if (!E || !V) return;

  function $(id) { return document.getElementById(id); }

  /* ---- 0. 阅读进度条 ---- */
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

  /* ---- 1. 开篇直觉投票 ---- */
  var pollBtns = document.querySelectorAll("#intuition-poll .poll-btn");
  var pollFeedback = $("poll-feedback");
  pollBtns.forEach(function (btn) {
    btn.addEventListener("click", function () {
      pollBtns.forEach(function (b) { b.classList.remove("selected"); });
      btn.classList.add("selected");
      var guess = btn.getAttribute("data-guess");
      if (guess === "faster") {
        pollFeedback.innerHTML =
          "<strong>非常符合大多数人的第一直觉！</strong>把信息交给懂行的人，听起来确实像“好钢用在刀刃上”。不过别急着下结论——往下滑，我们在同一批 120 个人里先跑一轮“人人平等”，再打开“懂王集中”，看看直觉会不会被打脸。";
      } else {
        pollFeedback.innerHTML =
          "<strong>敏锐的直觉！</strong>你已经嗅到了“马太效应”的隐患。但具体是怎么发生的——为什么懂王越多，反而越容易拖垮投票？往下滑，你可以在深空观测窗里亲手抓出那 21 位被拖偏的成员。";
      }
      pollFeedback.classList.add("visible");
    });
  });

  /* ---- 2. 第 1 章：人人平等聊（seed=2, beta=0, q=1.0） ---- */
  var ch1Sim = E.runSimulation({ N: 120, rounds: 10, seed: 2, beta: 0.0, q: 1.0, topology: "all_to_all" });
  var ch1Canvas = new V.ObservatoryCanvas($("ch1-canvas"), { layoutMode: "galaxy" });
  var ch1Round = 0;
  var ch1Timer = null;

  function renderCh1(animatePulse) {
    var snap = ch1Sim.snapshots[ch1Round];
    ch1Canvas.setState(snap, { animatePulse: !!animatePulse });
    $("ch1-round-text").textContent = "第 " + ch1Round + " / 10 轮";
    $("ch1-a-votes").textContent = String(snap.aVotes);
    $("ch1-b-votes").textContent = String(snap.bVotes);
    $("ch1-new-p").textContent = String(snap.totalNewP);
    $("ch1-gini").textContent = snap.giniK.toFixed(3);

    var badge = $("ch1-badge");
    var isBWin = snap.bVotes > snap.aVotes;
    badge.textContent = isBWin ? "当前群体选择：B（找到最优解）" : "当前群体选择：A（次优）";
    badge.className = "observatory-badge tabular " + (isBWin ? "choice-b" : "choice-a");

    var cap = $("ch1-caption");
    if (ch1Round === 0) {
      cap.textContent = "开局第 0 轮：所有人只看到表面夸 A 的公开资料，加上各自手里 1 条零碎的 B 线索，120 人全部投给 A。点击「传话 1 轮」开始聊天。";
    } else if (ch1Round <= 3) {
      cap.textContent = "第 " + ch1Round + " 轮：关键 B 线索正在人群里四散传开，但大多数人手里还没凑齐 4 条，所以星盘依然以暖琥珀色（投 A）为主。";
    } else if (ch1Round < 10) {
      cap.textContent = "第 " + ch1Round + " 轮：冰青蓝星点开始成片点亮！已有 " + snap.bVotes + " 人攒够了至少 4 条 B 的关键优势，改投方案 B。";
    } else {
      cap.textContent = "第 10 轮终局：在人人平等的交流下，共有 " + snap.bVotes + " 人（超过半数）改投 B，群体成功跨越信息盲区，选出了真正更好的方案 B！";
    }
  }

  function stopCh1Play() {
    if (ch1Timer) {
      clearInterval(ch1Timer);
      ch1Timer = null;
    }
    $("ch1-play").textContent = "播放 10 轮";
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
    $("ch1-play").textContent = "暂停播放";
    ch1Timer = setInterval(function () {
      if (ch1Round >= 10) {
        stopCh1Play();
        return;
      }
      ch1Round++;
      renderCh1(true);
      if (ch1Round >= 10) stopCh1Play();
    }, 680);
  });

  renderCh1(false);

  /* ---- 3. 第 2 章：双窗对比（β=0 vs β=1）+ 点击被拖偏成员 ---- */
  var ch2Cmp = E.runComparison({ N: 120, rounds: 10, seed: 2, beta: 1.0, q: 1.0, topology: "all_to_all" });
  var ch2LostSet = new Set(ch2Cmp.lostRoles);
  var ch2Round = 10;
  var ch2Selected = ch2Cmp.lostRoles[0];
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
    var diag = E.diagnoseRole(ch2Cmp, roleIdx);
    var titleEl = $("ch2-role-title");
    var metaEl = $("ch2-role-meta");
    var storyEl = $("ch2-role-story");
    var chipsEl = $("ch2-role-clues");

    metaEl.textContent = "编号 " + diag.roleId + " · 累计收信：" + diag.baseline.totalReceived + " 条（均等）→ " + diag.current.totalReceived + " 条（集中）";

    if (diag.status === "lost_B") {
      titleEl.innerHTML = diag.displayName + ' <span class="hl-drift">被拖偏：原本投 B → 改投 A</span>';
      var firstMiss = diag.missedClues[0];
      var missSentence = firstMiss
        ? "比如在人人平等的群里，TA 第 <strong>" + firstMiss.roundInBaseline + " 轮</strong>就收到了关键线索【" + firstMiss.label + "】；"
        : "";
      storyEl.innerHTML =
        "在“人人平等”的群里，TA 最终攒齐了 <strong>" + diag.baseline.m + " 条</strong> B 的关键优势，顺利改投最优方案 B。" +
        "但开启“懂王集中”后，消息更多流向了别人，" + missSentence +
        "结果 TA 到第 10 轮只攒到 <strong>" + diag.current.m + " 条</strong>关键线索（差一点才够 4 条），只能继续投给次优方案 A。";
    } else if (diag.status === "gained_B") {
      titleEl.innerHTML = diag.displayName + ' <span class="hl-b">受益者：原本投 A → 改投 B</span>';
      storyEl.innerHTML =
        "在“懂王集中”模式里，TA 因为较早拿到更多线索而被系统偏爱，总共收到 <strong>" + diag.current.totalReceived +
        " 条</strong>消息（均等时只有 " + diag.baseline.totalReceived + " 条），攒够了 " + diag.current.m +
        " 条关键线索改投 B。但全群这样的受益者只有 13 人，远抵不上被拖偏的 21 人。";
    } else if (diag.status === "stable_B") {
      titleEl.innerHTML = diag.displayName + ' <span class="hl-b">两边都选对了 B</span>';
      storyEl.innerHTML =
        "无论是否开启集中，TA 都凑齐了至少 4 条 B 线索（均等 " + diag.baseline.m + " 条 / 集中 " + diag.current.m + " 条），坚定投给 B。可以试试点击带粉色光环的星点，看看被拖偏的成员。";
    } else {
      titleEl.innerHTML = diag.displayName + ' <span class="hl-a">两边都停留在 A</span>';
      storyEl.innerHTML =
        "在两种规则下，TA 到第 10 轮都只攒到不足 4 条 B 线索（均等 " + diag.baseline.m + " 条 / 集中 " + diag.current.m + " 条），始终投给 A。试试点击带粉色光环的星点，查看被拖偏的成员。";
    }

    chipsEl.innerHTML = "";
    if (diag.missedClues.length) {
      diag.missedClues.forEach(function (mc) {
        var span = document.createElement("span");
        span.className = "clue-chip";
        span.textContent = "错过线索：" + mc.label + "（原第 " + mc.roundInBaseline + " 轮拿到）";
        chipsEl.appendChild(span);
      });
    }
  }

  function selectCh2Role(idx) {
    ch2Selected = idx;
    renderCh2(false);
    renderCh2Inspector(idx);
  }

  function renderCh2(animatePulse) {
    var bSnap = ch2Cmp.baseline.snapshots[ch2Round];
    var cSnap = ch2Cmp.current.snapshots[ch2Round];
    var showLostRing = ch2Round === 10 ? ch2LostSet : null;

    ch2Left.setState(bSnap, {
      animatePulse: !!animatePulse,
      highlightSet: showLostRing,
      selectedRole: ch2Selected,
    });
    ch2Right.setState(cSnap, {
      animatePulse: !!animatePulse,
      highlightSet: showLostRing,
      selectedRole: ch2Selected,
    });

    $("ch2-round-text").textContent = "第 " + ch2Round + " / 10 轮";
    var lb = $("ch2-left-badge");
    var rb = $("ch2-right-badge");
    var leftBWin = bSnap.bVotes > bSnap.aVotes;
    var rightBWin = cSnap.bVotes > cSnap.aVotes;
    lb.textContent = "B：" + bSnap.bVotes + " 票 · " + (leftBWin ? "选 B" : "选 A");
    lb.className = "observatory-badge tabular " + (leftBWin ? "choice-b" : "choice-a");
    rb.textContent = "B：" + cSnap.bVotes + " 票 · " + (rightBWin ? "选 B" : (ch2Round === 10 ? "翻车选 A" : "选 A"));
    rb.className = "observatory-badge tabular " + (rightBWin ? "choice-b" : "choice-a");

    $("ch2-left-dup").textContent = String(cumulativeDuplicates(ch2Cmp.baseline, ch2Round));
    $("ch2-right-dup").textContent = String(cumulativeDuplicates(ch2Cmp.current, ch2Round));
    $("ch2-left-gini").textContent = bSnap.giniK.toFixed(3);
    $("ch2-right-gini").textContent = cSnap.giniK.toFixed(3);
  }

  function stopCh2Play() {
    if (ch2Timer) {
      clearInterval(ch2Timer);
      ch2Timer = null;
    }
    $("ch2-play").textContent = "同屏播放 10 轮";
  }

  $("ch2-play").addEventListener("click", function () {
    if (ch2Timer) {
      stopCh2Play();
      return;
    }
    ch2Round = 0;
    renderCh2(false);
    $("ch2-play").textContent = "暂停播放";
    ch2Timer = setInterval(function () {
      if (ch2Round >= 10) {
        stopCh2Play();
        return;
      }
      ch2Round++;
      renderCh2(true);
      if (ch2Round >= 10) stopCh2Play();
    }, 680);
  });

  $("ch2-jump").addEventListener("click", function () {
    stopCh2Play();
    ch2Round = 10;
    renderCh2(false);
  });

  var ch2LostCursor = 0;
  $("ch2-pick-lost").addEventListener("click", function () {
    stopCh2Play();
    ch2Round = 10;
    ch2LostCursor = (ch2LostCursor + 1) % ch2Cmp.lostRoles.length;
    selectCh2Role(ch2Cmp.lostRoles[ch2LostCursor]);
  });

  renderCh2(false);
  renderCh2Inspector(ch2Selected);

  /* ---- 4. 第 3 章：小圈子对比 ---- */
  var ch3Canvas = new V.ObservatoryCanvas($("ch3-canvas"), { layoutMode: "galaxy" });
  var ch3Tabs = document.querySelectorAll("#ch3-topo-tabs .seg-btn");

  var TOPO_DESC = {
    all_to_all: {
      name: "全员互聊",
      layout: "galaxy",
      bridgeText: "全员两两可达（无圈层壁垒）",
      explain: "没有圈层阻隔时，关键 B 线索在全群自由流动；但开启“懂王集中”后，流量向高信息节点倾斜，仍会让 B 票净减少。",
    },
    small_world_medium: {
      name: "小圈子 · 中桥接",
      layout: "clusters",
      bridgeText: "30 个 4 人小圈子 + 50% 跨圈连接",
      explain: "熟人小圈子开始成形，但跨圈桥梁依然充足，线索还能较快跨圈扩散，此时“懂王集中”与圈层效应共同作用。",
    },
    small_world_low: {
      name: "小圈子 · 低桥接",
      layout: "clusters",
      bridgeText: "30 个 4 人小圈子 + 仅 10% 跨圈桥",
      explain: "当跨圈桥梁骤减到 10%，线索更容易在小圈子内部打转重复，信息分布不均与圈层壁垒叠加，决定了多少人能跨越 4 条线索门槛。",
    },
  };

  function renderCh3(topoKey) {
    var info = TOPO_DESC[topoKey];
    var cmp = E.runComparison({ N: 120, rounds: 10, seed: 2, beta: 1.0, q: 1.0, topology: topoKey });
    var finalSnap = cmp.current.snapshots[10];

    ch3Canvas.setState(finalSnap, { layoutMode: info.layout, animatePulse: true });
    $("ch3-title").textContent = info.name + " · 第 10 轮终局（开启 β = 1）";
    $("ch3-topo-meta").textContent = "跨圈桥接率：" + Math.round(cmp.current.network.bridgeRatio * 100) + "%";
    $("ch3-bridge-count").textContent = info.bridgeText;

    var badge = $("ch3-badge");
    var isB = cmp.current.final.choice === "B";
    badge.textContent = "群体选择：" + cmp.current.final.choice + (isB ? "（最优）" : "（次优）");
    badge.className = "observatory-badge tabular " + (isB ? "choice-b" : "choice-a");

    $("ch3-base-b").textContent = String(cmp.baseline.final.bVotes);
    $("ch3-cur-b").textContent = String(cmp.current.final.bVotes);
    var d = cmp.diff.bVotes;
    $("ch3-diff-b").textContent = (d > 0 ? "+" : "") + d;
    $("ch3-gini").textContent = cmp.current.final.giniK.toFixed(3);
    $("ch3-caption").textContent = info.explain +
      " 本设定下：均等基准 B 票为 " + cmp.baseline.final.bVotes + "，开启集中后变为 " + cmp.current.final.bVotes +
      "（差值 " + (d > 0 ? "+" : "") + d + " 票，信息不均 Gini = " + cmp.current.final.giniK.toFixed(3) + "）。";
  }

  ch3Tabs.forEach(function (tab) {
    tab.addEventListener("click", function () {
      ch3Tabs.forEach(function (t) { t.classList.remove("active"); });
      tab.classList.add("active");
      renderCh3(tab.getAttribute("data-topo"));
    });
  });

  renderCh3("all_to_all");

  /* ---- 5. 第 4 章：自由实验台 ---- */
  var COCOON_LEVELS = [
    { label: "全员互聊", topology: "all_to_all", bridgeRatio: 1.0 },
    { label: "中桥接 (50%)", topology: "small_world_medium", bridgeRatio: 0.5 },
    { label: "低桥接 (10%)", topology: "small_world_low", bridgeRatio: 0.1 },
    { label: "极封闭 (4%)", topology: "small_world_low", bridgeRatio: 0.04 },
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
    $("val-q").textContent = Math.round(q * 100) + "%";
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
    $("lab-elapsed").textContent = "浏览器实时计算耗时：" + elapsed.toFixed(1) + " ms";
    $("lab-base-b").textContent = String(cmp.baseline.final.bVotes);
    $("lab-cur-b").textContent = String(cmp.current.final.bVotes);
    $("lab-gini").textContent = cmp.current.final.giniK.toFixed(3);

    var choiceEl = $("lab-choice");
    choiceEl.textContent = "方案 " + cmp.current.final.choice;
    choiceEl.className = "metric-value " + (cmp.current.final.choice === "B" ? "val-b" : "val-a");

    var diffB = cmp.diff.bVotes;
    var diffGini = cmp.diff.giniK;
    var summary = "种子 #" + labSeed + "、采信率 " + Math.round(q * 100) + "%、" + cocoon.label + " 下：";
    if (beta === 0) {
      summary += "当前 β = 0（与人人平等基准重合），最终 " + cmp.current.final.bVotes + " 人投 B，群体选择方案 " + cmp.current.final.choice + "。试着把“信息集中度”往右拉！";
    } else if (diffB < 0) {
      summary += "开启 β = " + beta.toFixed(1) + " 后，信息不均度 Gini 上升了 +" + diffGini.toFixed(3) +
        "，支持最优方案 B 的票数反而少了 " + Math.abs(diffB) + " 票（" + cmp.baseline.final.bVotes + " → " + cmp.current.final.bVotes + "）。";
    } else if (diffB === 0) {
      summary += "虽然 B 票总数持平（均为 " + cmp.current.final.bVotes + " 票），但信息不均度 Gini 变化了 " + (diffGini >= 0 ? "+" : "") + diffGini.toFixed(3) +
        "，人群内部已有 " + cmp.lostRoles.length + " 人流失 B 票、" + cmp.gainedRoles.length + " 人补入。";
    } else {
      summary += "在这组特定随机开局下，B 票增加了 +" + diffB + " 票（" + cmp.baseline.final.bVotes + " → " + cmp.current.final.bVotes +
        "），但信息不均度仍上升了 +" + diffGini.toFixed(3) + "——不同随机种子各有起伏，多点几次“换一批随机开局”可以看到整体趋势。";
    }
    $("lab-caption").textContent = summary;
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
