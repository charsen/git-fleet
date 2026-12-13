#!/bin/zsh
set -euo pipefail

PROJECT_ROOT=${0:A:h:h}
MAC_ARCH=${MOO_FLEET_MAC_ARCH:-arm64}
case "$MAC_ARCH" in
  arm64)
    SWIFT_ARCH=arm64
    FILE_ARCH_PATTERN=arm64
    ;;
  x64)
    SWIFT_ARCH=x86_64
    FILE_ARCH_PATTERN=x86_64
    ;;
  *)
    print -u2 "MOO_FLEET_MAC_ARCH must be arm64 or x64."
    exit 1
    ;;
esac
TEST_ROOT=$(mktemp -d /tmp/moo-fleet-native-tests.XXXXXX)
PACKAGE_VERSION=$(node -p "require('./package.json').version")
PACKAGE_BUILD=$(node -p "const [major = 0, minor = 0, patch = 0] = require('./package.json').version.split('.').map((part) => Number.parseInt(part, 10) || 0); Math.max(1, major * 10000 + minor * 100 + patch)")
INSTALL_HELPER="$PROJECT_ROOT/scripts/macos-internal-install-helper.command"
APP_ICON_PNG="$PROJECT_ROOT/native/macos/MooFleetAppIcon.png"
APP_ICON_ALPHA_CHECK="$PROJECT_ROOT/native/macos/AppIconAlphaCheck.swift"
ORPHAN_BACKEND_PID=""
RUNNING_SOURCE_PID=""
TRANSLOCATED_PID=""

# 取某个 pid 的命令行。优先用 /bin/ps；但受限环境（沙箱 / 部分 CI 镜像）会
# 直接拒绝执行 /bin/ps（operation not permitted），此时退回 lsof 读可执行文件
# 路径。调用方只判断「命令行里含某个可执行路径」，这个信息两种来源都够用。
process_command_line() {
  local pid="$1"
  local out
  out=$(/bin/ps -p "$pid" -o command= 2>/dev/null || true)
  if [[ -z "$out" ]]; then
    # -d txt 会同时列出 dyld，取第一个非 dyld 的路径即可执行文件本身。
    out=$(lsof -a -p "$pid" -d txt -Fn 2>/dev/null \
      | sed -n 's/^n//p' \
      | grep -v '^/usr/lib/dyld$' \
      | head -1 || true)
  fi
  print -r -- "$out"
}

cleanup_test_root() {
  if [[ -n "$ORPHAN_BACKEND_PID" ]]; then
    kill "$ORPHAN_BACKEND_PID" 2>/dev/null || true
    wait "$ORPHAN_BACKEND_PID" 2>/dev/null || true
  fi
  if [[ -n "$RUNNING_SOURCE_PID" ]]; then
    kill "$RUNNING_SOURCE_PID" 2>/dev/null || true
    wait "$RUNNING_SOURCE_PID" 2>/dev/null || true
  fi
  if [[ -n "$TRANSLOCATED_PID" ]]; then
    kill "$TRANSLOCATED_PID" 2>/dev/null || true
    wait "$TRANSLOCATED_PID" 2>/dev/null || true
  fi
  rm -rf "$TEST_ROOT"
}
trap cleanup_test_root EXIT

swiftc -warnings-as-errors \
  "$PROJECT_ROOT/native/macos/RotatingLogWriter.swift" \
  "$PROJECT_ROOT/native/macos/RotatingLogWriterTest.swift" \
  -o "$TEST_ROOT/RotatingLogWriterTest"

"$TEST_ROOT/RotatingLogWriterTest"

ICON_TEST_ROOT="$TEST_ROOT/app-icon"
mkdir -p "$ICON_TEST_ROOT"
swiftc -warnings-as-errors "$APP_ICON_ALPHA_CHECK" -o "$ICON_TEST_ROOT/AppIconAlphaCheck"
# 图标源本身就是构建用的 1024 PNG，这里直接校验提交进仓库的那一张：
# 四角必须透明、中心必须不透明，否则 Dock 里会是一个硬边方块。
"$ICON_TEST_ROOT/AppIconAlphaCheck" "$APP_ICON_PNG"

zsh -n "$INSTALL_HELPER"

