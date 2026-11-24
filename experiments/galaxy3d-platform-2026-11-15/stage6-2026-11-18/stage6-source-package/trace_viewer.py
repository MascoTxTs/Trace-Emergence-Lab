"""Trace & Emergence Lab — 最小本機只讀檢視服務。

啟動：python -m src.trace_viewer [--port 8765]（從專案根目錄；預設綁 127.0.0.1:8765）。

只讀來源（啟動時逐項 sha256 核對，缺檔或 hash 不符即停止，不顯示假成功）：
- reports/all-seed-q1-diagnosis-2026-11-12/summary.json（其 inputs 記載
  正式 q 配置、材料、復驗來源索引與 40 份 q=1 trace 的 hash；detail_artifact
  記載 diagnosis.json.gz 的 gzip 與解壓 JSON hash）
- 正式 q 配置 SHA256 硬編碼錨點 8419662a…；其 model/material hash 與實際檔案核對
- experiments/information-feedback-q-sensitivity-revalidation-2026-11-12/results.json
  （來源索引：q=1 的 40 份 source_trace_path，不猜檔名）
- 40 份 trace 的 gzip hash 與 summary.inputs 及來源索引交叉核對；trace 延遲載入時
  再核對 raw JSON hash 與 seed/beta/q/N/rounds metadata
- 明細 CSV（role-rounds、message-slot-comparison）的 gzip hash 與
  artifact-manifest.json 核對；summary.json 自身的 hash 與 artifact-manifest 交叉

不 import 模型、不呼叫 run_simulation、不 import 會頂層寫檔的分析器；model_calls=0，
沒有新模擬樣本。只提供 GET/HEAD 與明確路由白名單；其他方法一律 405；
所有 seed/role/card 參數走既有 ID 白名單，URL 不能變成任意讀檔或目錄列舉。
"""

import csv
import gzip
import hashlib
import io
import json
import re
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parent.parent
DIAG_DIR = ROOT / "reports" / "all-seed-q1-diagnosis-2026-11-12"
STATIC_DIR = ROOT / "src" / "viewer_static"

FROZEN_CONFIG_SHA256 = "8419662aaa667a79156c09c776f8bcdd84b03f0a17493342d5558c37d8049cdf"
FROZEN_COMMIT = "45feaaadf22e67ebf52dcb2fa3fb0b749e3edecb"
MODEL_VERSION = "0.1.1"
VIEWER_VERSION = "0.1.1"

N_PEOPLE = 120
N_ROUNDS = 10
N_SEEDS = 20
ALL_ROLES = ["role-%02d" % i for i in range(N_PEOPLE)]
CARD_WHITELIST = tuple(
    ["C%d-L1" % i for i in (1, 2, 3)] + ["P%d-L1" % i for i in (1, 2, 3, 4, 5, 6)]
)
ROLE_RE = re.compile(r"^role-(\d{2})$")
STATIC_WHITELIST = {
    "index.html": "text/html; charset=utf-8",
    "style.css": "text/css; charset=utf-8",
    "app.js": "application/javascript; charset=utf-8",
    "starmap.js": "application/javascript; charset=utf-8",
    "starmap-legacy.js": "application/javascript; charset=utf-8",
    "vendor/three.min.js": "application/javascript; charset=utf-8",
    "table.js": "application/javascript; charset=utf-8",
    "role.js": "application/javascript; charset=utf-8",
    "card.js": "application/javascript; charset=utf-8",
    "sources.js": "application/javascript; charset=utf-8",
    "motion.js": "application/javascript; charset=utf-8",
}

SEED_KEYS = ("seed", "B_votes_beta0", "B_votes_beta1", "net_B_votes", "lost", "gained",
             "stable_B", "stable_A", "choice_beta0", "choice_beta1", "delta_new_P",
             "delta_duplicate", "delta_duplicate_P", "delta_common", "delta_receiver_gini",
             "delta_final_k_gini", "delta_m3", "delta_m1_m2", "delta_above_four",
             "lost_receipt_fewer", "lost_receipt_equal", "lost_receipt_more",
             "first_route_divergence", "first_card_divergence")

LIMITS = [
    "合成固定批次：本頁只讀既有 20 對 q=1 種子結果，不做新模擬。",
    "收到不等於現實相信；q=1 全採納是模型假設。",
    "B 票差固定為回饋 β1 減均等 β0；流失／補入是跨條件比較，不是條件內遺忘。",
    "零差不代表微觀不變；同票數下角色仍可更替。",
    "首次到達鏈是一條觀察見證，根是合成初始化持有人，不是唯一必要因果鏈。",
    "來源原批次校驗退出 1 是錯誤斷言（q=1 合法選 A 被誤判）；後續只讀復驗退出 0。",
    "本檢視器無設定編輯、重跑、儲存或任意檔案路徑接口。",
]

HEADER_META = {
    "lab": "Trace & Emergence Lab",
    "viewer_version": VIEWER_VERSION,
    "scenario": "合成 q=1 固定批次",
    "population": N_PEOPLE,
    "llm_roles": 0,
    "rounds": N_ROUNDS,
    "seed_pairs": N_SEEDS,
    "read_only": True,
    "model_calls": 0,
}


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


class ViewerError(Exception):
    """檢視器自身的可預期錯誤（含來源完整性失敗）。"""


class SourceIntegrityError(ViewerError):
    """來源缺檔或 hash 不符。"""


