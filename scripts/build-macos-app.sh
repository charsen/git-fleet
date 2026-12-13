#!/bin/zsh
set -euo pipefail

PROJECT_ROOT=${0:A:h:h}
MAC_ARCH=${MOO_FLEET_MAC_ARCH:-arm64}
DEFAULT_NODE_VERSION=v24.18.0
case "$MAC_ARCH" in
  arm64)
    SWIFT_ARCH=arm64
    FILE_ARCH_PATTERN=arm64
    DEFAULT_NODE_SHA256=e1a97e14c99c803e96c7339403282ea05a499c32f8d83defe9ef5ec66f979ed1
    ;;
  x64)
    SWIFT_ARCH=x86_64
    FILE_ARCH_PATTERN=x86_64
    DEFAULT_NODE_SHA256=dfd0dbd3e721503434df7b7205e719f61b3a3a31b2bcf9729b8b91fea240f080
    ;;
  *)
    print -u2 "MOO_FLEET_MAC_ARCH must be arm64 or x64."
    exit 1
    ;;
esac
RELEASE_ROOT="$PROJECT_ROOT/release/macos-$MAC_ARCH"
APP_NAME="Moo Fleet.app"
APP_ROOT="$RELEASE_ROOT/$APP_NAME"
CONTENTS="$APP_ROOT/Contents"
RESOURCES="$CONTENTS/Resources"
APP_RESOURCES="$RESOURCES/app"
VERSION=$(node -p "require('./package.json').version")
BUILD_VERSION=$(node -p "const [major = 0, minor = 0, patch = 0] = require('./package.json').version.split('.').map((part) => Number.parseInt(part, 10) || 0); Math.max(1, major * 10000 + minor * 100 + patch)")
NODE_VERSION=${MOO_FLEET_NODE_VERSION:-$DEFAULT_NODE_VERSION}
NODE_DISTRIBUTION="node-$NODE_VERSION-darwin-$MAC_ARCH"
NODE_CACHE_ROOT="$PROJECT_ROOT/release/.cache"
NODE_ARCHIVE="$NODE_CACHE_ROOT/$NODE_DISTRIBUTION.tar.gz"
DMG_PATH="$PROJECT_ROOT/release/Moo-Fleet-$VERSION-macos-$MAC_ARCH.dmg"
DMG_BUILD_PATH="$PROJECT_ROOT/release/Moo-Fleet-$VERSION-macos-$MAC_ARCH.building.dmg"
APP_NOTARY_ZIP="$PROJECT_ROOT/release/Moo-Fleet-$VERSION-macos-$MAC_ARCH-notary.zip"
BUILD_LOCK_FILE="$PROJECT_ROOT/release/.Moo-Fleet.build.lock"
NODE_ENTITLEMENTS="$PROJECT_ROOT/native/macos/Node.entitlements"
APP_ICON_PNG="$PROJECT_ROOT/native/macos/MooFleetAppIcon.png"
APP_ICON_ALPHA_CHECK="$PROJECT_ROOT/native/macos/AppIconAlphaCheck.swift"
INTERNAL_INSTALL_HELPER_SOURCE="$PROJECT_ROOT/scripts/macos-internal-install-helper.command"
INTERNAL_INSTALL_HELPER_NAME="安装 Moo Fleet（内测）.command"
INTERNAL_INSTALL_HELPER_PATH="$RELEASE_ROOT/$INTERNAL_INSTALL_HELPER_NAME"
INTERNAL_INSTALL_README_SOURCE="$PROJECT_ROOT/scripts/macos-internal-install-readme.txt"
INTERNAL_INSTALL_README_NAME="内测安装说明.txt"
INTERNAL_INSTALL_README_PATH="$RELEASE_ROOT/$INTERNAL_INSTALL_README_NAME"
# 反馈 Token：只在构建这一刻从开发机取，不落仓库（见 docs/BUILD.md）。
# 取不到不阻断构建——产物只是暂时提交不了反馈；但必须让人看见，因为后台一旦把项目
# 切成「强制 token」，这个包每提交一次就是 401。
FEEDBACK_TOKEN_FILE=${MOO_FLEET_BUILD_TOKENS:-/Volumes/dev/build_tokens}
if [[ -z "${MOO_FLEET_FEEDBACK_TOKEN:-}" && -f "$FEEDBACK_TOKEN_FILE" ]]; then
  MOO_FLEET_FEEDBACK_TOKEN=$(awk '/^## moo-git-fleet/{found=1; next} found && NF {gsub(/^[[:space:]]+|[[:space:]]+$/, ""); print; exit}' "$FEEDBACK_TOKEN_FILE")
  if [[ -n "$MOO_FLEET_FEEDBACK_TOKEN" ]]; then
    export MOO_FLEET_FEEDBACK_TOKEN
  fi
