/* 实时交互实验台前端逻辑：零外部依赖，原生 fetch + 原生 SVG 绘制。
   图表颜色由 CSS 变量控制（浅色/深色双主题自动适配）；主题可切换并记忆。 */
(function () {
  'use strict';

  var STAR_URL = 'http://127.0.0.1:8767/';
  var THEME_KEY = 'live_lab_theme';

  var TOPO_LABEL = {
    all_to_all: '全员互聊',
    small_world_medium: '小圈子·中桥接',
    small_world_low: '小圈子·低桥接'
  };

  var lastResult = null; // 缓存最近一次结果，供主题切换时重绘

  /* ============================ 主题 ============================ */

  var mqDark = window.matchMedia('(prefers-color-scheme: dark)');

  function getSavedTheme() {
    try { return localStorage.getItem(THEME_KEY) || 'light'; }
    catch (e) { return 'light'; }
  }

  function applyTheme(mode) {
    var isDark = mode === 'dark' || (mode === 'system' && mqDark.matches);
    document.documentElement.toggleAttribute('data-theme', isDark);
    document.querySelectorAll('#theme-seg button').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-theme') === mode);
    });
    if (lastResult) { render(lastResult); } // 主题变化后按新颜色重绘
  }

  function setTheme(mode) {
    try { localStorage.setItem(THEME_KEY, mode); } catch (e) { /* 忽略存储失败 */ }
    applyTheme(mode);
  }

  /* ============================ 图表配色（读 CSS 变量） ============================ */

  function chartColors() {
    var cs = getComputedStyle(document.documentElement);
    var g = function (name, fb) {
      var v = cs.getPropertyValue(name).trim();
      return v || fb;
    };
    return {
      grid: g('--chart-grid', '#ececf0'),
      axis: g('--chart-axis', '#6e6e73'),
      half: g('--chart-half', '#c03a2b'),
      base: g('--chart-base', '#9aa7bd'),
      cur: g('--chart-cur', '#356ae6'),
      dotRing: g('--chart-dot-ring', '#ffffff')
    };
  }

  /* ============================ 控件 ============================ */

  function getParams() {
    var active = document.querySelector('#topology-seg button.active');
    return {
      beta: parseFloat(document.getElementById('beta').value),
      q: parseFloat(document.getElementById('q').value),
      topology: active ? active.getAttribute('data-topo') : 'small_world_low',
      seed: parseInt(document.getElementById('seed').value, 10) || 0
    };
  }

  function setChoice(id, outcome) {
    var el = document.getElementById(id);
    var map = { A: 'A', B: 'B', C: 'C', tie: '平票' };
    el.textContent = map[outcome] || outcome;
    el.className = 'choice' + (outcome === 'tie' ? ' tie' : '');
  }

  /* ============================ 图表 ============================ */

  function drawChart(container, base, cur, N) {
    var C = chartColors();
    var rounds = base.b_votes.length;
    var W = 720, H = 300;
    var padL = 40, padR = 20, padT = 18, padB = 34;
    var plotW = W - padL - padR;
    var plotH = H - padT - padB;
    var maxY = N;
    var x = function (i) { return padL + (rounds > 1 ? (i / (rounds - 1)) * plotW : 0); };
    var y = function (v) { return padT + (1 - v / maxY) * plotH; };

    var s = '<svg viewBox="0 0 ' + W + ' ' + H + '" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="B票走势折线图">';

    [0, 3, 6, 9, 12].forEach(function (t) {
      var yy = y(t);
      s += '<line x1="' + padL + '" y1="' + yy + '" x2="' + (W - padR) + '" y2="' + yy + '" stroke="' + C.grid + '" stroke-width="1"/>';
      s += '<text x="' + (padL - 6) + '" y="' + (yy + 3.5) + '" fill="' + C.axis + '" font-size="11" text-anchor="end">' + t + '</text>';
    });

    var halfY = y(N / 2);
    s += '<line x1="' + padL + '" y1="' + halfY + '" x2="' + (W - padR) + '" y2="' + halfY + '" stroke="' + C.half + '" stroke-width="1.25" stroke-dasharray="5 4"/>';
    s += '<text x="' + (W - padR) + '" y="' + (halfY - 5) + '" fill="' + C.half + '" font-size="11" text-anchor="end">过半线 ' + (N / 2) + '</text>';

    for (var i = 0; i < rounds; i++) {
      s += '<text x="' + x(i).toFixed(1) + '" y="' + (H - padB + 16) + '" fill="' + C.axis + '" font-size="11" text-anchor="middle">' + (i + 1) + '</text>';
    }
    s += '<text x="' + ((padL + W - padR) / 2) + '" y="' + (H - 4) + '" fill="' + C.axis + '" font-size="11" text-anchor="middle">轮次</text>';

    function linePath(arr) {
      return arr.map(function (v, idx) {
        return (idx === 0 ? 'M' : 'L') + x(idx).toFixed(1) + ',' + y(v).toFixed(1);
      }).join(' ');
    }
    s += '<path d="' + linePath(base.b_votes) + '" fill="none" stroke="' + C.base + '" stroke-width="2.25" stroke-dasharray="6 4"/>';
    s += '<path d="' + linePath(cur.b_votes) + '" fill="none" stroke="' + C.cur + '" stroke-width="2.5"/>';

    function dots(arr, color, label) {
      return arr.map(function (v, idx) {
        return '<circle cx="' + x(idx).toFixed(1) + '" cy="' + y(v).toFixed(1) + '" r="4" fill="' + color + '" stroke="' + C.dotRing + '" stroke-width="1.25">' +
          '<title>' + label + ' 第 ' + (idx + 1) + ' 轮：' + v + ' 票</title></circle>';
      }).join('');
    }
    s += dots(base.b_votes, C.base, '均等基线');
    s += dots(cur.b_votes, C.cur, '当前设定');
    s += '</svg>';
    container.innerHTML = s;
  }

  function renderGiniBars(base, cur) {
    var maxG = Math.max(base.gini_final, cur.gini_final, 0.05) * 1.25;
    var pct = function (v) { return Math.max(2, (v / maxG) * 100).toFixed(1); };
    var el = document.getElementById('gini-bars');
    el.innerHTML =
      '<div class="gini-row">' +
        '<span class="gname">均等基线 β=0</span>' +
        '<div class="gini-track"><div class="gini-fill base" style="width:' + pct(base.gini_final) + '%">' + base.gini_final.toFixed(4) + '</div></div>' +
        '<span class="gval">' + base.gini_final.toFixed(4) + '</span>' +
      '</div>' +
      '<div class="gini-row">' +
        '<span class="gname">当前设定 β=' + cur.beta + '</span>' +
        '<div class="gini-track"><div class="gini-fill cur" style="width:' + pct(cur.gini_final) + '%">' + cur.gini_final.toFixed(4) + '</div></div>' +
        '<span class="gval">' + cur.gini_final.toFixed(4) + '</span>' +
      '</div>';
  }

  function generateInterpretation(res) {
    var cur = res.current, diff = res.diff;
    var beta = res.parameters.beta;
    var topoLabel = TOPO_LABEL[res.parameters.topology] || res.parameters.topology;
    var dB = diff.final_b_votes;
    var lines = [];

    if (dB > 0.5) {
      lines.push('在「' + topoLabel + '」下，信息集中（β=' + beta + '）让第 10 轮 B 票比均等基线多 ' + dB.toFixed(1) + ' 票，更多人凑齐了 B 的信息。');
    } else if (dB < -0.5) {
      lines.push('在「' + topoLabel + '」下，信息集中反而让第 10 轮 B 票比均等基线少 ' + Math.abs(dB).toFixed(1) + ' 票，集中的信息没能扩散到所有人。');
    } else {
      lines.push('在「' + topoLabel + '」下，B 票与均等基线几乎持平（相差 ' + Math.abs(dB).toFixed(1) + ' 票以内），信息集中对 B 票影响不大。');
    }

    if (res.parameters.topology === 'small_world_low' && cur.final_b_share < 0.15) {
      lines.push('圈子之间几乎断流：圈内个体看似信息更均匀，但跨圈消息流不动，群体错失最优解 B。');
    } else if (cur.final_b_share > 0.5) {
      lines.push('群体成功翻盘：多数人发现了隐藏最优解 B。');
    } else if (cur.outcome === 'B') {
      lines.push('群体最终选出了 B（隐藏最优解），但只是相对多数，尚未过半。');
    } else {
      lines.push('群体仍以 A 为主，隐藏最优解 B 未能浮现。');
    }
    return lines;
  }

  function render(res) {
    var base = res.baseline, cur = res.current, diff = res.diff;
    var N = res.parameters.N;

    document.getElementById('elapsed-badge').textContent = '实时计算 ' + res.elapsed_ms + ' ms';
    document.getElementById('cur-beta-label').textContent = String(cur.beta);

    setChoice('base-choice', base.outcome);
    setChoice('cur-choice', cur.outcome);

    document.getElementById('base-b').textContent = base.final_b_votes;
    document.getElementById('base-b-share').textContent = (base.final_b_share * 100).toFixed(1) + '%';
    document.getElementById('cur-b').textContent = cur.final_b_votes;
    document.getElementById('cur-b-share').textContent = (cur.final_b_share * 100).toFixed(1) + '%';

    document.getElementById('base-gini').textContent = base.gini_final.toFixed(4);
    document.getElementById('cur-gini').textContent = cur.gini_final.toFixed(4);

    var dg = diff.gini_final;
    var dEl = document.getElementById('gini-delta');
    dEl.textContent = 'Δ ' + (dg >= 0 ? '+' : '') + dg.toFixed(4);
    dEl.className = 'delta ' + (Math.abs(dg) < 1e-6 ? 'flat' : (dg > 0 ? 'up' : 'down'));

    drawChart(document.getElementById('chart'), base, cur, N);
    renderGiniBars(base, cur);

    var interp = generateInterpretation(res);
    document.getElementById('interpretation').innerHTML = interp.map(function (t) {
      return '<p>' + t + '</p>';
    }).join('');
  }

  async function run() {
    var params = getParams();
    var btn = document.getElementById('run-btn');
    btn.disabled = true;
    btn.textContent = '计算中…';
    try {
      var resp = await fetch('/api/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params)
      });
      var data = await resp.json().catch(function () { return {}; });
      if (!resp.ok) {
        throw new Error(data.error || ('HTTP ' + resp.status));
      }
      lastResult = data;
      render(data);
    } catch (e) {
      document.getElementById('interpretation').innerHTML = '<p>请求失败：' + e.message + '</p>';
    } finally {
      btn.disabled = false;
      btn.textContent = '一键运行对比';
    }
  }

  /* ============================ 双页联动 ============================ */

  var starLoaded = false;

  function probeStarmap(cb) {
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, 3000);
    fetch(STAR_URL, { mode: 'no-cors', cache: 'no-store', signal: controller.signal })
      .then(function () { clearTimeout(timer); cb(true); })
      .catch(function () { clearTimeout(timer); cb(false); });
  }

  function loadStarmap() {
    var frame = document.getElementById('starmap-frame');
    var hint = document.getElementById('starmap-hint');
    probeStarmap(function (ok) {
      if (ok) {
        hint.hidden = true;
        if (!starLoaded) {
          frame.src = STAR_URL;
          starLoaded = true;
        }
        frame.hidden = false;
      } else {
        frame.hidden = true;
        hint.hidden = false;
      }
    });
  }

  function switchView(view) {
    var lab = document.getElementById('view-lab');
    var star = document.getElementById('view-starmap');
    document.querySelectorAll('.nav-tab').forEach(function (t) {
      t.classList.toggle('on', t.getAttribute('data-view') === view);
    });
    if (view === 'lab') {
      lab.hidden = false;
      star.hidden = true;
    } else {
      lab.hidden = true;
      star.hidden = false;
      loadStarmap();
    }
  }

  /* ============================ 绑定 ============================ */

  function bindControls() {
    var beta = document.getElementById('beta');
    var betaVal = document.getElementById('beta-value');
    beta.addEventListener('input', function () { betaVal.textContent = beta.value; });

    var q = document.getElementById('q');
    var qVal = document.getElementById('q-value');
    q.addEventListener('input', function () { qVal.textContent = q.value; });

    var seg = document.getElementById('topology-seg');
    seg.addEventListener('click', function (ev) {
      var btn = ev.target.closest('button');
      if (!btn) { return; }
      seg.querySelectorAll('button').forEach(function (b) { b.classList.remove('active'); });
      btn.classList.add('active');
    });

    document.getElementById('run-btn').addEventListener('click', run);

    document.querySelectorAll('.nav-tab').forEach(function (tab) {
      tab.addEventListener('click', function () {
        switchView(tab.getAttribute('data-view'));
      });
    });

    document.querySelectorAll('#theme-seg button').forEach(function (b) {
      b.addEventListener('click', function () { setTheme(b.getAttribute('data-theme')); });
    });

    document.getElementById('starmap-retry').addEventListener('click', function () {
      starLoaded = false;
      loadStarmap();
    });
  }

  /* ============================ 初始化 ============================ */

  bindControls();

  var themeMode = getSavedTheme();
  applyTheme(themeMode);
  if (themeMode === 'system') {
    mqDark.addEventListener('change', function () { applyTheme(themeMode); });
  }

  run(); // 首次打开自动运行一次默认设定，避免空白
})();
