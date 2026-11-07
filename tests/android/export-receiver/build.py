#!/usr/bin/env python3
"""Build an offline Android export-test receiver with installed SDK/JDK tools only."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import uuid
import zipfile

PACKAGE = "dev.housesignal.exportcheck"
SOURCE = Path(__file__).resolve().parent
REPO = SOURCE.parents[2]


class BuildError(Exception):
    pass


def run(stage, command, log, env):
    result = subprocess.run([str(part) for part in command], cwd=REPO, env=env,
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                            encoding="utf-8", errors="replace", timeout=120)
    with log.open("a", encoding="utf-8") as output:
        output.write(stage + "\n" + result.stdout + "\n")
    if result.returncode:
        raise BuildError(stage + " failed; inspect the ignored build.log")
    return result.stdout


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sdk", type=Path, required=True)
    parser.add_argument("--jdk", type=Path, required=True)
    parser.add_argument("--household-id", required=True)
    parser.add_argument("--household-name", required=True)
    parser.add_argument("--keystore", type=Path, default=REPO / "android/app/debug.keystore",
                        help="Existing development test key only; never generates a key")
    parser.add_argument("--build-tools", default="37.0.0")
    parser.add_argument("--platform", default="android-36")
    args = parser.parse_args()
    try:
        if str(uuid.UUID(args.household_id)) != args.household_id or uuid.UUID(args.household_id).int == 0:
            raise ValueError()
    except ValueError as error:
        raise BuildError("Household ID must be a nonzero canonical lowercase UUID") from error
    if not 1 <= len(args.household_name) <= 80 or any(ord(char) < 32 for char in args.household_name):
        raise BuildError("Household name must contain 1-80 printable characters")
    if not re.fullmatch(r"[0-9.]+", args.build_tools) or not re.fullmatch(r"android-[0-9.]+", args.platform):
        raise BuildError("Invalid SDK tool/platform directory name")
    sdk, jdk, keystore = args.sdk.resolve(), args.jdk.resolve(), args.keystore.resolve()
    build_tools = sdk / "build-tools" / args.build_tools
    executable = ".exe" if os.name == "nt" else ""
    java, javac = (jdk / "bin" / (name + executable) for name in ("java", "javac"))
    aapt, zipalign = (build_tools / (name + executable) for name in ("aapt2", "zipalign"))
    d8, signer = build_tools / "lib/d8.jar", build_tools / "lib/apksigner.jar"
    android = sdk / "platforms" / args.platform / "android.jar"
    if not all(path.is_file() for path in (java, javac, aapt, zipalign, d8, signer, android, keystore)):
        raise BuildError("An existing SDK/JDK tool, platform jar, or test keystore is missing")
    # All generated identifiers, source, classes, logs and APKs stay in the ignored local workspace.
    output_root = REPO / ".local" / "android-export-receiver"
    output_root.mkdir(parents=True, exist_ok=True)
    output = Path(tempfile.mkdtemp(prefix="build-", dir=output_root))
    classes, host_classes, dex = (output / name for name in ("classes", "host-classes", "dex"))
    for directory in (classes, host_classes, dex):
        directory.mkdir()
    log = output / "build.log"
    env = dict(os.environ, JAVA_HOME=str(jdk))
    env["PATH"] = str(jdk / "bin") + os.pathsep + env.get("PATH", "")
    config = output / "BuildConfig.java"
    config.write_text(
        "package " + PACKAGE + ";\nfinal class BuildConfig {\n"
        + "static final String FIXTURE_ID = " + json.dumps(args.household_id) + ";\n"
        + "static final String FIXTURE_NAME = " + json.dumps(args.household_name, ensure_ascii=True) + ";\n}\n",
        encoding="utf-8")
    manifest = output / "AndroidManifest.xml"
    manifest.write_text('''<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="dev.housesignal.exportcheck">
  <application android:label="HouseSignal export check" android:theme="@android:style/Theme.Material.Light.NoActionBar"
      android:debuggable="true" android:allowBackup="false" android:fullBackupContent="false" android:usesCleartextTraffic="false">
    <activity android:name=".MainActivity" android:exported="true">
      <intent-filter>
        <action android:name="android.intent.action.SEND"/>
        <category android:name="android.intent.category.DEFAULT"/>
        <data android:mimeType="application/json"/>
      </intent-filter>
    </activity>
  </application>
</manifest>
''', encoding="utf-8")
    compile_args = [javac, "--release", "8", "-encoding", "UTF-8"]
    run("Compile shared validator host checks", compile_args + ["-d", host_classes, SOURCE / "ExportValidator.java", SOURCE / "ValidatorTests.java"], log, env)
    test_output = run("Run shared validator host checks", [java, "-cp", host_classes, PACKAGE + ".ValidatorTests"], log, env)
    print(test_output.strip())
    run("Compile receiver", compile_args + ["-classpath", android, "-d", classes, SOURCE / "ExportValidator.java", SOURCE / "MainActivity.java", config], log, env)
    run("Convert receiver bytecode", [java, "-cp", d8, "com.android.tools.r8.D8", "--lib", android, "--min-api", "26", "--output", dex] + sorted(classes.rglob("*.class")), log, env)
    unsigned, aligned, apk = (output / name for name in ("unsigned.apk", "aligned.apk", "export-check.apk"))
    run("Link APK manifest", [aapt, "link", "-o", unsigned, "--manifest", manifest, "-I", android,
        "--min-sdk-version", "26", "--target-sdk-version", "36", "--version-code", "1", "--version-name", "1.0"], log, env)
    with zipfile.ZipFile(unsigned, "a", compression=zipfile.ZIP_DEFLATED) as archive:
        for bytecode in sorted(dex.glob("*.dex")):
            archive.write(bytecode, bytecode.name)
    run("Align APK", [zipalign, "-f", "4", unsigned, aligned], log, env)
    run("Sign with existing test key", [java, "-jar", signer, "sign", "--ks", keystore,
        "--ks-key-alias", "androiddebugkey", "--ks-pass", "pass:android", "--key-pass", "pass:android", "--out", apk, aligned], log, env)
    certificate = run("Verify APK signature", [java, "-jar", signer, "verify", "--print-certs", apk], log, env)
    permissions = run("Inspect APK permissions", [aapt, "dump", "permissions", apk], log, env)
    if "uses-permission" in permissions:
        raise BuildError("Receiver unexpectedly declares permissions")
    badging = run("Inspect APK identity", [aapt, "dump", "badging", apk], log, env)
    if "package: name='" + PACKAGE + "'" not in badging or "application-debuggable" not in badging:
        raise BuildError("Receiver package/debuggable verification failed")
    if "targetSdkVersion:'36'" not in badging or not re.search(r"(?:minSdkVersion|sdkVersion):'26'", badging):
        raise BuildError("Receiver SDK contract failed")
    cert_match = re.search(r"certificate SHA-256 digest: ([0-9a-fA-F]+)", certificate)
    if not cert_match:
        raise BuildError("No verified signing certificate hash returned")
    print("PASS: Offline receiver built; no device operation performed")
    print("APK: " + str(apk))
    print("SHA256: " + hashlib.sha256(apk.read_bytes()).hexdigest())
    print("Certificate SHA256: " + cert_match.group(1).lower())


if __name__ == "__main__":
    try:
        main()
    except (BuildError, OSError, subprocess.TimeoutExpired) as error:
        # Fixture values and command arguments are deliberately absent from failure output.
        print("FAIL: " + (str(error) if isinstance(error, BuildError) else "Local build tool or filesystem operation failed"), file=sys.stderr)
        sys.exit(1)
