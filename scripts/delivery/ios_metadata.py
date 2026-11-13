#!/usr/bin/env python3
"""Fail-closed metadata checks for local iOS delivery; standard library only."""
import datetime as dt
import hashlib
import json
import pathlib
import plistlib
import subprocess
import sys

PACKAGE = "dev.housesignal.app"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def installed(payload, build_number, after=False):
    require(isinstance(payload.get("result"), dict), "Device query did not return a result.")
    result = payload["result"]
    require(result.get("matchingBundleIdentifier") == PACKAGE, "Device query was not scoped to HouseSignal.")
    apps = result.get("apps")
    require(isinstance(apps, list) and len(apps) <= 1, "Installed app query is missing or ambiguous.")
    if not apps:
        require(not after, "The installed app was not found after installation.")
        return
    app = apps[0]
    require(app.get("bundleIdentifier") == PACKAGE, "Unexpected installed package.")
    previous = str(app.get("bundleVersion", ""))
    require(previous.isascii() and previous.isdecimal(), "Installed build number needs manual review; refusing an update.")
    require(int(previous) == build_number if after else int(previous) < build_number,
            "Installed build must match after installation, or be strictly lower before updating.")


def validate_profile(profile, entitlements, info, team, device, build_number, now):
    require(info.get("CFBundleIdentifier") == PACKAGE, "Unexpected built bundle identifier.")
    require(str(info.get("CFBundleVersion")) == str(build_number), "Built version does not match the requested build number.")
    require(profile.get("TeamIdentifier") == [team], "The provisioning profile belongs to a different team.")
    expiry = profile.get("ExpirationDate")
    require(isinstance(expiry, dt.datetime), "The provisioning profile has no valid expiry.")
    expiry = expiry.replace(tzinfo=dt.timezone.utc) if expiry.tzinfo is None else expiry.astimezone(dt.timezone.utc)
    require(expiry > now, "The provisioning profile is expired; renew it using the selected Personal Team.")
    require(device in profile.get("ProvisionedDevices", []), "The selected device is absent from the provisioning profile.")
    application_id = team + "." + PACKAGE
    for values in (profile.get("Entitlements", {}), entitlements):
        require(values.get("application-identifier") == application_id, "The signed application identifier does not match the selected team and bundle.")
        require(values.get("com.apple.developer.team-identifier") == team, "A signing team entitlement does not match the selected team.")
    return expiry


def verify(app, team, device, build_number, commit, manifest_path):
    subprocess.run(["codesign", "--verify", "--deep", "--strict", str(app)], check=True)
    profile = plistlib.loads(subprocess.check_output(["security", "cms", "-D", "-i", str(app / "embedded.mobileprovision")]))
    signed = subprocess.check_output(["codesign", "-d", "--entitlements", ":-", str(app)], stderr=subprocess.PIPE)
    entitlements = plistlib.loads(signed)
    with (app / "Info.plist").open("rb") as stream:
        info = plistlib.load(stream)
    now = dt.datetime.now(dt.timezone.utc)
    expiry = validate_profile(profile, entitlements, info, team, device, build_number, now)
    prefix = manifest_path.parent / "signing-certificate-"
    # The optional prefix must be attached; a separate argument becomes a code target.
    subprocess.run(["codesign", "-d", "--extract-certificates=" + str(prefix), str(app)], check=True)
    leaf = pathlib.Path(str(prefix) + "0").read_bytes()
    require(leaf in profile.get("DeveloperCertificates", []), "The app's signing certificate is not authorized by its profile.")
    archive = manifest_path.parent / "HouseSignal.app.zip"
    manifest = {
        "sourceCommit": commit, "platform": "ios", "package": PACKAGE,
        "versionName": info.get("CFBundleShortVersionString"), "buildNumber": build_number,
        "certificateSha256": hashlib.sha256(leaf).hexdigest(),
        "profileExpiresUtc": expiry.isoformat(), "createdUtc": now.isoformat(),
        "appArchiveSha256": hashlib.sha256(archive.read_bytes()).hexdigest(),
        "xcode": subprocess.check_output(["xcodebuild", "-version"], text=True).strip(),
        "installation": "not-requested",
    }
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print("Signed app verified. Profile expires:", expiry.isoformat())


def main(arguments):
    mode = arguments[0]
    if mode == "installed":
        payload = json.loads(pathlib.Path(arguments[1]).read_text(encoding="utf-8"))
        installed(payload, int(arguments[2]), after=len(arguments) > 3 and arguments[3] == "after")
    elif mode == "verify":
        verify(pathlib.Path(arguments[1]), arguments[2], arguments[3], int(arguments[4]), arguments[5], pathlib.Path(arguments[6]))
    elif mode == "mark-installed":
        path = pathlib.Path(arguments[1])
        manifest = json.loads(path.read_text(encoding="utf-8"))
        manifest["installation"] = "devicectl-confirmed-and-version-checked"
        path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    else:
        raise ValueError("Unknown delivery metadata command.")


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except (ValueError, KeyError, IndexError, OSError, subprocess.CalledProcessError) as error:
        print("Delivery check failed:", error, file=sys.stderr)
        sys.exit(1)