fi
if [[ -z "${MOO_FLEET_FEEDBACK_TOKEN:-}" ]]; then
  print -u2 "警告：没有从 $FEEDBACK_TOKEN_FILE 取到反馈 Token，本产物不带 token。"
fi
SIGNING_IDENTITY=${MOO_FLEET_SIGNING_IDENTITY:-}
# 没显式指定时，钥匙串里有 Developer ID Application 就用它。三个项目统一这个行为，
# 免得「证书明明装了，打出来的还是 ad-hoc 包」——那种包换台机器必然被 Gatekeeper 拦。
if [[ -z "$SIGNING_IDENTITY" ]]; then
  SIGNING_IDENTITY=$(security find-identity -v -p codesigning 2>/dev/null \
    | sed -n 's/.*"\(Developer ID Application: [^"]*\)".*/\1/p' | head -1)
fi
NOTARIZE=${MOO_FLEET_NOTARIZE:-0}
NOTARY_PROFILE=${MOO_FLEET_NOTARY_PROFILE:-}
BUILD_COMPLETED=0
BUILD_LOCK_FD_OPEN=0

cleanup_build() {
  if [[ -L "$RELEASE_ROOT/Applications" ]]; then
    unlink "$RELEASE_ROOT/Applications"
  fi
  rm -f "$DMG_BUILD_PATH" "$NODE_ARCHIVE.download" "$APP_NOTARY_ZIP"
  # 失败时无论是否走公证都要清掉本版本 DMG：否则 ad-hoc/内测构建失败会留下
  # 一个看起来像正式产物的同版本 DMG，后续 install-e2e 或发版会误用它。
  if [[ "$BUILD_COMPLETED" != "1" ]]; then
    rm -f "$DMG_PATH"
  fi
  if [[ "$BUILD_LOCK_FD_OPEN" == "1" ]]; then
    exec 9<&-
    BUILD_LOCK_FD_OPEN=0
  fi
}
trap cleanup_build EXIT

mkdir -p "$PROJECT_ROOT/release"
exec 9>"$BUILD_LOCK_FILE"
BUILD_LOCK_FD_OPEN=1
chmod 600 "$BUILD_LOCK_FILE"
if ! /usr/bin/lockf -s -t 0 9; then
  print -u2 "Another Moo Fleet macOS build is already running; wait for it to finish and retry."
  exit 1
fi