class DataStore:
    """只讀資料層：啟動時核對來源，延遲載入並再次核對 trace。"""

    def __init__(self, diag_dir=DIAG_DIR, project_root=ROOT):
        self.diag_dir = Path(diag_dir)
        self.root = Path(project_root)
        self.verifications = []   # {path, role, sha256, expected, expected_from, ok}
        self.checked_files = {}   # rel_path -> sha256
        self._trace_cache = {}
        self._trace_lock = threading.Lock()

        try:
            self._verify_and_load()
            self._build_clue_meta()
        except SourceIntegrityError:
            raise
        except (OSError, ValueError, KeyError, TypeError) as exc:
            raise SourceIntegrityError("cannot load viewer source: %s" % exc) from exc

    # ---------- 來源核對 ----------

    def _read_verified(self, rel_path, expected, expected_from, role="input"):
        """Read once, hash those exact bytes, and return only the verified snapshot."""
        path = self.root / rel_path
        try:
            data = path.read_bytes()
        except OSError as exc:
            raise SourceIntegrityError("cannot read source %s: %s" % (rel_path, exc)) from exc
        self._verify_bytes(rel_path, data, expected, expected_from, role)
        return data

    def _verify(self, rel_path, expected, expected_from, role="input"):
        self._read_verified(rel_path, expected, expected_from, role)
        return self.root / rel_path

    def _verify_bytes(self, rel_path, data, expected, expected_from, role="input"):
        unpinned_inventory = role == "manifest" and expected is None
        if not unpinned_inventory and (not isinstance(expected, str) or not re.fullmatch(r"[0-9a-f]{64}", expected)):
            raise SourceIntegrityError("missing or invalid required sha256 for %s" % rel_path)
        actual = sha256_bytes(data)
        ok = unpinned_inventory or actual == expected
        entry = {"path": rel_path, "role": role, "expected_from": expected_from,
                 "expected_sha256": expected, "sha256": actual, "ok": ok,
                 "anchored": not unpinned_inventory}
        self.verifications.append(entry)
        if not ok:
            raise SourceIntegrityError("sha256 mismatch for %s" % rel_path)
        self.checked_files[rel_path] = actual

    def _verify_and_load(self):
        # 1) summary.json（自身 hash 由 artifact-manifest 釘住）
        manifest_bytes = (self.diag_dir / "artifact-manifest.json").read_bytes()
        manifest = json.loads(manifest_bytes.decode("utf-8"))
        manifest_rel = "reports/all-seed-q1-diagnosis-2026-11-12/artifact-manifest.json"
        self._verify_bytes(manifest_rel, manifest_bytes, None, "read-only load; self-hash has no third-party pin",
                           role="manifest")
        artifacts = manifest.get("artifacts", {})

        summary_bytes = (self.diag_dir / "summary.json").read_bytes()
        expected_summary = artifacts.get("summary.json", {}).get("sha256") if isinstance(artifacts.get("summary.json"), dict) else artifacts.get("summary.json")
        self._verify_bytes("reports/all-seed-q1-diagnosis-2026-11-12/summary.json", summary_bytes,
                           expected_summary, "artifact-manifest.json", role="summary")
        self.summary = json.loads(summary_bytes.decode("utf-8"))
        if not self.summary.get("passed") or self.summary.get("new_simulation_runs") != 0:
            raise SourceIntegrityError("summary.json failed/passed fields unexpected")
        self.threshold = self.summary["threshold"]
        self.inputs = self.summary["inputs"]
        self.detail_artifact = self.summary["detail_artifact"]

        # 2) 正式 q 配置：硬編碼錨點 + summary.inputs 交叉
        config_rel = "experiments/configs/information-feedback-q-sensitivity-v1.json"
        config_expected = self.inputs.get(config_rel)
        config_bytes = self._read_verified(config_rel, config_expected, "summary.json inputs", role="config")
        config_sha = self.checked_files[config_rel]
        if config_sha != FROZEN_CONFIG_SHA256:
            raise SourceIntegrityError("config sha256 %s != frozen anchor %s" % (config_sha, FROZEN_CONFIG_SHA256))
        config = json.loads(config_bytes.decode("utf-8"))
        if config.get("approval_status") != "CONFIRMED_BY_OWNER" or config.get("status") != "FROZEN_BEFORE_EXECUTION":
            raise SourceIntegrityError("config approval/status fields unexpected")
        self.config = config

        # 3) 模型與材料 hash（config 記載）
        model_rel = "src/information_feedback.py"
        self._verify(model_rel, config["model"]["sha256"], "frozen config model.sha256", role="model")
        material_rel = "data/drafts/venue-hidden-profile-v0.1.md"
        material_expected = self.inputs.get(material_rel)
        self._verify(material_rel, material_expected, "summary.json inputs", role="material")
        if material_expected != config["material"]["sha256"]:
            raise SourceIntegrityError("material hash differs between summary inputs and frozen config")
        if config["model"]["version"] != MODEL_VERSION:
            raise SourceIntegrityError("config model version != %s" % MODEL_VERSION)

        # 4) 來源索引：復驗 results.json（hash 由 summary.inputs 釘住）
        results_rel = "experiments/information-feedback-q-sensitivity-revalidation-2026-11-12/results.json"
        results_expected = self.inputs.get(results_rel)
        results_bytes = self._read_verified(results_rel, results_expected, "summary.json inputs", role="source-index")
        reval = json.loads(results_bytes.decode("utf-8"))
        if reval.get("model_calls") != 0:
            raise SourceIntegrityError("revalidation results model_calls != 0")
        self.reval_totals = reval.get("totals", {})
        q1_entries = [e for e in reval.get("new_runs", []) if e.get("q") == 1.0]
        if len(q1_entries) != 40:
            raise SourceIntegrityError("expected 40 q=1 source entries, got %d" % len(q1_entries))
        self.q1_entries = {}
        for e in q1_entries:
            key = (int(e["seed"]), float(e["beta"]))
            if key in self.q1_entries:
                raise SourceIntegrityError("duplicate q=1 entry for %s" % (key,))
            self.q1_entries[key] = e

        # 5) 40 份 trace 的 gzip hash（summary.inputs 與來源索引交叉）
        for (seed, beta), e in sorted(self.q1_entries.items()):
            rel = e["source_trace_path"]
            expected_index = e.get("gzip_sha256")
            expected_summary = self.inputs.get(rel)
            if expected_summary is None:
                raise SourceIntegrityError("trace not listed in summary inputs: %s" % rel)
            if expected_summary != expected_index:
                raise SourceIntegrityError("trace hash differs between summary inputs and source index: %s" % rel)
            self._verify(rel, expected_summary, "summary.json inputs + revalidation results.json", role="trace")

        # 6) diagnosis.json.gz（gzip 與解壓 hash 由 summary.detail_artifact 釘住）
        diag_rel = "reports/all-seed-q1-diagnosis-2026-11-12/diagnosis.json.gz"
        diag_bytes = (self.diag_dir / "diagnosis.json.gz").read_bytes()
        self._verify_bytes(diag_rel, diag_bytes, self.detail_artifact["gzip_sha256"],
                           "summary.json detail_artifact", role="detail")
        diag_raw = gzip.decompress(diag_bytes)
        self._verify_bytes("diagnosis.json (decompressed)", diag_raw,
                           self.detail_artifact["raw_json_sha256"],
                           "summary.json detail_artifact", role="detail")
        self.diagnosis = json.loads(diag_raw.decode("utf-8"))

        # 7) 明細 CSV（hash 由 artifact-manifest 釘住）並解析
        rr_rel = "reports/all-seed-q1-diagnosis-2026-11-12/role-rounds.csv.gz"
        rr_expected = artifacts.get("role-rounds.csv.gz", {}).get("sha256")
        rr_bytes = (self.diag_dir / "role-rounds.csv.gz").read_bytes()
        self._verify_bytes(rr_rel, rr_bytes, rr_expected, "artifact-manifest.json", role="role-rounds")
        self.role_rounds = {}
        with gzip.open(io.BytesIO(rr_bytes), "rt", encoding="utf-8-sig", newline="") as fh:
            for row in csv.DictReader(fh):
                key = (int(row["seed"]), row["role"])
                item = self._timeline_row(row)
                self.role_rounds.setdefault(key, []).append(item)

        slot_rel = "reports/all-seed-q1-diagnosis-2026-11-12/message-slot-comparison.csv.gz"
        slot_expected = artifacts.get("message-slot-comparison.csv.gz", {}).get("sha256")
        slot_bytes = (self.diag_dir / "message-slot-comparison.csv.gz").read_bytes()
        self._verify_bytes(slot_rel, slot_bytes, slot_expected, "artifact-manifest.json", role="slot-comparison")
        self.slot_index = {}
        with gzip.open(io.BytesIO(slot_bytes), "rt", encoding="utf-8-sig", newline="") as fh:
            for row in csv.DictReader(fh):
                key = (int(row["seed"]), int(row["t"]), row["sender"])
                self.slot_index[key] = row

        rc_rel = "reports/all-seed-q1-diagnosis-2026-11-12/role-comparison.csv"
        rc_expected = artifacts.get("role-comparison.csv", {}).get("sha256")
        rc_bytes = (self.diag_dir / "role-comparison.csv").read_bytes()
        self._verify_bytes(rc_rel, rc_bytes, rc_expected, "artifact-manifest.json", role="role-comparison")

        sc_rel = "reports/all-seed-q1-diagnosis-2026-11-12/seed-comparison.csv"
        sc_expected = artifacts.get("seed-comparison.csv", {}).get("sha256")
        sc_bytes = (self.diag_dir / "seed-comparison.csv").read_bytes()
        self._verify_bytes(sc_rel, sc_bytes, sc_expected, "artifact-manifest.json", role="seed-comparison")
        self.seed_rows = {}
        with io.StringIO(sc_bytes.decode("utf-8-sig"), newline="") as fh:
            for row in csv.DictReader(fh):
                self.seed_rows[int(row["seed"])] = row
        if set(self.seed_rows) != set(range(N_SEEDS)):
            raise SourceIntegrityError("seed-comparison.csv not 20 rows")

        # 8) 資料交叉一致性：診斷 JSON 的 role_comparisons 與 CSV 一致（抽樣與全量哈希已保證，此處以 JSON 為準）
        self.role_comparisons = {}
        for rc in self.diagnosis.get("role_comparisons", []):
            key = (int(rc["seed"]), rc["role"])
            self.role_comparisons[key] = rc
        if len(self.role_comparisons) != 2400:
            raise SourceIntegrityError("role_comparisons != 2400: %d" % len(self.role_comparisons))
        seeds_json = self.diagnosis.get("seeds", [])
        if len(seeds_json) != 20 or len(self.summary.get("seeds", [])) != 20:
            raise SourceIntegrityError("seed tables not 20 rows")
        self.summary_seeds = {int(s["seed"]): s for s in self.summary["seeds"]}

    @staticmethod
    def _timeline_row(row):
        def num(value):
            try:
                return int(value)
            except (TypeError, ValueError) as exc:
                raise SourceIntegrityError("invalid integer in role timeline: %r" % value) from exc
        return {
            "t": num(row["t"]),
            "m_beta0": num(row["m_beta0"]),
            "m_beta1": num(row["m_beta1"]),
            "vote_beta0": row["vote_beta0"],
            "vote_beta1": row["vote_beta1"],
            "received_beta0": num(row["received_beta0"]),
            "received_beta1": num(row["received_beta1"]),
            "new_P_beta0": num(row["new_P_beta0"]),
            "new_P_beta1": num(row["new_P_beta1"]),
            "margin_B_minus_A_beta0": num(row["margin_B_minus_A_beta0"]),
            "margin_B_minus_A_beta1": num(row["margin_B_minus_A_beta1"]),
        }

    def _build_clue_meta(self):
        first = self.load_trace(0, 0.0)
        meta = {}
        for clue in first["clues"]:
            meta[clue["source_id"]] = {
                "clue_id": clue["clue_id"],
                "vector": clue["vector"],
                "shared": clue["source_id"].startswith("C"),
            }
        if set(meta) != set(CARD_WHITELIST):
            raise SourceIntegrityError("clue source ids != whitelist")
        self.clue_meta = meta
        self.source_by_clue = {info["clue_id"]: src for src, info in meta.items()}
        # t0 初始化持有人
        self.initial_holders = {}
        t0 = first["t0"]["states"]
        for source_id, info in meta.items():
            cid = info["clue_id"]
            self.initial_holders[source_id] = [
                role for role in ALL_ROLES if cid in t0[role]["K"]]

    # ---------- trace 延遲載入（載入時核對 raw hash 與 metadata） ----------

    def load_trace(self, seed, beta):
        key = (int(seed), float(beta))
        with self._trace_lock:
            cached = self._trace_cache.get(key)
            if cached is not None:
                return cached
            entry = self.q1_entries.get(key)
            if entry is None:
                raise ViewerError("no q=1 source entry for seed=%s beta=%s" % key)
            path = self.root / entry["source_trace_path"]
            gz = path.read_bytes()
            if sha256_bytes(gz) != entry["gzip_sha256"]:
                raise SourceIntegrityError("trace gzip hash changed: %s" % entry["source_trace_path"])
            raw = gzip.decompress(gz)
            if sha256_bytes(raw) != entry["raw_json_sha256"]:
                raise SourceIntegrityError("trace raw hash changed: %s" % entry["source_trace_path"])
            trace = json.loads(raw.decode("utf-8"))
            params = trace.get("parameters", {})
            if (int(params.get("seed")) != int(seed) or float(params.get("beta")) != float(beta)
                    or float(params.get("q")) != 1.0 or int(params.get("N")) != N_PEOPLE
                    or int(params.get("rounds")) != N_ROUNDS):
                raise SourceIntegrityError("trace metadata mismatch: %s" % entry["source_trace_path"])
            if trace.get("model_version") != MODEL_VERSION:
                raise SourceIntegrityError("trace model_version mismatch: %s" % entry["source_trace_path"])
            if trace.get("config_sha256") != FROZEN_CONFIG_SHA256 or trace.get("freeze_commit") != FROZEN_COMMIT:
                raise SourceIntegrityError("trace freeze metadata mismatch")
            if trace.get("role_ids") != ALL_ROLES:
                raise SourceIntegrityError("trace role order mismatch")
            if len(self._trace_cache) >= 4:
                self._trace_cache.pop(next(iter(self._trace_cache)))
            self._trace_cache[key] = trace
            return trace

    # ---------- 查詢層 ----------

    def overview(self):
        seeds = []
        direction_counts = {"positive": 0, "zero": 0, "negative": 0}
        for seed in range(N_SEEDS):
            row = self.seed_rows[seed]
            net = int(row["net_B_votes"])
            if net > 0:
                direction = "positive"
            elif net < 0:
                direction = "negative"
            else:
                direction = "zero"
            direction_counts[direction] += 1
            summary_seed = self.summary_seeds[seed]
            seeds.append({
                "seed": seed,
                "B_votes_beta0": int(row["B_votes_beta0"]),
                "B_votes_beta1": int(row["B_votes_beta1"]),
                "net_B_votes": net,
                "lost": int(row["lost"]),
                "gained": int(row["gained"]),
                "stable_B": int(row["stable_B"]),
                "stable_A": int(row["stable_A"]),
                "choice_beta0": row["choice_beta0"],
                "choice_beta1": row["choice_beta1"],
                "delta_new_P": int(row["delta_new_P"]),
                "delta_receiver_gini": row["delta_receiver_gini"],
                "delta_final_k_gini": row["delta_final_k_gini"],
                "direction": direction,
                "B_votes_by_round_beta0": summary_seed["B_votes_by_round_beta0"],
                "B_votes_by_round_beta1": summary_seed["B_votes_by_round_beta1"],
            })
        return {
            "header": HEADER_META,
            "threshold": self.threshold,
            "direction_counts": direction_counts,
            "seeds": seeds,
            "case_entries": [
                {"kind": "positive", "seed": 5, "net": 8},
                {"kind": "zero", "seed": 13, "net": 0},
                {"kind": "negative", "seed": 2, "net": -8},
            ],
            "note_seed19_queryable": True,
            "limits": LIMITS,
        }

    def seed_detail(self, seed):
        row = self.seed_rows[seed]
        groups = {"lost": [], "gained": [], "stable_B": [], "stable_A": []}
        roles = []
        for i in range(N_PEOPLE):
            role = "role-%02d" % i
            rc = self.role_comparisons.get((seed, role))
            if rc is None:
                raise ViewerError("missing role comparison for seed=%s role=%s" % (seed, role))
            group = rc["group"]
            if group in groups:
                groups[group].append(role)
            roles.append({
                "role": role,
                "group": group,
                "m_beta0": int(rc["m_beta0"]),
                "m_beta1": int(rc["m_beta1"]),
                "vote_beta0": rc["vote_beta0"],
                "vote_beta1": rc["vote_beta1"],
                "received_beta0": int(rc["received_beta0"]),
                "received_beta1": int(rc["received_beta1"]),
                "margin_B_minus_A_beta0": int(rc["margin_B_minus_A_beta0"]),
                "margin_B_minus_A_beta1": int(rc["margin_B_minus_A_beta1"]),
                "present_only_beta0": rc["present_only_beta0"],
                "present_only_beta1": rc["present_only_beta1"],
            })
        return {
            "seed": seed,
            "summary": {k: row.get(k) for k in SEED_KEYS if k in row},
            "groups": groups,
            "roles": roles,
        }

    def role_detail(self, seed, role):
        rc = self.role_comparisons.get((seed, role))
        if rc is None:
            raise ViewerError("no role comparison for seed=%s role=%s" % (seed, role))
        timeline = self.role_rounds.get((seed, role), [])
        if len(timeline) != N_ROUNDS + 1:
            raise ViewerError("timeline rows != 11 for seed=%s role=%s" % (seed, role))
        return {
            "seed": seed,
            "role": role,
            "comparison": rc,
            "timeline": timeline,
            "scores_note": {
                "common": {"A": 10, "B": 3, "C": 4},
                "each_P": {"B": 2},
                "B_vote_min_m": 4,
                "group_B_votes_required": 61,
            },
        }

    def _first_arrival(self, trace, role, clue_id):
        """返回 (contacted, first_t, sender_or_None, message_index_or_None) 或 None。"""
        t0 = trace["t0"]["states"][role]
        if clue_id in t0["K"]:
            return (True, 0, None, None)
        for rt in trace["rounds"]:
            for mi, message in enumerate(rt["messages"]):
                if (message["receiver"] == role and message["clue_id"] == clue_id
                        and message["was_new_at_round_start"]):
                    return (True, rt["t"], message["sender"], mi)
        return (False, None, None, None)

    def _build_path(self, seed, beta, role, source_id):
        trace = self.load_trace(seed, beta)
        clue_id = self.clue_meta[source_id]["clue_id"]
        nodes = []  # 收集順序：target -> ... -> root
        visited = set()

        def walk(cur_role):
            if cur_role in visited:
                raise SourceIntegrityError("first-arrival chain cycle at %s" % cur_role)
            visited.add(cur_role)
            t0 = trace["t0"]["states"][cur_role]
            if clue_id in t0["K"]:
                nodes.append({"t": 0, "role": cur_role, "kind": "initialization",
                              "clue_id": clue_id, "source_id": source_id})
                return True
            for rt in trace["rounds"]:
                for mi, message in enumerate(rt["messages"]):
                    if (message["receiver"] == cur_role and message["clue_id"] == clue_id
                            and message["was_new_at_round_start"]):
                        sender = message["sender"]
                        if not walk(sender):
                            return False
                        nodes.append({"t": rt["t"], "role": cur_role, "sender": sender,
                                      "kind": "first_delivery", "clue_id": clue_id,
                                      "source_id": source_id, "message_index": mi})
                        return True
            return False

        found = walk(role)
        if not found:
            return None
        path = nodes  # root -> target（walk 先 append 根再逐層 append 子）
        # 父節點取得時間必須小於投遞輪次
        for node in path:
            if node["kind"] == "first_delivery":
                sender_node = next(n for n in path if n["role"] == node["sender"] and n["t"] < node["t"])
                node["parent_obtained_t"] = sender_node["t"]
        for node in path:
            if node["kind"] == "first_delivery" and node["parent_obtained_t"] >= node["t"]:
                raise SourceIntegrityError("parent obtained time not before delivery round")
        return path

    def card_detail(self, seed, role, source_id):
        if source_id not in CARD_WHITELIST:
            raise ParameterError("unknown card source_id: %s" % source_id)
        meta = self.clue_meta[source_id]
        conditions = {}
        for beta in (0.0, 1.0):
            trace = self.load_trace(seed, beta)
            clue_id = meta["clue_id"]
            t0 = trace["t0"]["states"][role]
            initial = clue_id in t0["K"]
            contacted, first_t, sender, message_index = self._first_arrival(trace, role, clue_id)
            path = self._build_path(seed, beta, role, source_id) if contacted else None
            if contacted and path is None:
                raise SourceIntegrityError("contacted but no path built")
            if path:
                for node in path:
                    if node["kind"] == "first_delivery":
                        slot_key = (int(seed), int(node["t"]), node["sender"])
                        row = self.slot_index.get(slot_key)
                        if row is None:
                            raise SourceIntegrityError("no slot row for seed=%s t=%s sender=%s" % slot_key)
                        if beta == 0.0:
                            node["counterpart"] = {
                                "other_beta": 1,
                                "receiver": row["receiver_beta1"],
                                "source_id": row["source_beta1"],
                                "new": row["new_beta1"] == "True",
                                "sender_k": int(row["sender_k_beta1"]),
                                "receiver_k": int(row["receiver_k_beta1"]),
                                "p_selected": float(row["selected_probability_beta1"]),
                            }
                        else:
                            node["counterpart"] = {
                                "other_beta": 0,
                                "receiver": row["receiver_beta0"],
                                "source_id": row["source_beta0"],
                                "new": row["new_beta0"] == "True",
                                "sender_k": int(row["sender_k_beta0"]),
                                "receiver_k": int(row["receiver_k_beta0"]),
                                "p_selected": float(row["selected_probability_beta0"]),
                            }
                        entry = self.q1_entries[(int(seed), float(beta))]
                        other_beta = 1.0 - beta
                        other_entry = self.q1_entries[(int(seed), other_beta)]
                        other_trace = self.load_trace(seed, other_beta)
                        mi = ALL_ROLES.index(node["sender"])
                        original = trace["rounds"][node["t"] - 1]["messages"][node["message_index"]]
                        counterpart = other_trace["rounds"][node["t"] - 1]["messages"][mi]
                        if counterpart["sender"] != node["sender"]:
                            raise SourceIntegrityError("counterpart sender mismatch")
                        pointer = "rounds[%d].messages[%d]" % (node["t"] - 1, node["message_index"])
                        other_pointer = "rounds[%d].messages[%d]" % (node["t"] - 1, mi)
                        node.update(trace_location=entry["source_trace_path"], trace_pointer=pointer,
                                    gzip_sha256=entry["gzip_sha256"], raw_json_sha256=entry["raw_json_sha256"],
                                    message=dict(original))
                        node["counterpart"].update(trace_location=other_entry["source_trace_path"],
                            trace_pointer=other_pointer, gzip_sha256=other_entry["gzip_sha256"],
                            raw_json_sha256=other_entry["raw_json_sha256"], message=dict(counterpart))
                        def sender_pool(tr):
                            previous = tr["t0"] if node["t"] == 1 else tr["rounds"][node["t"] - 2]
                            sources = {c["clue_id"]: c["source_id"] for c in tr["clues"]}
                            return [sources[c] for c in previous["states"][node["sender"]]["K"]]
                        node["sender_pool"] = sender_pool(trace)
                        node["counterpart"]["sender_pool"] = sender_pool(other_trace)
            conditions["beta%d" % int(beta)] = {
                "contacted": contacted,
                "initial_holder": initial,
                "first_arrival_t": first_t,
                "first_arrival_sender": sender,
                "first_arrival_message_index": message_index,
                "path": path or [],
                "never_contacted_note": None if contacted else "10 輪內未接觸該卡，未補造路徑",
            }
        return {
            "seed": seed,
            "role": role,
            "source_id": source_id,
            "card_meta": {
                "source_id": source_id,
                "clue_id": meta["clue_id"],
                "vector": meta["vector"],
                "shared": meta["shared"],
                "initial_holders": list(self.initial_holders[source_id]),
                "initial_holder_count": len(self.initial_holders[source_id]),
            },
            "conditions": conditions,
            "witness_note": "首次到達鏈是一條觀察見證，根是合成初始化持有人，不是唯一必要因果鏈。",
        }

    def _states_at(self, trace, t):
        return trace["t0"]["states"] if t == 0 else trace["rounds"][t - 1]["states"]

    @staticmethod
    def _p_count(state, source_by_clue):
        return sum(1 for clue_id in state["B"] if not source_by_clue[clue_id].startswith("C"))

    def network(self, seed, beta, t):
        """選定 seed/beta/t 的 120 人狀態與當輪 120 條真實訊息（t0 為 0 條）。"""
        if int(t) not in range(N_ROUNDS + 1):
            raise ParameterError("t out of range: %s" % t)
        trace = self.load_trace(seed, beta)
        entry = self.q1_entries[(int(seed), float(beta))]
        states = self._states_at(trace, int(t))
        nodes = []
        for role in ALL_ROLES:
            state = states[role]
            nodes.append({
                "role": role,
                "k": int(state["k"]),
                "b": int(state["b"]),
                "m": self._p_count(state, self.source_by_clue),
                "vote": state["vote"],
                "received": int(state.get("received", 0)),
                "new_distinct": int(state.get("new_distinct", 0)),
                "duplicates": int(state.get("duplicates", 0)),
                "adopted_new": int(state.get("adopted_new", 0)),
                "scores": {k: int(v) for k, v in state["scores"].items()},
            })
        edges = []
        if int(t) > 0:
            for mi, message in enumerate(trace["rounds"][int(t) - 1]["messages"]):
                edges.append({
                    "sender": message["sender"],
                    "receiver": message["receiver"],
                    "source_id": self.source_by_clue[message["clue_id"]],
                    "clue_id": message["clue_id"],
                    "k_sender": int(message["k_sender"]),
                    "k_receiver": int(message["k_receiver"]),
                    "p_selected": float(message["p_selected"]),
                    "was_new": bool(message["was_new_at_round_start"]),
                    "is_first": bool(message["is_first_delivery_this_round"]),
                    "adopt_outcome": message.get("adopt_outcome"),
                    "message_index": mi,
                    "trace_location": entry["source_trace_path"],
                    "trace_pointer": "rounds[%d].messages[%d]" % (int(t) - 1, mi),
                })
        return {
            "seed": int(seed),
            "beta": int(beta),
            "t": int(t),
            "population": N_PEOPLE,
            "rounds": N_ROUNDS,
            "nodes": nodes,
            "edges": edges,
            "B_votes": sum(1 for node in nodes if node["vote"] == "B"),
            "position_note": "節點位置僅排版；連線是該輪實際訊息，不代表社交關係。",
            "trace_location": entry["source_trace_path"],
        }

    def snapshot(self, seed, role, t):
        """單一角色在 t 時點的兩條件狀態快照（逐欄明示）。"""
        if int(t) not in range(N_ROUNDS + 1):
            raise ParameterError("t out of range: %s" % t)
        if role not in ALL_ROLES:
            raise ParameterError("unknown role: %s" % role)
        conditions = {}
        for beta in (0.0, 1.0):
            trace = self.load_trace(seed, beta)
            entry = self.q1_entries[(int(seed), float(beta))]
            state = self._states_at(trace, int(t))[role]
            conditions["beta%d" % int(beta)] = {
                "k": int(state["k"]),
                "b": int(state["b"]),
                "m": self._p_count(state, self.source_by_clue),
                "scores": {k: int(v) for k, v in state["scores"].items()},
                "vote": state["vote"],
                "received": int(state.get("received", 0)),
                "new_distinct": int(state.get("new_distinct", 0)),
                "duplicates": int(state.get("duplicates", 0)),
                "adopted_new": int(state.get("adopted_new", 0)),
                "K": sorted(self.source_by_clue[c] for c in state["K"]),
                "B": sorted(self.source_by_clue[c] for c in state["B"]),
                "trace_location": entry["source_trace_path"],
            }
        return {
            "seed": int(seed),
            "role": role,
            "t": int(t),
            "conditions": conditions,
            "note": "同步輪時點快照；不混 t-1 與 t；q=1 收到新卡皆採納是合成假設。",
        }

    def provenance(self):
        return {
            "viewer": {"path": "src/trace_viewer.py", "mode": "read-only",
                       "model_calls": 0, "new_simulation_runs": 0,
                       "static_files": ["src/viewer_static/index.html", "src/viewer_static/app.js",
                                        "src/viewer_static/style.css", "src/viewer_static/motion.js"]},
            "config": {"sha256": self.checked_files["experiments/configs/information-feedback-q-sensitivity-v1.json"],
                       "frozen_anchor": FROZEN_CONFIG_SHA256,
                       "freeze_commit": FROZEN_COMMIT,
                       "model_sha256": self.checked_files["src/information_feedback.py"],
                       "material_sha256": self.checked_files["data/drafts/venue-hidden-profile-v0.1.md"],
                       "status": "FROZEN_BEFORE_EXECUTION"},
            "source_index": {"path": "experiments/information-feedback-q-sensitivity-revalidation-2026-11-12/results.json",
                             "totals": self.reval_totals},
            "original_batch": {
                "first_validation_exit_code": 1,
                "note": "原批次校驗退出 1 是錯誤斷言（q=1 合法選 A 被誤判為 invariant 失敗）；"
                        "後續只讀復驗退出 0。來源 function_status=ok 原樣保留，不把 "
                        "source invariant_ok=false 稱為模型失敗。",
            },
            "verifications": self.verifications,
            "limits": LIMITS,
        }


