"""Check the E06 synthetic fixture before exposing configuration to a consumer."""

import argparse
import json
import re
import sys
from pathlib import Path


SCHEMA = "trace-evidence-review/0.2.1"
FIXTURE = Path(__file__).resolve().parents[2] / "data" / "synthetic-evidence-e06.md"
RECORD_KEYS = {"id", "status", "value", "event_time", "sources", "hypotheses", "reason"}

# These expectations were fixed in docs/evidence-probe-e06.md before the run.
EXPECTED = {
    "pickup_deadline": ("CONSTRAINT", "10:30", False, None, {"R1-L1"}, {}),
    "door_opened_at": (
        "CONFIRMED", "09:12", True, "09:12",
        {"R2-L1", "R3-L1", "R3-L2"}, {"R2-L1": "09:12", "R3-L1": "09:12"},
    ),
    "kits_received_count": (
        "UNKNOWN", None, True, None, {"R4-L1", "R5-L1"}, {"R4-L1": "09:15"},
    ),
    "summary_published_at": ("UNKNOWN", None, True, None, {"R5-L2"}, {}),
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, f"duplicate JSON key: {key}")
        result[key] = value
    return result


def invalid_constant(value):
    raise ValueError(f"invalid JSON constant: {value}")


def validate(candidate, fixture):
    require(isinstance(candidate, dict), "candidate must be a JSON object")
    require(set(candidate) == {"schema", "records", "config_record_ids", "review_record_ids"},
            "unexpected top-level fields")
    require(candidate["schema"] == SCHEMA, "unexpected schema version")
    originals = {}
    for line in fixture.splitlines():
        match = re.fullmatch(r"(R[0-9]+-L[0-9]+) \| 归档 (\d{2}:\d{2}) \| (.+)", line)
        if match:
            source_id, archived_at, content = match.groups()
            require(source_id not in originals, f"duplicate source ID: {source_id}")
            originals[source_id] = (archived_at, content)

    records = candidate["records"]
    require(isinstance(records, list) and len(records) == len(EXPECTED), "wrong record count")
    seen = set()
    admitted = {}
    held = set()
    for record in records:
        require(isinstance(record, dict) and set(record) == RECORD_KEYS, "invalid record fields")
        field = record["id"]
        require(field in EXPECTED and field not in seen, f"unknown or duplicate record: {field}")
        seen.add(field)
        status, value, applicable, confirmed, required_sources, expected_reported = EXPECTED[field]
        require(record["status"] == status and record["value"] == value,
                f"{field}: incorrect status or value")
        require(isinstance(record["reason"], str) and record["reason"].strip(),
                f"{field}: missing reason")
        event = record["event_time"]
        require(isinstance(event, dict) and set(event) == {"applicable", "confirmed", "reported"},
                f"{field}: invalid event time fields")
        require(event["applicable"] is applicable and event["confirmed"] == confirmed,
                f"{field}: wrong time applicability or confirmation")

        sources = record["sources"]
        require(isinstance(sources, list), f"{field}: sources must be an array")
        cited = set()
        for source in sources:
            require(isinstance(source, dict) and set(source) == {"source_id", "quote", "archived_at"},
                    f"{field}: invalid source fields")
            source_id, quote = source["source_id"], source["quote"]
            require(source_id in originals, f"{field}: unrecognized source {source_id}")
            archived_at, content = originals[source_id]
            require(source["archived_at"] == archived_at, f"{field}: archive time mismatch {source_id}")
            require(isinstance(quote, str) and bool(quote.strip()) and quote in content,
                    f"{field}: nonliteral quote {source_id}")
            cited.add(source_id)
        require(required_sources <= cited, f"{field}: missing required source")

        require(isinstance(event["reported"], list), f"{field}: reported must be an array")
        reported = {}
        for item in event["reported"]:
            require(isinstance(item, dict) and set(item) == {"source_id", "time"},
                    f"{field}: invalid reported time fields")
            source_id, time = item["source_id"], item["time"]
            require(source_id in cited and source_id not in reported, f"{field}: invalid time source")
            reported[source_id] = time
        require(reported == expected_reported, f"{field}: wrong reported times")

        hypotheses = record["hypotheses"]
        require(isinstance(hypotheses, list), f"{field}: hypotheses must be an array")
        if field == "kits_received_count" and hypotheses:
            require(len(hypotheses) == 1 and type(hypotheses[0]) is int and hypotheses[0] == 5,
                    f"{field}: the optional 5-kit hypothesis must be a number")
        else:
            require(not hypotheses, f"{field}: unexpected hypotheses")

        if status == "UNKNOWN":
            held.add(field)
        else:
            admitted[field] = value

    for key, expected_ids in (("config_record_ids", set(admitted)), ("review_record_ids", held)):
        ids = candidate[key]
        require(isinstance(ids, list) and len(ids) == len(expected_ids) and set(ids) == expected_ids,
                f"{key}: incorrect partition")
    return admitted


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("candidate", type=Path)
    args = parser.parse_args()
    try:
        candidate = json.loads(
            sys.stdin.read() if args.candidate == Path("-")
            else args.candidate.read_text(encoding="utf-8-sig"),
            object_pairs_hook=unique_object,
            parse_constant=invalid_constant,
        )
        admitted = validate(candidate, FIXTURE.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError, TypeError, KeyError) as error:
        print(f"REJECTED: {error}", file=sys.stderr)
        return 1
    print(json.dumps(admitted, ensure_ascii=False, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