TEST_VOLUME="$TEST_ROOT/volume"
TEST_APPLICATIONS="$TEST_ROOT/Applications"
TEST_SOURCE_APP="$TEST_VOLUME/Moo Fleet.app"
TEST_HELPER="$TEST_VOLUME/install.command"
mkdir -p "$TEST_SOURCE_APP/Contents/MacOS" "$TEST_SOURCE_APP/Contents/Resources" "$TEST_APPLICATIONS"
cp "$INSTALL_HELPER" "$TEST_HELPER"
cp "$PROJECT_ROOT/native/macos/Info.plist" "$TEST_SOURCE_APP/Contents/Info.plist"
# 源 plist 必须和 package.json 同步；构建脚本会覆写，但直接 swiftc/测试夹具用的就是它。
[[ "$(/usr/bin/plutil -extract CFBundleShortVersionString raw -o - "$TEST_SOURCE_APP/Contents/Info.plist")" == "$PACKAGE_VERSION" ]] || {
  print -u2 "Info.plist version does not match package.json ($PACKAGE_VERSION)."
  exit 1
}
[[ "$(/usr/bin/plutil -extract CFBundleVersion raw -o - "$TEST_SOURCE_APP/Contents/Info.plist")" == "$PACKAGE_BUILD" ]] || {
  print -u2 "Info.plist build version does not match package.json ($PACKAGE_BUILD)."
  exit 1
}
cp /usr/bin/true "$TEST_SOURCE_APP/Contents/MacOS/MooFleet"
cp "$PROJECT_ROOT/public/logo-dark.png" "$TEST_SOURCE_APP/Contents/Resources/readonly-logo.png"
chmod 755 "$TEST_SOURCE_APP/Contents/MacOS/MooFleet"
/usr/bin/codesign --force --deep --sign - "$TEST_SOURCE_APP"
/usr/bin/xattr -w com.apple.quarantine '0081;moo-fleet-test' "$TEST_SOURCE_APP"
/usr/bin/xattr -w com.apple.quarantine '0081;moo-fleet-test' "$TEST_SOURCE_APP/Contents/Resources/readonly-logo.png"
chmod 444 "$TEST_SOURCE_APP/Contents/Resources/readonly-logo.png"

QUARANTINE_APPLICATIONS="$TEST_ROOT/quarantine-Applications"
mkdir -p "$QUARANTINE_APPLICATIONS"
if MOO_FLEET_INSTALL_HELPER_TEST_MODE=1 \
  MOO_FLEET_INSTALL_HELPER_APPLICATIONS_DIR="$QUARANTINE_APPLICATIONS" \
  MOO_FLEET_INSTALL_HELPER_SKIP_OPEN=1 \
  MOO_FLEET_INSTALL_HELPER_TEST_SKIP_QUARANTINE_CLEAR=1 \
  zsh "$TEST_HELPER"; then
  print -u2 "Internal install helper accepted an app with quarantine still present"
  exit 1
fi
[[ ! -e "$QUARANTINE_APPLICATIONS/Moo Fleet.app" ]]

FIRST_INSTALL_OUTPUT=$(MOO_FLEET_INSTALL_HELPER_TEST_MODE=1 \
  MOO_FLEET_INSTALL_HELPER_APPLICATIONS_DIR="$TEST_APPLICATIONS" \
  MOO_FLEET_INSTALL_HELPER_SKIP_OPEN=1 \
  zsh "$TEST_HELPER")
print "$FIRST_INSTALL_OUTPUT"
[[ "$FIRST_INSTALL_OUTPUT" == *"准备安装：Moo Fleet $PACKAGE_VERSION（build $PACKAGE_BUILD）"* ]]
[[ "$FIRST_INSTALL_OUTPUT" == *"当前安装：未找到，将执行首次安装。"* ]]
[[ "$FIRST_INSTALL_OUTPUT" == *"安装完成：Moo Fleet $PACKAGE_VERSION（build $PACKAGE_BUILD）"* ]]

TEST_INSTALLED_APP="$TEST_APPLICATIONS/Moo Fleet.app"
[[ "$(/usr/bin/plutil -extract CFBundleIdentifier raw -o - "$TEST_INSTALLED_APP/Contents/Info.plist")" == "com.mooeen.fleet" ]]
/usr/bin/codesign --verify --deep --strict "$TEST_INSTALLED_APP"
if /usr/bin/xattr -p com.apple.quarantine "$TEST_INSTALLED_APP" >/dev/null 2>&1; then
  print -u2 "Internal install helper did not remove the app quarantine attribute"
  exit 1
fi
if /usr/bin/xattr -p com.apple.quarantine "$TEST_INSTALLED_APP/Contents/Resources/readonly-logo.png" >/dev/null 2>&1; then
  print -u2 "Internal install helper retained quarantine on a read-only bundle asset"
  exit 1
