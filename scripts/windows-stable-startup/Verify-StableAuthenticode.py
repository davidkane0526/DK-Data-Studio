"""Read-only public release/PE verification. Never execute a downloaded file."""
import argparse
import base64
import hashlib
import http.client
import json
import os
import re
import subprocess
import time
import tempfile
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

OWNER = "davidkane0526"
REPO = OWNER + "/DK-Data-Studio"
LEAF_DER_SHA256 = "f994cce2843dfa53a5cf1b60eb5a0067960a412fde3d2a9008bab7bb08c66ed1"
LEAF_THUMB = "1A4C0243E07E5F26E19E2ACACD2589A855D683B6"
TSA_CA = Path("/etc/ssl/certs/ca-certificates.crt")
GITHUB = {"api.github.com", "github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"}
CERTIFICATE = re.compile(rb"-----BEGIN CERTIFICATE-----\s+([A-Za-z0-9+/=\s]+?)-----END CERTIFICATE-----")


class Invalid(RuntimeError):
    pass


def reject(message):
    raise Invalid(message)


def checked_url(url):
    u = urllib.parse.urlsplit(url)
    if (
        u.scheme != "https" or u.hostname not in GITHUB
        or u.port not in (None, 443) or u.username is not None or u.password is not None
        or u.fragment
    ):
        reject("Non-GitHub HTTPS URL rejected")
    return u


class OfficialRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        checked_url(newurl)
        if req.get_header("Authorization") is not None:
            reject("Authenticated release metadata unexpectedly redirected")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


OPENER = urllib.request.build_opener(OfficialRedirect())


MAX_BEARER = 8192


def token_for_header(value):
    # Opaque bearer value: no implementation-defined GitHub prefix, format
    # or legacy width. Limit size and require printable ASCII without spaces
    # so no value can inject HTTP header whitespace or line breaks.
    return value if 0 < len(value) <= MAX_BEARER and all(
        0x21 <= ord(char) <= 0x7e for char in value
    ) else None


def metadata_target(url):
    parsed = checked_url(url)
    if (parsed.hostname != "api.github.com" or parsed.query or not re.fullmatch(
        rf"/repos/{OWNER}/(?:DK-Data-Studio|DK-Test-Studio)/releases/[1-9][0-9]{{0,19}}", parsed.path
    )):
        reject("Invalid official release metadata target")


def metadata_request(url, token):
    metadata_target(url)
    token = token_for_header(token)
    if token is None:
        reject("Metadata bearer is not safe for an HTTP header")
    req = urllib.request.Request(url, headers={
        "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "DKDS-hosted-signature-proof/1",
    })
    # Exact official API metadata only. Never attach a token to an asset GET,
    # repository navigation or a follow-up request caused by redirection.
    req.add_unredirected_header("Authorization", "Bearer " + token)
    return req


class HttpStage(Invalid):
    def __init__(self, stage, status, rate_limited):
        self.status = status
        super().__init__(f"{stage}: HTTP {status}" + (" (rate limited)" if rate_limited else ""))


def get(url, accept, stage, token=None):
    checked_url(url)
    request = metadata_request(url, token) if token is not None else urllib.request.Request(
        url, headers={"Accept": accept, "User-Agent": "DKDS-hosted-signature-proof/1"}
    )
    for attempt in range(3):
        try:
            response = OPENER.open(request, timeout=80)
            checked_url(response.geturl())
            return response
        except urllib.error.HTTPError as error:
            status = error.code
            rate_limited = status == 429 or (
                status == 403 and (error.headers.get("X-RateLimit-Remaining") == "0" or
                                   error.headers.get("Retry-After") is not None)
            )
            retryable = rate_limited or status in (408, 500, 502, 503, 504)
            error.close()
            # Don't print response bodies, URLs (including transient CDN query
            # strings), HTTP headers, or any token.
            if not retryable or attempt == 2:
                raise HttpStage(stage, status, rate_limited) from None
        except (urllib.error.URLError, TimeoutError):
            if attempt == 2:
                reject(f"{stage}: HTTPS connection unavailable")
        time.sleep(2 * (attempt + 1))
    raise AssertionError("retry loop escaped")

