import hashlib
import importlib.util
import io
import unittest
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