fi
# 清除只读成员的隔离属性要临时置为可写，清完必须恢复原模式，否则装出来的 App 权限被改过。
[[ "$(/usr/bin/stat -f '%Lp' "$TEST_INSTALLED_APP/Contents/Resources/readonly-logo.png")" == "444" ]]
# 清除只作用于暂存副本：源 bundle 上的隔离属性必须原样保留。
if ! /usr/bin/xattr -p com.apple.quarantine "$TEST_SOURCE_APP" >/dev/null 2>&1; then
  print -u2 "Internal install helper cleared the quarantine attribute on the source bundle"
  exit 1
fi

REINSTALL_OUTPUT=$(MOO_FLEET_INSTALL_HELPER_TEST_MODE=1 \
  MOO_FLEET_INSTALL_HELPER_APPLICATIONS_DIR="$TEST_APPLICATIONS" \
  MOO_FLEET_INSTALL_HELPER_SKIP_OPEN=1 \
  zsh "$TEST_HELPER")
print "$REINSTALL_OUTPUT"
[[ "$REINSTALL_OUTPUT" == *"准备安装：Moo Fleet $PACKAGE_VERSION（build $PACKAGE_BUILD）"* ]]
[[ "$REINSTALL_OUTPUT" == *"当前安装：Moo Fleet $PACKAGE_VERSION（build $PACKAGE_BUILD）"* ]]

BACKUP_COUNT=$(find "$TEST_APPLICATIONS" -maxdepth 1 -type d -name 'Moo Fleet.app.backup-*' | wc -l | tr -d ' ')
[[ "$BACKUP_COUNT" == "1" ]]

INSTALL_LOCK="$TEST_APPLICATIONS/.Moo Fleet.install.lock"
/usr/bin/touch "$INSTALL_LOCK"
exec 8<"$INSTALL_LOCK"
/usr/bin/lockf -s -t 0 8
if MOO_FLEET_INSTALL_HELPER_TEST_MODE=1 \
  MOO_FLEET_INSTALL_HELPER_APPLICATIONS_DIR="$TEST_APPLICATIONS" \
  MOO_FLEET_INSTALL_HELPER_SKIP_OPEN=1 \
  zsh "$TEST_HELPER"; then
  print -u2 "Internal install helper ignored an active installation lock"
  exit 1
fi
[[ "$(find "$TEST_APPLICATIONS" -maxdepth 1 -type d -name 'Moo Fleet.app.backup-*' | wc -l | tr -d ' ')" == "1" ]]
exec 8<&-

MOO_FLEET_INSTALL_HELPER_TEST_MODE=1 \
MOO_FLEET_INSTALL_HELPER_APPLICATIONS_DIR="$TEST_APPLICATIONS" \
MOO_FLEET_INSTALL_HELPER_SKIP_OPEN=1 \
zsh "$TEST_HELPER"
[[ -f "$INSTALL_LOCK" ]]
[[ "$(find "$TEST_APPLICATIONS" -maxdepth 1 -type d -name 'Moo Fleet.app.backup-*' | wc -l | tr -d ' ')" == "2" ]]

# 每次安装都留一份备份，不清理会在 /Applications 里堆到几个 GB：验证只保留最近几份。
for stamp in 20200101-000001 20200102-000002 20200103-000003 20200104-000004; do
  cp -R "$TEST_INSTALLED_APP" "$TEST_APPLICATIONS/Moo Fleet.app.backup-$stamp"
done
RETENTION_OUTPUT=$(MOO_FLEET_INSTALL_HELPER_TEST_MODE=1 \
  MOO_FLEET_INSTALL_HELPER_APPLICATIONS_DIR="$TEST_APPLICATIONS" \
  MOO_FLEET_INSTALL_HELPER_SKIP_OPEN=1 \
  MOO_FLEET_INSTALL_BACKUP_RETENTION=2 \
  zsh "$TEST_HELPER")
print "$RETENTION_OUTPUT"
[[ "$RETENTION_OUTPUT" == *"保留最近 2 份"* ]]
RETAINED=$(find "$TEST_APPLICATIONS" -maxdepth 1 -type d -name 'Moo Fleet.app.backup-*' | wc -l | tr -d ' ')
[[ "$RETAINED" == "2" ]]
# 保留的是名字里时间戳最新的两份（本轮新建的和上一轮的），四份 2020 的假备份全部清掉。
for stamp in 20200101-000001 20200102-000002 20200103-000003 20200104-000004; do
  [[ ! -d "$TEST_APPLICATIONS/Moo Fleet.app.backup-$stamp" ]]