def metadata(pin, token):
    url = f"https://api.github.com/repos/{OWNER}/{pin['repo']}/releases/{pin['release']}"
    stage = f"{pin['repo']} release metadata"
    metadata_target(url)
    token = token_for_header(token)
    try:
        response = get(url, "application/vnd.github+json", stage, token)
    except HttpStage as error:
        if token is None or error.status not in (401, 403):
            raise
        # The target is public and unchanged. A public response is accepted
        # only by the same exact release identity and asset SHA/size checks.
        print(f"{stage}: credential refused; retrying the same public endpoint", flush=True)
        response = get(url, "application/vnd.github+json", stage)
    with response as stream:
        try:
            data = stream.read(2 * 1024 * 1024 + 1)
        except (OSError, http.client.HTTPException):
            reject(f"{stage}: response interrupted")
    if len(data) > 2 * 1024 * 1024:
        reject("Official metadata exceeds cap")
    result = json.loads(data)
    for key, expected in (
        ("id", pin["release"]), ("tag_name", pin["tag"]), ("target_commitish", pin["commit"]),
        ("prerelease", pin["prerelease"]), ("draft", False),
    ):
        if result.get(key) != expected:
            reject("Official version/tag/build identity mismatch")
    return result


def asset_url(pin, result, asset):
    name = urllib.parse.quote(asset["name"], safe="")
    url = f"https://github.com/{OWNER}/{pin['repo']}/releases/download/{pin['tag']}/{name}"
    rows = [row for row in result["assets"] if row.get("id") == asset["id"]]
    if len(rows) != 1:
        reject("Official asset ID missing or duplicated")
    row = rows[0]
    for key, value in (
        ("name", asset["name"]), ("size", asset["size"]),
        ("digest", f"sha256:{asset['sha']}"), ("browser_download_url", url),
    ):
        if row.get(key) != value:
            reject("Official asset name/URL/hash/size mismatch")
    return url


def verify_stream(stream, output, size, sha256):
    if not isinstance(size, int) or not 0 < size <= 160 * 1024 * 1024:
        reject("Asset has invalid cap")
    total, digest = 0, hashlib.sha256()
    while data := stream.read(256 * 1024):
        total += len(data)
        if total > size:
            reject("Downloaded asset exceeds pin")
        digest.update(data)
        output.write(data)
    if total != size or digest.hexdigest() != sha256:
        reject("Downloaded asset bytes do not match pin")


def verifier_capabilities():
    # Check the *installed* CLI supports the operations before blaming its
    # options for an HTTP-stage failure. Ubuntu 24.04 2.8-2 returns 0 here.
    help_text = tool(["osslsigncode", "--help"])
    for option in (b"extract-signature", b"-CAfile", b"-TSA-CAfile", b"-require-leaf-hash"):
        if option not in help_text:
            reject("Installed osslsigncode lacks required Authenticode options")
    print("AUTHENTICODE_CLI_CAPABILITIES_OK", flush=True)


def tool(args):
    # All commands below verify or extract public certificate data, never PE execution.
    try:
        env = os.environ.copy()
        env.pop("BENCHMARK_METADATA_TOKEN", None)
        run = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                             check=False, timeout=80, env=env)
    except FileNotFoundError:
        reject(f"{args[0]} is unavailable on PATH")
    except subprocess.TimeoutExpired:
        reject(f"{args[0]} {args[1]} timed out")
    if run.returncode != 0 or len(run.stdout) > 1024 * 1024:
        reject(f"{args[0]} {args[1]} verification step failed")
    return run.stdout


def pinned_pem(certificates):
    matched = set()
    for match in CERTIFICATE.finditer(certificates):
        der = base64.b64decode(re.sub(rb"\s", b"", match[1]), validate=True)
        if len(der) > 8192:
            reject("Unexpected certificate size")
        if hashlib.sha256(der).hexdigest() == LEAF_DER_SHA256:
            if hashlib.sha1(der, usedforsecurity=False).hexdigest().upper() != LEAF_THUMB:
                reject("Public leaf fingerprint pins disagree")
            matched.add(der)
    if len(matched) != 1:
        reject("Pinned public DK Studio certificate missing")
    encoded = base64.encodebytes(matched.pop())
    return b"-----BEGIN CERTIFICATE-----\n" + encoded + b"-----END CERTIFICATE-----\n"


