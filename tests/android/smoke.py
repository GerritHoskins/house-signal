#!/usr/bin/env python3
"""Bounded, stdlib-only checks of the installed Android HouseSignal app."""
import argparse
import os
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

PACKAGE = "dev.housesignal.app"
RECONNECT = "Reconnect to an existing household"
CREATE = "Create household"
JOIN = "Join household"
SUCCESS = "No current household membership. Create a household or accept a new invitation."
RECOVERY = {
    "Welcome home", "Check your email", "Reconnect your account",
    "Clear damaged sign-in data", "Email address", "Email code",
}
SETUP = {RECONNECT, CREATE, JOIN, "Your name in reports", "Household name", "Invitation code"}


class SmokeError(Exception):
    pass


def named(node, label):
    return node.get("content-desc") == label or node.get("text") == label


def bounds(node):
    match = re.fullmatch(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", node.get("bounds", ""))
    if not match:
        return None
    left, top, right, bottom = map(int, match.groups())
    return (left, top, right, bottom) if left < right and top < bottom else None


def app_nodes(root):
    return [node for node in root.iter("node") if node.get("package") == PACKAGE]


def control(root, label, kind):
    matches = [node for node in app_nodes(root) if named(node, label) and (
        node.get("class", "").endswith("EditText") if kind == "input"
        else node.get("clickable") == "true"
    )]
    if len(matches) > 1:
        raise SmokeError("Expected control is ambiguous; inspect the app manually.")
    return matches[0] if matches else None


def guard_setup(root):
    nodes = app_nodes(root)
    if any(named(node, label) for node in nodes for label in RECOVERY):
        raise SmokeError("Authentication or recovery UI is present; no action was taken.")
    if not any(named(node, label) for node in nodes for label in SETUP):
        raise SmokeError("Expected authenticated household setup; no action was taken.")


def visible_bounds(root, node):
    rect = bounds(node)
    areas = [bounds(item) for item in app_nodes(root)]
    areas = [item for item in areas if item is not None]
    if rect is None or not areas:
        return None
    viewport = max(areas, key=lambda item: (item[2] - item[0]) * (item[3] - item[1]))
    clipped = (max(rect[0], viewport[0]), max(rect[1], viewport[1]),
               min(rect[2], viewport[2]), min(rect[3], viewport[3]))
    return clipped if clipped[0] < clipped[2] and clipped[1] < clipped[3] else None


class Runner:
    def __init__(self, adb, serial):
        self.adb = adb
        self.serial = serial
        self.dump_path = f"/sdcard/house-signal-smoke-{os.getpid()}.xml"

    def run(self, *args, purpose, timeout=25):
        try:
            result = subprocess.run(
                [self.adb, "-s", self.serial, *args], shell=False,
                stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                encoding="utf-8", errors="replace", timeout=timeout,
            )
        except (OSError, subprocess.TimeoutExpired):
            raise SmokeError(f"ADB unavailable or timed out during {purpose}.") from None
        if result.returncode:
            raise SmokeError(f"ADB failed during {purpose}; device output was withheld.")
        return result.stdout

    def foreground(self):
        # The windows subsection omits mCurrentFocus on some Android versions.
        output = self.run("shell", "dumpsys", "window", purpose="foreground check")
        match = re.search(r"mCurrentFocus=Window\{[^\r\n]*?\bu\d+\s+([^/\s]+)/", output)
        if match is None or match.group(1) != PACKAGE:
            raise SmokeError("HouseSignal is not the focused app; no touch was sent.")

    def snapshot(self):
        self.foreground()
        try:
            self.run("shell", "uiautomator", "dump", self.dump_path, purpose="UI capture")
            xml = self.run("exec-out", "cat", self.dump_path, purpose="UI read")
        finally:
            self.run("shell", "rm", "-f", self.dump_path, purpose="temporary UI cleanup", timeout=10)
        try:
            root = ET.fromstring(xml)
        except ET.ParseError:
            raise SmokeError("UI capture was not valid XML; device output was withheld.") from None
        self.foreground()
        return root

    def scroll(self, root, direction):
        candidates = [visible_bounds(root, node) for node in app_nodes(root)
                      if node.get("scrollable") == "true"]
        candidates = [rect for rect in candidates if rect is not None]
        if not candidates:
            raise SmokeError("Expected control is offscreen and no safe scroll area is available.")
        left, top, right, bottom = max(candidates, key=lambda r: (r[2] - r[0]) * (r[3] - r[1]))
        x = (left + right) // 2
        upper, lower = top + (bottom - top) * 3 // 10, top + (bottom - top) * 7 // 10
        start, end = (upper, lower) if direction == "top" else (lower, upper)
        self.foreground()
        self.run("shell", "input", "swipe", str(x), str(start), str(x), str(end), "350", purpose="setup scroll")

    def locate(self, label, kind="button", direction="top"):
        for attempt in range(5):
            root = self.snapshot()
            guard_setup(root)
            node = control(root, label, kind)
            if node is not None and visible_bounds(root, node) is not None:
                if node.get("enabled") != "true":
                    raise SmokeError("Expected setup control is disabled.")
                return root, node
            if attempt < 4:
                self.scroll(root, direction)
        raise SmokeError("Expected setup control was not visible after bounded scrolling.")

    def tap(self, label):
        # locate always obtains fresh XML; no coordinates are reused across actions.
        root, node = self.locate(label)
        left, top, right, bottom = visible_bounds(root, node)
        self.foreground()
        self.run("shell", "input", "tap", str((left + right) // 2), str((top + bottom) // 2), purpose="setup control tap")

    def start(self):
        # An enabled Reconnect control also rejects expired-session setup.
        self.locate(RECONNECT)

    def wait_setup(self):
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            root = self.snapshot()
            if any(named(node, label) for node in app_nodes(root) for label in RECOVERY):
                raise SmokeError("The restarted app requires authentication or recovery.")
            node = control(root, RECONNECT, "button")
            if node is not None and node.get("enabled") == "true":
                guard_setup(root)
                return
            time.sleep(0.25)
        raise SmokeError("Authenticated setup did not return after restart.")

    def restored_session(self):
        self.start()
        self.foreground()
        self.run("shell", "am", "force-stop", PACKAGE, purpose="HouseSignal process stop")
        self.run("shell", "am", "start", "-W", "-n", PACKAGE + "/.MainActivity", purpose="HouseSignal launch")
        self.wait_setup()
        self.tap(RECONNECT)
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            root = self.snapshot()
            guard_setup(root)
            if any(named(node, SUCCESS) for node in app_nodes(root)):
                return
            time.sleep(0.25)
        raise SmokeError("The exact authenticated membership success notice did not appear.")

    def assert_choice(self, selected, expected_input):
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            root = self.snapshot()
            guard_setup(root)
            create, join = control(root, CREATE, "button"), control(root, JOIN, "button")
            if create is not None and join is not None:
                if (create.get("selected") == str(selected == CREATE).lower()
                        and join.get("selected") == str(selected == JOIN).lower()):
                    # Require positive evidence of the expected visible input. Missing
                    # offscreen nodes do not establish absence of the other field.
                    self.locate(expected_input, kind="input", direction="bottom")
                    return
            time.sleep(0.25)
        raise SmokeError("Create/Join native selected states did not match the chosen form.")

    def selection(self):
        self.start()
        try:
            self.tap(CREATE)
            self.assert_choice(CREATE, "Household name")
            self.tap(JOIN)
            self.assert_choice(JOIN, "Invitation code")
        finally:
            # Every cleanup touch has the same package/screen/bounds guards.
            self.tap(CREATE)
            self.assert_choice(CREATE, "Household name")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("restored-session", "selection"))
    parser.add_argument("--adb", required=True, help="Path to an existing adb executable")
    parser.add_argument("--serial", required=True, help="Authorized connected device serial")
    args = parser.parse_args()
    if not args.serial.strip() or not args.adb.strip():
        parser.error("Provide a non-empty adb path and device serial.")
    runner = Runner(args.adb, args.serial)
    try:
        if args.mode == "restored-session":
            runner.restored_session()
        else:
            runner.selection()
    except SmokeError as error:
        print(f"FAIL {args.mode}: {error}", file=sys.stderr)
        return 1
    print(f"PASS {args.mode}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