done
find "$TEST_APPLICATIONS" -maxdepth 1 -type d -name 'Moo Fleet.app.backup-2026*' | grep -q . 
# 正在使用的 App 不能被当成备份删掉。
[[ -d "$TEST_INSTALLED_APP" ]]
/usr/bin/codesign --verify --deep --strict "$TEST_INSTALLED_APP"

# 取一个很大的保留份数，验证「备份远少于上限时一份都不删」；0 的语义是全部清理。
BEFORE_ZERO=$(find "$TEST_APPLICATIONS" -maxdepth 1 -type d -name 'Moo Fleet.app.backup-*' | wc -l | tr -d ' ')
MOO_FLEET_INSTALL_HELPER_TEST_MODE=1 \
  MOO_FLEET_INSTALL_HELPER_APPLICATIONS_DIR="$TEST_APPLICATIONS" \
  MOO_FLEET_INSTALL_HELPER_SKIP_OPEN=1 \
  MOO_FLEET_INSTALL_BACKUP_RETENTION=99 \
  zsh "$TEST_HELPER" >/dev/null
AFTER_ZERO=$(find "$TEST_APPLICATIONS" -maxdepth 1 -type d -name 'Moo Fleet.app.backup-*' | wc -l | tr -d ' ')
(( AFTER_ZERO == BEFORE_ZERO + 1 ))

ORPHAN_NODE="$TEST_INSTALLED_APP/Contents/Resources/runtime/node"
ORPHAN_SERVER="$TEST_INSTALLED_APP/Contents/Resources/app/dist/server/index.cjs"
mkdir -p "${ORPHAN_NODE:h}"
cp /usr/bin/yes "$ORPHAN_NODE"
/usr/bin/codesign --force --sign - "$ORPHAN_NODE"
/usr/bin/codesign --force --sign - "$TEST_INSTALLED_APP"
"$ORPHAN_NODE" "$ORPHAN_SERVER" >/dev/null &
ORPHAN_BACKEND_PID=$!
if MOO_FLEET_INSTALL_HELPER_TEST_MODE=1 \
  MOO_FLEET_INSTALL_HELPER_APPLICATIONS_DIR="$TEST_APPLICATIONS" \
  MOO_FLEET_INSTALL_HELPER_SKIP_OPEN=1 \
  zsh "$TEST_HELPER"; then
  print -u2 "Internal install helper replaced an app while its bundled backend was running"
  exit 1
fi
kill "$ORPHAN_BACKEND_PID"
wait "$ORPHAN_BACKEND_PID" 2>/dev/null || true
ORPHAN_BACKEND_PID=""

BAD_VOLUME="$TEST_ROOT/bad-volume"
BAD_APPLICATIONS="$TEST_ROOT/bad-Applications"
mkdir -p "$BAD_VOLUME" "$BAD_APPLICATIONS"
cp -R "$TEST_SOURCE_APP" "$BAD_VOLUME/Moo Fleet.app"
/usr/bin/plutil -replace CFBundleIdentifier -string com.example.not-moo-fleet "$BAD_VOLUME/Moo Fleet.app/Contents/Info.plist"
/usr/bin/codesign --force --deep --sign - "$BAD_VOLUME/Moo Fleet.app"
cp "$INSTALL_HELPER" "$BAD_VOLUME/install.command"
if MOO_FLEET_INSTALL_HELPER_TEST_MODE=1 \
  MOO_FLEET_INSTALL_HELPER_APPLICATIONS_DIR="$BAD_APPLICATIONS" \
  MOO_FLEET_INSTALL_HELPER_SKIP_OPEN=1 \
  zsh "$BAD_VOLUME/install.command"; then
  print -u2 "Internal install helper accepted an unexpected Bundle ID"
  exit 1
fi
[[ ! -e "$BAD_APPLICATIONS/Moo Fleet.app" ]]

OPEN_FAILURE_APPLICATIONS="$TEST_ROOT/open-failure-Applications"
mkdir -p "$OPEN_FAILURE_APPLICATIONS"
MOO_FLEET_INSTALL_HELPER_TEST_MODE=1 \
  MOO_FLEET_INSTALL_HELPER_APPLICATIONS_DIR="$OPEN_FAILURE_APPLICATIONS" \
  MOO_FLEET_INSTALL_HELPER_SKIP_OPEN=0 \
  MOO_FLEET_INSTALL_HELPER_OPEN_COMMAND=/usr/bin/false \
  zsh "$TEST_HELPER"
