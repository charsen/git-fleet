# 构建与产物

Cloud 发布与本仓身份见 [UPDATE-CHECK.md 的 Cloud 发布](UPDATE-CHECK.md#cloud-release)，统一后台步骤见 [软件发版手册](../../moo-scaffold-cloud/docs/RELEASE-PLAYBOOK.md#4-cloud-后台操作步骤)。本页保留构建命令、签名要求和实际产物记录；发版不自动递增任何版本或构建号。已核对的直装包在 Cloud 选择「上传文件」；默认七牛时等待「上传与校验完成」，再保存草稿、核对并发布。

cloud 后台上传/发布可用技能 **`moo-cloud-release`**（[SKILL.md](../../../.agents/skills/moo-cloud-release/SKILL.md)，位于 `~/.agents/skills/moo-cloud-release/`）：含只读选择器核验脚本 `scripts/verify-selectors.mjs` 与端到端发版脚本 `scripts/cloud-release.mjs`（登录→建版本→逐件上传 FilePond→保存草稿→发布→逐平台核对），2026-11-13 以 Moo Fleet 0.3.0 实测通过。


### 0.4.3 本地试用复装（2026-12-25 09:58，657a20a 推送后装最新 main）

在已推送到 origin 与 github 的 `657a20a`（代码与 2388411 相同，之后只有文档）上重新 `npm run build:mac` 并复装。版本仍为 0.4.3 / build 403。

- 构建：app 125,652,992 B，client `index-BNCJPiRY.js`，server `e5b4d80d0298d430a9a9737cedde272295ebad823ab5958050a7e46c087f6084`，DMG 46,917,806 B，SHA-256 `c0833e2cb150e9b42802447dad80457bc24b993f956f39bcf2a355bab059b1f3`。
- 安装：`kill -TERM` 旧实例 98479/98490 → 同卷 `ditto` staging → 两次 `mv` 原子替换 → 旧包进废纸篓 → `codesign --verify --deep --strict` 通过、无 quarantine；配置 5 个文件 sha256 一致。
- 启动：主进程 66182 / 后端 66230，监听 `127.0.0.1:21697`，`/api/health` 200；页面引用 `index-BNCJPiRY.js`，安装后 client/server 与仓库构建产物一致。
- 验证：本机安装链路的上述检查；无额外代码改动（完整单测 / UI 验证见 2026-12-24 记录）。


### 0.4.3 本地试用构建（2026-12-24 10:53，提交图稀疏区段列宽自适应修复）

在 `2388411` 上做的本机试用包，包含「提交图按可见区最大泳道数自适应列宽，恢复稀疏段节点与线」。版本沿用 0.4.3 / build 403，未改号；**Developer ID 签名、未公证，仅本机使用，不可作为发布产物**。

- 构建：`npm run build:mac`；`release/macos-arm64/Moo Fleet.app` 125,652,992 B，client `index-BNCJPiRY.js`，server `index.cjs` SHA-256 `e5b4d80d0298d430a9a9737cedde272295ebad823ab5958050a7e46c087f6084`；本地 DMG `release/Moo-Fleet-0.4.3-macos-arm64.dmg` 46,917,489 B，SHA-256 `f4e7319ef105b0cc5c62fb7ad2dd62cf1a1cda31e460d9e1d109a7ab7eb7e89b`（旧 0.4.3 本地试用 DMG 已被脚本清理；已发布版仍在 `release/.published/Moo-Fleet-0.4.3-macos-arm64.dmg`，未动）。
- 安装：`kill -TERM` 退出旧实例 17300/17301 → 同卷 `ditto` 到 staging → 两次 `mv` 原子替换 → 旧包进系统废纸篓（不建 `*.backup-*`）；`codesign --verify --deep --strict` 通过，无 `com.apple.quarantine`；安装后 client 与仓库 `dist/client` 一致、server 与 `dist-mac/server/index.cjs` 一致。
- 启动：主进程 98479 / 后端 98490，监听 `127.0.0.1:20498`，`/api/health` 200；配置目录 5 个文件 sha256 与安装前一致；页面引用 `index-BNCJPiRY.js`。
- 验证：`npm run typecheck`、改动文件 ESLint、全量单测 169 文件 / 1773 项、`npm run build` 全过；`verify-commit-graph.mjs` 30/30（先切仓库舰队再进仓库）；隔离 Chrome 用某私有仓 main 1146 条 / 拓扑序 336 泳道复现：修复前末段节点 r=0.6，修复后末段 18px 列宽、r=3.5、主干 2px；1024 / 1440 视口末段同样可见，滚动、边界切换无异常。
- 未执行：`scripts/verify-build.sh`（发版门禁，指向已发布 0.4.3 产物清单）、公证、真实安装 E2E、向真实远端推送、任何发布动作。


### 0.4.3 本地试用构建（2026-12-16 15:24，Push 目标与同名改绑修复）

在 `7c1feb4` 上做的本机试用包，包含「Push 显示实际远端目标 + 不同名 upstream 强制确认 + 改推同名分支」。版本沿用 0.4.3 / build 403，未改号；**Developer ID 签名、未公证，仅本机使用，不可作为发布产物**。

- 构建：`npm run build:mac`；`release/macos-arm64/Moo Fleet.app` 125,652,992 B，client `index-Cds4vB8M.js` / `index-RbDxtiQp.css`，server `index.cjs` SHA-256 `e5b4d80d0298d430a9a9737cedde272295ebad823ab5958050a7e46c087f6084`；本地 DMG `release/Moo-Fleet-0.4.3-macos-arm64.dmg` 46,899,324 B，SHA-256 `9af83d0cbd156f294011e563e04e0e9e6265e49d86d064f6e53a50c46cace482`（旧已发布 DMG 已由脚本移入 `release/.published/` 保留）。
- 安装：`kill -TERM` 退出旧实例 23599/24551 → 同卷 `ditto` 到 staging → 两次 `mv` 原子替换 → 旧包进系统废纸篓（不建 `*.backup-*`）；`codesign --verify --deep --strict` 通过，无 `com.apple.quarantine`；安装后 client 与仓库 `dist/client` 一致、server 与 `dist-mac/server/index.cjs` 逐字节相同。
- 启动：主进程 40437 / 后端 40602，监听 `127.0.0.1:25221`，`/api/health` 200；配置目录 5 个文件 sha256 与安装前一致；`/api/dashboard` 返回 72 个仓库；页面引用新 `index-Cds4vB8M.js`，bundle 含「改推同名分支」。
- 验证：此前 `npm run typecheck`、ESLint、`npm run build` 与全量单测 169 文件 / 1769 项通过；隔离浏览器 1440 / 1024 视口实测（临时夹具，含真实 Git remote）通过：不同名常驻提示、确认框未勾选时禁用确认、改推同名分支后远端出现 `Test` 且原 upstream 指向的分支未动、无 console error。
- 未执行：`scripts/verify-build.sh`（发版门禁，指向已发布 0.4.3 产物清单）、公证、真实安装 E2E、向真实远端推送、任何发布动作。

### 0.4.3 发布构建（2026-12-13）

动态首屏、提交抽屉、更新链路与原生启动收口版本。版本 0.4.3 / build 403。全平台重建：macOS arm64/x64 DMG（Developer ID 签名 + 公证 + staple）、Linux x64/arm64 AppImage+deb、Windows x64/arm64 免安装 exe + setup。

| 平台 | 架构 | 文件 | 大小(B) | SHA-256 |
| --- | --- | --- | --- | --- |
| macOS | arm64 | `Moo-Fleet-0.4.3-macos-arm64.dmg` | 46,911,038 | `a6c9f88b9032d87f00ed2da99a9d4471189f0cbff01f07a5e0eb0cb8fb27341c` |
| macOS | x64 | `Moo-Fleet-0.4.3-macos-x64.dmg` | 49,184,891 | `3ad09e3b90efbff1c04d31422bd20874d56d42c2393b1b645e18e950d022997e` |
| Linux | x64 | `Moo-Fleet-0.4.3-linux-amd64.deb` | 100,210,928 | `0e030b7b6f6fd341508415455ff9de5270107997f5fd0930d2867ecaa2ba09d9` |
| Linux | x64 | `Moo-Fleet-0.4.3-linux-x86_64.AppImage` | 99,469,932 | `efd567ee3567872e57597c4f1ff9f0013157be2f2b582e3941c3f3c9af088b11` |
| Linux | arm64 | `Moo-Fleet-0.4.3-linux-arm64.deb` | 95,220,160 | `5873a6cd883f12284fb5182ae64da0469949279b239346fb6f45e4fb8aeceea6` |
| Linux | arm64 | `Moo-Fleet-0.4.3-linux-arm64.AppImage` | 93,985,647 | `3b8fa6e280645a6590aaabea9b3ce9d4c09887036b7940d860a169e656358150` |
| Windows | x64 | `Moo-Fleet-0.4.3-windows-x64-setup.exe` | 113,467,685 | `ae028290ab59401cce5bd99989587570d3189db747e75775613deb858c1d78e5` |
| Windows | x64 | `Moo-Fleet-0.4.3-windows-x64.exe` | 102,836,309 | `2072eed41c939af1801b07ba8c01446c2a163f9f1050f670e8d25aa2acd66c8d` |
| Windows | arm64 | `Moo-Fleet-0.4.3-windows-arm64-setup.exe` | 107,818,626 | `c20a4ae2cacf488570129ddb9ad015162bea2f96b722157dd3f21db177d0b02f` |
| Windows | arm64 | `Moo-Fleet-0.4.3-windows-arm64.exe` | 98,090,950 | `3e7f6f48bedbcf965c9d5c77cd24c5d2be051b37545cffc0176192794808f100` |

- 门禁：`bash scripts/verify-build.sh` 10 件大小/SHA 全过 + macOS 两 DMG spctl accepted + stapler；`npm run verify:feedback` 10 件全部带 Token；`npm run verify:desktop` 通过；`npm run release:verify` 通过。
- 清单：`release/Moo-Fleet-0.4.3-artifacts.json`、`SHA256SUMS-0.4.3.txt`、`Moo-Fleet-0.4.3-release-notes.md`。
- cloud：版本 id `125634408333864960`，八件全部七牛直传并发布；macOS arm64/x64、Linux AppImage x64/arm64、Windows exe x64/arm64 六平台 `updates/check` 的 version/build/size/sha256 与本地逐字节一致，deb 也已在版本包清单中核对。
- 官网：`mooeen-com/public/fleet/` 已同步版本、文件名、体积、SHA-256 与八条 cloud 地址；提交 `af49c39` 已推送 Gitee `origin/main`；线上 `https://mooeen.com/fleet/` 已切换为 0.4.3，页面 sha256 与本地一致。

### 0.4.2 发布构建（2026-11-26）

Worktree 工作流与操作反馈版本：Worktree 历史/路径/状态/操作菜单、历史上下文提醒、克隆地址宽度、upstream 首次 Push 提示修复等。版本 0.4.2 / build 402。全平台重建：macOS arm64/x64 DMG（Developer ID 签名 + 公证 + staple）、Linux x64/arm64 AppImage+deb、Windows x64/arm64 免安装 exe + setup。

| 平台 | 架构 | 文件 | 大小(B) | SHA-256 |
| --- | --- | --- | --- | --- |
| macOS | - | `Moo-Fleet-0.4.2-macos-arm64.dmg` | 46,832,129 | `a1263d0909c09f1cba8ad091821118b29c88dcf69d6899cc0b22395e7efd3244` |
| macOS | - | `Moo-Fleet-0.4.2-macos-x64.dmg` | 49,034,526 | `36126828d5219288b7892e9b4889d1a29b2b33edb81b3c9fa3bfb473a8bb7eec` |
| Linux | x64 | `Moo-Fleet-0.4.2-linux-amd64.deb` | 100,055,580 | `fb499d0d4b61b0f8500cfb06b8fc8615adfe064c956daa7d279daa5798b13652` |
| Linux | x64 | `Moo-Fleet-0.4.2-linux-x86_64.AppImage` | 99,376,554 | `14a8bb496baf4b30ed4b5a677677794bc1f74ef47d66a61e2f915cbd7e6eb054` |
| Linux | arm64 | `Moo-Fleet-0.4.2-linux-arm64.deb` | 95,090,220 | `8030402578ef2d8d7a5c35865cd6e3242294d8e119b8e343944f8f0a1cad80bd` |
| Linux | arm64 | `Moo-Fleet-0.4.2-linux-arm64.AppImage` | 93,879,108 | `d42af78d024dc274443d962a17afeff6694f56aba1dc9fbccb499a3144590354` |
| Windows | x64 | `Moo-Fleet-0.4.2-windows-x64-setup.exe` | 113,208,339 | `fb79a6fc7261b8c59457eca6b7ba24232f93a8a9a7c0e2c5e8e9bd7e318bb3b6` |
| Windows | x64 | `Moo-Fleet-0.4.2-windows-x64.exe` | 102,779,964 | `62735f68170a6f44682ac010dd173e85537e63de7baae1e21d1000b0f923829a` |
| Windows | arm64 | `Moo-Fleet-0.4.2-windows-arm64-setup.exe` | 107,744,842 | `c7357fdcc8644a57a4acba6582b7d65a84234ee58092c3b2a141993f5002cd51` |
| Windows | arm64 | `Moo-Fleet-0.4.2-windows-arm64.exe` | 97,997,678 | `806bcdc4757f431d672e7b6e7a5e683ace2ed8054cb22c3f7ad3e832db5a94fa` |

- 门禁：`bash scripts/verify-build.sh` 10 件大小/SHA 全过 + macOS 两 DMG spctl accepted + stapler；`zsh scripts/verify-feedback-token.sh 0.4.2` 10 件全部带 Token（缺任一预期产物会 exit 1，局部检查才设 `MOO_FLEET_ALLOW_MISSING=1`）；`zsh scripts/verify-desktop-packages.sh 0.4.2` 通过；`zsh scripts/release-signing.sh verify 0.4.2` 通过（macOS developer-id+notarized，Linux/Windows 未签名）。
- 清单：`release/Moo-Fleet-0.4.2-artifacts.json`、`SHA256SUMS-0.4.2.txt`、`Moo-Fleet-0.4.2-release-notes.md`。
- cloud：版本 id `119371351290966016`，八件全部七牛直传并发布；六平台 `updates/check` 的 version/build/size/sha256 与本地逐字节一致。
- 官网：`mooeen-com/public/fleet/` 已同步版本、文件名、SHA-256 与八条 cloud 地址；提交 `751ab17` 已推送 Gitee `origin/main`，线上部署由站点流程另行执行（当前线上仍为 0.4.1）。

### 0.4.1 本地试用重建（2026-11-26 08:55，测试脚本清理后复装）

在 `dbd3539` 上复装，产品代码未变，版本沿用 0.4.1 / build 401。**Developer ID 签名、未公证，仅本机使用，不可作为发布产物**。

- 构建：`npm run build:mac`；`release/macos-arm64/Moo Fleet.app` 119M，客户端 `index-CuKmfDHV.css` / `index-CUsK-yqL.js`，`Contents/Resources/app/dist/server/index.cjs` SHA-256 `1974ec3e0e9003c92c7ba60792bbf0008efe884caba06c71efa8543f92a6f1fd`；本地 DMG `release/Moo-Fleet-0.4.1-macos-arm64.dmg` 46,818,732 B，SHA-256 `19323dc9ef071d6796136189ea0b790cbf93b71bda6c70b6cac66941bc03a38f`。
- 安装：旧实例退出 → `ditto` staging → 两次 `mv` 原子替换 → 旧包进废纸篓；旧实例退出，`codesign --verify --deep --strict` 通过。
- 启动：主进程 77560 / 后端 77759，监听 `127.0.0.1:21973`，`/api/health` 200；配置目录 5 个文件的 sha256 与安装前一致；`/api/dashboard` 返回 68 个仓库。
- 验证：`npm run lint` 通过；此前全量单测 **152 文件 / 1602 项**、核心 UI **386/386**、目录勾选专项 **3/3** 已通过。

### 0.4.1 本地试用重建（2026-11-25 22:41，Worktree 状态与操作入口）

在 `642a3f0` 基础上加入 Worktree 未提交改动状态、行尾可见操作按钮后的本机试用包，版本沿用 0.4.1 / build 401，未改版本号。**Developer ID 签名、未公证，仅本机使用，不可作为发布产物**。

- 构建：`npm run build:mac`；`release/macos-arm64/Moo Fleet.app` 119M，客户端 `index-CuKmfDHV.css` / `index-CUsK-yqL.js`，`Contents/Resources/app/dist/server/index.cjs` SHA-256 `1974ec3e0e9003c92c7ba60792bbf0008efe884caba06c71efa8543f92a6f1fd`；本地 DMG `release/Moo-Fleet-0.4.1-macos-arm64.dmg` 46,818,719 B，SHA-256 `65fb28cafce0908d28ad577ffa69b69858ae8168e2dabb71a9bd22c464a9ac9f`。
- 安装：旧实例退出 → `ditto` staging → 两次 `mv` 原子替换 → 旧包进废纸篓；无 `com.apple.quarantine`，`codesign --verify --deep --strict` 通过。
- 启动：主进程 54702 / 后端 54810，监听 `127.0.0.1:27565`，`/api/health` 200；配置目录 5 个文件的 sha256 与安装前一致；`/api/dashboard` 返回 68 个仓库。
- 验证：`npm run typecheck`、`npm run lint`、全量单测 **152 文件 / 1602 项**、`npm run build` 通过；安装后 CSS 含 `.workspace-worktree-dirty` 和 `.workspace-worktree-more`。
- 未执行：公证、`verify-build.sh` 发版门禁、cloud 上传/登记、任何发布动作。

### 0.4.1 本地试用重建（2026-11-25 15:40，Worktree 查看、路径、操作、历史上下文提醒与缩进）

在 `da2c3fa` 基础上加入 Worktree 行可点击查看历史、路径行、右键打开/复制操作、锁定状态，以及右侧历史区域的 Worktree 上下文提醒（路径独占一行、悬停显示完整路径），并让 Worktree 与本地/远端分支行统一相对 section 标题缩进后的本机试用包，版本沿用 0.4.1 / build 401，未改版本号。**Developer ID 签名、未公证，仅本机使用，不可作为发布产物**。

- 构建：`npm run build:mac`；`release/macos-arm64/Moo Fleet.app` 119M，客户端 `index-j2AnLntC.css` / `index-CGUkr8Uz.js`，`Contents/Resources/app/dist/server/index.cjs` SHA-256 `259b4534fe5ceb10b41bdf7d0379f9cad92bce33bdf0d12bc21d9946b6f0cf02`；本地 DMG `release/Moo-Fleet-0.4.1-macos-arm64.dmg` 46,816,172 B，SHA-256 `9c31701b48b20880a6178c834d4e1aefcc27d22d3c7e4e56e699bfd9808e558b`。
- 安装：旧实例退出 → `ditto` staging → 两次 `mv` 原子替换 → 旧包进废纸篓；无 `com.apple.quarantine`，`codesign --verify --deep --strict` 通过。
- 启动：主进程 92426 / 后端 92501，监听 `127.0.0.1:27246`，`/api/health` 200；配置目录 5 个文件的 sha256 与安装前一致；`/api/dashboard` 返回 68 个仓库。
- 验证：`npm run typecheck`、`npm run lint`、全量单测 **152 文件 / 1602 项**、`npm run build` 通过；安装后 CSS 含 `.workspace-history-worktree-context-copy` 两行布局规则。
- 未执行：公证、`verify-build.sh` 发版门禁、cloud 上传/登记、任何发布动作。

### 0.4.1 本地试用重建（2026-11-25 09:32，克隆地址宽度）

在 `60c28f0` 基础上应用克隆弹窗远端地址宽度修正后的本机试用包，版本沿用 0.4.1 / build 401，未改版本号。**Developer ID 签名、未公证，仅本机使用，不可作为发布产物**。

- 构建：`npm run build:mac`；`release/macos-arm64/Moo Fleet.app` 119M，客户端 `index-BDmTbADu.css` / `index-D9crJVBt.js`，`Contents/Resources/app/dist/server/index.cjs` SHA-256 `a61958e2a124e116df6ecb283ca3e858ce29f816c58dfecb669a43b7ae7d1519`（与安装后 App 内文件逐字节一致）；本地 DMG `release/Moo-Fleet-0.4.1-macos-arm64.dmg` 46,816,452 B，SHA-256 `a75e39cc3ea4340c20141ce5d8c07abbe7bdb22e723609529b8d23103f4dae05`。
- 安装：`kill -TERM` 退出旧实例 → 同卷 `ditto` 到 staging → 两次 `mv` 原子替换 → 旧包进系统废纸篓；无 `com.apple.quarantine`，`codesign --verify --deep --strict` 通过。
- 启动：主进程 91888 / 后端 91952，监听 `127.0.0.1:21021`，`/api/health` 200；配置目录 5 个文件的 sha256 与安装前完全一致；`/api/dashboard` 返回 68 个仓库。
- 验证：`npm run build`、`npm run lint` 通过；安装后 CSS 含 `.clone-dialog .url-input-control{width:100%}` 规则。
- 未执行：公证、`verify-build.sh` 发版门禁、cloud 上传/登记、任何发布动作。

### 0.4.1 本地试用重建（2026-11-24 19:29，操作反馈收口）

`main` 更新到 `5df8a9d`（操作成功反馈合并到按钮/界面状态）后的本机试用包，版本沿用 0.4.1 / build 401，未改版本号。**Developer ID 签名、未公证，仅本机使用，不可作为发布产物**。

- 构建：`npm run build:mac`；`release/macos-arm64/Moo Fleet.app` 119M，客户端 `index-Cmk3rjYV.js`，`Contents/Resources/app/dist/server/index.cjs` SHA-256 `a61958e2a124e116df6ecb283ca3e858ce29f816c58dfecb669a43b7ae7d1519`（与安装后 App 内文件逐字节一致）；本地 DMG `release/Moo-Fleet-0.4.1-macos-arm64.dmg` 46,793,217 B，SHA-256 `bf8da3cff4e534ab471e9890b5406679c1757a99f3a4b6773246dea41c663672`。
- 安装：`kill -TERM` 退出旧实例 → 同卷 `ditto` 到 staging → 两次 `mv` 原子替换 → 旧包进系统废纸篓；无 `com.apple.quarantine`，`codesign --verify --deep --strict` 通过。
- 启动：主进程 93390 / 后端 93492，监听 `127.0.0.1:20773`，`/api/health` 200；配置目录 5 个文件的 sha256 与安装前完全一致；`/api/dashboard` 返回 68 个仓库。
- 验证：`npm run typecheck`、`npm run lint`、全量单测 **152 文件 / 1602 项**、`npm run build` 通过。
- 未执行：公证、`verify-build.sh` 发版门禁、cloud 上传/登记、任何发布动作。

### 0.4.1 本地试用重建（2026-11-24 16:09，upstream 修复）

`main` 更新到 `f1632da`（upstream 修复：有候选时不再提供首次 Push）后的本机试用包，版本沿用 0.4.1 / build 401，未改版本号。**Developer ID 签名、未公证，仅本机使用，不可作为发布产物**。

- 构建：`npm run build:mac`；`release/macos-arm64/Moo Fleet.app` 119M，`Contents/Resources/app/dist/server/index.cjs` SHA-256 `a61958e2a124e116df6ecb283ca3e858ce29f816c58dfecb669a43b7ae7d1519`（与安装后 App 内文件逐字节一致）；本地 DMG `release/Moo-Fleet-0.4.1-macos-arm64.dmg` 46,818,055 B，SHA-256 `0ddb405b4b65afae3df29f5965daf06c0639a619e8db4a0c920b9f71d600cc0d`。
- 安装：`kill -TERM` 退出旧实例 → 同卷 `ditto` 到 staging → 两次 `mv` 原子替换 → 旧包进系统废纸篓；无 `com.apple.quarantine`，`codesign --verify --deep --strict` 通过。
- 启动：主进程 53699 / 后端 53780，监听 `127.0.0.1:27093`，`/api/health` 200；配置目录 5 个文件的 sha256 与安装前完全一致；`/api/dashboard` 返回 68 个仓库。
- 验证：`npm run typecheck`、`npm run lint`、全量单测 **152 文件 / 1601 项**、`npm run build` 通过；`npx vitest run src/server/git/upstream.test.ts` 7/7。
- 未执行：公证、`verify-build.sh` 发版门禁、cloud 上传/登记、任何发布动作。

### 0.4.1 本地试用重建（2026-11-24 15:18，toast 修复）

`main` 拉取到 `f7e36c5`（移除仓库抽屉成功 toast）后的本机试用包，版本沿用 0.4.1 / build 401，未改版本号。**Developer ID 签名、未公证，仅本机使用，不可作为发布产物**；构建时已把官方 0.4.1 arm64 发布 DMG 保留到 `release/.published/`。

- 构建：`npm run build:mac`；`release/macos-arm64/Moo Fleet.app` 119M，`Contents/Resources/app/dist/server/index.cjs` SHA-256 `980d6c4c7364345fb6279893aefa51fbeb63318da817351994e7e6478975e2ce`（与安装后 App 内文件逐字节一致）；本地 DMG `release/Moo-Fleet-0.4.1-macos-arm64.dmg` 46,818,058 B，SHA-256 `524256acb520cddac8a191f852eb18c68747a37b825a7b78d898f8d6e52f4c4e`。
- 安装：`kill -TERM` 退出旧实例 71193/71235 → 同卷 `ditto` 到 staging → 两次 `mv` 原子替换 → 旧包进系统废纸篓；无 `com.apple.quarantine`，`codesign --verify --deep --strict` 通过。
- 启动：主进程 2224 / 后端 2321，监听 `127.0.0.1:20822`，`/api/health` 200；配置目录 5 个文件的 sha256 与安装前完全一致；`/api/dashboard` 返回 68 个仓库。
- 验证：`npm run typecheck`、`npm run lint`、全量单测 **152 文件 / 1601 项**、`npm run build` 通过；安装包内客户端 bundle 含 `startsWith("repository:")` 成功消息抑制逻辑。
- 未执行：公证、`verify-build.sh` 发版门禁、cloud 上传/登记、任何发布动作。

### 0.4.1 发布构建（2026-11-24）

Git 工作台日常能力补齐（强制推送、冲突批量解决、标签浏览/对比、Stash 信息、提交详情对比、完整文件 Blame 等）。版本 0.4.1 / build 401。全平台重建：macOS arm64/x64 DMG（Developer ID 签名 + 公证 + staple）、Linux x64/arm64 AppImage+deb、Windows x64/arm64 免安装 exe + setup。

| 平台 | 架构 | 文件 | 大小(B) | SHA-256 |
| --- | --- | --- | --- | --- |
| macOS | - | `Moo-Fleet-0.4.1-macos-arm64.dmg` | 46,844,916 | `d69fae775a3a279bbed2f184d69dfb6c66d8d356414888b2068e336033dfcbcc` |
| macOS | - | `Moo-Fleet-0.4.1-macos-x64.dmg` | 49,022,725 | `e3338570a744722fecf4e35d1b40a71bea65a69b29bbfced6d4e37a6d64707e4` |
| Linux | - | `Moo-Fleet-0.4.1-linux-amd64.deb` | 100,053,884 | `4f5202ff1328a3c545cd6d0a659256cf9b742c696fa01891f3f4734e2cd0ef18` |
| Linux | - | `Moo-Fleet-0.4.1-linux-x86_64.AppImage` | 99,376,560 | `da68d48d08a6cde61bf98a3c342b2fc168b2fc184852b0182499247722056faf` |
| Linux | - | `Moo-Fleet-0.4.1-linux-arm64.deb` | 95,087,292 | `363f4a9b8dffab028c775c81d3b1c27239d2fe2d8586093dae4b5cddccc94974` |
| Linux | - | `Moo-Fleet-0.4.1-linux-arm64.AppImage` | 93,879,112 | `cc131161673d59b6f3399b7a63d72f8ec59a39642c455815fbb3cc1811b34427` |
| Windows | x64 | `Moo-Fleet-0.4.1-windows-x64-setup.exe` | 113,206,983 | `42ec5904f47b9ac56164c4bcea59426466d8b2543c476894f8544004d713456c` |
| Windows | - | `Moo-Fleet-0.4.1-windows-x64.exe` | 102,778,376 | `ccd4f8d6e954900ed0a304c0a404a61a8d1afbb5521390a2f80f7dd9f3ba6b7b` |
| Windows | arm64 | `Moo-Fleet-0.4.1-windows-arm64-setup.exe` | 107,743,564 | `bedf37266783ddb382287a98f46d2c0f9a006415748e05b9ef369a300ccacc4e` |
| Windows | - | `Moo-Fleet-0.4.1-windows-arm64.exe` | 97,995,094 | `6177c2e0c709e5d79ec0430ed2b4a8deb14e8774bb06244beec2e7f01cec4410` |

- 门禁：`bash scripts/verify-build.sh` 10 件大小/SHA 全过 + macOS 两 DMG spctl accepted + stapler；`zsh scripts/verify-feedback-token.sh 0.4.1` 10 件全部带 Token；`zsh scripts/verify-desktop-packages.sh 0.4.1` 通过；`zsh scripts/release-signing.sh verify 0.4.1` 通过（macOS developer-id+notarized，Linux/Windows 未签名）。
- 验证：`npm run typecheck`、`npm run lint`、全量单测 **152 文件 / 1600 项** 通过。
- 清单 `release/Moo-Fleet-0.4.1-artifacts.json`、`SHA256SUMS-0.4.1.txt`、`Moo-Fleet-0.4.1-release-notes.md`。
- cloud：版本 id `118688080399855616`，八件全部七牛直传并发布；六平台 `updates/check` 的 version/build/size/sha256 与本地逐字节一致（Linux deb 与 Windows setup 由 inspect-version 复核）。
- 官网：`mooeen-com/public/fleet/` 已同步版本、文件名、体积、SHA-256 与八条 cloud 地址；提交 `1a39ee5` 已推送 Gitee `origin/main`，线上部署由站点流程另行执行（当前线上仍为 0.4.0）。

### 0.4.0 本地试用重建（2026-11-24 11:07，含 v0.4.0 之后提交）

`main` 拉取到 `c703801`（含 `v0.4.0` 之后 13 个提交）后的本机试用包，版本沿用 0.4.0 / build 400，未改版本号。本次钥匙串已有 Developer ID 身份（与上条记录的 ad-hoc 环境不同），构建为 Developer ID 签名但未公证，仅本机试用，不可作为发布产物。

- 构建：`npm run build:mac`；`release/macos-arm64/Moo Fleet.app` 119M（逻辑文件合计 125,047,215 B），`Contents/Resources/app/dist/server/index.cjs` SHA-256 `980d6c4c7364345fb6279893aefa51fbeb63318da817351994e7e6478975e2ce`（与安装后 App 内文件逐字节一致）；DMG `release/Moo-Fleet-0.4.0-macos-arm64.dmg` 46,794,731 B，SHA-256 `f6630a486f8a2858bd1d99a78069c93f0e83500dad918b0a7f51b3f7997b11b9`，`hdiutil verify` 通过。
- 签名：`Developer ID Application: Charsen Fung (S967RUU99W)`，带安全时间戳，未公证；`codesign --verify --deep --strict` 通过，无 `com.apple.quarantine`。
- 安装：`kill -TERM` 退出旧实例 61728/61733 → 同卷 `ditto` 到 staging → 两次 `mv` 原子替换 → 旧包进系统废纸篓，不保留 `*.backup-*`。
- 启动：主进程 71193 / 后端 71235，监听 `127.0.0.1:18234`，`/api/health` 200；配置目录 5 个文件的 sha256 与安装前完全一致。
- 验证：`npm run typecheck` 通过；运行中实例 `/api/dashboard` 返回 68 个仓库。
- 未执行：公证、`verify-build.sh` 发版门禁、cloud 上传/登记、任何发布动作。

### 0.4.0 本地试用重建（2026-11-24）

多分支拉取按 upstream 识别远端分支（提交 `f6269f0`）的本机试用包，版本沿用 0.4.0 / build 400。**本机当前没有有效 Developer ID 身份（`security find-identity -v -p codesigning` 为 0），本次为 ad-hoc 签名、未公证，只能本机使用，不可作为发布产物**；`scripts/verify-build.sh` 的官方 0.4.0 大小/SHA 固定值保持不变。

- 构建：`npm run build:mac`；`release/macos-arm64/Moo Fleet.app` 119M，`Contents/Resources/app/dist/server/index.cjs` SHA-256 `71b36f30fb0ed520b5fb994c42543e25f7178ec295817d7561d34dd450495578`（与安装后 App 内文件逐字节一致）。
- 安装：`kill -TERM` 退出旧实例 17473/17474 → 同卷 `ditto` 到 staging → 两次 `mv` 原子替换 → 旧包进系统废纸篓，不保留 `*.backup-*`；无 `com.apple.quarantine`，`codesign --verify --deep --strict` 通过。
- 启动：主进程 67582 / 后端 67590，监听 `127.0.0.1:26447`，`/api/health` 200；配置目录 5 个文件的 sha256 与安装前完全一致。
- 验证：运行中实例的真实 67 仓预检 `eligible=8`，与工作台 behind 数字对齐（moo-scaffold-cloud ↓62、super-market ↓35、tcaweb-v2 ↓17、light-language-engine ↓11、moo-chrome-dev-tool ↓5、mooeen-com ↓49 等）。
- 注意：本机缺少 `release/Moo-Fleet-0.4.0-artifacts.json`，`preserve_published_dmg` 未生效，构建覆盖了 `release/Moo-Fleet-0.4.0-macos-arm64.dmg`；已从 cloud 按 `download.sha256` 重新下载官方包恢复（46,756,120 B，`aa49d517…`），`hdiutil verify` 与 `stapler validate` 通过。
- 未执行：公证、`verify-build.sh` 发版门禁、cloud 上传/登记、任何发布动作。

### 0.4.0 本地验收重建（2026-11-21）

review 后未发版修复（撤销解决按 path 等，提交 `3539464`）在 0.4.0 版本号下本地重建，用于真实安装 E2E。**与已发布的 0.4.0 二进制不同，不可作为发布产物**；`scripts/verify-build.sh` 的官方 0.4.0 大小/SHA 固定值保持不变。

| 平台 | 架构 | 文件 | 大小(B) | SHA-256 |
| --- | --- | --- | --- | --- |
| macOS | arm64 | `Moo-Fleet-0.4.0-macos-arm64.dmg` | 46,795,964 | `2eead6877a176729e2a72a5869df39b3e1507e37668a0bc05d3951ec3ee712a1` |

- 签名 Developer ID；公证 `Accepted` 并 staple；`spctl` 通过。
- 真实安装 E2E：drag 模式 3/3 真实轮次通过（安装、递归隔离、0.0.0→0.4.0 升级保留配置），2 轮按拖拽语义跳过；最终 0.4.0 已安装到 `/Applications` 并运行。
- 安装前旧版 0.3.6 保留为 `/Applications/Moo Fleet.app.backup-20261121-131343-e2e`。

### 0.4.0 构建（2026-11-20）

提交图整页视图正式发布 + 工作区丢弃能力对齐 Tower（块级丢弃 / 全部丢弃 / ⌘⇧⌫）+ 丢弃备份与子模块正确性修复。版本 0.4.0 / build 400。全平台重建：macOS arm64/x64 DMG（Developer ID 签名 + 公证 + staple）、Linux x64/arm64 AppImage+deb、Windows x64/arm64 免安装 exe + setup。

| 平台 | 架构 | 文件 | 大小(B) | SHA-256 |
| --- | --- | --- | --- | --- |
| macOS | - | `Moo-Fleet-0.4.0-macos-arm64.dmg` | 46,756,120 | `aa49d51725a8e8944abe5f621132b8f32e6b57c4f9bce092d5b0161facdf3445` |
| macOS | - | `Moo-Fleet-0.4.0-macos-x64.dmg` | 49,021,924 | `6f5fa80628767b19ec31873ecfb707ef0f327cd4f1bef704861cab3228b50446` |
| Linux | - | `Moo-Fleet-0.4.0-linux-amd64.deb` | 100,047,440 | `85d5ce189c71d4079a136df162519e2f66b229804a83b976e258488cb6a0aa16` |
| Linux | - | `Moo-Fleet-0.4.0-linux-x86_64.AppImage` | 99,368,376 | `61c15583f9e026158f47314817c2cd6a58e2488015703dd4379b203bdb384645` |
| Linux | - | `Moo-Fleet-0.4.0-linux-arm64.deb` | 95,081,048 | `a0c31e14f01910a41adadebd24fd859b80042d8ebc1a3d2a04e03f96a30e0f99` |
| Linux | - | `Moo-Fleet-0.4.0-linux-arm64.AppImage` | 93,870,924 | `5f65bda397f3d97551616b85905b0efe913688d18b42c0765b67de60cbe0436e` |
| Windows | x64 | `Moo-Fleet-0.4.0-windows-x64-setup.exe` | 113,201,071 | `a12c921a25bfb2716d774dc30db43ec6677a2aa41ce4a94a9a9f11b51d9e9c10` |
| Windows | - | `Moo-Fleet-0.4.0-windows-x64.exe` | 102,774,737 | `49d0dd81fb3db9d9cbfb3673743da42c3362a6560114854f307ecbd163c91f1e` |
| Windows | arm64 | `Moo-Fleet-0.4.0-windows-arm64-setup.exe` | 107,737,528 | `f8fa58d788d4d518e98f0b413affc9dbefdedb544d32b5578ce959656ba6d82f` |
| Windows | - | `Moo-Fleet-0.4.0-windows-arm64.exe` | 97,994,358 | `dd12e7b5333975a282c14a95c1d30edb7dc418ee0252f9d539319d5700843394` |

- 门禁：`bash scripts/verify-build.sh` 10 件大小/SHA 全过 + macOS 两 DMG spctl accepted + stapler；`verify:feedback 0.4.0` 10 件全部带 Token；`verify:desktop 0.4.0` 通过。
- 验证：`typecheck`、`lint`、全量单测 **152 文件 / 1573 项**、`verify:ui:discard` 13/13、`verify:ui:heading-actions` 6/6、`verify:ui:graph` 30/30、`verify.mjs` 395/395。
- 清单 `release/Moo-Fleet-0.4.0-artifacts.json`、`SHA256SUMS-0.4.0.txt`、`Moo-Fleet-0.4.0-release-notes.md`。
- cloud：版本 id `117293718940053504`，八件已发布；六平台 `updates/check` 的 version/size/sha256 与本地逐字节一致，下载跟随跳转 200/206。

### 0.3.6 构建（2026-11-19）

提交图新视图发版：整页提交图（默认拓扑序、可切时间序）、按引用浏览与标题/作者/SHA 搜索、泳道布局（汇入列画到圆心、跨列直线+圆角拐弯、列宽 36% 硬上限、16 色槽）、1000 行加载护栏、方向键只移焦点；服务端提交分页支持 `order=topo` 与父提交/分支引用；空仓库与空提交说明容错；刷新保留已加载行数。版本 0.3.6 / build 306。全平台重建：macOS arm64/x64 DMG（Developer ID 签名 + 公证 + staple）、Linux x64/arm64 AppImage+deb、Windows x64/arm64 免安装 exe + setup。

| 平台 | 架构 | 文件 | 大小(B) | SHA-256 |
| --- | --- | --- | --- | --- |
| macOS | arm64 | `Moo-Fleet-0.3.6-macos-arm64.dmg` | 46,837,950 | `1ca69cda4cebf8df4ec32b12c394081871b930737ca936cd2dff1a1c372a9952` |
| macOS | x64 | `Moo-Fleet-0.3.6-macos-x64.dmg` | 49,012,197 | `657c2860cc7753e8fd7ae27d75b215e3cc58551987d05cce49c5f33be1df5c1e` |
| Linux | x64 | `Moo-Fleet-0.3.6-linux-amd64.deb` | 100,016,820 | `3e29ec15f93f70aab8ea203dd8aecf7ebd92ac81993d1676ea194a63afd08bbe` |
| Linux | x64 | `Moo-Fleet-0.3.6-linux-x86_64.AppImage` | 99,348,388 | `4153fcae4394e38e554f405d0eacab23f782d18313a1f65983664d2af92c6d9b` |
| Linux | arm64 | `Moo-Fleet-0.3.6-linux-arm64.deb` | 95,081,808 | `4f4d71f06239211f218097afe8f635abc14f2a0afe5084873588f45d7c30f0e6` |
| Linux | arm64 | `Moo-Fleet-0.3.6-linux-arm64.AppImage` | 93,849,900 | `52769af638ac0b7e75e06ac46153956b28923a35288d7eb36ca0e665f931f568` |
| Windows | x64 | `Moo-Fleet-0.3.6-windows-x64-setup.exe` | 113,207,992 | `8acee1b92e518b9f4f03b09562585ee414d8b8e5fa5209a44fcdac1f0484a8fa` |
| Windows | x64 | `Moo-Fleet-0.3.6-windows-x64.exe` | 102,724,196 | `24d1e5acdd3881f3d6509fca732e49d1396db7686bf0b45982d36b225b7a1349` |
| Windows | arm64 | `Moo-Fleet-0.3.6-windows-arm64-setup.exe` | 107,740,974 | `878d5c34b1fd2a65cff5273a3cebb9e91b8c4a7c56b357a286cad01f06984a1d` |
| Windows | arm64 | `Moo-Fleet-0.3.6-windows-arm64.exe` | 98,042,515 | `eb1c5e7eda4cf34094a7c993d6e058f33f5ed4a64b5b511850dfe8e66327c663` |

- 门禁：`bash scripts/verify-build.sh` 10 件大小/SHA 全过 + macOS 两 DMG spctl accepted + stapler；`verify:feedback 0.3.6` 10 件全部带 Token；`verify:desktop 0.3.6` 通过。
- 验证：`typecheck`、全量单测 **152 文件 / 1558 项全过**、`verify-commit-graph.mjs` **29/29**。
- 清单 `release/Moo-Fleet-0.3.6-artifacts.json`、`SHA256SUMS-0.3.6.txt`。

### 0.3.5 构建（2026-11-18）

Git 操作体验修正：删除远端（地址/分支/标签）与永久删除 Stash 统一为危险色确认框二次确认（去掉输入名称门槛）；README 同步。版本 0.3.5 / build 305。全平台重建：macOS arm64/x64 DMG（Developer ID 签名 + 公证 + staple）、Linux x64/arm64 AppImage+deb、Windows x64/arm64 免安装 exe + setup。

| 平台 | 架构 | 文件 | 大小(B) | SHA-256 |
| --- | --- | --- | --- | --- |
| macOS | arm64 | `Moo-Fleet-0.3.5-macos-arm64.dmg` | 46,785,102 | `efbf9dd6502f532347fa64e9bf22f6bbdffff12caa5801c83430274f3a18c8e9` |
| macOS | x64 | `Moo-Fleet-0.3.5-macos-x64.dmg` | 49,038,985 | `b4f264bb4854110fb5c484c29b07dffc39734334f33d0831fba16631d2552dcd` |
| Linux | x64 | `Moo-Fleet-0.3.5-linux-amd64.deb` | 100,012,420 | `79045d0ad4c05034520999adb79950bd7624097b04ce5fa44ba30badbf4f065f` |
| Linux | x64 | `Moo-Fleet-0.3.5-linux-x86_64.AppImage` | 99,340,218 | `83dacb47faaaaf1d339a9b73df4d84137378914b7ffe27bdc6637e6125286444` |
| Linux | arm64 | `Moo-Fleet-0.3.5-linux-arm64.deb` | 95,077,952 | `ae034c3713d89c9900e0afc735f28a470c873e7bd2ec82778a68c8220a7eeaea` |
| Linux | arm64 | `Moo-Fleet-0.3.5-linux-arm64.AppImage` | 93,845,808 | `40e9c81350044b9c6ddcfc1bd79e09bb59300fe6df4855e616c77748831df9b1` |
| Windows | x64 | `Moo-Fleet-0.3.5-windows-x64-setup.exe` | 113,203,295 | `fbbf8d72ff47cd482c3b505c85885a12b8d47f3f64ff2e0e90b546d3ff8973a6` |
| Windows | x64 | `Moo-Fleet-0.3.5-windows-x64.exe` | 102,720,596 | `5bc20e309536fecf08e7e4982a47b5320046aa88d87e1692fd8628e6d673741e` |
| Windows | arm64 | `Moo-Fleet-0.3.5-windows-arm64-setup.exe` | 107,736,437 | `8c927f877d94cc03c3c5da5817eadd88b9b2b5b6b6aeae31bd4aabc951d7eef1` |
| Windows | arm64 | `Moo-Fleet-0.3.5-windows-arm64.exe` | 98,040,699 | `87a70c8d43872d7639eebabeb35d1a1f6b01953fadcc41cf8a2c38db8352236c` |

- 门禁：`bash scripts/verify-build.sh` 10 件大小/SHA 全过 + macOS 两 DMG spctl accepted + stapler；`verify:feedback 0.3.5` 10 件全部带 Token；`verify-desktop 0.3.5` 通过。
- 清单 `release/Moo-Fleet-0.3.5-artifacts.json`、`SHA256SUMS-0.3.5.txt`。

### 0.3.4 构建（2026-11-18）

Git 操作体验多项改进（复制 commit hash、撤销确认去星号、操作记录读失败态、Settings 未读点、Push 拒绝按原因分类、Auto Stash 失败高亮、Tag 已在远端不再假推送、回退合并提交明确拒绝、Pull/同步按分叉实况措辞、冲突继续/停止分操作类型、AI 文案落款、部分暂存提示、批量停止、危险远端删除二次输入、Windows 未跟踪 diff 兼容、verify.sh 可重复运行）后的发版（版本 0.3.4 / build 304）。全平台重建：macOS arm64/x64 DMG（Developer ID 签名 + 公证 + staple）、Linux x64/arm64 AppImage+deb、Windows x64/arm64 免安装 exe + setup。

| 平台 | 架构 | 文件 | 大小(B) | SHA-256 |
| --- | --- | --- | --- | --- |
| macOS | arm64 | `Moo-Fleet-0.3.4-macos-arm64.dmg` | 46,783,618 | `25113a21e7cd0aec12328f8330ad21b1f3c744dc00fe7516dcb1938572999c8d` |
| macOS | x64 | `Moo-Fleet-0.3.4-macos-x64.dmg` | 49,015,758 | `31be23d6057367c61f9d80615b72ef44c583ccc770ff1cd61a9cef6b5c73b7fc` |
| Linux | x64 | `Moo-Fleet-0.3.4-linux-amd64.deb` | 100,013,388 | `2812a8e9d851b7ca8b3ebb92c6e3c7f87e6c735cbeed7e58ba956854c3dc2b31` |
| Linux | x64 | `Moo-Fleet-0.3.4-linux-x86_64.AppImage` | 99,340,201 | `e4e7a27f64d6b34cbb971a21aad1d62a8536f20b9aa988e69af473d14e223334` |
| Linux | arm64 | `Moo-Fleet-0.3.4-linux-arm64.deb` | 95,078,680 | `8c1f794c4d910062b9fc1ca7ac660eedd89bd663e8f7d4de2714eee7af1a5ddb` |
| Linux | arm64 | `Moo-Fleet-0.3.4-linux-arm64.AppImage` | 93,845,782 | `b9266c06770fde93753acce907f5ee47e06e40c386b7b560d5f505de6657c17e` |
| Windows | x64 | `Moo-Fleet-0.3.4-windows-x64-setup.exe` | 113,203,405 | `de557a8b62e8a6c7bb31a0e3e22f6aa6c86f1c72d7fe279ebea761d2376b93ac` |
| Windows | x64 | `Moo-Fleet-0.3.4-windows-x64.exe` | 102,720,904 | `0a68ad05c1e7d4e8d0cb28f941f4219bdf86aa7f569a0bea8e1035ad8d0b1713` |
| Windows | arm64 | `Moo-Fleet-0.3.4-windows-arm64-setup.exe` | 107,736,524 | `8a94ab0488172666b3b71eb96cbfaa54b30a823abd41076d0512855ddd8cc976` |
| Windows | arm64 | `Moo-Fleet-0.3.4-windows-arm64.exe` | 98,040,012 | `8015eac7bc2c1023064201fc95f837ada48d2b22e7b9797d0089f7b19d5cb00c` |

- 门禁：`bash scripts/verify-build.sh` 10 件大小/SHA 全过 + macOS 两 DMG spctl accepted + stapler；`verify:feedback 0.3.4` 10 件全部带 Token；`verify-desktop 0.3.4` 通过。
- 清单 `release/Moo-Fleet-0.3.4-artifacts.json`、`SHA256SUMS-0.3.4.txt`。

### 0.3.3 构建（2026-11-17）

操作进行中提示、反馈浮层防跳动、Git 模块加固与 Pull「只允许快进」选项后的发版（版本 0.3.3 / build 303）。按最新代码重建全平台：macOS arm64/x64 DMG（Developer ID 签名 + 公证 + staple）、Linux x64/arm64 AppImage+deb、Windows x64/arm64 免安装 exe + setup。

| 平台 | 架构 | 文件 | 大小(B) | SHA-256 |
| --- | --- | --- | --- | --- |
| macOS | arm64 | `Moo-Fleet-0.3.3-macos-arm64.dmg` | 46,783,861 | `fbd48a595ef170c08d7868cf98ac8e2ef36c23ebccf2c9f82870ce38db6636b6` |
| macOS | x64 | `Moo-Fleet-0.3.3-macos-x64.dmg` | 49,002,068 | `d6e2d83ee5060a578aed855d10cdd421b6044b6b854310d6fd0dda7f6dc0def7` |
| Linux | x64 | `Moo-Fleet-0.3.3-linux-amd64.deb` | 100,010,392 | `8f8688ecede6a06f3ab9bed4625fe00de776f960360004b37602e05412f6313d` |
| Linux | x64 | `Moo-Fleet-0.3.3-linux-x86_64.AppImage` | 99,340,230 | `f976121a264f5a2f82c8261e3471b6fd657d2e53e43e78c121bbc45b8a44b686` |
| Linux | arm64 | `Moo-Fleet-0.3.3-linux-arm64.deb` | 95,074,896 | `7b73f71d9a901d4000a7c13b4cbe18f0295066ac4dbb5c7337720c0c5e77ed37` |
| Linux | arm64 | `Moo-Fleet-0.3.3-linux-arm64.AppImage` | 93,841,735 | `d8b9b572f6c92846946d818ac9bea3915fbebe069c0ba1eea57c31002664305a` |
| Windows | x64 | `Moo-Fleet-0.3.3-windows-x64-setup.exe` | 113,200,378 | `a9dec125d3bed34f83eb48e7bcf8a849c3c6eb61506515996f7a6800e0dc78c1` |
| Windows | x64 | `Moo-Fleet-0.3.3-windows-x64.exe` | 102,715,822 | `0ecb1d39f7857f8ca28967d37287a8aa29182d9eb016108cb840e20a490c8297` |
| Windows | arm64 | `Moo-Fleet-0.3.3-windows-arm64-setup.exe` | 107,733,504 | `9f5183cd75451cd3aa675ca6de47f5800d3b0f030317d9db9a19efcb9f62b5e4` |
| Windows | arm64 | `Moo-Fleet-0.3.3-windows-arm64.exe` | 98,038,207 | `196c857b6127aeccbe50e106d19281a16003bd81a2004a52d0baa9d92e46a8b3` |

- 门禁：`bash scripts/verify-build.sh` 10 件大小/SHA 全过 + macOS 两 DMG spctl accepted + stapler；`verify:feedback 0.3.3` 10 件全部带 Token；`verify-desktop 0.3.3` 通过。
- 清单 `release/Moo-Fleet-0.3.3-artifacts.json`、`SHA256SUMS-0.3.3.txt`。
- 说明：本次 `release/desktop` 从指向已清理临时目录的旧软链改回真实目录，后续构建可直接复用。

### 本地试用构建（2026-11-17，Pull / 合并 / 批量还原修复）

- 基于提交 `81c0c8b` 的源码修复（Pull 整合方式互斥、多分支 Pull Rebase、批量 Pull 选项、合并按钮零值态、未暂存批量还原、统计卡 radio 语义）做本机试装，**不覆盖 0.3.3 发布产物**；版本仍为 `0.3.3 / build 303`。
- 只替换本机 `/Applications/Moo Fleet.app` 内的 client/server bundle 并重签；安装后主进程 97174 / 后端 97189，端口 `127.0.0.1:26206`，health 200；页面引用 `index-4DmjVgn6.js`。
- 用途：在本机验证上述交互；不作为对外发布版本。

### 0.3.1 构建（2026-11-14）

工作区文件交互与冲突处理改进后的发版（版本 0.3.1 / build 301）。按最新代码重建全平台：macOS arm64/x64 DMG（公证+staple）、Linux x64/arm64 AppImage+deb、Windows x64/arm64 免安装 exe + setup。

| 平台 | 架构 | 文件 | 大小(B) | SHA-256 |
| --- | --- | --- | --- | --- |
| macOS | arm64 | `Moo-Fleet-0.3.1-macos-arm64.dmg` | 46,751,808 | `bfafebc05703d03ed790c07d2934fd8cb46b375d69d4fb9093d7548af180d064` |
| macOS | x64 | `Moo-Fleet-0.3.1-macos-x64.dmg` | 49,061,395 | `f5a5ed74fafe0ee29080370efd6027c689cd48fc9350d74858a0233bfe8b2e4e` |
| Linux | x64 | `Moo-Fleet-0.3.1-linux-amd64.deb` | 100,007,544 | `e16860677bf56a0be0bed08be43d49a44ab95288209359aa2c32f800fec2ad4c` |
| Linux | x64 | `Moo-Fleet-0.3.1-linux-x86_64.AppImage` | 99,336,141 | `d8430d1796e61ba59fccd6c3aaf892f2114d70bb4251561db29e85fe40ebf6a4` |
| Linux | arm64 | `Moo-Fleet-0.3.1-linux-arm64.deb` | 95,071,088 | `8d18a490ecd27921b2e6320476bebb584efe3e7079912c51fe5a890983634d1c` |
| Linux | arm64 | `Moo-Fleet-0.3.1-linux-arm64.AppImage` | 93,837,645 | `74248e6fac7ed977d4879b6e617aa82ac8c4bf18be48ab0fca5726de8fcffc99` |
| Windows | x64 | `Moo-Fleet-0.3.1-windows-x64-setup.exe` | 113,195,918 | `451868cae4f7d82b739e61c619fdaa983229a72974dfe02bc3a2624a9b8754ba` |
| Windows | x64 | `Moo-Fleet-0.3.1-windows-x64.exe` | 102,711,017 | `167f73469b93af8318c83a9db70902eb036f84ce4f2374ed64545a1e7f7c62c5` |
| Windows | arm64 | `Moo-Fleet-0.3.1-windows-arm64-setup.exe` | 107,728,917 | `db63fa4b1da3c4c3778c1aadd4eb3cabdd7e164e5ddaa8594b2e14ed90a31ae3` |
| Windows | arm64 | `Moo-Fleet-0.3.1-windows-arm64.exe` | 98,034,243 | `cf922adf0340365c60553c087b0e012caf7ad9c9951d1f217204a6d4403ddb67` |

- 门禁：`bash scripts/verify-build.sh` 10 件大小/SHA 全过 + macOS 两 DMG spctl accepted + stapler；`verify:feedback 0.3.1` 10 件全部带 Token。
- 清单 `release/Moo-Fleet-0.3.1-artifacts.json`、`release/SHA256SUMS-0.3.1.txt`。
- tag `v0.3.1`（fa87b24）已推 origin+github。


### 0.3.2 构建（2026-11-15）

合并目标分支可选 + 5 项优化后的发版（版本 0.3.2 / build 302）。

| 平台 | 架构 | 文件 | 大小(B) | SHA-256 |
| --- | --- | --- | --- | --- |
| macOS | arm64 | `Moo-Fleet-0.3.2-macos-arm64.dmg` | 46,781,653 | `5df77191b4fb7e8d9c4b6c867359072a7a945e0eb2a855d0315f3ee9a390a161` |
| macOS | x64 | `Moo-Fleet-0.3.2-macos-x64.dmg` | 49,014,950 | `0b6993d6948489fa63f60764896e18fd9de6743c71d8d50de5ac9a4cd82023dc` |
| Linux | x64 | `Moo-Fleet-0.3.2-linux-amd64.deb` | 100,008,128 | `d6f003ceacf1635b85bf9a5d2db09691d8b98ec4b713228e34119b931bdddf21` |
| Linux | x64 | `Moo-Fleet-0.3.2-linux-x86_64.AppImage` | 99,336,021 | `7a23048e98594abdc018c13aa8a777fec9b78c99d779cc00a0a58750afc4c1a4` |
| Linux | arm64 | `Moo-Fleet-0.3.2-linux-arm64.deb` | 95,071,728 | `60aa7c16cd036b41b80120e944403c6c5bcf9eb208326026232a5a793c3ea7a1` |
| Linux | arm64 | `Moo-Fleet-0.3.2-linux-arm64.AppImage` | 93,837,478 | `e1dbd4e35f4a942979db2f33fdb96df730d04c2d688a90100a59e3f5e4ea9475` |
| Windows | x64 | `Moo-Fleet-0.3.2-windows-x64-setup.exe` | 113,196,805 | `a8e00525d1744b9adb0b03dda78e7177b8b70c5d42d9cec2d92afdc525beef8f` |
| Windows | x64 | `Moo-Fleet-0.3.2-windows-x64.exe` | 102,714,169 | `c1068145fb4542bb652d41490fcbf9d83beeaa86b54e69f10ca84decf6f731d8` |
| Windows | arm64 | `Moo-Fleet-0.3.2-windows-arm64-setup.exe` | 107,730,011 | `a65342632272d0318fbf15f2ce61d015805e1d683f0bd29c39a88eb5a495e79a` |
| Windows | arm64 | `Moo-Fleet-0.3.2-windows-arm64.exe` | 98,036,375 | `e80ecfe20715b7ee480ca16b61e5aace775d517f047bfdc603a8ee53b8939f1c` |

- 门禁：`verify-build.sh` 10 件全过 + macOS spctl/stapler；`verify:feedback 0.3.2` 10 件全带 Token。
- 清单 `release/Moo-Fleet-0.3.2-artifacts.json`、`SHA256SUMS-0.3.2.txt`；tag `v0.3.2`（48db76f）。
- 公证踩坑：arm64 首次 `HTTPClientError.connectTimeout`（Apple 上传瞬时超时），重跑即 Accepted；x64 一次过。

## 1. 环境

- macOS + Node.js
- macOS 打包脚本：`scripts/build-macos-app.sh`
- Windows/Linux：`scripts/build-desktop-app.sh`，可选 `--x64` / `--arm64`

## 2. 构建

```bash
npm run build
MOO_FLEET_MAC_ARCH=arm64 MOO_FLEET_NOTARIZE=0 zsh scripts/build-macos-app.sh
MOO_FLEET_MAC_ARCH=x64   MOO_FLEET_NOTARIZE=0 zsh scripts/build-macos-app.sh

MOO_FLEET_DESKTOP_ARCH=x64   zsh scripts/build-desktop-app.sh win
MOO_FLEET_DESKTOP_ARCH=arm64 zsh scripts/build-desktop-app.sh win
MOO_FLEET_DESKTOP_ARCH=x64   zsh scripts/build-desktop-app.sh linux
MOO_FLEET_DESKTOP_ARCH=arm64 zsh scripts/build-desktop-app.sh linux
```

## 3. 最近构建

### 本地试用构建（2026-11-19 第三轮，提交图搜索字段与色槽，未发布）

第二轮 review 后的收尾（搜索字段、色槽、空标题），版本沿用 0.3.5 / build 305。

- 搜索字段：提交图搜索支持「标题 / 作者 / SHA 前缀」，与提交历史共用服务端参数；头部新增字段选择器，窄窗口下搜索框按 clamp(140px, 18vw, 240px) 收窄，1024 下不溢出。
- 泳道色槽从 8 扩到 16（8 基色 + 8 个提亮变体），降低上百条泳道时相邻泳道同色的概率。
- 空提交说明（--allow-empty-message）不再让整页历史读取失败，列表显示「（无提交说明）」占位。
- 产物核对：主进程 40489 / 后端 41608 监听 `127.0.0.1:26885`，`/api/health` 200；页面引用 `index-ChbmCIU-.js`；client 与仓库 `dist/client` 一致、server 与 `dist-mac/server/index.cjs` 一致；`codesign --verify --deep --strict` 通过、无 quarantine。
- 验证：`typecheck`、全量单测（单 worker）**152 文件 / 1558 项全过**、`verify-commit-graph.mjs` **29/29**（新增作者字段搜索、切回标题两条断言）。
- 未执行：`verify-build.sh`、公证、发布。

### 本地试用构建（2026-11-19 第二轮，提交图边界修复，未发布）

提交图第二轮 review 的三处修复，版本沿用 0.3.5 / build 305。服务端与客户端都有改动。

- 空仓库：unborn HEAD 下按分支请求提交历史会误报「分支不存在」，现在返回空页（`listCommitPage` 先看 HEAD 是否存在），补了单测。
- 刷新/后台 Fetch：保留已加载行数（单页 100，按页补到原数量、最多 1000），深读 500/1000 行时不再缩回 100 行、滚动跳走；补了 hook 单测。
- 密集列宽：连线圆角半径跟随 |dx|/2 收（下限 0.2px），避免亚像素回折；同步修正注释。
- 产物核对：主进程 39075 / 后端 40109 监听 `127.0.0.1:19272`，`/api/health` 200；页面引用 `index-CngqPM2D.js`；client 与仓库 `dist/client` 一致、server 与 `dist-mac/server/index.cjs` 一致；`codesign --verify --deep --strict` 通过、无 quarantine。
- 验证：`typecheck`、全量单测（单 worker）**152 文件 / 1557 项全过**、`verify-commit-graph.mjs` **27/27**。
- 未执行：`verify-build.sh`、公证、发布。

### 本地试用构建（2026-11-19，提交图优化，未发布）

按「提交图」这轮优化（汇入列悬空线、跨列圆角拐弯、泳道配色、引用折叠、列宽自适应）做本机试用安装；版本沿用 0.3.5 / build 305，未改号。服务端 bundle 同步重建（提交列表带父提交与分支字段），客户端是主要改动。

- 做法：`npm run build:client` + `npm run build:server:mac` → 同卷 `.Moo Fleet.app.staging` 里替换 `Contents/Resources/app/dist/client` 与 `dist/server/index.cjs`，原子 `mv` 换包、不保留 `*.backup-*` → Developer ID 重签 `runtime/node`（`Node.entitlements`、`--options runtime --timestamp`）与 App 本体。
- 产物核对：`codesign --verify --deep --strict` 通过；`Info.plist` 为 0.3.5 / 305；安装后 client 与仓库 `dist/client` 用 `diff -rq` 一致、server 与 `dist-mac/server/index.cjs` 用 `cmp` 逐字节相同；无 `com.apple.quarantine`；主进程 80539 / 后端 80544 监听 `127.0.0.1:19573`，`/api/health` 200；页面引用 `index-BYNbhkYE.js`。
- 排序：提交图提供「拓扑序 / 时间序」切换，**默认拓扑序**（合并与旁支成组，便于发现异常合并），时间序作为备选；选择写入 localStorage。实测一个内部 Host 仓库的 `origin/master` 160 条提交：拓扑序 126 条泳道、时间序 4 条，宽度由列宽压缩兜底。
- 跨列连线用「直线 + 圆角拐弯」（半径取满一行 24px）；列宽严格卡在面板宽 36% 以内、**不设最小列宽**（227 条泳道时约 1.8px，<1.5px 时线宽降到 0.7），超过 20 条时整图统一压到 55% 透明度。
- 长历史护栏：自动加载到 1000 行后停止，改为「继续加载更多」按钮（点一次解锁 200 条，之后随滚动自动加载）；1000 行约 3200 条 path、布局 ~9ms。
- 搜索接通服务端：关键词防抖后进入 `query`（标题字段），清空即恢复；搜索状态必须在 `query` 之前声明，否则 immediate watcher 读到未初始化变量会 TDZ 白屏。已有列表时搜索不再清空整页，只让刷新按钮转圈。
- 键盘：↑/↓/PageUp/PageDown/Home/End 只移动焦点（原来每次 ↓ 都顺手 click 跳进提交历史），Enter/空格打开；标签超过 2 个显示 `+N`。
- 验证：`typecheck`、`eslint`、`npm run build` 通过；全量单测（单 worker）**152 文件 / 1555 项全过**；`verify-commit-graph.mjs` **27/27**（含搜索、⌘K、排序切换与默认值、方向键只移焦点）；在安装后的 App 里实际操作：打开一个内部 Host 仓库 → 提交图（默认拓扑序）→ 切 origin/master → 搜索 MCP（40 条匹配）→ 清空恢复 → 时间序/拓扑序互切 → 滚动加载到 500/1000 行（1000 行时出现「继续加载更多」并验证点击后继续加载）→ 窗口缩到 1024 宽核对标题仍可见 → 点提交进历史，并截图核对。
- 未执行：`scripts/verify-build.sh`（发版门禁，要求公证票据）、公证、真实安装 E2E 与任何发布动作。

### 本地试用构建（2026-11-20，工作区丢弃能力，未发布）

按「工作区丢弃能力对齐 Tower」专项（GIT-FLEET-PLAN.md 第 197 节：块级丢弃、丢弃全部本地改动、⌘⇧⌫ 快捷键）做本机试用安装；版本沿用 0.3.6 / build 306，未改号（与已发布 0.3.6 同版本号，内容为新增丢弃能力的本地重建，回滚靠 release/ 里的 0.3.6 DMG）。

- 做法：`npm run build:client` + `npm run build:server:mac` → 同卷 `.Moo Fleet.app.staging` 里替换 `Contents/Resources/app/dist/client` 与 `dist/server/index.cjs`（取自 `dist-mac/server/index.cjs`）→ Developer ID 重签 `runtime/node`（`Node.entitlements`、`--options runtime --timestamp`）与 App 本体 → 原子换包（先把旧包 rename 出位再 mv，**不能**直接 `mv staging 'Moo Fleet.app'`：目标已存在时 staging 会被嵌进旧包根目录，触发 codesign「unsealed contents」——本轮实际踩到并已修正）、不保留 `*.backup-*` → 清除 mv 带上的 `com.apple.quarantine`。
- 产物核对：`codesign --verify --deep --strict` 通过；`Info.plist` 0.3.6 / 306；安装后 client 与仓库 `dist/client` `diff -rq` 一致、server 与 `dist-mac/server/index.cjs` `cmp` 逐字节相同；bundle JS 含「丢弃此块」「备份到系统废纸篓」新文案；无 quarantine；主进程 77914 / 后端 78005（运行新 `index.cjs`）监听 `127.0.0.1:26623`，`/api/health` 200，页面引用 `index-D5QnGHnz.js`。
- 验证：合并前全量单测（单 worker）**152 文件 / 1568 项**通过；`verify-commit-graph.mjs` 修复清空搜索断言竞态后连续两轮 **29/29**；typecheck、`npm run build`、`git diff --check` 通过。
- 未执行：`scripts/verify-build.sh`（发版门禁）、公证、真实安装 E2E 与任何发布动作。

### 本地试用构建（2026-11-17，git 模块加固，未发布）

按 git 模块全面 review 的结论做的一轮加固后本机试用安装；版本沿用 0.3.2 / build 302，未改号。**这次服务端 bundle 有改动**（克隆/runner/失败分类/Fetch-Push 进度），不是纯客户端替换。

- 做法：`npm run build:client` + `npm run build:server:mac` → 同卷 `.Moo Fleet.app.staging` 里替换 `Contents/Resources/app/dist/client` 与 `dist/server/index.cjs`（后者用 `dist-mac/server/index.cjs`），原子 `mv` 换包、不保留 `*.backup-*` → Developer ID 重签 `runtime/node`（`Node.entitlements`、`--options runtime --timestamp`）与 App 本体。
- 产物核对：`codesign --verify --deep --strict` 通过；`Info.plist` 为 0.3.2 / 302；安装后 client `index.html` 与仓库产物一致、server `index.cjs` 与 `dist-mac/server/index.cjs` 逐字节相同；无 `com.apple.quarantine`；最终重装后主进程 81196 / 后端 81246 监听 `127.0.0.1:25625`，`/api/health` 200；页面引用 `index-CJtVK9Eu.js` / `index-DtnwSwrB.css`，服务端 bundle 含进度文案与克隆临时目录标记。
- 本轮修复：克隆改为临时目录 + 原子 rename（失败不再 `rm -rf` 目标）；所有 `git status` 超时放宽到 60s；子进程剔除继承的 `GIT_DIR`/`GIT_WORK_TREE` 等；文件列表 `lstat` 限并发 64；失败分类补 index.lock / 磁盘满 / TLS / 连接 / 权限；Fetch/Pull/Push 用 `--progress` 把「接收对象 45%」写进 operation；双线合并预检目标线 HEAD 只读一次。
- 验证：`typecheck`、`build`、ESLint、`git diff --check` 通过；全量单测 **151 文件 / 1521 项全过**；`actions` / `merge-branches` / `transfer-progress` / `operations/service` 定向用例全过。
- 追加修复（用户反馈「单仓 Push / 多分支 Push 弹窗打开与结束后背景高度跳动」）：运行状态从抽屉头部的独立一行移到标题行内（`.drawer-progress`），反馈条 `.workspace-feedback` 改为浮层（absolute，不再占 flex 列）；隔离浏览器实测：弹窗打开、推送中、结果出现三态下 `.drawer-header` 恒为 64px、`.workspace-body` 恒为 842px，无跳动。
- 同类位置加固：仓库详情的「进行中的操作 / 不在任何分支」提示改为右上方浮层（`.workspace-notice`），不再作为 flex 行顶动工作区；merge 冲突夹具实测 `.workspace-body` = 950 − header − footer，与提示浮层无关。
- Pull 整合口径（用户确认）：保留 Merge（默认）与 Rebase 两种，并新增「只允许快进（分叉则停止）」选项（单仓 Pull / 同步、操作记录重试、批量 Pull、多分支 Pull 弹窗均支持）；服务端 ffOnly 优先于 rebase，分叉直接报「只允许快进」停止，不产生合并提交。同步更新 README / AGENTS / OPERATIONS / GIT-FLEET-PLAN 等文档口径；全量单测 151 文件 / 1524 项全过。
- 统一反馈浮层：仓库舰队 `.fleet-feedback`、设置弹窗 `.setup-feedback`、AI 会话 `.session-feedback` 也改为浮层（`.fleet-toolbar` / `.setup-modal` / `.local-session-workspace` 均建立定位上下文）；`SurfaceNotice` 拆出 `.surface-feedback-inner`，外层只做定位/零高度，视觉仍保持「占满宽度、非卡片、紧接工具栏」的原设计，出现/消失不再顶动列表或页脚。带「发布此分支…」按钮的 `.git-action-blocker` 仍保留占位，避免遮住操作按钮。整页 UI 验收 **395 / 395** 全过。
- 未执行：`scripts/verify-build.sh`（发版门禁，要求公证票据）、真实安装 E2E、公证与任何发布动作。

### 本地试用构建（2026-11-16，仅客户端替换，未发布）

为试「批量 / 单仓操作进行中的就地提示」这轮改动做本机试用安装；版本沿用 0.3.2 / build 302，未改号，服务端 bundle 未变（本轮是纯客户端改动）。

- 做法：`npm run build:client` → 以原子换包替换 `/Applications/Moo Fleet.app/Contents/Resources/app/dist/client`（同卷 `.Moo Fleet.app.staging` + 两次 `mv`，不保留 `*.backup-*`）→ 用 Developer ID 重签 `Contents/Resources/runtime/node`（`Node.entitlements`、`--options runtime --timestamp`）与 App 本体。
- 产物核对：`codesign --verify --deep --strict` 通过；`Info.plist` 为 0.3.2 / 302；安装后 client 与仓库 `dist/client` `diff -rq` 一致；无 `com.apple.quarantine`；最终重装后主进程 36265 / 后端 36374 监听 `127.0.0.1:19489`，`/api/health` 200；运行中页面引用 `index-VXhKTqVw.js` / `index-BFfDdXlD.css`，JS 含「查看进度」、CSS 含 `batch-progress-bar`。
- 验证：`typecheck`、`build`、全量单测 **150 文件 / 1514 项**、pull/merge/merge-inplace **27/28/7** 全过；整页 UI 验收此前在本次改动主体上跑过 **395 项全绿**，最后这轮只改客户端展示，已用 1440/1024 隔离浏览器截图复核。两次复跑整页 UI 均卡在「数据分析-热力图」阶段的既有时序 flake（与本改动无关），未拿到完整汇总。
- 收尾打磨（三次提交的最终形态）：抽屉状态行延迟 160ms 再显示、工具栏批量进度细进度条、顶栏进度播报只保留「开始 / 完成」两个节点。
- 未执行：`scripts/verify-build.sh`（发版门禁，要求公证票据）、真实安装 E2E、公证与任何发布动作。

### 七牛下载入口适配验证（2026-11-13，仅源码）

- 版本沿用 `package.json` 的 0.3.0 / build 300，没有改号。修复 Cloud 哈希入口跳转后安装包丢失扩展名的问题，覆盖 DMG、EXE 与不透明资产 URL 回退三种情况。
- 使用隔离的 Fleet 数据、会话目录执行：下载定向测试 9 项通过；`npm run typecheck` 通过；`npm test` 共 148 个文件、1,492 项通过；`npm run build` 通过，生成 `dist/client` 与 `dist/server/index.js`。Vite 保留大于 500 kB 的 chunk 提示。
- 这是源码验证构建，没有重打 DMG / EXE、安装或发布；下方原有 0.3.0 安装包记录保留，其字节不包含本次修复。后续正式分发需重新出包并记录实际哈希与签名结果。

### 0.2.10 构建（2026-11-12）

版本：0.2.10（macOS / Linux / Windows x64 / Windows ARM64），构建号 210。

| 平台 | 架构 | 文件 | 大小 | SHA-256 |
| --- | --- | --- | --- | --- |
| macOS | arm64 | `Moo-Fleet-0.2.10-macos-arm64.dmg` | 46,725,066 | `58bf20665617102fc3706f290cae32d690ddf72e4a9e32e67123d3be38fc61ef` |
| macOS | x64 | `Moo-Fleet-0.2.10-macos-x64.dmg` | 48,971,954 | `8a96ea9ced02e2b1b002cea95a02ea6e7e96eaad46cebf49e2d4718367796a29` |
| Windows | x64 | `Moo-Fleet-0.2.10-windows-x64-setup.exe` | 113,046,343 | `4989efc7daf9918ad9c3665df19d89952582f49f3dd1cc319b5c7ace432e3d2b` |
| Windows | x64 | `Moo-Fleet-0.2.10-windows-x64.exe` | 102,632,091 | `4d6e8dd1d517a7619fecaa61623d9d1b18b1216433a5233261cdffc8bd723b70` |
| Windows | arm64 | `Moo-Fleet-0.2.10-windows-arm64-setup.exe` | 107,606,386 | `f7ec2fa0ec52563e0f03470b87ff9238bf9983da2224c092e27c57b3d0f0a6a9` |
| Windows | arm64 | `Moo-Fleet-0.2.10-windows-arm64.exe` | 97,947,937 | `0ef9219eec87ce92041661c396fa82b62892a7659d1267985a79fcda6b25d7d7` |
| Linux | x64 | `Moo-Fleet-0.2.10-linux-x86_64.AppImage` | 99,297,913 | `20815387a43d1d6c93a7718efe7f203c82a8eee008375f1f362843dc6b55414c` |
| Linux | x64 | `Moo-Fleet-0.2.10-linux-amd64.deb` | 99,938,620 | `87655264a2b822bc81dc9685224d8499fd2715adc1b01985d6405f3d9a4d27f8` |
| Linux | arm64 | `Moo-Fleet-0.2.10-linux-arm64.AppImage` | 93,759,148 | `2c7f1927873bb7dd9894c845d8d27d6758d1bd7d34a0d02db458da3859a3524b` |
| Linux | arm64 | `Moo-Fleet-0.2.10-linux-arm64.deb` | 94,988,124 | `7c8ce89b5fbf2f6e6f14d1b195a2f93ddd3873ffc821743a72b24c279d415399` |

构建时间：2026-11-12。两个 macOS DMG 均 `status: Accepted` 并完成 staple，`release:verify` 报 `developer-id+notarized`；
`scripts/verify-build.sh`（清单与哈希已随版本升到 0.2.10）逐件核对大小与 SHA-256 并复核 `spctl` + `stapler`。
Windows 包未配置 Authenticode 证书，签名被跳过（沿用既有状态，首次运行会撞 SmartScreen）。
`verify:desktop` 44 项断言全过；`verify:feedback` 10 件产物全部带反馈 Token。
**构建环境提醒**：`build-macos-app.sh` 的公证默认关闭（`MOO_FLEET_NOTARIZE=0`），发版必须显式传
`MOO_FLEET_NOTARIZE=1 MOO_FLEET_NOTARY_PROFILE=moo`，否则只在日志末尾留一行 `Notarization: skipped`，产物仍是「Developer ID 已签名但未公证」。

### 0.3.0 构建（2026-11-13，latest 源码 b33fe39）

版本 **0.3.0 / build 300**。按最新代码（含 `b33fe39` 七牛跳转扩展名修复）重建全部平台：macOS arm64/x64 DMG（公证+staple）、Linux x64/arm64 AppImage+deb、Windows x64/arm64 免安装 exe + setup。

| 平台 | 架构 | 文件 | 大小(B) | SHA-256 |
| --- | --- | --- | --- | --- |
| macOS | arm64 | `Moo-Fleet-0.3.0-macos-arm64.dmg` | 46,743,820 | `cf59aa4b4ac2ef44f1e0f5daff2f3011e20f1e6b979f152960756534914cc1ac` |
| macOS | x64 | `Moo-Fleet-0.3.0-macos-x64.dmg` | 49,043,353 | `636cddcb5f4b9678c06294b4cf96ceb680fdced9bdc03faace3b69b24ec36914` |
| Linux | x64 | `Moo-Fleet-0.3.0-linux-amd64.deb` | 100,005,980 | `b7ab8fa22cf0cab4f4dfecf9c3ff53939a39f416c0aaeafc39a2628a7d91f2a4` |
| Linux | x64 | `Moo-Fleet-0.3.0-linux-x86_64.AppImage` | 99,332,025 | `eeb5289fb51e50f3f9499e53ffbc90543eb4d3f46bdb81c3328e9d49d90e33d6` |
| Linux | arm64 | `Moo-Fleet-0.3.0-linux-arm64.deb` | 95,070,972 | `e5015066b181e1cbec848ac283388ce6849d58dd47d4e6536b477926e8cc51ab` |
| Linux | arm64 | `Moo-Fleet-0.3.0-linux-arm64.AppImage` | 93,837,607 | `a23b6947da214d77064f3647bd32d64d0aa8e66a19ff6edcdb1bf7bcc5afe532` |
| Windows | x64 | `Moo-Fleet-0.3.0-windows-x64-setup.exe` | 113,194,319 | `adb6298335ec9c00f22891d973428f509c65148280f77875895a6b211f8280a9` |
| Windows | x64 | `Moo-Fleet-0.3.0-windows-x64.exe` | 102,711,638 | `98666c52424c83a314fac73a7f40f48cd91316d9d59b969a5fed16b81c4f275b` |
| Windows | arm64 | `Moo-Fleet-0.3.0-windows-arm64-setup.exe` | 107,727,492 | `c852d1ef985460417cc13d4831cd849e4959c9ccbd1c175ac2b8b334b8addac8` |
| Windows | arm64 | `Moo-Fleet-0.3.0-windows-arm64.exe` | 98,034,316 | `ac209e723e4371d22f1ece2477d843d54f4a54cfb3ed6174970fd26918bd51a6` |

- 门禁：`bash scripts/verify-build.sh` 10 件大小/SHA 全过，macOS 两个 DMG `spctl` accepted + `stapler` 通过；`verify:feedback 0.3.0` 10 件产物全部带反馈 Token。
- 产物清单 `release/Moo-Fleet-0.3.0-artifacts.json`、`release/SHA256SUMS-0.3.0.txt` 已按实际文件生成。
- 环境：macOS 公证 profile `moo`；Windows 未配 Authenticode（沿用既有无签名状态）；Linux 在 macOS 交叉构建。构建前清理 stale 并把 build 缓存/旧 DMG 移 `/tmp`；`release/desktop` 指向 `/tmp` 避免占仓库盘。
- 未执行：cloud 后台上传/登记（Filament 浏览器操作）、GitHub Release 上传、官网更新、本地安装。

### 本地验证构建（2026-11-12，未发布）

为试「已合并到 HEAD 但未合并到 upstream 的分支删不掉」的修复，做了一次 arm64 本机试用构建；版本号沿用 0.2.9 / build 209，未递增。

- 产物：`release/Moo-Fleet-0.2.9-macos-arm64.local-test.dmg`，46,732,640 B，SHA-256 `fb96ae7fb0e1aed7c15499f83fe3d3547d1f7e7e3cfb82808df8a6e83d42e0ec`；`release/macos-arm64/Moo Fleet.app` 119 MB / arm64。
- 签名：Developer ID Application，`flags=0x10000(runtime)`，带 Timestamp（2026-11-12），`codesign --verify --deep --strict` 通过。**公证未做**（`MOO_FLEET_NOTARIZE=0`），只可本机试用、不可分发。反馈 Token 已注入打包后的 `dist/server/index.cjs`。
- 已发布的 0.2.9 arm64 公证 DMG 由构建脚本自动移到 `release/.published/` 保护，构建后按 `Moo-Fleet-0.2.9-artifacts.json` 的 sha256 校验并还原到 `release/Moo-Fleet-0.2.9-macos-arm64.dmg`（`50ea2410…0697`）；试用包另存 `.local-test.dmg`，两者不混淆。
- 本机安装：退出旧实例后以原子 rename 替换 `/Applications/Moo Fleet.app`，不建 `*.backup-*` 副本；与构建源逐文件 `diff -rq` 一致、无 `com.apple.quarantine`。启动后主进程 37669 / 后端 37768 监听 `127.0.0.1:27739`，`/api/health` 200，配置目录 4 个文件的 mtime 与 sha256 均未变；运行中的 `index.cjs` 含 `@{upstream}` 新判据。
- 未执行：`npm test` 全量、桌面版构建、`scripts/verify-build.sh`（硬编码 0.2.3 产物且要求公证票据，属发版门禁）、真实安装 E2E、公证与任何发布动作。

### 本地试用构建 · 第二次（2026-11-12 10:08，未发布）

为试「主界面偶发滚不动」与「选中文件保存到 Stash 备份」两项改动，再做一次 arm64 本机试用构建；版本仍为 0.2.9 / build 209，未递增。同名 `.local-test.dmg` 已被本次产物覆盖（首次试用包 SHA `fb96ae7f…b42e0ec` 不再保留）。

- 产物：`release/Moo-Fleet-0.2.9-macos-arm64.local-test.dmg`，46,733,132 B，SHA-256 `c0bfc98f0ae5a4317a739fb82f34b5e208c91077fc10f71e2c7ccb6cead7d673`；`release/macos-arm64/Moo Fleet.app` 119 MB / arm64。
- 签名：Developer ID Application，`flags=0x10000(runtime)`，Timestamp 2026-11-12 10:08:51，`codesign --verify --deep --strict` 通过；**未公证**（`MOO_FLEET_NOTARIZE=0`），仅本机试用、不可分发。反馈 Token 已注入。
- 核对 minify 产物要用保留下来的字面量：`tsup.mac.config.ts` 开了 `minify: true`，`resolveStashPaths` 这类内部函数名在 App 内 CJS 里不存在，不能拿函数名当断言。改查 `fileIds`、`push("--",...)`、`--include-untracked`、`@{upstream}` 与转义后的中文报错；App 内 `dist/server/index.cjs` 与 `dist-mac/server/index.cjs` SHA-256 同字节（`6805c4e3…`），前端 JS/CSS 另核 `.scroll-locked`、`.workspace-group-stash`、新确认文案。
- 本机安装：退出旧实例（原 37669/37768、端口 27739）后原子 rename 替换 `/Applications/Moo Fleet.app`，与构建源逐文件 `diff -rq` 一致、签名有效、无 `com.apple.quarantine`、不建 `*.backup-*`。启动后主进程 2613 / 后端 2756 监听 `127.0.0.1:19598`，`/api/health` 200；配置目录 4 个文件的 mtime 与 sha256 均未变；运行中 bundle 含 `@{upstream}`、`fileIds`、`scroll-locked`、`.workspace-group-stash`。
- 已发布的 0.2.9 arm64 公证 DMG 仍按 `artifacts.json` 校验后还原到原路径（`50ea2410…0697`），与试用包 SHA 不同；`release/.published/` 已清空。
- 未执行：`npm test` 全量、`scripts/verify-build.sh`、真实安装 E2E、浏览器/原生界面验收（1024/1440 px）、公证与任何发布动作。源码改动当时仍在 `feat-partial-stash-20261112` 上未提交。

### 本地试用构建 · 第三次（2026-11-13 08:06，未发布）

为试「多分支 Push（dev + main / dev + master）」做一次 arm64 本机试用构建；版本沿用 0.2.10 / build 210，未递增。

- 产物：`release/Moo-Fleet-0.2.10-macos-arm64.local-test.dmg`，46,750,337 B，SHA-256 `41dc8e0efc7f450fa0bdda953ffbffe88df3bb04d9877a680c20819d3cf873b6`；`release/macos-arm64/Moo Fleet.app` 119 MB / arm64。
- 签名：Developer ID Application，`flags=0x10000(runtime)`，Timestamp 2026-11-13 08:06:42，`codesign --verify --deep --strict` 通过；**未公证**（`MOO_FLEET_NOTARIZE=0`），仅本机试用、不可分发。
- 构建前 `/Volumes/dev` 只剩 66 MiB（100%），先把 `release/desktop/` 下 0.2.9 的 Windows/Linux 八件（772 MB）移到 `/tmp/moo-release-archive/desktop/`（未删除），空间回到 838 MiB 后才构建。下次发版前可原路移回或清理，`/tmp` 不保证留存。
- 核对产物用字面量而非函数名：App 内 `dist/server/index.cjs` 与 `dist-mac/server/index.cjs` SHA-256 同字节（`170a2cdb…15e5a`），含 `push/branches`、`push-branches`、`--porcelain`×15、`symbolic-ref`×8，`--atomic` 与 `--force` 均为 0 次；前端 JS 含「推送多个分支」「被拒或失败的分支」与 `moo-fleet:push-branches`。
- 本机安装：`kill -TERM` 退出旧实例（原 88948/89082、端口 27128，`osascript quit` 无效）后以同卷 `ditto` + 两次 rename 原子替换 `/Applications/Moo Fleet.app`，不建 `*.backup-*`；与构建源 `diff -rq` 一致、签名有效、无 `com.apple.quarantine`。启动后主进程 52849 / 后端 53054 监听 `127.0.0.1:22644`，`/api/health` 200，配置目录 4 个文件 sha256 与 mtime 均未变。
- 装好后实测新接口：`GET /api/repositories/<id>/push/branches` 返回 200，`defaultBranch` 由 `refs/remotes/origin/HEAD` 探测为 `main`，候选逐分支带 blocker（`没有 upstream` / `没有需要推送的提交`）；只读，未向任何真实远端推送。
- 已发布的 0.2.10 arm64 DMG 由脚本保护进 `release/.published/`，核对 SHA 与清单 `58bf2066…61ef` 一致后还原到原路径；`release/.published/` 已清空。
- 未执行：`npm test` 全量、`scripts/verify-build.sh`（发版门禁，含公证票据要求）、真实安装 E2E、公证与任何发布动作。源码改动仍在 `main` 上未提交。

### 本地试用构建 · 第四次（2026-11-13 08:28，未发布）

为试「工作台批量多分支推送（按 当前 / 默认 / dev 三档，一次推多个仓库）」再做一次 arm64 本机试用构建；版本沿用 0.2.10 / build 210，未递增。

- 产物：`release/Moo-Fleet-0.2.10-macos-arm64.local-test.dmg`，46,739,079 B，SHA-256 `6984f49e835a3641700ccf489d141184ec80f432a7abc67cd0af8d1fa7796d72`；`release/macos-arm64/Moo Fleet.app` 120 MB / arm64。
- 签名：Developer ID Application，`flags=0x10000(runtime)`，Timestamp 2026-11-13 08:28:33，`codesign --verify --deep --strict` 通过；**未公证**（`MOO_FLEET_NOTARIZE=0`），仅本机试用、不可分发。
- 构建前 `/Volumes/dev` 只剩 657 MiB。`/tmp` 与 `/Volumes/dev` 不同卷，`mv` 直接报 `EXDEV`；改用 `ditto` 到 `/tmp/moo-release-archive/stale/` 再删源，移走 `.stale-arm64-20261113-080634`（120 MB）与 `.stale-icon-work-20261113-080637`。本次构建又按脚本惯例留下 `.stale-arm64-20261113-082825`（120 MB）与 `.stale-icon-work-20261113-082827`，构建后可用 537 MiB。
- 核对产物用字面量而非函数名：App 内 `dist/server/index.cjs` 与 `dist-mac/server/index.cjs` SHA-256 同字节（`c4afd13b…4654bf4`），含 `push/branches`×2、`push-branches`×6、`--porcelain`×15、`symbolic-ref`×8、`--include-untracked`×3；`--atomic` 0 次；`--force` 2 次全部来自 `git/remote-deletions.ts` 的 `--force-with-lease`，不在多分支推送路径上（`push-branches.ts` 内 force/atomic 均 0 次）。前端 `index-C0tlb0Np.js` 含「推送多个分支」「多分支推送」「moo-fleet:push-branches」。
- 本机安装：`kill -TERM` 退出旧实例（原 52849/53054、端口 26742）后 `ditto` 到 `/Applications/.Moo Fleet.app.staging` 再两次 `mv` 原子替换，不建 `*.backup-*`；与构建源 `diff -rq` 一致、签名有效、无 `com.apple.quarantine`。启动后主进程 54326 / 后端 54587 监听 `127.0.0.1:26742`，`/api/health` 200。
- 装好后只读实测（未向任何真实远端推送）：`GET /api/repositories/<id>/push/branches` 对 `moo-git-fleet` 探测出 `defaultBranch=master`（远端 HEAD 指 master，本地无同名分支 → 跳过理由「远端有默认分支，但本地没有同名分支」）；`POST /api/batches/push-branches/plan` 用 `repositoryIds` 收窄到 2 个仓库，返回 `total=2 / eligible=0`，`modes=current+default+dev`，逐仓给 `targets` 与 `skipped`。该 POST 需 `x-git-fleet-token`（取 `GET /api/session`），缺 token 返回 403「本地会话已失效」。
- 已发布的 0.2.10 arm64 DMG 由脚本保护进 `release/.published/`，核对 SHA 与清单 `58bf2066…61ef` 一致后还原到原路径；`release/.published/` 已清空。
- 未执行：`npm test` 全量、`scripts/verify-build.sh`（发版门禁，含公证票据要求）、真实安装 E2E、向真实远端推送、公证与任何发布动作。源码改动仍在 `main` 上未提交。

### 本地试用构建 · 第五次（2026-11-13 08:37，未发布）

为试「预览清单把有内容可推的排在前面」再做一次 arm64 本机试用构建；版本沿用 0.2.10 / build 210，未递增。

- 产物：`release/Moo-Fleet-0.2.10-macos-arm64.local-test.dmg`，46,739,322 B，SHA-256 `e3cb89e3780bf788cb715805ac006a12ce6046d94d4c02443d1b99a35c3791dd`；`release/macos-arm64/Moo Fleet.app` 119 MB / arm64。签名同上（Developer ID，未公证）。
- 改动只在服务端预检：`git/push-branch-selection.ts` 新增 `pushableFirst()`，`pushBranchesPlan` 的 `branches` 与 `/api/batches/push-branches/plan` 的 `repositories` 都按「可推的在前、同组内保持原顺序」返回；两个契约的注释写明这只是展示顺序。
- 空间异常（**下次构建要先看这一条**）：`/Volumes/dev` 只剩 535 MiB 时清掉 340 MB 的 `release/.stale-*`，`df` 一点没涨；再用 `mkfile 200m` 写一个探针 —— 写入后剩 335 MiB，`rm` 后隔 10 秒仍是 335 MiB。也就是说这个卷在接近满时会话下**不回收已删除空间**（`diskutil` 显示无快照、无 purgeable，`diskutil apfs listSnapshots` 也为空）。最终把已发布的 `release/desktop` 八件（772 MB）与 0.2.9 的两个 DMG、`release/macos-x64`（123 MB）一并 `ditto` 到 `/tmp/moo-release-archive/` 后删源，构建才在 335 MiB 上跑通。还原路径：`/tmp/moo-release-archive/{desktop-0.2.10/desktop, dmg, macos-x64/macos-x64, stale}`。
- 核对：`dist/server/index.cjs` 与 `dist-mac/server/index.cjs` 同字节；前端 hash 未变（排序是纯服务端改动）。
- 本机安装：`kill -TERM` 退出旧实例（46897 前的 54326/54587、端口 26742）后同上次的 `ditto` + 两次 `mv` 替换；与构建源 `diff -rq` 一致、签名有效、无 quarantine。新实例主进程 46687 / 后端 46897 监听 `127.0.0.1:27895`，`/api/health` 200。
- 装好后实测排序（只读，未推送）：`POST /api/batches/push-branches/plan` 对全部 66 个仓库返回 `eligible=9`，前 9 行全部有 `targets`、第 10 行起全部没有，线性可验；单仓 `GET .../push/branches` 也变成 `✓dev ✗fix-mcp-comment-validation ✗main`（moo-cloud-cli）、`✓dev ✓master ✗fix/cloud-nightly`（wisdomcity）。
- 已发布的 0.2.10 arm64 DMG 同样核对 `58bf2066…61ef` 后还原。
- 验证范围：`npm run typecheck`、改动文件的 `eslint`、`npm test` 全量 **143 文件 / 1436 项全绿**（新增 4 项：单仓分支排序 1、批量清单排序 1、`pushableFirst` 2）；变异验证过（把两处 `pushableFirst` 换回原数组后，两个新用例分别失败）。`scripts/verify-build.sh`、真实安装 E2E、向真实远端推送、公证与任何发布动作都未执行。源码改动仍在 `main` 上未提交。

### 本机就地替换 · 第六次（2026-11-13 08:45，未打包 DMG）

为修「档位胶囊选中态没有高亮」做的一次本机更新。**这次没有走 `build-macos-app.sh`，也没有产出新 DMG**：`/Volumes/dev` 只剩 179 MiB，且删除文件后空间不回收（见第五次记录与 `NOTES.md`），`hdiutil` 建镜像的峰值放不下。

- 做法：`npm run build:client` → `ditto dist/client` 覆盖 `/Applications/Moo Fleet.app/Contents/Resources/app/dist/client` → 用同一个 Developer ID 依次重签 `Contents/Resources/runtime/node`（带 `Node.entitlements`、`--options runtime`、`--timestamp`）与 App 本体 → `codesign --verify --deep --strict` 通过，`Timestamp=Nov 13, 2026 at 08:45:34`，无 `com.apple.quarantine`。
- 版本仍是 0.2.10 / build 210（未递增）。服务端 bundle 未改动，本轮只有前端资产（`index-CNnsW_0Q.css` / `index-D2PqZ7LI.js`）。
- 验证：运行中的 App 在 `127.0.0.1:20156` 提供 `assets/index-CNnsW_0Q.css`，其中含 `.batch-push-mode[data-active=true]{…background:var(--color-brand);color:var(--color-brand-ink)}`；`/api/health` 200。视觉上在真实浏览器里逐档点过：选中为品牌绿实底 + 深色字，取消勾选回到描边胶囊。
- 注意：`release/` 现在只有两个已发布 DMG（`0.2.10` arm64 / x64）。本轮 App 与上一版 `.local-test.dmg` 都在 `/tmp/moo-release-archive/`，仓库内暂时没有可复现的试用包；要恢复得等卷腾出空间后重跑完整构建。
- 未执行：`scripts/verify-build.sh`、真实安装 E2E、公证、发布。源码改动仍在 `main` 上未提交。

### 本机就地替换 · 第七次（2026-11-13 09:00，未打包 DMG）

review 后的一轮修复（失败后无法重试、批量丢失预览快照、分支上限只在服务端、重复远端 ref 等）。同样**不走 `build-macos-app.sh`**：卷只剩 174 MiB。

- 做法：`npm run build:client` + `npm run build:server:mac`（产出 `dist/client` 与 `dist-mac/server/index.cjs`）→ `ditto` 覆盖 `.../app/dist/client`、`cp` 覆盖 `.../app/dist/server/index.cjs` → 重签 `runtime/node` 与 App，`Timestamp=Nov 13, 2026 at 09:00:20`，`codesign --verify --deep --strict` 通过，无 quarantine。
- 版本仍是 0.2.10 / build 210。服务端 bundle `b30454a6…482287`，前端 `assets/index-4DaQvUZO.js`。
- 验证：`/api/health` 200（`127.0.0.1:20343`）；11 个分支的请求返回「请求参数无效：branches 一次最多推送 10 个分支」（改前是英文 zod 原文）；66 仓批量预检 1.52s、`eligible=4`（比两小时前的 9 掉下来是因为那几个仓已经被推过）；真实浏览器里两个弹窗都正常渲染，排序、档位胶囊、跳过原因文案都在。
- 未执行：`scripts/verify-build.sh`、真实安装 E2E、向真实远端推送、公证、发布。源码改动仍在 `main` 上未提交。

### 本机就地替换 · 第八次（2026-11-13 09:21，未打包 DMG）

自动 Fetch 让路给用户操作（详见 `NOTES.md`）。卷只剩 171 MiB，仍旧不走 `build-macos-app.sh`。

- 做法：`npm run build:client` + `npm run build:server:mac` → `ditto` / `cp` 覆盖 App 内 `dist/client` 与 `dist/server/index.cjs` → 重签 `runtime/node` 与 App，`Timestamp=Nov 13, 2026 at 09:21:03`，`codesign --verify --deep --strict` 通过，无 quarantine。
- 版本仍 0.2.10 / build 210。前端 `assets/index-DwtK16q8.js`，服务端 bundle `d2b0db2d…778893`（与 `dist-mac` 同字节）。
- 同时把本机 `config/repositories.yaml` 的 `networkConcurrency` 从 3 提到 8（原子写入、权限仍 0600，原文件备份为 `repositories.yaml.bak-concurrency`）。实测 66 仓全量 fetch 从 **23.3s 降到 10.1s**。
- 真机验证（`127.0.0.1:27260`）：先起后台 fetch，800ms 后起一个 8 仓前台 fetch → 前台 **1.7s 全成功、0 条「已有 Git 操作」**；后台让路 56 条、`interrupted=true`。DOM 对照：后台批次跑着时四个批量按钮 `disabled=false`，前台批次跑着时仍是 `disabled=true`（回归对照）。
- 未执行：`scripts/verify-build.sh`、真实安装 E2E、向真实远端推送、公证、发布。源码改动仍在 `main` 上未提交。

### 本机就地替换 · 第九次（2026-11-13 09:29，未打包 DMG）

接在第八次之后：真机验证时发现批次计数会按「最近 100 条操作」重算（66 仓批次显示成 34/66、`interrupted` 一起丢），改完重出服务端 bundle 再替换一次。

- 服务端 bundle `dist-mac/server/index.cjs` 重建并覆盖，重签 `runtime/node` 与 App，`codesign --verify --deep --strict` 通过；前端未变（仍 `index-DwtK16q8.js`）。
- 验证（`127.0.0.1:25272`）：让路一跑仍是前台 8/8 全成功、0 冲突、后台 56 条让路 `interrupted=true`；随后跑满一批 66 仓（9.4s），内存操作已截断到 100 条，三条批次记录仍分别是 66/66、8/8、66/66，`background` / `interrupted` 都在。

## 4. 验证

```bash
hdiutil verify release/Moo-Fleet-0.2.3-macos-arm64.dmg
npm test
```

- 不要上传 `Moo-Fleet-0.2.1-windows-setup.exe` 这类不带架构的混合产物。
- Windows/Linux 每个架构单独上传。

两个 macOS dmg 都必须 `spctl accepted` 且 `stapler validate` 通过；未公证不得发布。

## 反馈 Token

Token 来源：开发机 `/Volumes/dev/build_tokens` 中的 `moo-git-fleet 反馈 token`。明文只用于构建，不提交、不复制到仓库。

**已接入。** 链路：

```
build-macos-app.sh / build-desktop-app.sh   解析该段 → export MOO_FLEET_FEEDBACK_TOKEN
tsup.defines.ts                             define 成 __FEEDBACK_TOKEN__（三个 tsup 配置共用）
server/system/feedback-feed.ts              以 Authorization: Bearer <token> 发给 c.mooeen.com
```

- 反馈 Token 按软件所属项目校验；普通用户新建软件默认强制携带 Token。旧软件只有尚未结束过渡期时才可能允许缺省，发布时不能依赖该例外，见 [Cloud 反馈契约](../../moo-scaffold-cloud/docs/FEEDBACK.md)。
- 构建脚本取不到 Token 打印警告但不阻断。**发版构建不能出现那行警告。**
- 警告写在 stderr，`| tail` 之类的管道很容易把它吞掉，所以别靠肉眼：发版前跑
  `npm run verify:feedback`（`scripts/verify-feedback-token.sh`）。它对着**最终产物**逐件解开
  `dist/server/index.cjs` 并 `grep -F` 那串 token——DMG 走 `hdiutil attach`，deb 走 `ar` + `tar`，
  AppImage 与 NSIS 走 7-Zip。全部命中退出 0，缺一件退出 1，读不到 token 退出 2，token 内容不打印。
  已写进 `AGENTS.md` 的构建与产物一节，作为发版门禁。
- `MOO_FLEET_BUILD_TOKENS` 可把凭据文件指到别处（CI 或换机时）。
- 手工验证不必重新打包：`MOO_FLEET_FEEDBACK_TOKEN=<token> npm run dev`。环境变量优先于编译进 bundle 的值，`npm start` 也一样。
- Token 写入源码、`package.json`、构建产物说明或提交历史一律不允许；排查时也别把它打进日志。

### 本机就地替换 · 第十次（2026-11-13 09:40，未打包 DMG）

自动 Fetch 的调度等待（到期空等、冷启动吞一轮、补跑 2 分钟、两处 refetch 占住按钮）。卷只剩 167 MiB，仍不走 `build-macos-app.sh`。

- 做法：`npm run build:client` + `npm run build:server:mac` → `ditto` 覆盖 `.../app/dist/client`、`cp` 覆盖 `.../app/dist/server/index.cjs` → 重签 `runtime/node` 与 App（Developer ID: Charsen Fung S967RUU99W），`codesign --verify --deep --strict` 通过，无 quarantine。
- 版本仍 0.2.10 / build 210。前端 `assets/index-C8y21_j-.js` + `index-DpmkkCzV.css`；服务端 bundle `012e284e5e4bb595…`（App 内与 `dist-mac` 同字节）。
- 替换时应用在运行：`osascript quit` 报权限违例（-10004），改用 `kill -TERM`；只杀 node 子进程（96635）不够，主进程（96623）仍在且不会重启服务，必须连主进程一起退。
- 验证：重启后服务在 `127.0.0.1:21171`，`/api/health` 200；`/` 引用的新 js 可取到（730213B），包内含新增文案「即将开始」；`/api/settings/profile` 的 `autoFetchIntervalMinutes=30`，最近一轮 fetch 是 09:30:29（本地）。
- 未执行：`scripts/verify-build.sh`、真实安装 E2E、向真实远端推送、公证、发布。源码改动仍在 `main` 上未提交。

### 本机就地替换 · 第十一次（2026-11-13 10:36，未打包 DMG）

新增「双线合并」批量功能。卷只剩 167 MiB，仍不走 `build-macos-app.sh`。

- 做法：`npm run build:client` + `npm run build:server:mac` → `ditto` 覆盖 `.../app/dist/client`、`cp` 覆盖 `.../app/dist/server/index.cjs` → 顺手删掉 assets 里三个未被 `index.html` 引用的旧 `index-*.js/css` → 重签 `runtime/node` 与 App，`codesign --verify --deep --strict` 通过。
- 版本仍 0.2.10 / build 210。前端 `assets/index-B6fCg1rL.js` + `index-DadXHNBQ.css`；服务端 bundle `931f05a41f8000de…`（App 内与 `dist-mac` 同字节）。
- 验证：重启后服务在 `127.0.0.1:24101`，`/api/health` 200；`/` 引用新 js，包内含「双线合并」「只做本地合并，不推送」。`POST /api/batches/merge-branches/plan` 对 66 个真实仓库只读预检 **0.94s** 返回 13.6 KB：1 个可合、59 个无可合分支、6 个工作区脏被跳过。
- 未执行：对真实仓库执行合并（写操作，会让用户仓库产生 merge commit）、`scripts/verify-build.sh`、真实安装 E2E、公证、发布。源码改动仍在 `main` 上未提交。UI 弹窗未做真实渲染验证（本机缺屏幕录制/辅助功能权限，无头 Chrome 在此环境起不来）。

### 本机就地替换 · 第十二次（2026-11-13 10:50，未打包 DMG）

双线合并补单仓入口（操作栏「合并」+ 无 upstream 提示条「合回双线…」），并放开「站在 dev / main 上不能发起」的限制。卷仍只剩 167 MiB，继续走就地替换。

- 做法：`npm run build:client` + `npm run build:server:mac` → `ditto` 覆盖 `.../app/dist/client`、`cp` 覆盖 `.../app/dist/server/index.cjs` → 删掉 assets 里两个未被引用的旧 `index-*` → 重签 `runtime/node` 与 App，`codesign --verify --deep --strict` 通过。
- 版本仍 0.2.10 / build 210。前端 `assets/index-CFvHcCxh.js` + `index-DJedaSXl.css`；服务端 bundle `500e2e25a7c4bbde…`（App 内与 `dist-mac` 同字节）。
- 验证：重启后服务在 `127.0.0.1:24570`，`/api/health` 200；`/` 引用新 js，包内含「合回双线」「把本仓所有非 dev / main 的本地分支合回两条线」。单仓预检 `{"repositoryIds":["shuhe-apple-…"]}` 返回 dev 合并提交 + main 快进；`shuhe`（脏工作区）返回「工作区有未提交改动」。
- 未执行：真实合并（写操作）、`scripts/verify-build.sh`、安装 E2E、公证、发布。UI 仍无真实渲染截图（本机无屏幕录制/辅助功能权限，headless Chrome 在此环境起不来，内置浏览器 DOM 快照为空）。源码改动仍在 `main` 上未提交。

### 本机就地替换 · 第十三次（2026-11-13 11:58，未打包 DMG）

为试「多分支拉取（Pull 右侧 `⌄`）」「单仓/工作台合并图标统一为 GitMerge」「三套批量弹窗文案对齐」做一次本机试用更新。卷 `/Volumes/dev` 仍只剩 127 MiB，仍不走 `build-macos-app.sh`（不出 DMG）。

- 做法：从 `/Volumes/dev/build_tokens` 取 `moo-git-fleet` 段导出 `MOO_FLEET_FEEDBACK_TOKEN`（44 字符，产物已注入）→ `npm run build:client` + `npm run build:server:mac` → `ditto dist/client` 覆盖 App 内 `dist/client`、`cp dist-mac/server/index.cjs` 覆盖 `dist/server/index.cjs` → 删掉 assets 里两个未被引用旧 `index-*`（`index-CFvHcCxh.js` / `index-DJedaSXl.css`）→ 重签 `runtime/node`（Node.entitlements + `--options runtime --timestamp`）与 App 本体，`codesign --verify --deep --strict` 通过。
- 版本仍 0.2.10 / build 210（未递增）。前端 `assets/index-BAeiz_xI.js` + `index-DfcUHEef.css`；服务端 bundle `294a3c36c8c23ab1f045460feeefec588c6f6f9508a414d7610bebdca09f3cab`（App 内与 `dist-mac` 同字节）。签名 `Developer ID Application: Charsen Fung (S967RUU99W)`，`Timestamp=Nov 13, 2026 at 11:58:18`，无 `com.apple.quarantine`。
- 本机安装：`kill -TERM` 退出旧实例（原主 76243 / node 76288、端口 25734）后 `ditto` + `cp` 覆盖，重签，不建 `*.backup-*`；与构建源 `diff -rq` 客户端逐字节一致。
- 启动校验：新实例主进程 6703 / 后端 6730 监听 `127.0.0.1:18736`，`/api/health` 200；`/` 引用 `index-BAeiz_xI.js`，其中含「多分支拉取」「批量拉取多个分支」「条合并」「可拉取的仓库」「双线合并」；`~/Library/Application Support/Moo Fleet` 下 95 个文件 sha256 与替换前**完全一致**。
- 本轮验证：`npm test` 全量 **1476 项全绿**、`npm run build` 成功、`vue-tsc`/`tsc`/eslint 通过；新增真机脚本 `scripts/ui-verify/verify-batch-merge.mjs`（21 项）与 `verify-batch-pull.mjs`（25 项）均全过。
- 未执行：`scripts/verify-build.sh`（发版门禁）、真实安装 E2E、公证、任何发布动作；源码改动仍在 `main` 上未提交。

### 本机就地替换 · 第十四次（2026-11-13 12:08，未打包 DMG）

在第十三次基础上加「合并后删除已合并的任务分支」可选项，并简化无 upstream 提示条与双线合并弹窗文案。卷仍只剩 127 MiB，仍走就地替换。

- 版本仍 0.2.10 / build 210（未递增）。前端 `assets/index-DIfLBGWb.js` + `index-ChR1Q2RB.css`；服务端 bundle `9b6f8a8d562291e5f2da9cd594eaa493dee708a0089bc681b2b4685a28a7cc54`（App 内与 `dist-mac` 同字节）。签名 `Developer ID Application: Charsen Fung (S967RUU99W)`，`codesign --verify --deep --strict` 通过，无 `com.apple.quarantine`。
- 实现：`batchRequestSchema.deleteMergedBranches`（仅 merge-branches 用）→ `/api/batches` → `mergeBranchesIntoLines` 内 `cleanupMergedBranches`；只删 `merge-base --is-ancestor` 对**每一条**目标线都成立的非双线分支（`git branch -D`，此时提交已全部可达、不丢内容），没合过去的保留并记入 `deleteSkipped`；原分支被清理则落到第一条目标线。结果新增 `deletedBranches` / `deleteSkipped`，summary 追加「已删除 N 条已合并分支」。
- 验证：`npm test` **1479 项全绿**（新增 3 例：清理单元 2、清理接口 1）；`npm run verify:ui:merge` **24 项全过**（新增：选项默认不勾、可勾选、真删 `feature` 并落到 `dev`）；`vue-tsc`/`tsc`/eslint 通过。重启后新实例后端 pid 47880 监听 `127.0.0.1:19521`，`/api/health` 200；`~/Library/Application Support/Moo Fleet` 95 个文件 sha256 与替换前一致。
- 未执行：`scripts/verify-build.sh`、真实安装 E2E、公证、任何发布动作；源码改动仍在 `main` 上未提交。

### 本机就地替换 · 第十五次（2026-11-13 12:12，未打包 DMG）

去重：单仓「无 upstream」提示条里的「合回双线…」与顶部工具栏「合并」是同一个动作（都 `openRepositoryMerge`），删掉提示条里那个多余的，只保留顶部入口；提示文案改为「之后用顶部「合并」合回双线」。只改前端，服务端 bundle 不变（仍 `9b6f8a8d…`）。

- 版本仍 0.2.10 / build 210。前端 `assets/index-CTXrcKzO.js` + `index-ChR1Q2RB.css`；重签 `runtime/node` 与 App，`codesign --verify --deep --strict` 通过，无 quarantine。
- 验证：`vue-tsc` / eslint 通过；重启后新实例后端 pid 96676、端口 27376，`/api/health` 200；运行中前端「合回双线…」计数 0、「之后用顶部「合并」合回双线」计数 1。
- 未执行：`scripts/verify-build.sh`、真实安装 E2E、公证、发布；源码改动仍在 `main` 上未提交。

### 本机就地替换 · 第十六次（2026-11-13 12:18，未打包 DMG）

支持「没有可合并内容（已同步）也能只做清理」：合并弹窗里已同步但有遗留已合并分支的仓库，默认灰掉并提示可勾选清理；勾选「合并后删除已合并的任务分支」后变为可选，执行后删掉这些分支并**切到主分支（main / master）**。这样「活已经合完了、只想清分支」不再无路可走。

- 版本仍 0.2.10 / build 210。前端 `assets/index-CAnmXuVQ.js`（CSS 沿用 `index-ChR1Q2RB.css`）；服务端 bundle `70e4ee961013dda96df2f1bc87a3c4cc5424786abe0b94bc5e73c2c4287cc6b8`（App 内与 dist-mac 同字节）。Developer ID 重签，`codesign --verify --deep --strict` 通过，无 quarantine。
- 实现：`BatchMergeRepositoryPlan.mergedBranches`（已完整合进每条目标线的非双线分支）；弹窗按 `sources.length>0 || (勾选清理 && mergedBranches>0)` 判定可选；`mergeTargets.sources` 允许为空（配合 `deleteMergedBranches`）；服务端 `sources` 为空且未勾删时跳过、勾删则只清理；清理落点优先主分支（main/master），无主分支才退到 dev；只清理也算「有产出」，批次不记跳过。
- 验证：`npm test` **1481 全绿**（新增 2 例：无内容可合并的清理单测/接口各 1）；`verify:ui:merge` **27 项全过**（新增：已同步仓默认灰掉+提示、勾选后可选并显示可清理数、确认按钮报清理规模、两仓都清理并切 main）。
- 重启后新实例后端 pid 97245 监听 `127.0.0.1:26261`，`/api/health` 200；运行中前端含「已同步，可清理」。
- 未执行：`scripts/verify-build.sh`、真实安装 E2E、公证、发布；源码改动仍在 `main` 上未提交。

### 本机就地替换 · 第十七次（2026-11-13 12:25，未打包 DMG）

两个体验改进：① 设置里「浏览」选完扫描根目录即刻添加（不用再点「添加目录」）；② 检查更新支持**应用内下载**（服务端流式下载 + 进度条 + 完成后打开安装包/在访达显示），不再只能跳浏览器。

- 版本仍 0.2.10 / build 210。前端 `assets/index-BBRn_Qkp.js` + `index-B3Bie4a2.css`；服务端 bundle `4fab2dd1126b74282d117912698b8b0af47a1fda6e19ea13487c692bde68e6f5`（App 内与 dist-mac 同字节）。Developer ID 重签，`Timestamp=Nov 13, 2026 at 12:25:31`，`codesign --verify --deep --strict` 通过，无 quarantine。
- 新增：`server/system/update-download.ts` + 三个路由 + 契约 `UpdateDownloadStatus` + 组件 `UpdateDownloadControl.vue`（顶栏面板与设置页共用）。
- 验证：`npm test` **1487 全绿**（新增 update-download 6 例：URL 白名单、文件名防穿越、本地 HTTP 流式下载落盘、拒绝非白名单）；`vue-tsc`/`tsc`/eslint 通过。装后冒烟：`POST /api/update/download` 对 `https://evil.example.com/x.dmg` 返回 400「更新下载地址不被允许」，`GET .../status` 正常；运行中前端含「下载更新/打开安装包/在访达中显示」。
- 重启后新实例后端 pid 84859 监听 `127.0.0.1:22949`，`/api/health` 200。
- 未执行：完整真机点击下载一个真实新版本安装包（当前无 0.2.11 产物）、`scripts/verify-build.sh`、公证、发布；源码改动仍在 `main` 上未提交。

### 本机就地替换 · 第十八次（2026-11-13 12:30，未打包 DMG）

修正「合并」工具栏数字与弹窗排序：粗判把 66 仓里 58 个「通过硬条件」的仓都算进去，实际有源分支可合并只有 2 个；且纯清理仓排在真正可合并仓前面。

- 排序：`/api/batches/merge-branches/plan` 改为「有源分支可合并 → 只有已合并可清理 → 其余」三档，同档保持范围顺序。实机验证前 3 行：`shuhe-apple(1 源)`、`wisdomcity-app(1 源)`、`super-market(0 源/1 清理)`。
- 计数：工具栏「合并 N」改用预检真实可合并数（`sources>0`），按仓库状态签名缓存 + 900ms 防抖 + 15s 节流；预检未回时先显示「正在核对…（约 M 个通过基础检查）」，不再拿粗判 58 冒充。plan.eligible 也改成「真可合并」口径。纯清理仓仍可点开清理（按钮按可合并+可清理判断可用性）。
- 版本仍 0.2.10 / build 210。前端 `assets/index-Y53K7Apt.js` + `index-B3Bie4a2.css`；服务端 `4196c5ad91556e814d7060f80f24ed5007f54a7eb71db402d92a99634f84dc92`（App 内与 dist-mac 同字节）。Developer ID 重签，`Timestamp=Nov 13, 2026 at 12:30:41`，无 quarantine。
- 验证：`npm test` 1487 全绿；`verify:ui:merge` **28 项全过**（新增：源分支仓排最前、纯清理次之、被挡最后）；`vue-tsc`/`tsc`/eslint 通过；装后实机 plan 真可合并=2、排序正确，新实例 pid 48796 端口 25726，健康 200。
- 未执行：`scripts/verify-build.sh`、公证、发布；源码改动仍在 `main` 上未提交。

### 本机就地替换 · 第十九次（2026-11-13 12:39，未打包 DMG）

修「工作区脏时勾了清理仍不可用、且静默显示 0」：`mergeBranchesPlan` 原来一遇脏工作区就整仓 `blocker` 并跳过分支计算，`mergedBranches` 恒为空，勾选清理也永远是 0。

- 计划：脏工作区不再整仓挡；仍计算每条目标线的 `mergedBranches`，把「未合并、因脏无法合并」的源分支标 `blocker` 列出；当前分支已合并但因脏无法安全切走时，用新字段 `cleanupBlockedReason` 明确说明（不静默）。
- 执行：`mergeBranchesIntoLines` 只在「脏 + 有源分支」时拒绝合并；只做清理（sources 为空 + 删分支）允许，且清理时跳过「脏工作区下的当前分支」，绝不切分支搬动未提交改动。
- 工具栏真实计数同步按「非阻塞源分支」统计。
- 实机复核 `wisdomcity`（当前 `fix-mcp-optimization` 已合进 dev/master、工作区脏）：`worktreeDirty=true`、`mergedBranches=[]`、`cleanupBlockedReason=当前分支 fix-mcp-optimization 已合并，但工作区有未提交改动，先提交或收起后再清理`；提交/收起后即可清理并切到 master。
- 版本仍 0.2.10 / build 210。前端 `assets/index-DcBb0Lut.js` + `index-DUgz5NT3.css`；服务端 `3bc9969e866025d915616056d8933fbb9dd1e1de990788c87bf04eab4791628d`（App 内与 dist-mac 同字节）。Developer ID 重签，`Timestamp=Nov 13, 2026 at 12:39:42`，无 quarantine。
- 验证：`npm test` **1489 全绿**（新增 2 例：脏工作区清理非当前分支、脏且当前分支已合并不删且给原因）；`verify:ui:merge` 28 项全过；`vue-tsc`/`tsc`/eslint 通过；新实例端口 25867 健康 200。
- 未执行：`scripts/verify-build.sh`、公证、发布；改动尚未提交。

### 本机就地替换 · 第二十次（2026-11-13 12:48，未打包 DMG）

补单仓「多分支拉取」入口：单仓抽屉操作栏的 Pull 右侧新增 ⌄，以这一仓为范围打开多分支拉取弹窗（当前 / 主分支 / dev），复用同一组件与预检；原先只有工作台批量栏的 Pull ⌄ 支持多分支。

- 版本仍 0.2.10 / build 210。前端 `assets/index-COHow8AM.js` + `index-3aV5Ro_-.css`；服务端 bundle 未变（`3bc9969e…`）。Developer ID 重签，`Timestamp=Nov 13, 2026 at 12:48:45`，无 quarantine。
- 验证：`verify:ui:pull` **27 项全过**（新增：单仓抽屉 Pull ⌄ 存在、点开为多分支拉取弹窗且范围=本仓 1 行、关闭后回到工作台）；`npm test` 1489 全绿；`vue-tsc`/eslint 通过；新实例端口 22908 健康 200。
- 未执行：`scripts/verify-build.sh`、公证、发布；改动尚未提交。

### 本机就地替换 · 第二十一次（2026-11-13 12:57，未打包 DMG）

修「单仓抽屉执行合并后跳回主界面并弹出操作记录」的坏体验：执行函数原先不管单仓还是批量，成功后都 `historyOpen=true; selectedRepository=null`。

- 单仓（范围=当前打开的仓库，`fromRepoDrawer`）执行后：不关抽屉、不打开操作记录；先在抽屉里提示「已提交，正在执行…」，后台轮询该批次，完成后刷新仓库抽屉（分支/工作区跟着更新）并给出「合并完成/多分支拉取完成」提示（失败会带原因）。
- 工作台批量（多仓，或从工作台发起）：行为不变，仍打开「操作记录」抽屉看进度。
- 单仓「Pull 右侧 ⌄ 多分支拉取」同样走该分支逻辑。
- 版本仍 0.2.10 / build 210。前端 `index-C4pTTmvB.js` + `index-3aV5Ro_-.css`；服务端未变（`3bc9969e…`）。Developer ID 重签，`Timestamp=Nov 13, 2026 at 12:57:21`，无 quarantine。
- 验证：新增真机脚本 `verify:ui:merge-inplace`（7 项：抽屉打开→点合并→确认→dev/main 合入→仍留在抽屉→未打开操作记录）；批量合并 28 项、批量拉取 27 项回归全过；`npm test` 1489 全绿；vue-tsc/eslint 通过；新实例端口 25140 健康 200。
- 未执行：`scripts/verify-build.sh`、公证、发布；改动尚未提交。

补充（同日 · 全面测试与交互优化）：单仓多分支操作收尾期间用 `repositorySettling` 并入 `workspaceBusy` 禁用该仓按钮，防止重复触发；切仓 watch 同步重置该标志。全站 UI 断言 `verify.mjs` 用全新夹具跑 **393/393 通过**（旧「导航图标槽 5 个」基线已按现状刷新为 8）；三个专项真机验收 28/27/7 与 `npm test` 1489 全绿。前端 `index-0gsiajqe.js`，服务端未变（`3bc9969e…`），新实例端口 23088 健康 200。

### 本机就地替换 · 第二十二次（2026-11-13 13:57，未打包 DMG）

仓库接入交互优化（按用户反馈）：① 点 01 里的扫描目录行**直接扫描**该目录，不必再去 02 选一遍；② 去掉 02 里多余的「选目录 + 扫描」工具条，只保留扫描结果。

- 目录行改为可点/可键盘（Enter/Space）触发扫描，带悬停/选中/焦点样式；扫描中在结果区显示「正在扫描…」。新增目录（浏览或手填）成功后自动扫描它。
- 移除 scan-root 下拉的 state/函数/监听（scanRootMenuOpen/Root/Trigger、toggle/close/select/move 等）与 `selectedScanRootPath`，避免死代码。
- 版本仍 0.2.10 / build 210。前端 `index-BnfGuz2i.js` + `index-BHJWVXNB.css`；服务端未变（`3bc9969e…`）。Developer ID 重签，`Timestamp=Nov 13, 2026 at 13:57:07`，无 quarantine。
- 验证：新增真机脚本 `verify:ui:scan-root`（4 项：进入仓库接入、02 无工具条、点目录行即列出候选仓库、控制台 0 error）通过；全站 `verify.mjs` **394/394** 通过；`npm test` 1489 全绿；新实例端口 18494 健康 200。
- 未执行：`scripts/verify-build.sh`、公证、发布；改动尚未提交。