# A failed invocation must never leave a same-version DMG that looks like its output.
# 但「删掉」不能连已发布的那份一起删：`release:checksum` 会把每件产物的 sha256 写进
# release/Moo-Fleet-<ver>-artifacts.json，所以「磁盘上这份的 sha 与清单一致」就等于
# 「这就是发出去过的那一个」。这种先改名留到 release/.published/（隐藏目录，
# release-signing.sh 按清单里的精确路径取产物，不会扫到它），再照常清理。
PUBLISHED_DIR="$PROJECT_ROOT/release/.published"
PRESERVED_DMG=''
preserve_published_dmg() {
  local artifacts="$PROJECT_ROOT/release/Moo-Fleet-$VERSION-artifacts.json"
  if [[ ! -f "$DMG_PATH" || ! -f "$artifacts" ]]; then
    return 0
  fi
  local name expected actual
  name=$(basename "$DMG_PATH")
  expected=$(MANIFEST="$artifacts" NAME="$name" node -e '
    const fs = require("node:fs");
    const items = JSON.parse(fs.readFileSync(process.env.MANIFEST, "utf8"));
    const hit = items.find((item) => item.name === process.env.NAME
      || String(item.path).endsWith("/" + process.env.NAME));
    process.stdout.write(hit && hit.sha256 ? hit.sha256 : "");
  ')
  if [[ -z "$expected" ]]; then
    return 0
  fi
  actual=$(shasum -a 256 "$DMG_PATH" | awk '{print $1}')
  if [[ "$actual" != "$expected" ]]; then
    return 0
  fi
  mkdir -p "$PUBLISHED_DIR"
  PRESERVED_DMG="$PUBLISHED_DIR/$name"
  mv -f "$DMG_PATH" "$PRESERVED_DMG"
  print "Preserved published DMG: $PRESERVED_DMG"
  print "  (sha256 ${expected:0:12}… matches release/Moo-Fleet-$VERSION-artifacts.json)"
}
preserve_published_dmg
rm -f "$DMG_PATH" "$APP_NOTARY_ZIP"

if [[ "$NOTARIZE" != "0" && "$NOTARIZE" != "1" ]]; then
  print -u2 "MOO_FLEET_NOTARIZE must be 0 or 1."
  exit 1
fi
HOST_ARCH=$(uname -m)
if [[ "$MAC_ARCH" == "arm64" && "$HOST_ARCH" != "arm64" ]]; then
  print -u2 "The arm64 package must be built on Apple Silicon."
  exit 1
fi
if [[ "$MAC_ARCH" == "x64" && "$HOST_ARCH" != "x86_64" && "$HOST_ARCH" != "arm64" ]]; then
  print -u2 "The x64 package requires an Intel Mac or Apple Silicon with Rosetta."
  exit 1
fi
if [[ "$MAC_ARCH" == "x64" && "$HOST_ARCH" == "arm64" ]] && ! /usr/bin/arch -x86_64 /usr/bin/true 2>/dev/null; then
  print -u2 "Rosetta is required to execute and verify the x64 Node runtime on Apple Silicon."
  exit 1
fi
if [[ "$NOTARIZE" == "1" && -z "$SIGNING_IDENTITY" ]]; then
  print -u2 "MOO_FLEET_SIGNING_IDENTITY is required when MOO_FLEET_NOTARIZE=1."
  exit 1
fi
if [[ "$NOTARIZE" == "1" && -z "$NOTARY_PROFILE" ]]; then
  print -u2 "MOO_FLEET_NOTARY_PROFILE is required when MOO_FLEET_NOTARIZE=1."
  exit 1
fi
if [[ ! -f "$NODE_ENTITLEMENTS" ]]; then
  print -u2 "Node entitlements file is missing: $NODE_ENTITLEMENTS"
  exit 1
fi
for icon_source in "$APP_ICON_PNG" "$APP_ICON_ALPHA_CHECK"; do
  if [[ ! -f "$icon_source" ]]; then
    print -u2 "App icon source is missing: $icon_source"
    exit 1
  fi
done
if [[ -n "$SIGNING_IDENTITY" ]]; then
  if ! security find-identity -v -p codesigning | grep -F -- "$SIGNING_IDENTITY" >/dev/null; then
    print -u2 "Code-signing identity was not found in the current keychain: $SIGNING_IDENTITY"
    exit 1
  fi
fi
if [[ -z "$SIGNING_IDENTITY" ]]; then
  for internal_file in "$INTERNAL_INSTALL_HELPER_SOURCE" "$INTERNAL_INSTALL_README_SOURCE"; do
    if [[ ! -f "$internal_file" ]]; then
      print -u2 "Internal distribution file is missing: $internal_file"
      exit 1
    fi
  done
fi
if [[ "$NOTARIZE" == "1" ]]; then
  xcrun --find notarytool >/dev/null
  xcrun --find stapler >/dev/null
  if [[ -z "$NOTARY_PROFILE" ]]; then
    print -u2 "MOO_FLEET_NOTARIZE=1 but MOO_FLEET_NOTARY_PROFILE is empty (notarytool keychain profile)"
    exit 1
  fi
fi

sign_app_bundle() {
  if [[ -z "$SIGNING_IDENTITY" ]]; then
    codesign \
      --force \
      --entitlements "$NODE_ENTITLEMENTS" \
      --sign - \
      "$RESOURCES/runtime/node"
    codesign --force --sign - "$APP_ROOT"
    print "Signing mode: ad-hoc (internal testing)"
  else
    codesign \
      --force \
      --options runtime \
      --timestamp \
      --entitlements "$NODE_ENTITLEMENTS" \
      --sign "$SIGNING_IDENTITY" \
      "$RESOURCES/runtime/node"
    codesign \
      --force \
      --options runtime \
      --timestamp \
      --sign "$SIGNING_IDENTITY" \
      "$APP_ROOT"
    print "Signing mode: Developer ID ($SIGNING_IDENTITY)"
  fi
  codesign --verify --strict --verbose=2 "$RESOURCES/runtime/node"
  codesign --verify --deep --strict --verbose=2 "$APP_ROOT"

  local runtime_version
  runtime_version=$("$RESOURCES/runtime/node" --version)
  if [[ "$runtime_version" != "$NODE_VERSION" ]]; then
    print -u2 "Signed Node runtime failed its execution check: expected $NODE_VERSION, got ${runtime_version:-no output}"
    exit 1
  fi
  print "Bundled Node runtime: $runtime_version (signed and executable)"
}

# notarytool only reports "status: Invalid" — which rule failed is written only to
# the submission log. Pull the submission id out of the output and fetch that log
# automatically, so a rejection is diagnosable without hand-copying the id.
notarize_or_explain() {
  local target="$1" out submission_id
  if out=$(xcrun notarytool submit "$target" --keychain-profile "$NOTARY_PROFILE" --wait 2>&1); then
    printf '%s\n' "$out"
    case "$out" in
      *"status: Accepted"*) return 0 ;;
    esac
  else
    printf '%s\n' "$out"
  fi
  submission_id=$(printf '%s\n' "$out" \
    | awk '/^[[:space:]]*id:/{sub(/^[[:space:]]*id:[[:space:]]*/,"");print;exit}')
  {
    printf '\n'
    printf 'error: notarization did not pass for %s\n' "$(basename "$target")"
    if [[ -n "$submission_id" ]]; then
      printf 'error: submission id %s\n' "$submission_id"
      printf -- '---- notarytool log (look for severity=error in issues[]) ----\n'
      xcrun notarytool log "$submission_id" --keychain-profile "$NOTARY_PROFILE" 2>&1 || true
      printf -- '------------------------------------------------------------\n'
      printf 're-fetch: xcrun notarytool log %s --keychain-profile %s\n' \
        "$submission_id" "$NOTARY_PROFILE"
    else
      printf 'error: could not parse a submission id from the output above\n'
    fi
  } >&2
  return 1
}