[[ -d "$OPEN_FAILURE_APPLICATIONS/Moo Fleet.app" ]]

OPEN_HEALTH_FAILURE_APPLICATIONS="$TEST_ROOT/open-health-failure-Applications"
mkdir -p "$OPEN_HEALTH_FAILURE_APPLICATIONS"
OPEN_HEALTH_FAILURE_OUTPUT=$(MOO_FLEET_INSTALL_HELPER_TEST_MODE=1 \
  MOO_FLEET_INSTALL_HELPER_APPLICATIONS_DIR="$OPEN_HEALTH_FAILURE_APPLICATIONS" \
  MOO_FLEET_INSTALL_HELPER_SKIP_OPEN=0 \
  MOO_FLEET_INSTALL_HELPER_OPEN_COMMAND=/usr/bin/true \
  MOO_FLEET_INSTALL_HELPER_TEST_SKIP_LAUNCH_HEALTH_CHECK=0 \
  MOO_FLEET_INSTALL_HELPER_TEST_LAUNCH_HEALTH_ATTEMPTS=2 \
  zsh "$TEST_HELPER" 2>&1)
print "$OPEN_HEALTH_FAILURE_OUTPUT"
[[ -d "$OPEN_HEALTH_FAILURE_APPLICATIONS/Moo Fleet.app" ]]
[[ "$OPEN_HEALTH_FAILURE_OUTPUT" == *"Moo Fleet 启动请求已发送。"* ]]
[[ "$OPEN_HEALTH_FAILURE_OUTPUT" == *"未能确认本地服务正常"* ]]
[[ "$OPEN_HEALTH_FAILURE_OUTPUT" == *"~/Library/Application Support/Moo Fleet/moo-fleet.log"* ]]

COLLISION_APPLICATIONS="$TEST_ROOT/collision-Applications"
mkdir -p "$COLLISION_APPLICATIONS"
cp -R "$TEST_SOURCE_APP" "$COLLISION_APPLICATIONS/Moo Fleet.app"
/usr/bin/plutil -replace CFBundleIdentifier -string com.example.existing-app "$COLLISION_APPLICATIONS/Moo Fleet.app/Contents/Info.plist"
/usr/bin/codesign --force --deep --sign - "$COLLISION_APPLICATIONS/Moo Fleet.app"
if MOO_FLEET_INSTALL_HELPER_TEST_MODE=1 \
  MOO_FLEET_INSTALL_HELPER_APPLICATIONS_DIR="$COLLISION_APPLICATIONS" \
  MOO_FLEET_INSTALL_HELPER_SKIP_OPEN=1 \
  zsh "$TEST_HELPER"; then
  print -u2 "Internal install helper overwrote an unrelated existing app"
  exit 1
fi
[[ "$(/usr/bin/plutil -extract CFBundleIdentifier raw -o - "$COLLISION_APPLICATIONS/Moo Fleet.app/Contents/Info.plist")" == "com.example.existing-app" ]]
[[ "$(find "$COLLISION_APPLICATIONS" -maxdepth 1 -type d -name 'Moo Fleet.app.backup-*' | wc -l | tr -d ' ')" == "0" ]]

RUNNING_SOURCE_VOLUME="$TEST_ROOT/running-source-volume"
RUNNING_SOURCE_APPLICATIONS="$TEST_ROOT/running-source-Applications"
RUNNING_SOURCE_APP="$RUNNING_SOURCE_VOLUME/Moo Fleet.app"
mkdir -p "$RUNNING_SOURCE_VOLUME" "$RUNNING_SOURCE_APPLICATIONS"
cp -R "$TEST_SOURCE_APP" "$RUNNING_SOURCE_APP"
cp /usr/bin/yes "$RUNNING_SOURCE_APP/Contents/MacOS/MooFleet"
/usr/bin/codesign --force --deep --sign - "$RUNNING_SOURCE_APP"
cp "$INSTALL_HELPER" "$RUNNING_SOURCE_VOLUME/install.command"
RUNNING_SOURCE_EXECUTABLE="${RUNNING_SOURCE_APP:A}/Contents/MacOS/MooFleet"
"$RUNNING_SOURCE_EXECUTABLE" moo-fleet-running-source >/dev/null &
RUNNING_SOURCE_PID=$!
for attempt in {1..50}; do
  RUNNING_SOURCE_COMMAND=$(process_command_line "$RUNNING_SOURCE_PID")
  [[ "$RUNNING_SOURCE_COMMAND" == *"$RUNNING_SOURCE_EXECUTABLE"* ]] && break
  sleep 0.01