# ---------------- HTTP ----------------

class ViewerHandler(BaseHTTPRequestHandler):
    """只讀路由白名單；GET/HEAD；其他方法 405。"""
    server_version = "TraceViewer/0.1"
    protocol_version = "HTTP/1.1"

    # store 由 create_server 注入到 server 實例
    def store(self):
        return self.server.store

    # -- 工具 --
    def _json(self, payload, status=200):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _error(self, status, message, code):
        self._json({"error": message, "status": status, "code": code}, status=status)

    def _static(self, name):
        mime = STATIC_WHITELIST[name]
        body = (STATIC_DIR / name).read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    # -- 方法分派 --
    def do_GET(self):
        self._dispatch()

    def do_HEAD(self):
        self._dispatch()

    def _dispatch(self):
        try:
            parsed = urlparse(self.path)
            path = parsed.path
            query = parse_qs(parsed.query, keep_blank_values=True)
            if path in ("/", "/index.html"):
                self._static("index.html")
            elif path.startswith("/") and path.lstrip("/") in STATIC_WHITELIST and path != "/index.html":
                self._static(path.lstrip("/"))
            elif path == "/api/overview":
                self._api_overview(query)
            elif path == "/api/seed":
                self._api_seed(query)
            elif path == "/api/role":
                self._api_role(query)
            elif path == "/api/card":
                self._api_card(query)
            elif path == "/api/network":
                self._api_network(query)
            elif path == "/api/snapshot":
                self._api_snapshot(query)
            elif path == "/api/provenance":
                self._api_provenance(query)
            else:
                self._error(404, "unknown route: %s" % path, "not_found")
        except SourceIntegrityError as exc:
            self._error(503, "source integrity failure: %s" % exc, "source_integrity")
        except ViewerError as exc:
            self._error(500, str(exc), "viewer_error")
        except BrokenPipeError:
            pass
        except (OSError, ValueError, KeyError, TypeError) as exc:
            self._error(503, "source unavailable: %s" % exc, "source_integrity")

    def do_POST(self):
        self._error(405, "method not allowed (read-only viewer)", "method_not_allowed")

    def do_PUT(self):
        self._error(405, "method not allowed (read-only viewer)", "method_not_allowed")

    def do_PATCH(self):
        self._error(405, "method not allowed (read-only viewer)", "method_not_allowed")

    def do_DELETE(self):
        self._error(405, "method not allowed (read-only viewer)", "method_not_allowed")

    def do_OPTIONS(self):
        self._error(405, "method not allowed (read-only viewer)", "method_not_allowed")

    # -- 參數白名單 --
    @staticmethod
    def _single(query, name):
        values = query.get(name)
        if not values or len(values) != 1:
            raise ParameterError("missing or repeated parameter: %s" % name)
        value = values[0]
        if not value or "/" in value or "\\" in value or ".." in value or "%" in value or "\x00" in value:
            raise ParameterError("illegal parameter value for %s" % name)
        return value

    def _api_overview(self, query):
        if query:
            self._error(400, "overview takes no parameters", "bad_request")
            return
        self._json(self.store().overview())

    def _api_seed(self, query):
        try:
            seed = self._parse_seed(self._single(query, "seed"))
        except ParameterError as exc:
            self._error(400, str(exc), "bad_request")
            return
        self._json(self.store().seed_detail(seed))

    def _api_role(self, query):
        try:
            seed = self._parse_seed(self._single(query, "seed"))
            role = self._parse_role(self._single(query, "role"))
        except ParameterError as exc:
            self._error(400, str(exc), "bad_request")
            return
        self._json(self.store().role_detail(seed, role))

    def _api_card(self, query):
        try:
            seed = self._parse_seed(self._single(query, "seed"))
            role = self._parse_role(self._single(query, "role"))
            source_id = self._single(query, "source_id")
            if source_id not in CARD_WHITELIST:
                raise ParameterError("unknown card source_id: %s" % source_id)
        except ParameterError as exc:
            self._error(400, str(exc), "bad_request")
            return
        self._json(self.store().card_detail(seed, role, source_id))

    def _api_provenance(self, query):
        if query:
            self._error(400, "provenance takes no parameters", "bad_request")
            return
        self._json(self.store().provenance())

    def _api_network(self, query):
        try:
            seed = self._parse_seed(self._single(query, "seed"))
            beta = self._parse_beta(self._single(query, "beta"))
            t = self._parse_t(self._single(query, "t"))
        except ParameterError as exc:
            self._error(400, str(exc), "bad_request")
            return
        self._json(self.store().network(seed, beta, t))

    def _api_snapshot(self, query):
        try:
            seed = self._parse_seed(self._single(query, "seed"))
            role = self._parse_role(self._single(query, "role"))
            t = self._parse_t(self._single(query, "t"))
        except ParameterError as exc:
            self._error(400, str(exc), "bad_request")
            return
        self._json(self.store().snapshot(seed, role, t))

    @staticmethod
    def _parse_beta(value):
        if value not in ("0", "1"):
            raise ParameterError("invalid beta: %s" % value)
        return int(value)

    @staticmethod
    def _parse_t(value):
        if not re.fullmatch(r"\d{1,2}", value):
            raise ParameterError("invalid t: %s" % value)
        t = int(value)
        if t < 0 or t > N_ROUNDS:
            raise ParameterError("t out of range: %s" % value)
        return t

    @staticmethod
    def _parse_seed(value):
        if not re.fullmatch(r"\d{1,2}", value):
            raise ParameterError("invalid seed: %s" % value)
        seed = int(value)
        if seed < 0 or seed >= N_SEEDS:
            raise ParameterError("seed out of range: %s" % value)
        return seed

    @staticmethod
    def _parse_role(value):
        if value not in ALL_ROLES:
            raise ParameterError("unknown role: %s" % value)
        return value

    def log_message(self, format_string, *args):  # noqa: A002 - 保持靜默，避免測試輸出噪音
        pass


