# Offline Android export receiver

This is a separate, disposable test app, `dev.housesignal.exportcheck`. It verifies that HouseSignal's native share action delivers an actual JSON file. It does not change the HouseSignal app, use a network, sign in, or send a file to another service. No dependencies or signing keys are installed/generated. The APK declares **no permissions**, disables backup, and is debuggable solely so an explicitly chosen device's private capture can be retrieved with `adb run-as`.

Build only for an explicitly authorized disposable household. Supply its exact UUID and name; these are compiled into **ignored** `.local/android-export-receiver/build-*/BuildConfig.java` and the test APK, never tracked source. Use an existing development test keystore; the builder uses the conventional `androiddebugkey` alias and `android` test passwords. Do not use a production/distribution signing key. The SDK/JDK paths below must already exist:

```powershell
python tests/android/export-receiver/build.py `
  --sdk 'C:\path\to\Android\Sdk' `
  --jdk 'C:\path\to\jdk-21' `
  --keystore 'C:\path\to\existing\debug.keystore' `
  --household-id 'YOUR_AUTHORIZED_FIXTURE_UUID' `
  --household-name 'YOUR_AUTHORIZED_FIXTURE_NAME'
```

Defaults are build-tools `37.0.0`, platform `android-36`, minimum SDK 26, and the isolated checkout's ignored `android/app/debug.keystore`. Override `--build-tools` / `--platform` only to select already installed tools. The stdlib Python builder runs host-JVM checks of the exact receiver validator, compiles Java, creates DEX, links the manifest, aligns/signs the APK, and verifies its package, debuggable flag, SDK levels, permissions and signature. It prints only checks, output path and hashes. It never runs adb, installs an app, creates a key, downloads anything, or edits dependencies. Each build gets a new ignored directory; compiler output is private `build.log` there.

The receiver accepts only:

- `ACTION_SEND`, `application/json`, one stream, and an Android read-URI grant.
- A `content://dev.housesignal.app.SharingFileProvider/...` URI with the app's generated `house-signal-export-<uuid>.json` filename. This is the provider used by the installed `expo-sharing` implementation; Expo FileSystem's other provider is not accepted.
- Strict UTF-8 JSON up to 2 MiB, with no duplicate keys, trailing payload, excessive nesting, or malformed JSON.
- Format `house-signal-v1` and the pinned household UUID **and** name. Each card/activity must belong to that household. Root, snapshot, household, member, card and activity objects have exact allowed keys and checked types, so credentials, invitations, receipts, outbox and unexpected extra fields are rejected. Anonymous former-member activities are allowed.

No file is written for a rejected payload. After validation, the original bytes are saved without reserialization to `files/captured-export.json` in the receiver's private sandbox and fsynced. The receiver will not overwrite an existing capture; repeat runs require explicit removal of that test app/capture first. Its screen reports only PASS or FAIL, with no IDs, names, email addresses, tokens, JSON, or exception messages. “Credentials included: false” reports the strict field allowlist check; it is not a general secret scanner for arbitrary free-text values.

## Native acceptance procedure

Building is not native acceptance. The device operator must own exclusive use of the selected phone and separately authorize the install/capture. Do not run these steps against another task's device or an unrelated household.

1. Record the installed HouseSignal source/version and this test APK hash/certificate. Confirm the pinned household still exists and the phone has the intended authorized membership.
2. Install only this test APK on the explicitly selected serial. It does not replace or clear `dev.housesignal.app`.
3. In HouseSignal's household settings, select **Export household history**, then **HouseSignal export check** in Android's native chooser.
4. Require the receiver's fresh PASS screen. A chooser title or a previous private file is insufficient. A fresh failure requires investigation; never mark it passed because a file from an earlier run exists.
5. Retrieve the bytes directly into an ignored private host file. With Python, binary-safe retrieval is:

   ```python
   import pathlib, subprocess
   target = pathlib.Path('.local/captured-export.json')
   with target.open('xb') as output:
       subprocess.run([r'C:\path\to\adb.exe', '-s', 'YOUR_DEVICE_SERIAL',
           'exec-out', 'run-as', 'dev.housesignal.exportcheck',
           'cat', 'files/captured-export.json'], stdout=output, check=True)
   ```

   Use a new destination path; if retrieval fails, discard only that incomplete host file after checking its path. Avoid text-mode shell redirection, printing raw JSON to logs, or uploading it.

6. Independently validate the captured bytes on the host against the expected accepted backend snapshot: fixture identity, schema, member/card/activity sets, revisions, actor/labels, corrections/conflicts and timestamps. Verify pending/rejected local outbox entries, invitation codes, credentials and operation receipts are absent. An activity's `operationId` is expected history metadata. Keep the file private. Record a sanitized result and byte hash; do not commit the export or fixture identifiers.
7. After evidence is complete, remove only `dev.housesignal.exportcheck` and its private capture, and dispose of the scoped private host export under the agreed cleanup. HouseSignal and its credentials remain separate.

The host-JVM validator checks cover malformed input, duplicate/escaped keys, wrong fixtures and household references, extra credential/outbox fields, invalid types/timestamps, anonymous attribution, UTF-8/surrogate handling and size/depth bounds. They do not prove Android URI grants, chooser behavior, native file delivery, or equality to the accepted server history. Those require the native acceptance procedure above.