done
[[ "$RUNNING_SOURCE_COMMAND" == *"$RUNNING_SOURCE_EXECUTABLE"* ]]
if MOO_FLEET_INSTALL_HELPER_TEST_MODE=1 \
  MOO_FLEET_INSTALL_HELPER_APPLICATIONS_DIR="$RUNNING_SOURCE_APPLICATIONS" \
  MOO_FLEET_INSTALL_HELPER_SKIP_OPEN=1 \
  zsh "$RUNNING_SOURCE_VOLUME/install.command"; then
  print -u2 "Internal install helper installed an app while the source bundle was running"
  exit 1
fi
kill "$RUNNING_SOURCE_PID"
wait "$RUNNING_SOURCE_PID" 2>/dev/null || true
RUNNING_SOURCE_PID=""
[[ ! -e "$RUNNING_SOURCE_APPLICATIONS/Moo Fleet.app" ]]

TRANSLOCATED_ROOT="$TEST_ROOT/AppTranslocation/random/d/Moo Fleet.app"
TRANSLOCATED_APPLICATIONS="$TEST_ROOT/translocated-Applications"
mkdir -p "${TRANSLOCATED_ROOT:h}" "$TRANSLOCATED_APPLICATIONS"
cp -R "$TEST_SOURCE_APP" "$TRANSLOCATED_ROOT"
cp /usr/bin/yes "$TRANSLOCATED_ROOT/Contents/MacOS/MooFleet"
/usr/bin/codesign --force --deep --sign - "$TRANSLOCATED_ROOT"
"$TRANSLOCATED_ROOT/Contents/MacOS/MooFleet" moo-fleet-translocated >/dev/null &
TRANSLOCATED_PID=$!
for attempt in {1..50}; do
  TRANSLOCATED_COMMAND=$(process_command_line "$TRANSLOCATED_PID")
  [[ "$TRANSLOCATED_COMMAND" == *"$TRANSLOCATED_ROOT/Contents/MacOS/MooFleet"* ]] && break
  sleep 0.01
done
[[ "$TRANSLOCATED_COMMAND" == *"$TRANSLOCATED_ROOT/Contents/MacOS/MooFleet"* ]]
# 0.1.25 起的行为是「识别并结束 AppTranslocation 实例后继续安装」，而不是直接拒绝：
# 拒绝会让用户陷入「装不了也退不掉」的死锁，真机上已复验过新行为。这里断言安装成功且实例被结束。
TRANSLOCATED_OUTPUT=$(MOO_FLEET_INSTALL_HELPER_TEST_MODE=1 \
  MOO_FLEET_INSTALL_HELPER_APPLICATIONS_DIR="$TRANSLOCATED_APPLICATIONS" \
  MOO_FLEET_INSTALL_HELPER_SKIP_OPEN=1 \
  zsh "$TEST_HELPER" 2>&1) || {
  print -u2 "Internal install helper failed to handle a translocated copy"
  print -u2 "$TRANSLOCATED_OUTPUT"
  exit 1
}
print "$TRANSLOCATED_OUTPUT"
[[ "$TRANSLOCATED_OUTPUT" == *"检测到被 Gatekeeper 隔离（AppTranslocation）的 Moo Fleet 实例"* ]]
[[ -d "$TRANSLOCATED_APPLICATIONS/Moo Fleet.app" ]]
if /bin/kill -0 "$TRANSLOCATED_PID" 2>/dev/null; then
  print -u2 "Internal install helper left the translocated copy running"
  exit 1
fi
TRANSLOCATED_PID=""

print "internal install helper checks passed"

swiftc -warnings-as-errors \
  -target "$SWIFT_ARCH-apple-macos13.5" \
  -framework AppKit \
  -framework WebKit \
  "$PROJECT_ROOT/native/macos/RotatingLogWriter.swift" \
  "$PROJECT_ROOT/native/macos/MooFleetApp.swift" \
  -o "$TEST_ROOT/MooFleet"

file "$TEST_ROOT/MooFleet" | grep -q "Mach-O 64-bit executable $FILE_ARCH_PATTERN"
print "macOS native compile checks passed for $MAC_ARCH ($SWIFT_ARCH)"
