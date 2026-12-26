"""Verify standalone SMB picker dependency lock contains no extra registry package.
Run only on the isolated source proof; this is not a runtime or signer.
"""
import argparse, json, pathlib, tomllib

p = argparse.ArgumentParser()
p.add_argument("core_lock", type=pathlib.Path)
p.add_argument("shared_lock", type=pathlib.Path)
p.add_argument("metadata", type=pathlib.Path)
a = p.parse_args()
def load(path):
    return tomllib.loads(path.read_text(encoding="utf-8"))
def key(row):
    return (row["name"],row["version"],row.get("source"),row.get("checksum"))
source = load(a.core_lock)
shared = load(a.shared_lock)
assert source["version"] == shared["version"] == 4
known = {key(row) for row in source["package"] if "source" in row}
local = [row for row in shared["package"] if "source" not in row]
assert len(local) == 1 and local[0]["name"] == "dkds-smb-picker-core"
for row in shared["package"]:
    if "source" not in row:
        continue
    assert row.get("source","").startswith("registry+") and row.get("checksum"), row["name"]
    assert key(row) in known, ("not locked by exact Core",row["name"],row["version"])
meta = json.loads(a.metadata.read_text(encoding="utf-8-sig"))
packages = {pkg["id"]:pkg for pkg in meta["packages"]}
resolved = meta["resolve"]
assert resolved
banned = ("tauri","wry","webview2","reqwest","hyper","webkit")
for node in resolved["nodes"]:
    pkg = packages[node["id"]]
    n = pkg["name"]
    assert not any(n == name or n.startswith(name+"-") for name in banned), ("unexpected native/HTTP dependency",n)
    if n == "serde_json":
        assert "preserve_order" not in node["features"], "canonical map ordering changed"
        assert "unbounded_depth" not in node["features"], "unexpected unbounded parser feature"
    if n in ("serde","serde_json","windows","windows-sys","getrandom","sha2"):
        print("STANDALONE_FEATURES",n,pkg["version"],",".join(node["features"]))
print("PASS exact standalone registry package identities are a subset of Core lock; no Tauri/WebView/HTTP dependencies in resolved package graph.")
