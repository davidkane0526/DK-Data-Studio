"""Only a complete matched public-artifact result may produce a summary."""
from pathlib import Path
from statistics import median
import argparse
import json
import math

METRICS = ("visibleMs", "interactiveMs", "workingSetMiB", "privateWorkingSetMiB", "privateCommitMiB")
KINDS = ("electron", "tauri")
EXPECTED = [
    ("electron", "first-installed-launch", 0, "new"), ("electron", "ordinary-second-launch", 0, "reused"),
    ("tauri", "first-installed-launch", 0, "new"), ("tauri", "ordinary-second-launch", 0, "reused"),
    ("electron", "matched-fresh-profile", 1, "new"), ("tauri", "matched-fresh-profile", 1, "new"),
    ("tauri", "matched-fresh-profile", 2, "new"), ("electron", "matched-fresh-profile", 2, "new"),
    ("electron", "matched-fresh-profile", 3, "new"), ("tauri", "matched-fresh-profile", 3, "new"),
    ("tauri", "separate-optional-startup-trace", 0, "new"),
]

def require(flag, message):
    if not flag:
        raise ValueError(message)

def number(x):
    return type(x) in (int, float) and math.isfinite(x) and x > 0

def summarize(report, pins):
    require(report.get("schema") == 2 and report.get("pins") == pins, "Wrong report schema or released pins")
    signatures = report.get("signature", {})
    require(signatures.get("tauri") == "Pinned minisign/Ed25519 updater signature verified" and signatures.get("electron") in ("Valid Authenticode; independent timestamp proof", "Untrusted-root only; independent pinned Authenticode and timestamp proof"), "Missing verified official package signatures")
    env = report["environment"]
    require(env["freshLaunchOrder"] == "ETTEET" and env["osCacheFlushed"] is False and env["normalDiagnostics"] is False, "Wrong measurement conditions")
    installs = report["installations"]
    require(set(installs) == set(KINDS) and all(number(installs[k]["milliseconds"]) for k in KINDS), "Missing distinct installation timings")
    rows = report["samples"]
    require(len(rows) == len(EXPECTED), "Missing or additional cohort observations")
    for i, (r, expected) in enumerate(zip(rows, EXPECTED), 1):
        require((r["host"], r["phase"], r["pair"], r["profile"]) == expected and r["sample"] == i, "Wrong cohort or pair order")
        require(r["version"] == pins[r["host"]]["version"] and r["image"] == env["image"], "Mixed version or machine image")
        require(r["normalClose"] is True and r["nativeClicks"] >= 1 and all(number(r[k]) for k in METRICS), "Incomplete app/interaction/memory")
        require(0 <= r["visibleMs"] <= r["firstOpenerMs"] <= r["firstClickMs"] <= r["interactiveMs"], "Invalid interaction clock order")
        track = r["compactTrack"]
        require(track["passed"] is True and abs(track["actualWidth"] - track["expectedWidth"]) <= track["tolerance"] and abs(track["actualHeight"] - track["expectedHeight"]) <= track["tolerance"], "Actual compact track not verified")
        require(len(r["memoryObservations"]) == 3 and all(o["Processes"] >= 2 and number(o["PrivateWorkingSetBytes"]) for o in r["memoryObservations"]), "Missing actual multi-process private WS")
        require((r["diagnostics"] is not None) == (r["phase"] == "separate-optional-startup-trace"), "Mixed diagnostic and normal timing")
    normal = [r for r in rows if r["phase"] == "matched-fresh-profile"]
    group = {k:[r for r in normal if r["host"] == k] for k in KINDS}
    delta = {}
    for metric in METRICS:
        paired = []
        for i in (1,2,3):
            a,b=[next(r[metric] for r in group[k] if r["pair"] == i) for k in KINDS]
            paired.append((b-a,(b-a)/a*100))
        delta[metric] = {"electronMedian":median(r[metric] for r in group["electron"]), "tauriMedian":median(r[metric] for r in group["tauri"]), "medianPairedDeltaTauriMinusElectron":round(median(x[0] for x in paired),2), "medianPairedPercentTauriVsElectron":round(median(x[1] for x in paired),2)}
    first_second = {k:{phase:{m:next(r[m] for r in rows if r["host"]==k and r["phase"]==phase) for m in METRICS} for phase in ("first-installed-launch","ordinary-second-launch")} for k in KINDS}
    return {"versions":{k:pins[k]["version"] for k in KINDS},"environment":env,"scope":"same hosted Windows guest; fresh process/profile, not cold OS; diagnostic excluded", "installationsMs":{k:installs[k]["milliseconds"] for k in KINDS},"firstAndSecondObservations":first_second,"matchedThreePairs":delta}

def main():
    parser = argparse.ArgumentParser(); parser.add_argument("--report", required=True); parser.add_argument("--output", required=True)
    args = parser.parse_args(); pins = json.loads(Path(__file__).with_name("pins.json").read_text()); result = summarize(json.loads(Path(args.report).read_text(encoding="utf-8-sig")), pins)
    text = json.dumps(result, indent=2, allow_nan=False);Path(args.output).write_text(text+"\n");print(text)

if __name__ == "__main__":
    main()
