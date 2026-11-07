#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'USAGE'
Build a signed standalone Release using the existing local Xcode Personal Team.
  bash scripts/delivery/ios.sh --team TEAM_ID --device DEVICE_UDID --build-number 2
  Add --install to update that device after identity, profile and version checks.
Requires existing Node dependencies, Xcode account/signing access, CocoaPods and Python 3.
Never installs npm packages, creates an account/key, exports a private key, or uninstalls an app.
USAGE
}

team='' device='' build_number='' install=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --team|--device|--build-number)
      [ "$#" -ge 2 ] || { printf 'Missing value for %s\n' "$1" >&2; exit 2; }
      case "$1" in
        --team) team=$2 ;;
        --device) device=$2 ;;
        --build-number) build_number=$2 ;;
      esac
      shift 2 ;;
    --install) install=1; shift ;;
    --help|-h) usage; exit 0 ;;
    *) printf 'Unknown argument: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done
[ "$(uname -s)" = Darwin ] || { printf 'Run this wrapper on the authorized Mac.\n' >&2; exit 2; }
[[ "$team" =~ ^[A-Z0-9]{10}$ ]] || { printf 'Supply the existing ten-character Personal Team ID.\n' >&2; exit 2; }
[[ "$device" =~ ^([0-9A-Fa-f]{40}|[0-9A-Fa-f]{8}-[0-9A-Fa-f]{16})$ ]] || { printf 'Supply the paired iPhone hardware UDID, not its CoreDevice UUID.\n' >&2; exit 2; }
[[ "$build_number" =~ ^[1-9][0-9]{0,8}$ ]] || { printf 'Supply a positive integer build number of at most nine digits.\n' >&2; exit 2; }

repo=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
cd "$repo"
for tool in git node pod python3 xcodebuild xcrun codesign security ditto shasum; do
  command -v "$tool" >/dev/null || { printf 'Missing existing tool: %s\n' "$tool" >&2; exit 2; }
done
[ -f node_modules/expo/bin/cli ] || { printf 'Install the approved locked npm dependencies before building.\n' >&2; exit 2; }
[ -z "$(git status --porcelain --untracked-files=normal)" ] || { printf 'Commit or isolate tracked/untracked changes before a reproducible build.\n' >&2; exit 2; }
source_commit=$(git rev-parse HEAD)
artifact="$repo/.local/delivery/ios/$build_number-${source_commit:0:12}-$(date -u +%Y%m%dT%H%M%SZ)"
[ ! -e "$artifact" ] || { printf 'Artifact directory already exists; refusing to overwrite it.\n' >&2; exit 2; }
mkdir -p "$artifact"
helper="$repo/scripts/delivery/ios_metadata.py"

if [ "$install" -eq 1 ]; then
  xcrun devicectl device info apps --device "$device" --bundle-id dev.housesignal.app --quiet --json-output "$artifact/installed-before.json"
  python3 "$helper" installed "$artifact/installed-before.json" "$build_number"
fi

package_hash=$(shasum -a 256 package.json)
lock_hash=$(shasum -a 256 package-lock.json)
CI=1 node node_modules/expo/bin/cli prebuild --platform ios --no-install --no-clean --skip-dependency-update react,react-native
[ "$package_hash" = "$(shasum -a 256 package.json)" ] && [ "$lock_hash" = "$(shasum -a 256 package-lock.json)" ] || {
  printf 'Prebuild changed a package manifest or lockfile; inspect before continuing.\n' >&2; exit 1;
}
(cd ios && pod install)
# Expo emits a literal CFBundleVersion in this ignored generated file.
# Override it explicitly, then check the value in the actual signed output.
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $build_number" ios/HouseSignal/Info.plist
xcodebuild -workspace ios/HouseSignal.xcworkspace -scheme HouseSignal -configuration Release \
  -sdk iphoneos -destination "id=$device" -derivedDataPath "$artifact/DerivedData" \
  -allowProvisioningUpdates DEVELOPMENT_TEAM="$team" CODE_SIGN_STYLE=Automatic \
  CURRENT_PROJECT_VERSION="$build_number" PRODUCT_BUNDLE_IDENTIFIER=dev.housesignal.app \
  build 2>&1 | tee "$artifact/build.log"

app="$artifact/DerivedData/Build/Products/Release-iphoneos/HouseSignal.app"
[ -d "$app" ] || { printf 'Expected signed app bundle was not produced.\n' >&2; exit 1; }
ditto -c -k --sequesterRsrc --keepParent "$app" "$artifact/HouseSignal.app.zip"
python3 "$helper" verify "$app" "$team" "$device" "$build_number" "$source_commit" "$artifact/manifest.json"
if [ "$install" -eq 1 ]; then
  xcrun devicectl device install app --device "$device" "$app" --json-output "$artifact/install.json"
  xcrun devicectl device info apps --device "$device" --bundle-id dev.housesignal.app --quiet --json-output "$artifact/installed-after.json"
  python3 "$helper" installed "$artifact/installed-after.json" "$build_number" after
  python3 "$helper" mark-installed "$artifact/manifest.json"
fi
printf 'Verified signed app: %s\nBuild record: %s\n' "$app" "$artifact/manifest.json"
printf 'Native launch, sign-in and retained-data behavior still require their separate acceptance checks.\n'
