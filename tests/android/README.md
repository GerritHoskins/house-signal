# Android native smoke checks

This Python standard-library runner checks the installed `dev.housesignal.app` on one explicitly selected device. It does not build/install the app, type credentials, sign out, clear app data, submit household forms, or change device/network settings.

Before running, obtain exclusive use of the device and leave HouseSignal in the foreground on authenticated setup for an authorized account **without household membership**. The Reconnect control must be enabled and authentication/recovery UI absent. Stop if another task needs the device. The runner refuses a different focused package or an unexpected screen; it does not navigate back from other apps.

Use an existing Python 3 interpreter and adb executable. Run one mode at a time:

```sh
python tests/android/smoke.py restored-session --adb /path/to/adb --serial YOUR_DEVICE_SERIAL
python tests/android/smoke.py selection --adb /path/to/adb --serial YOUR_DEVICE_SERIAL
```

On Windows, quote an adb path containing spaces. Success prints only `PASS` and the mode. Failures return a nonzero exit status with a sanitized explanation, without device command output, raw XML, account details, or input values.

- **restored-session:** verifies the initial setup, force-stops and relaunches only HouseSignal, requires authenticated setup again, taps Reconnect, and requires the exact notice `No current household membership. Create a household or accept a new invitation.` This proves the restored session can authorize the live read-only membership request, rather than merely showing cached UI.
- **selection:** selects Create and Join, checks their mutually exclusive native `selected` attributes, and requires the corresponding enabled input to be visible. It restores Create in a guarded cleanup step and never submits either form. Missing offscreen XML nodes are not treated as proof that a field is absent.

Each snapshot uses `/sdcard/house-signal-smoke-<process-id>.xml` and removes it in `finally`; no XML file is saved to the host. The runner reads the dump in memory without logging its contents. Every tap uses fresh XML bounds and a fresh foreground check. Invalid or fully offscreen bounds are rejected; partially visible controls use their visible intersection. Scrolling is confined to a reported app scroll area, with at most four swipes per lookup. If cleanup fails, the run fails explicitly; inspect and remove only the runner's uniquely named dump before sharing the device.

Record the tested app commit, device/OS, mode, and observed result in the verification record. These two checks do not establish email delivery/sign-in, queued offline persistence, two-phone convergence, membership changes, deletion, update preservation, enlarged-text behavior, or TalkBack acceptance.
