"""Verify one pinned official Electron Setup. No execution or OS trust changes."""
from pathlib import Path
import importlib.util, json, os, tempfile, hashlib
here = Path(__file__).resolve().parent
if os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted" or os.environ.get("GITHUB_REPOSITORY") != "davidkane0526/DK-Data-Studio" or os.environ.get("GITHUB_REF") != "refs/heads/proof/installed-et-matched-68":
    raise RuntimeError("Dedicated hosted proof scope only")
spec = importlib.util.spec_from_file_location("authenticode", here.parent / "windows-stable-startup" / "Verify-StableAuthenticode.py")
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
pin = json.loads((here / "pins.json").read_text())["electron"]
pin = {**pin, "repo":"DK-Data-Studio", "prerelease":True}
metadata = m.metadata(pin, os.environ.get("BENCHMARK_METADATA_TOKEN"))
url = m.asset_url(pin, metadata, {"id": pin["asset"], "name": pin["name"], "size": pin["size"], "sha": pin["sha"]})
m.verifier_capabilities()
with tempfile.TemporaryDirectory() as root:
    native = Path(root)
    file = native / pin["name"]
    with m.get(url, "application/octet-stream", "pinned Electron Setup") as stream, file.open("xb") as output:
        m.verify_stream(stream, output, pin["size"], pin["sha"])
    m.verify_pe(file, native)
    receipt = {"asset":pin["asset"],"sha":pin["sha"],"size":pin["size"],"tag":pin["tag"],"commit":pin["commit"],"leaf":m.LEAF_DER_SHA256,"run":os.environ["GITHUB_RUN_ID"],"attempt":os.environ["GITHUB_RUN_ATTEMPT"],"head":os.environ["GITHUB_SHA"],"repo":os.environ["GITHUB_REPOSITORY"]}
    (Path(os.environ["RUNNER_TEMP"])/"signed-electron.json").write_text(json.dumps(receipt))
    print("Electron Setup authentic publisher and timestamp independently verified:", pin["sha"], flush=True)
