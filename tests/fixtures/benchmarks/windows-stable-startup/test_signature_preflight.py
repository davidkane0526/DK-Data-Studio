import hashlib
import importlib.util
import io
import unittest
import urllib.error
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("preflight", Path(__file__).with_name("Verify-StableAuthenticode.py"))
s = importlib.util.module_from_spec(spec)
spec.loader.exec_module(s)


class Preflight(unittest.TestCase):
    def test_release_redirect_only_to_named_github_https_routes(self):
        for url in ("http://github.com/a", "https://github.com.example.org/a",
                    "https://github.com@evil.example/x", "https://github.com:444/a",
                    "https://github.com/a#other"):
            with self.assertRaises(s.Invalid):
                s.checked_url(url)
        self.assertEqual(s.checked_url("https://release-assets.githubusercontent.com/a").hostname,
                         "release-assets.githubusercontent.com")

    def test_metadata_token_only_authorized_for_exact_api_and_never_redirected(self):
        token = "ghs_fake_fixture_token"
        url = "https://api.github.com/repos/davidkane0526/DK-Data-Studio/releases/492256261"
        req = s.metadata_request(url, token)
        self.assertEqual(req.get_header("Authorization"), "Bearer " + token)
        self.assertNotIn("Authorization", req.headers)
        with self.assertRaises(s.Invalid):
            s.metadata_request(url + "?format=other", token)
        with self.assertRaises(s.Invalid):
            s.metadata_request("https://github.com/davidkane0526/DK-Data-Studio/releases/492256261", token)
        with self.assertRaises(s.Invalid):
            s.OfficialRedirect().redirect_request(req, None, 302, "redirect", {},
               "https://release-assets.githubusercontent.com/file")
        anonymous = s.urllib.request.Request("https://github.com/assets")
        forwarded = s.OfficialRedirect().redirect_request(anonymous, None, 302, "redirect", {},
               "https://release-assets.githubusercontent.com/file")
        self.assertIsNone(forwarded.get_header("Authorization"))

    def test_opaque_extended_bearer_and_rejects_header_injection(self):
        long_new_token = "ghs_" + "a" * 370 + ".tilde~+/opaque="
        url = "https://api.github.com/repos/davidkane0526/DK-Data-Studio/releases/492256261"
        self.assertEqual(s.metadata_request(url, long_new_token).get_header("Authorization"),
                         "Bearer " + long_new_token)
        for rejected in ("", "Bearer two", "broken\r\nInjected:", "tab\tinvalid", "非Ascii", "X" * 8193):
            self.assertIsNone(s.token_for_header(rejected))
            with self.assertRaises(s.Invalid):
                s.metadata_request(url, rejected)

    def test_metadata_fallback_reuses_same_pin_and_checks_exact_identity(self):
        import json
        pin = {"repo": "DK-Data-Studio", "release": 123, "tag": "vFixture", "commit": "fixed", "prerelease": True}
        payload = {"id": 123, "tag_name": "vFixture", "target_commitish": "fixed", "prerelease": True,
                   "draft": False, "assets": []}
        body = lambda p: io.BytesIO(json.dumps(p).encode())
        with patch.object(s, "get", side_effect=[s.HttpStage("test", 401, False), body(payload)]) as fetch, patch("builtins.print"):
            self.assertEqual(s.metadata(pin, "opaque_valid"), payload)
            self.assertEqual(fetch.call_args_list[0].args[0], fetch.call_args_list[1].args[0])
            self.assertEqual(fetch.call_args_list[0].args[-1], "opaque_valid")
            self.assertEqual(len(fetch.call_args_list[1].args), 3)
        with patch.object(s, "get", return_value=body({**payload, "target_commitish": "different"})) as fetch:
            with self.assertRaisesRegex(s.Invalid, "identity mismatch"):
                s.metadata(pin, "wrong\r\n value")
            self.assertIsNone(fetch.call_args.args[-1])
        with patch.object(s, "get", side_effect=s.HttpStage("test", 404, False)) as fetch:
            with self.assertRaises(s.HttpStage):
                s.metadata(pin, "opaque_valid")
            self.assertEqual(fetch.call_count, 1)

    def test_sanitized_http_stage_and_bounded_retry_never_expose_signed_query(self):
        secret_url = "https://release-assets.githubusercontent.com/file?sig=SECRET"
        target = "https://github.com/asset"
        sentinel = unittest.mock.Mock()
        sentinel.geturl.return_value = secret_url
        err = urllib.error.HTTPError(secret_url, 429, "not printed", {}, None)
        with patch.object(s.OPENER, "open", side_effect=[err, sentinel]) as opened, patch.object(s.time,"sleep"):
            self.assertIs(s.get(target, "application/octet-stream", "DKDS portable asset download"), sentinel)
            self.assertEqual(opened.call_count, 2)
            self.assertIsNone(opened.call_args[0][0].get_header("Authorization"))
        not_found = urllib.error.HTTPError(secret_url, 404, "SECRET", {}, None)
        with patch.object(s.OPENER, "open", side_effect=not_found) as opened:
            with self.assertRaisesRegex(s.Invalid, r"^DKDS portable asset download: HTTP 404$"):
                s.get(target, "application/octet-stream", "DKDS portable asset download")
            self.assertEqual(opened.call_count,1)

    def test_explicit_cli_capabilities_no_signature_weakening(self):
        usage = b"extract-signature -CAfile -TSA-CAfile -require-leaf-hash"
        with patch.object(s, "tool", return_value=usage), patch("builtins.print"):
            s.verifier_capabilities()
        with patch.object(s, "tool", return_value=b"extract-signature -CAfile"):
            with self.assertRaisesRegex(s.Invalid, "lacks required Authenticode options"):
                s.verifier_capabilities()

    def test_token_is_not_passed_to_external_tools(self):
        completed = unittest.mock.Mock(returncode=0, stdout=b"ok")
        with patch.dict(s.os.environ, {"BENCHMARK_METADATA_TOKEN": "ghs_fixture_not_for_tools"}),                 patch.object(s.subprocess, "run", return_value=completed) as run:
            self.assertEqual(s.tool(["osslsigncode", "--help"]), b"ok")
            self.assertNotIn("BENCHMARK_METADATA_TOKEN", run.call_args.kwargs["env"])

    def test_exact_stream_digest_and_bound(self):
        original = b"synthetic payload"
        digest = hashlib.sha256(original).hexdigest()
        dest = io.BytesIO()
        s.verify_stream(io.BytesIO(original), dest, len(original), digest)
        self.assertEqual(dest.getvalue(), original)
        for payload in (original + b"extra", original[:-1], b"X" + original[1:]):
            with self.assertRaises(s.Invalid):
                s.verify_stream(io.BytesIO(payload), io.BytesIO(), len(original), digest)

    def test_only_actual_positive_leaf_signature_and_timestamp_witness(self):
        good = b"Leaf hash match: ok\nTimestamp Server Signature verification: ok\nSignature verification: ok\n"
        s.verify_report(good)
        for bad in (
            good.replace(b"Timestamp Server Signature verification: ok\n", b"Timestamp is not available\n"),
            good.replace(b"Leaf hash match: ok", b"Leaf hash match: failed"),
            good.replace(b"Timestamp Server Signature verification: ok", b"Timestamp Server Signature verification: failed"),
            good + b"Signature verification: failed\n",
        ):
            with self.assertRaises(s.Invalid):
                s.verify_report(bad)

    def test_bundle_without_the_exact_pin_rejected(self):
        fake = b"-----BEGIN CERTIFICATE-----\nc3ludGhldGlj\n-----END CERTIFICATE-----\n"
        with self.assertRaises(s.Invalid):
            s.pinned_pem(fake)
        der = b"synthetic"
        with patch.object(s, "LEAF_DER_SHA256", hashlib.sha256(der).hexdigest()), \
                patch.object(s, "LEAF_THUMB", hashlib.sha1(der).hexdigest().upper()):
            self.assertEqual(s.pinned_pem(fake), fake)
            with patch.object(s, "LEAF_THUMB", "0" * 40):
                with self.assertRaises(s.Invalid):
                    s.pinned_pem(fake)

    def test_asset_metadata_check_is_joint(self):
        pin = {"repo": "DK-Data-Studio", "tag": "fixture"}
        entry = {"name": "test.exe", "size": 3, "sha": "1" * 64, "id": 12}
        url = "https://github.com/davidkane0526/DK-Data-Studio/releases/download/fixture/test.exe"
        row = {"name": "test.exe", "size": 3, "digest": "sha256:" + "1" * 64, "id": 12, "browser_download_url": url}
        self.assertEqual(s.asset_url(pin, {"assets": [row]}, entry), url)
        with self.assertRaises(s.Invalid):
            s.asset_url(pin, {"assets": [{**row, "size": 4}]}, entry)
        with self.assertRaises(s.Invalid):
            s.asset_url(pin, {"assets": [row, row]}, entry)
