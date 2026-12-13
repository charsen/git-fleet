#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

check() {
  local file=$1 size=$2 sha=$3
  [[ -f "$file" ]] || { echo "缺少产物：$file" >&2; exit 1; }
  local actual_size actual_sha
  actual_size=$(stat -f%z "$file")
  actual_sha=$(shasum -a 256 "$file" | cut -d' ' -f1)
  [[ "$actual_size" == "$size" ]] || { echo "$file 大小不一致：$actual_size != $size" >&2; exit 1; }
  [[ "$actual_sha" == "$sha" ]] || { echo "$file SHA 不一致" >&2; exit 1; }
  echo "OK $file size=$actual_size sha256=$actual_sha"
}

check release/Moo-Fleet-0.4.3-macos-arm64.dmg 46911038 a6c9f88b9032d87f00ed2da99a9d4471189f0cbff01f07a5e0eb0cb8fb27341c
check release/Moo-Fleet-0.4.3-macos-x64.dmg 49184891 3ad09e3b90efbff1c04d31422bd20874d56d42c2393b1b645e18e950d022997e
check release/desktop/Moo-Fleet-0.4.3-linux-amd64.deb 100210928 0e030b7b6f6fd341508415455ff9de5270107997f5fd0930d2867ecaa2ba09d9
check release/desktop/Moo-Fleet-0.4.3-linux-x86_64.AppImage 99469932 efd567ee3567872e57597c4f1ff9f0013157be2f2b582e3941c3f3c9af088b11
check release/desktop/Moo-Fleet-0.4.3-linux-arm64.deb 95220160 5873a6cd883f12284fb5182ae64da0469949279b239346fb6f45e4fb8aeceea6
check release/desktop/Moo-Fleet-0.4.3-linux-arm64.AppImage 93985647 3b8fa6e280645a6590aaabea9b3ce9d4c09887036b7940d860a169e656358150
check release/desktop/Moo-Fleet-0.4.3-windows-x64-setup.exe 113467685 ae028290ab59401cce5bd99989587570d3189db747e75775613deb858c1d78e5
check release/desktop/Moo-Fleet-0.4.3-windows-x64.exe 102836309 2072eed41c939af1801b07ba8c01446c2a163f9f1050f670e8d25aa2acd66c8d
check release/desktop/Moo-Fleet-0.4.3-windows-arm64-setup.exe 107818626 c20a4ae2cacf488570129ddb9ad015162bea2f96b722157dd3f21db177d0b02f
check release/desktop/Moo-Fleet-0.4.3-windows-arm64.exe 98090950 3e7f6f48bedbcf965c9d5c77cd24c5d2be051b37545cffc0176192794808f100
for dmg in release/Moo-Fleet-0.4.3-macos-arm64.dmg release/Moo-Fleet-0.4.3-macos-x64.dmg; do
  spctl -a -vv -t install "$dmg" 2>&1 | grep -q "accepted" || { echo "Gatekeeper 未通过：$dmg" >&2; exit 1; }
  xcrun stapler validate "$dmg" >/dev/null 2>&1 || { echo "公证票据未装订：$dmg" >&2; exit 1; }
  echo "OK notarized + stapled $dmg"
done