notarize_app_bundle() {
  ditto -c -k --keepParent "$APP_ROOT" "$APP_NOTARY_ZIP"
  notarize_or_explain "$APP_NOTARY_ZIP"
  xcrun stapler staple "$APP_ROOT"
  xcrun stapler validate "$APP_ROOT"
  codesign --verify --deep --strict --verbose=2 "$APP_ROOT"
}

sign_disk_image() {
  if [[ -n "$SIGNING_IDENTITY" ]]; then
    codesign --force --timestamp --sign "$SIGNING_IDENTITY" "$DMG_PATH"
    codesign --verify --strict --verbose=2 "$DMG_PATH"
  fi
}

notarize_disk_image() {
  notarize_or_explain "$DMG_PATH"
  xcrun stapler staple "$DMG_PATH"
  xcrun stapler validate "$DMG_PATH"
  codesign --verify --strict --verbose=2 "$DMG_PATH"
}

create_disk_image() {
  local attempt
  local source_kib
  local image_size_mib
  source_kib=$(du -sk -A "$RELEASE_ROOT" | awk '{print $1}')
  image_size_mib=$(( (source_kib + 64 * 1024 + 1023) / 1024 ))
  for attempt in 1 2 3; do
    rm -f "$DMG_BUILD_PATH"
    if hdiutil create -size "${image_size_mib}m" -volname "Moo Fleet" -srcfolder "$RELEASE_ROOT" -ov -format UDZO "$DMG_BUILD_PATH"; then
      return 0
    fi
    print -u2 "DMG creation attempt $attempt/3 failed."
    if [[ "$attempt" -lt 3 ]]; then
      sleep 1
    fi
  done
  return 1
}

cd "$PROJECT_ROOT"
npm run build
rm -rf "$PROJECT_ROOT/dist-mac"
npm run build:server:mac

# 上一次的产物不就地删除，先挪到 release/.stale-*：受限执行环境对「一次性删除几十个
# 条目」有额外规则，就地 rm -rf 会被拦在构建中途（图标工作目录尤其容易触发）。
# 挪走后本次照常重建，清理交给收尾或下次发版一并处理。
if [[ -d "$RELEASE_ROOT" ]]; then
  STALE_ROOT="$PROJECT_ROOT/release/.stale-$MAC_ARCH-$(date +%Y%m%d-%H%M%S)"
  mv "$RELEASE_ROOT" "$STALE_ROOT"
  print "Previous $MAC_ARCH build moved to ${STALE_ROOT:t}"
fi
mkdir -p "$CONTENTS/MacOS" "$RESOURCES/runtime" "$APP_RESOURCES"