def verify_report(report):
    lines = report.decode("utf-8", errors="strict").splitlines()
    # Ubuntu verifier versions can report successful PE verification with a
    # skipped/failed timestamp. Require every independent positive witness.
    for prefix in (
        "Leaf hash match:", "Timestamp Server Signature verification:", "Signature verification:",
    ):
        hits = [line for line in lines if line.startswith(prefix)]
        if hits != [prefix + " ok"]:
            reject("Verifier did not prove one signed PE, exact signing leaf and trusted timestamp")


def verify_pe(path, scratch):
    signature = scratch / "signature.pem"
    leaf = scratch / "isolated-dk-studio-public.pem"
    tool(["osslsigncode", "extract-signature", "-pem", "-in", str(path), "-out", str(signature)])
    certificates = tool(["openssl", "pkcs7", "-in", str(signature), "-print_certs"])
    # Never trust all bundle certificates or add any root to the OS store.
    # The precisely pinned public certificate becomes this verification's
    # sole publisher trust anchor. The timestamp chain uses the separate
    # Ubuntu CI CA bundle, not any embedded/publisher certificate.
    leaf.write_bytes(pinned_pem(certificates))
    verify_report(tool([
        "osslsigncode", "verify", "-CAfile", str(leaf),
        "-TSA-CAfile", str(TSA_CA), "-require-leaf-hash", "sha256:" + LEAF_DER_SHA256,
        "-in", str(path),
    ]))


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--manifest", type=Path, required=True)
    p.add_argument("--output", type=Path, required=True)
    args = p.parse_args()
    if (
        os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted"
        or os.environ.get("GITHUB_REPOSITORY") != REPO
        or os.environ.get("GITHUB_REF") != "refs/heads/feat/tauri-rust-desktop"
        or not TSA_CA.is_file()
    ):
        reject("Requires official disposable GitHub-hosted Linux benchmark")
    scope = [os.environ.get(key, "") for key in ("GITHUB_SHA", "GITHUB_RUN_ID", "GITHUB_RUN_ATTEMPT")]
    if not re.fullmatch("[a-f0-9]{40}", scope[0]) or any(
        not re.fullmatch("[1-9][0-9]{0,19}", value) for value in scope[1:]
    ):
        reject("Invalid GitHub evidence scope")
    pins = json.loads(args.manifest.read_text(encoding="utf-8"))
    if set(pins) != {"DKDS", "DKTS"}:
        reject("Unexpected product set")
    verifier_capabilities()
    token = os.environ.get("BENCHMARK_METADATA_TOKEN", "")
    rows = []
    for product in ("DKDS", "DKTS"):
        pin = pins[product]
        m = metadata(pin, token)
        print(f"PINNED_RELEASE_METADATA_OK {product}", flush=True)
        for mode in ("portable", "setup"):
            asset = pin[mode]
            with tempfile.TemporaryDirectory(prefix="dk-stable-signature-") as temp:
                scratch = Path(temp)
                path = scratch / "official.exe"
                stage = f"{product} {mode} asset download"
                with get(asset_url(pin, m, asset), "application/octet-stream", stage) as stream, path.open("xb") as output:
                    try:
                        verify_stream(stream, output, asset["size"], asset["sha"])
                    except (OSError, http.client.HTTPException):
                        reject(f"{stage}: response interrupted")
                print(f"PINNED_ASSET_HASH_OK {product} {mode} {asset['id']}", flush=True)
                verify_pe(path, scratch)
            rows.append({
                "product": product, "mode": mode, "release": pin["release"], "tag": pin["tag"],
                "commit": pin["commit"], "id": asset["id"], "size": asset["size"],
                "name": asset["name"], "sha256": asset["sha"], "leafSha256": LEAF_DER_SHA256,
                "leafThumbprint": LEAF_THUMB, "authenticode": True, "trustedTimestamp": True,
            })
            print(f"PINNED_AUTHENTICODE_OK {product} {mode} {asset['id']}")
    # Artifact contains evidence only. No EXE, key, certificate file or trace.
    args.output.write_text(json.dumps({
        "schema": 1, "repository": REPO, "headSha": scope[0], "runId": scope[1],
        "runAttempt": scope[2], "rows": rows,
    }, separators=(",", ":")) + "\n", encoding="utf-8")


if __name__ == "__main__":
    try:
        main()
    except (Invalid, urllib.error.URLError, subprocess.TimeoutExpired) as error:
        # HTTP exceptions can contain transient download URLs; suppress them.
        raise SystemExit(str(error) if isinstance(error, Invalid) else "Independent verifier unavailable") from None
