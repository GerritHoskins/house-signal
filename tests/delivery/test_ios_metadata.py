"""Metadata orchestration regression; all Apple commands are mocked, no devices/keys."""
import contextlib
import datetime as dt
import hashlib
import importlib.util
import json
import pathlib
import plistlib
import subprocess
import tempfile
import unittest
from unittest import mock

SOURCE = pathlib.Path(__file__).resolve().parents[2] / "scripts/delivery/ios_metadata.py"
SPEC = importlib.util.spec_from_file_location("ios_metadata", SOURCE)
metadata = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(metadata)
TEAM = "SYNTHETIC1"
DEVICE = "synthetic-device"
LEAF = b"synthetic certificate fixture, not a credential"


class MetadataTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="house-signal-metadata-")
        self.addCleanup(self.temp.cleanup)
        self.artifacts = pathlib.Path(self.temp.name) / "artifacts with spaces"
        self.artifacts.mkdir()
        self.app = self.artifacts / "House Signal.app"
        self.app.mkdir()
        self.manifest = self.artifacts / "manifest.json"
        self.prefix = self.artifacts / "signing-certificate-"
        self.entitlements = {"application-identifier": TEAM + "." + metadata.PACKAGE,
                             "com.apple.developer.team-identifier": TEAM}
        self.profile = {"TeamIdentifier": [TEAM], "ProvisionedDevices": [DEVICE],
                        "ExpirationDate": dt.datetime.now(dt.timezone.utc).replace(tzinfo=None) + dt.timedelta(days=1),
                        "Entitlements": dict(self.entitlements), "DeveloperCertificates": [LEAF]}
        info = {"CFBundleIdentifier": metadata.PACKAGE, "CFBundleVersion": "12", "CFBundleShortVersionString": "0.1.0"}
        (self.app / "Info.plist").write_bytes(plistlib.dumps(info))
        (self.artifacts / "HouseSignal.app.zip").write_bytes(b"synthetic archive fixture")
        self.runs = []

    def run_command(self, command, *, check):
        self.assertTrue(check)
        self.runs.append(command)
        if command == ["codesign", "--verify", "--deep", "--strict", str(self.app)]:
            return subprocess.CompletedProcess(command, 0)
        self.assertEqual(command, ["codesign", "-d", "--extract-certificates=" + str(self.prefix), str(self.app)])
        pathlib.Path(str(self.prefix) + "0").write_bytes(LEAF)
        return subprocess.CompletedProcess(command, 0)

    def command_output(self, command, **kwargs):
        if command == ["security", "cms", "-D", "-i", str(self.app / "embedded.mobileprovision")]:
            return plistlib.dumps(self.profile)
        if command == ["codesign", "-d", "--entitlements", ":-", str(self.app)]:
            self.assertEqual(kwargs, {"stderr": subprocess.PIPE})
            return plistlib.dumps(self.entitlements)
        self.assertEqual(command, ["xcodebuild", "-version"])
        self.assertEqual(kwargs, {"text": True})
        return "Xcode synthetic\nBuild version synthetic\n"

    def verify(self):
        with contextlib.ExitStack() as stack:
            stack.enter_context(mock.patch.object(metadata.subprocess, "run", side_effect=self.run_command))
            stack.enter_context(mock.patch.object(metadata.subprocess, "check_output", side_effect=self.command_output))
            stack.enter_context(contextlib.redirect_stdout(None))
            metadata.verify(self.app, TEAM, DEVICE, 12, "synthetic-commit", self.manifest)

    def test_optional_prefix_is_one_argument_and_leaf_is_verified(self):
        self.verify()
        result = json.loads(self.manifest.read_text(encoding="utf-8"))
        self.assertEqual(len(self.runs), 2)
        self.assertEqual(result["certificateSha256"], hashlib.sha256(LEAF).hexdigest())
        self.assertEqual(result["buildNumber"], 12)
        self.assertEqual(result["installation"], "not-requested")

    def test_certificate_outside_profile_still_rejects_manifest(self):
        self.profile["DeveloperCertificates"] = [b"different synthetic certificate"]
        with self.assertRaisesRegex(ValueError, "not authorized by its profile"):
            self.verify()
        self.assertFalse(self.manifest.exists())

    def test_wrong_team_stops_before_certificate_extraction(self):
        self.profile["TeamIdentifier"] = ["OTHERTEAM1"]
        with self.assertRaisesRegex(ValueError, "different team"):
            self.verify()
        self.assertEqual(len(self.runs), 1)
        self.assertFalse(pathlib.Path(str(self.prefix) + "0").exists())
        self.assertFalse(self.manifest.exists())


if __name__ == "__main__":
    unittest.main()