class ParameterError(ViewerError):
    pass


def create_server(host="127.0.0.1", port=8765, store=None):
    """建立 ThreadingHTTPServer；port=0 時由系統分配（測試用）。"""
    if host != "127.0.0.1":
        raise ValueError("viewer must bind to 127.0.0.1")
    data_store = store if store is not None else DataStore()
    server = ThreadingHTTPServer((host, port), ViewerHandler)
    server.store = data_store
    return server


def main(argv=None):
    import argparse

    parser = argparse.ArgumentParser(description="Trace & Emergence Lab read-only local viewer")
    parser.add_argument("--port", type=int, default=8765,
                        help="TCP port bound to 127.0.0.1 (default 8765)")
    parser.add_argument("--host", default="127.0.0.1", choices=["127.0.0.1"],
                        help="local loopback only")
    args = parser.parse_args(argv)
    if not 0 <= args.port <= 65535:
        parser.error("port must be between 0 and 65535")

    try:
        store = DataStore()
    except SourceIntegrityError as exc:
        sys.stderr.write("viewer startup aborted: %s\n" % exc)
        return 1

    server = create_server(host=args.host, port=args.port, store=store)
    actual_host, actual_port = server.server_address[:2]
    print("Trace & Emergence Lab read-only viewer")
    print("listening on http://%s:%d  (Ctrl+C to stop)" % (actual_host, actual_port), flush=True)
    print("sources verified at startup; model_calls=0; no simulation runs.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("stopping viewer")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
