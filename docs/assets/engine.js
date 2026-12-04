/* Trace-Emergence-Lab — 纯前端 120 人可复现规则引擎
 * 严格对齐冻结核心 src/information_feedback.py (v0.1.1) 与
 * src/network_topology_experiment.py 的动力学规则与 SHA-256 键控随机流。
 * 零外部依赖，可在浏览器与 Node 中直接运行。
 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.TraceEssayEngine = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /* ---- 1. 轻量同步 SHA-256（与 Python hashlib.sha256 逐位一致） ---- */
  var K256 = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  var W_BUF = new Uint32Array(64);
  var POW2_53 = 9007199254740992; // 2 ** 53

  function utf8Bytes(str) {
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var code = str.charCodeAt(i);
      if (code < 0x80) {
        out.push(code);
      } else if (code < 0x800) {
        out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
      } else if (code < 0xd800 || code >= 0xe000) {
        out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
      } else {
        i++;
        code = 0x10000 + (((code & 0x3ff) << 10) | (str.charCodeAt(i) & 0x3ff));
        out.push(
          0xf0 | (code >> 18),
          0x80 | ((code >> 12) & 0x3f),
          0x80 | ((code >> 6) & 0x3f),
          0x80 | (code & 0x3f)
        );
      }
    }
    return out;
  }

  function sha256First8Bytes(str) {
    var bytes = utf8Bytes(str);
    var bitLen = bytes.length * 8;
    bytes.push(0x80);
    while ((bytes.length % 64) !== 56) bytes.push(0);
    var hiLen = Math.floor(bitLen / 4294967296);
    var loLen = bitLen >>> 0;
    bytes.push(
      (hiLen >>> 24) & 0xff, (hiLen >>> 16) & 0xff, (hiLen >>> 8) & 0xff, hiLen & 0xff,
      (loLen >>> 24) & 0xff, (loLen >>> 16) & 0xff, (loLen >>> 8) & 0xff, loLen & 0xff
    );

    var h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    var h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;

    for (var offset = 0; offset < bytes.length; offset += 64) {
      for (var i = 0; i < 16; i++) {
        var j = offset + i * 4;
        W_BUF[i] = ((bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]) >>> 0;
      }
      for (var t = 16; t < 64; t++) {
        var w15 = W_BUF[t - 15];
        var s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
        var w2 = W_BUF[t - 2];
        var s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
        W_BUF[t] = (W_BUF[t - 16] + s0 + W_BUF[t - 7] + s1) >>> 0;
      }

      var a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (var r = 0; r < 64; r++) {
        var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        var ch = (e & f) ^ ((~e) & g);
        var temp1 = (h + S1 + ch + K256[r] + W_BUF[r]) >>> 0;
        var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var temp2 = (S0 + maj) >>> 0;

        h = g; g = f; f = e; e = (d + temp1) >>> 0;
        d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
      }

      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }

    return [h0, h1];
  }

  function hashU(seed) {
    var parts = [String(seed)];
    for (var i = 1; i < arguments.length; i++) {
      parts.push(String(arguments[i]));
    }
    var pair = sha256First8Bytes(parts.join("|"));
    // Python: int.from_bytes(digest[:8], "big") >> 11  -> top 53 bits
    // top 32 bits = pair[0], next 21 bits = pair[1] >>> 11
    var top53 = pair[0] * 2097152 + (pair[1] >>> 11);
    return top53 / POW2_53;
  }

  /* ---- 2. 冻结合成材料（9 张计分卡） ---- */
  var CLUES = [
    { clueId: "clue-01", sourceId: "C1-L1", label: "场地租金与预算", shortLabel: "成本", isPrivate: false, vector: { A: 4, B: 1, C: 2 } },
    { clueId: "clue-02", sourceId: "C2-L1", label: "地铁与公交可达性", shortLabel: "交通", isPrivate: false, vector: { A: 3, B: 1, C: 1 } },
    { clueId: "clue-03", sourceId: "C3-L1", label: "周末档期与时长", shortLabel: "档期", isPrivate: false, vector: { A: 3, B: 1, C: 1 } },
    { clueId: "clue-04", sourceId: "P1-L1", label: "高清投影与幕布", shortLabel: "投影", isPrivate: true, vector: { A: 0, B: 2, C: 0 } },
    { clueId: "clue-05", sourceId: "P2-L1", label: "无线麦克风与音响", shortLabel: "音响", isPrivate: true, vector: { A: 0, B: 2, C: 0 } },
    { clueId: "clue-06", sourceId: "P3-L1", label: "可移动分组圆桌", shortLabel: "桌位", isPrivate: true, vector: { A: 0, B: 2, C: 0 } },
    { clueId: "clue-07", sourceId: "P4-L1", label: "无障碍电梯与坡道", shortLabel: "无障碍", isPrivate: true, vector: { A: 0, B: 2, C: 0 } },
    { clueId: "clue-08", sourceId: "P5-L1", label: "新风与自然通风", shortLabel: "通风", isPrivate: true, vector: { A: 0, B: 2, C: 0 } },
    { clueId: "clue-09", sourceId: "P6-L1", label: "独立签到与休息区", shortLabel: "签到区", isPrivate: true, vector: { A: 0, B: 2, C: 0 } },
  ];

  var CLUE_BY_ID = {};
  var CLUE_INDEX = {};
  for (var ci = 0; ci < CLUES.length; ci++) {
    CLUE_BY_ID[CLUES[ci].clueId] = CLUES[ci];
    CLUE_INDEX[CLUES[ci].clueId] = ci;
  }

  var PRESET_TOPOLOGIES = {
    all_to_all: { kind: "all_to_all", bridgeRatio: 1.0, label: "全员互聊" },
    small_world_medium: { kind: "small_world", bridgeRatio: 0.5, label: "小圈子·中桥接" },
    small_world_low: { kind: "small_world", bridgeRatio: 0.1, label: "小圈子·低桥接" },
  };

  /* ---- 3. 统计与投票工具 ---- */
  function formatRoleId(index) {
    return index < 10 ? "role-0" + index : "role-" + index;
  }

  function gini(values) {
    var n = values.length;
    if (!n) return 0;
    var sum = 0;
    for (var i = 0; i < n; i++) sum += values[i];
    var mean = sum / n;
    if (mean === 0) return 0;
    var diff = 0;
    for (var a = 0; a < n; a++) {
      var va = values[a];
      for (var b = 0; b < n; b++) {
        diff += Math.abs(va - values[b]);
      }
    }
    return diff / (2 * mean * n * n);
  }

  function computeScoresFromMask(mask) {
    var sA = 0, sB = 0, sC = 0;
    for (var i = 0; i < 9; i++) {
      if (mask & (1 << i)) {
        var v = CLUES[i].vector;
        sA += v.A; sB += v.B; sC += v.C;
      }
    }
    return { A: sA, B: sB, C: sC };
  }

  function chooseOption(scores) {
    var best = "A";
    if (scores.B > scores[best]) best = "B";
    if (scores.C > scores[best]) best = "C";
    return best;
  }

  function popcount9(mask) {
    var c = 0;
    for (var i = 0; i < 9; i++) if (mask & (1 << i)) c++;
    return c;
  }

  function privateCount9(mask) {
    var c = 0;
    for (var i = 3; i < 9; i++) if (mask & (1 << i)) c++;
    return c;
  }

  function maskToClueIds(mask) {
    var out = [];
    for (var i = 0; i < 9; i++) {
      if (mask & (1 << i)) out.push(CLUES[i].clueId);
    }
    return out;
  }

  function pluralityChoice(votes) {
    var counts = { A: 0, B: 0, C: 0 };
    for (var i = 0; i < votes.length; i++) counts[votes[i]]++;
    var best = "A";
    if (counts.B > counts[best]) best = "B";
    if (counts.C > counts[best]) best = "C";
    return { choice: best, counts: counts };
  }

  /* ---- 4. 社交网络拓扑构建（带缓存，对齐 network_topology_experiment.py） ---- */
  var _topoCache = Object.create(null);

  function pickClusterSize(N) {
    return N % 4 === 0 ? 4 : 3;
  }

  function connectedComponents(N, adjSets) {
    var seen = new Uint8Array(N);
    var comps = [];
    for (var start = 0; start < N; start++) {
      if (seen[start]) continue;
      var stack = [start];
      seen[start] = 1;
      var comp = [];
      while (stack.length) {
        var cur = stack.pop();
        comp.push(cur);
        adjSets[cur].forEach(function (nb) {
          if (!seen[nb]) {
            seen[nb] = 1;
            stack.push(nb);
          }
        });
      }
      comps.push(comp);
    }
    return comps;
  }

  function buildTopology(N, seed, topologyName, customBridgeRatio) {
    var preset = PRESET_TOPOLOGIES[topologyName];
    if (!preset) {
      throw new Error("Unknown topology: " + topologyName);
    }
    var kind = preset.kind;
    var effBridge = kind === "all_to_all"
      ? 1.0
      : (typeof customBridgeRatio === "number" ? customBridgeRatio : preset.bridgeRatio);
    if (effBridge < 0 || effBridge > 1 || !isFinite(effBridge)) {
      throw new Error("bridgeRatio must be in [0, 1]");
    }

    var cacheKey = N + "|" + seed + "|" + kind + "|" + effBridge.toFixed(4);
    if (_topoCache[cacheKey]) return _topoCache[cacheKey];

    var roleIds = [];
    for (var i = 0; i < N; i++) roleIds.push(formatRoleId(i));
    var clusterSize = kind === "all_to_all" ? N : pickClusterSize(N);
    var nClusters = kind === "all_to_all" ? 1 : Math.floor(N / clusterSize);
    var adjSets = [];
    for (var r = 0; r < N; r++) adjSets.push(new Set());
    var bridgeEdges = [];

    if (kind === "all_to_all") {
      for (var a = 0; a < N; a++) {
        for (var b = 0; b < N; b++) {
          if (a !== b) adjSets[a].add(b);
        }
      }
    } else {
      for (var c = 0; c < nClusters; c++) {
        var base = c * clusterSize;
        for (var u = base; u < base + clusterSize; u++) {
          for (var v = base; v < base + clusterSize; v++) {
            if (u !== v) adjSets[u].add(v);
          }
        }
      }
      for (var x = 0; x < N; x++) {
        for (var y = x + 1; y < N; y++) {
          if (Math.floor(x / clusterSize) === Math.floor(y / clusterSize)) continue;
          if (hashU(seed, "bridge", roleIds[x], roleIds[y]) < effBridge) {
            adjSets[x].add(y);
            adjSets[y].add(x);
            bridgeEdges.push([x, y]);
          }
        }
      }
      // 保证连通：按字典序确定性补最小跨圈桥接边
      var comps = connectedComponents(N, adjSets);
      while (comps.length > 1) {
        var compOf = new Int32Array(N);
        for (var ci2 = 0; ci2 < comps.length; ci2++) {
          var cp = comps[ci2];
          for (var m = 0; m < cp.length; m++) compOf[cp[m]] = ci2;
        }
        var added = false;
        for (var p = 0; p < N && !added; p++) {
          for (var q = p + 1; q < N; q++) {
            if (Math.floor(p / clusterSize) === Math.floor(q / clusterSize)) continue;
            if (compOf[p] !== compOf[q]) {
              adjSets[p].add(q);
              adjSets[q].add(p);
              bridgeEdges.push([p, q]);
              added = true;
              break;
            }
          }
        }
        comps = connectedComponents(N, adjSets);
      }
    }

    // all_to_all 按 role_ids 索引序对齐 information_feedback.py；small_world 按字典序对齐 network_topology_experiment.py
    var neighborsSorted = [];
    for (var idx = 0; idx < N; idx++) {
      var list = Array.from(adjSets[idx]);
      if (kind === "all_to_all") {
        list.sort(function (ia, ib) { return ia - ib; });
      } else {
        list.sort(function (ia, ib) {
          return roleIds[ia] < roleIds[ib] ? -1 : (roleIds[ia] > roleIds[ib] ? 1 : 0);
        });
      }
      neighborsSorted.push(list);
    }

    var topo = {
      N: N,
      kind: kind,
      bridgeRatio: effBridge,
      clusterSize: clusterSize,
      nClusters: nClusters,
      roleIds: roleIds,
      neighbors: neighborsSorted,
      bridgeEdges: bridgeEdges,
      nBridgeEdges: bridgeEdges.length,
    };
    _topoCache[cacheKey] = topo;
    return topo;
  }

  /* ---- 5. 核心单次模拟（含逐轮角色状态与消息明细） ---- */
  function runSimulation(options) {
    var opts = options || {};
    var N = typeof opts.N === "number" ? opts.N : 120;
    var rounds = typeof opts.rounds === "number" ? opts.rounds : 10;
    var seed = typeof opts.seed === "number" ? opts.seed : 2;
    var beta = typeof opts.beta === "number" ? opts.beta : 0.0;
    var q = typeof opts.q === "number" ? opts.q : 1.0;
    var topologyName = opts.topology || "all_to_all";
    var bridgeRatio = typeof opts.bridgeRatio === "number" ? opts.bridgeRatio : undefined;

    if (N < 6 || N % 6 !== 0) throw new Error("N must be a multiple of 6 and >= 6");
    if (rounds < 0) throw new Error("rounds must be >= 0");
    if (seed < 0) throw new Error("seed must be >= 0");
    if (beta < 0 || !isFinite(beta)) throw new Error("beta must be >= 0");
    if (q < 0 || q > 1 || !isFinite(q)) throw new Error("q must be in [0, 1]");

    var topo = buildTopology(N, seed, topologyName, bridgeRatio);
    var roleIds = topo.roleIds;
    var neighbors = topo.neighbors;

    // 初始每人 3 共用卡 (bits 0..2) + 1 张 P 卡 (bits 3..8)
    var perPrivate = N / 6;
    var K = new Uint16Array(N);
    var B = new Uint16Array(N);
    for (var i = 0; i < N; i++) {
      var pBit = 3 + Math.floor(i / perPrivate);
      var initMask = 0x7 | (1 << pBit);
      K[i] = initMask;
      B[i] = initMask;
    }

    function takeSnapshot(t, messages, counts) {
      var kValues = new Array(N);
      var votes = new Array(N);
      var roles = new Array(N);
      var bCount = 0;
      var aCount = 0;
      var cCount = 0;
      var totalNewP = 0;
      var totalDup = 0;

      for (var r = 0; r < N; r++) {
        var kVal = popcount9(K[r]);
        var mVal = privateCount9(B[r]);
        var scores = computeScoresFromMask(B[r]);
        var vote = chooseOption(scores);
        kValues[r] = kVal;
        votes[r] = vote;
        if (vote === "B") bCount++;
        else if (vote === "A") aCount++;
        else cCount++;

        var rc = counts ? counts[r] : null;
        if (rc) {
          totalNewP += rc.newPrivate;
          totalDup += rc.duplicates;
        }
        roles[r] = {
          index: r,
          id: roleIds[r],
          k: kVal,
          m: mVal,
          vote: vote,
          kMask: K[r],
          bMask: B[r],
          scores: scores,
          received: rc ? rc.received : 0,
          newDistinct: rc ? rc.newDistinct : 0,
          duplicates: rc ? rc.duplicates : 0,
          adoptedNew: rc ? rc.adoptedNew : 0,
        };
      }

      var sumK = 0;
      for (var j = 0; j < N; j++) sumK += kValues[j];
      var meanK = sumK / N;

      return {
        t: t,
        bVotes: bCount,
        aVotes: aCount,
        cVotes: cCount,
        bShare: bCount / N,
        giniK: gini(kValues),
        meanK: meanK,
        totalNewP: totalNewP,
        totalDuplicates: totalDup,
        roles: roles,
        messages: messages || [],
      };
    }

    var snapshots = [takeSnapshot(0, [], null)];

    // 遍历顺序对齐 Python: for sender in role_ids (0..N-1)
    var senderOrder = [];
    for (var sIdx = 0; sIdx < N; sIdx++) senderOrder.push(sIdx);

    for (var t = 1; t <= rounds; t++) {
      var kMap = new Uint8Array(N);
      for (var r2 = 0; r2 < N; r2++) kMap[r2] = popcount9(K[r2]);

      var messages = new Array(N);
      for (var si = 0; si < N; si++) {
        var sender = senderOrder[si];
        var senderId = roleIds[sender];
        var others = neighbors[sender];
        var totalW = 0;
        var weights = new Array(others.length);
        for (var oi = 0; oi < others.length; oi++) {
          var nb = others[oi];
          var w = beta <= 1 ? (1.0 + beta * kMap[nb]) : (1.0 / beta + kMap[nb]);
          weights[oi] = w;
          totalW += w;
        }
        var uRecv = hashU(seed, "receiver", t, senderId);
        var acc = 0;
        var chosen = others[others.length - 1];
        for (var oj = 0; oj < others.length; oj++) {
          acc += weights[oj] / totalW;
          if (uRecv < acc) {
            chosen = others[oj];
            break;
          }
        }

        // 从 sender 轮初持有卡（固定排序 clue-01..clue-09）均匀选 1 张
        var held = [];
        var sMask = K[sender];
        for (var bit = 0; bit < 9; bit++) {
          if (sMask & (1 << bit)) held.push(bit);
        }
        var uCard = hashU(seed, "card", t, senderId);
        var cardPos = Math.min(Math.floor(uCard * held.length), held.length - 1);
        var clueIdx = held[cardPos];

        messages[si] = {
          t: t,
          sender: sender,
          receiver: chosen,
          clueIdx: clueIdx,
          clueId: CLUES[clueIdx].clueId,
          isPrivate: CLUES[clueIdx].isPrivate,
          wasNew: false,
          isFirstThisRound: false,
          adopted: false,
        };
      }

      // 同步轮合并更新
      var newK = new Uint16Array(K);
      var newB = new Uint16Array(B);
      var seenFirst = new Uint16Array(N);
      var counts = new Array(N);
      for (var cIdx = 0; cIdx < N; cIdx++) {
        counts[cIdx] = { received: 0, newDistinct: 0, newPrivate: 0, duplicates: 0, adoptedNew: 0 };
      }

      for (var mi = 0; mi < messages.length; mi++) {
        var msg = messages[mi];
        var rec = msg.receiver;
        var cBit = 1 << msg.clueIdx;
        counts[rec].received++;
        var wasNew = (K[rec] & cBit) === 0;
        var isFirst = wasNew && ((seenFirst[rec] & cBit) === 0);
        msg.wasNew = wasNew;
        msg.isFirstThisRound = isFirst;
        if (isFirst) {
          seenFirst[rec] |= cBit;
          newK[rec] |= cBit;
          counts[rec].newDistinct++;
          if (msg.isPrivate) counts[rec].newPrivate++;
          var uAdopt = hashU(seed, "adopt", roleIds[rec], msg.clueId);
          var adopted = uAdopt < q;
          msg.adopted = adopted;
          if (adopted) {
            newB[rec] |= cBit;
            counts[rec].adoptedNew++;
          }
        } else {
          counts[rec].duplicates++;
        }
      }

      K = newK;
      B = newB;
      snapshots.push(takeSnapshot(t, messages, counts));
    }

    var finalSnap = snapshots[snapshots.length - 1];
    var finalVotes = finalSnap.roles.map(function (r) { return r.vote; });
    var plurality = pluralityChoice(finalVotes);

    var bVotesSeries = [];
    var bShareSeries = [];
    var giniSeries = [];
    var dupTotal = 0;
    var newPTotal = 0;
    for (var roundIdx = 1; roundIdx < snapshots.length; roundIdx++) {
      bVotesSeries.push(snapshots[roundIdx].bVotes);
      bShareSeries.push(snapshots[roundIdx].bShare);
      giniSeries.push(snapshots[roundIdx].giniK);
      dupTotal += snapshots[roundIdx].totalDuplicates;
      newPTotal += snapshots[roundIdx].totalNewP;
    }

    return {
      parameters: {
        N: N,
        rounds: rounds,
        seed: seed,
        beta: beta,
        q: q,
        topology: topologyName,
        bridgeRatio: topo.bridgeRatio,
      },
      network: {
        kind: topo.kind,
        clusterSize: topo.clusterSize,
        nClusters: topo.nClusters,
        nBridgeEdges: topo.nBridgeEdges,
        bridgeRatio: topo.bridgeRatio,
      },
      snapshots: snapshots,
      bVotesSeries: bVotesSeries,
      bShareSeries: bShareSeries,
      giniSeries: giniSeries,
      totalDuplicates: dupTotal,
      totalNewP: newPTotal,
      final: {
        choice: plurality.choice,
        counts: plurality.counts,
        bVotes: finalSnap.bVotes,
        bShare: finalSnap.bShare,
        giniK: finalSnap.giniK,
      },
    };
  }

  /* ---- 6. 均等基准 (β=0) vs 集中设定 (β=beta) 对照与角色轨迹诊断 ---- */
  function runComparison(options) {
    var opts = options || {};
    var baseOpts = {
      N: opts.N || 120,
      rounds: typeof opts.rounds === "number" ? opts.rounds : 10,
      seed: typeof opts.seed === "number" ? opts.seed : 2,
      beta: 0.0,
      q: typeof opts.q === "number" ? opts.q : 1.0,
      topology: opts.topology || "all_to_all",
      bridgeRatio: opts.bridgeRatio,
    };
    var curOpts = {
      N: baseOpts.N,
      rounds: baseOpts.rounds,
      seed: baseOpts.seed,
      beta: typeof opts.beta === "number" ? opts.beta : 1.0,
      q: baseOpts.q,
      topology: baseOpts.topology,
      bridgeRatio: baseOpts.bridgeRatio,
    };

    var baseline = runSimulation(baseOpts);
    var current = runSimulation(curOpts);

    var baseFinal = baseline.snapshots[baseline.snapshots.length - 1].roles;
    var curFinal = current.snapshots[current.snapshots.length - 1].roles;
    var lostRoles = [];
    var gainedRoles = [];
    var stableBRoles = [];
    var stableARoles = [];

    for (var i = 0; i < baseOpts.N; i++) {
      var vb = baseFinal[i].vote;
      var vc = curFinal[i].vote;
      if (vb === "B" && vc !== "B") lostRoles.push(i);
      else if (vb !== "B" && vc === "B") gainedRoles.push(i);
      else if (vb === "B" && vc === "B") stableBRoles.push(i);
      else stableARoles.push(i);
    }

    return {
      baseline: baseline,
      current: current,
      lostRoles: lostRoles,
      gainedRoles: gainedRoles,
      stableBRoles: stableBRoles,
      stableARoles: stableARoles,
      diff: {
        bVotes: current.final.bVotes - baseline.final.bVotes,
        giniK: current.final.giniK - baseline.final.giniK,
        duplicates: current.totalDuplicates - baseline.totalDuplicates,
        newP: current.totalNewP - baseline.totalNewP,
      },
    };
  }

  /* ---- 7. 单个“被拖偏角色”的大白话故事诊断 ---- */
  function diagnoseRole(comparison, roleIndex) {
    var baseSnaps = comparison.baseline.snapshots;
    var curSnaps = comparison.current.snapshots;
    var lastIdx = baseSnaps.length - 1;
    var bEnd = baseSnaps[lastIdx].roles[roleIndex];
    var cEnd = curSnaps[lastIdx].roles[roleIndex];

    // 找出在均等基准里拿到了、但在集中设定里错过的关键 B 线索（以及首次拿到轮次）
    var missedClues = [];
    for (var ci = 3; ci < 9; ci++) {
      var bit = 1 << ci;
      var hasInBase = (bEnd.bMask & bit) !== 0;
      var hasInCur = (cEnd.bMask & bit) !== 0;
      if (hasInBase && !hasInCur) {
        var firstRoundInBase = null;
        var senderInBase = null;
        for (var t = 1; t < baseSnaps.length; t++) {
          var msgs = baseSnaps[t].messages;
          for (var m = 0; m < msgs.length; m++) {
            if (msgs[m].receiver === roleIndex && msgs[m].clueIdx === ci && msgs[m].adopted) {
              firstRoundInBase = t;
              senderInBase = msgs[m].sender;
              break;
            }
          }
          if (firstRoundInBase !== null) break;
        }
        missedClues.push({
          clueId: CLUES[ci].clueId,
          sourceId: CLUES[ci].sourceId,
          label: CLUES[ci].label,
          shortLabel: CLUES[ci].shortLabel,
          roundInBaseline: firstRoundInBase,
          senderInBaseline: senderInBase,
        });
      }
    }

    var baseRecvTotal = 0;
    var curRecvTotal = 0;
    var curDupTotal = 0;
    var baseDupTotal = 0;
    for (var r = 1; r < baseSnaps.length; r++) {
      baseRecvTotal += baseSnaps[r].roles[roleIndex].received;
      curRecvTotal += curSnaps[r].roles[roleIndex].received;
      baseDupTotal += baseSnaps[r].roles[roleIndex].duplicates;
      curDupTotal += curSnaps[r].roles[roleIndex].duplicates;
    }

    var status = "stable_A";
    if (bEnd.vote === "B" && cEnd.vote !== "B") status = "lost_B";
    else if (bEnd.vote !== "B" && cEnd.vote === "B") status = "gained_B";
    else if (bEnd.vote === "B" && cEnd.vote === "B") status = "stable_B";

    return {
      roleIndex: roleIndex,
      roleId: bEnd.id,
      displayName: (roleIndex + 1) + " 号成员",
      status: status,
      baseline: {
        vote: bEnd.vote,
        m: bEnd.m,
        k: bEnd.k,
        totalReceived: baseRecvTotal,
        totalDuplicates: baseDupTotal,
        clues: maskToClueIds(bEnd.bMask),
      },
      current: {
        vote: cEnd.vote,
        m: cEnd.m,
        k: cEnd.k,
        totalReceived: curRecvTotal,
        totalDuplicates: curDupTotal,
        clues: maskToClueIds(cEnd.bMask),
      },
      missedClues: missedClues,
    };
  }

  return {
    CLUES: CLUES,
    CLUE_BY_ID: CLUE_BY_ID,
    PRESET_TOPOLOGIES: PRESET_TOPOLOGIES,
    hashU: hashU,
    gini: gini,
    buildTopology: buildTopology,
    runSimulation: runSimulation,
    runComparison: runComparison,
    diagnoseRole: diagnoseRole,
  };
});