ICON_WORK="$RELEASE_ROOT/icon-work"
ICONSET="$ICON_WORK/MooFleet.iconset"
ICON_ALPHA_CHECK="$ICON_WORK/AppIconAlphaCheck"
mkdir -p "$ICON_WORK" "$ICONSET"
ICON_SOURCE="$ICON_WORK/MooFleetAppIcon.png"
# 图标源是已裁好圆角的 1024 PNG（品牌稿只有位图，圆角由
# scripts/generate-brand-assets.sh 预先裁出来），这里只做拷贝和尺寸校验。
cp "$APP_ICON_PNG" "$ICON_SOURCE"
ICON_PIXEL_WIDTH=$(sips -g pixelWidth "$ICON_SOURCE" | awk '/pixelWidth/ { print $2 }')
if [[ "$ICON_PIXEL_WIDTH" != "1024" ]]; then
  print -u2 "App icon source must be 1024x1024: $APP_ICON_PNG (got ${ICON_PIXEL_WIDTH}px)"
  exit 1
fi
swiftc -warnings-as-errors "$APP_ICON_ALPHA_CHECK" -o "$ICON_ALPHA_CHECK"
"$ICON_ALPHA_CHECK" "$ICON_SOURCE"
for spec in \
  '16 icon_16x16.png' \
  '32 icon_16x16@2x.png' \
  '32 icon_32x32.png' \
  '64 icon_32x32@2x.png' \
  '128 icon_128x128.png' \
  '256 icon_128x128@2x.png' \
  '256 icon_256x256.png' \
  '512 icon_256x256@2x.png' \
  '512 icon_512x512.png' \
  '1024 icon_512x512@2x.png'; do
  size=${spec%% *}
  filename=${spec#* }
  sips -z "$size" "$size" "$ICON_SOURCE" --out "$ICONSET/$filename" >/dev/null
done
"$ICON_ALPHA_CHECK" \
  "$ICONSET/icon_16x16.png" \
  "$ICONSET/icon_128x128.png" \
  "$ICONSET/icon_512x512@2x.png"
iconutil -c icns "$ICONSET" -o "$RESOURCES/MooFleet.icns"
# 同样不就地删：这个目录一次有五十多个条目，会撞上删除限制并中断构建。
mv "$ICON_WORK" "$PROJECT_ROOT/release/.stale-icon-work-$(date +%Y%m%d-%H%M%S)"

swiftc -O \
  -target "$SWIFT_ARCH-apple-macos13.5" \
  -framework AppKit \
  -framework WebKit \
  "$PROJECT_ROOT/native/macos/RotatingLogWriter.swift" \
  "$PROJECT_ROOT/native/macos/MooFleetApp.swift" \
  -o "$CONTENTS/MacOS/MooFleet"
file "$CONTENTS/MacOS/MooFleet" | grep -q "$FILE_ARCH_PATTERN"

cp "$PROJECT_ROOT/native/macos/Info.plist" "$CONTENTS/Info.plist"
plutil -replace CFBundleShortVersionString -string "$VERSION" "$CONTENTS/Info.plist"
plutil -replace CFBundleVersion -string "$BUILD_VERSION" "$CONTENTS/Info.plist"
mkdir -p "$APP_RESOURCES/dist"
cp -R "$PROJECT_ROOT/dist/client" "$APP_RESOURCES/dist/client"
cp -R "$PROJECT_ROOT/dist-mac/server" "$APP_RESOURCES/dist/server"

mkdir -p "$NODE_CACHE_ROOT"
if [[ ! -f "$NODE_ARCHIVE" ]]; then
  curl -fL "https://nodejs.org/dist/$NODE_VERSION/$NODE_DISTRIBUTION.tar.gz" -o "$NODE_ARCHIVE.download"
  mv -f "$NODE_ARCHIVE.download" "$NODE_ARCHIVE"
fi
EXPECTED_NODE_SHA=${MOO_FLEET_NODE_SHA256:-}
if [[ -z "$EXPECTED_NODE_SHA" && "$NODE_VERSION" == "$DEFAULT_NODE_VERSION" ]]; then
  EXPECTED_NODE_SHA=$DEFAULT_NODE_SHA256
elif [[ -z "$EXPECTED_NODE_SHA" ]]; then
  EXPECTED_NODE_SHA=$(curl -fsSL "https://nodejs.org/dist/$NODE_VERSION/SHASUMS256.txt" | awk -v archive="$NODE_DISTRIBUTION.tar.gz" '$2 == archive { print $1 }')
fi
ACTUAL_NODE_SHA=$(shasum -a 256 "$NODE_ARCHIVE" | awk '{ print $1 }')
if [[ -z "$EXPECTED_NODE_SHA" || "$EXPECTED_NODE_SHA" != "$ACTUAL_NODE_SHA" ]]; then
  print -u2 "Node runtime checksum verification failed: $NODE_ARCHIVE"
  rm -f "$NODE_ARCHIVE"
  exit 1
fi
tar -xzf "$NODE_ARCHIVE" -C "$RESOURCES/runtime" --strip-components=2 "$NODE_DISTRIBUTION/bin/node"
mkdir -p "$RESOURCES/licenses"
tar -xzf "$NODE_ARCHIVE" -C "$RESOURCES/licenses" --strip-components=1 "$NODE_DISTRIBUTION/LICENSE"
mv "$RESOURCES/licenses/LICENSE" "$RESOURCES/licenses/Node-LICENSE"
codesign --remove-signature "$RESOURCES/runtime/node" 2>/dev/null || true
UNEXPECTED_NODE_LIBRARIES=$(otool -L "$RESOURCES/runtime/node" | tail -n +2 | awk '{ print $1 }' | grep -Ev '^(/System/Library/|/usr/lib/)' || true)
if [[ -n "$UNEXPECTED_NODE_LIBRARIES" ]]; then
  print -u2 "Node runtime contains non-system dynamic library dependencies:"
  print -u2 "$UNEXPECTED_NODE_LIBRARIES"
  exit 1
fi
file "$RESOURCES/runtime/node" | grep -q "$FILE_ARCH_PATTERN"
chmod 755 "$RESOURCES/runtime/node" "$CONTENTS/MacOS/MooFleet"

sign_app_bundle
if [[ "$NOTARIZE" == "1" ]]; then
  notarize_app_bundle
fi

rm -f "$DMG_BUILD_PATH"
# 只有「已公证、可直接拖拽安装」的分发包才省略 helper；Developer ID 已签名但未公证
# 的包仍带 helper，否则用户双击会被 Gatekeeper 拦，又没有清隔离属性的自助入口。
if [[ "$NOTARIZE" != "1" ]]; then
  cp "$INTERNAL_INSTALL_HELPER_SOURCE" "$INTERNAL_INSTALL_HELPER_PATH"
  # 说明文件首行带版本号。这里按 package.json 覆写，避免升版本时漏改
  # （安装 E2E 会逐字校验这一行，写错了整轮打包等于白做）。
  {
    print "Moo Fleet $VERSION 内测安装说明"
    tail -n +2 "$INTERNAL_INSTALL_README_SOURCE"
  } > "$INTERNAL_INSTALL_README_PATH"
  chmod 755 "$INTERNAL_INSTALL_HELPER_PATH"
  chmod 644 "$INTERNAL_INSTALL_README_PATH"
  print "Internal install files: included ($INTERNAL_INSTALL_HELPER_NAME, $INTERNAL_INSTALL_README_NAME)"
else
  print "Internal install files: omitted from notarized distribution"
fi
ln -s /Applications "$RELEASE_ROOT/Applications"
create_disk_image
unlink "$RELEASE_ROOT/Applications"
mv -f "$DMG_BUILD_PATH" "$DMG_PATH"
sign_disk_image
if [[ "$NOTARIZE" == "1" ]]; then
  notarize_disk_image
fi
hdiutil verify "$DMG_PATH" >/dev/null

APP_SIZE=$(du -sh "$APP_ROOT" | awk '{print $1}')
DMG_SIZE=$(du -sh "$DMG_PATH" | awk '{print $1}')
BUILD_COMPLETED=1
print "Architecture: $MAC_ARCH ($SWIFT_ARCH)"
print "Built: $APP_ROOT ($APP_SIZE)"
print "Built: $DMG_PATH ($DMG_SIZE)"
if [[ "$NOTARIZE" == "1" ]]; then
  print "Notarization: accepted and stapled"
elif [[ -n "$SIGNING_IDENTITY" ]]; then
  print "Notarization: skipped (Developer ID signed, not ready for public distribution)"
else
  print "Notarization: skipped (internal ad-hoc build)"
fi
if [[ -n "$PRESERVED_DMG" ]]; then
  print "Published DMG preserved: $PRESERVED_DMG"
  print "  要换回已发布那份：mv -f \"$PRESERVED_DMG\" \"$DMG_PATH\""
fi
