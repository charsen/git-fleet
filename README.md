<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/moo-fleet-banner-dark.webp" type="image/webp">
    <source media="(prefers-color-scheme: light)" srcset="docs/images/moo-fleet-banner-light.webp" type="image/webp">
    <img src="docs/images/moo-fleet-banner-dark.png" width="960" alt="Moo Fleet — FLEET FORWARD">
  </picture>
</p>

<p align="center">
  本地优先的多仓库 Git 工作台<br>
  <a href="https://mooeen.com">MOOEEN 官网</a> ·
  <a href="https://gitee.com/charsen/moo-git-fleet">Gitee 主仓</a> ·
  <a href="https://github.com/charsen/moo-git-fleet">GitHub 镜像</a>
</p>

![Moo Fleet 仓库工作台](docs/images/moo-fleet-dashboard.png)

Moo Fleet 把散落在电脑中的 Git 仓库和本机 Claude / Codex 会话集中到一个桌面工作台。它可以安全执行日常 Git 操作，也能用你自己的私有 Git 仓库在两台电脑间备份和恢复 AI 会话；不会托管代码，也不会替代 IDE 或替用户解决冲突。

> **下载安装包**：全部平台的安装包统一从 [Moo Fleet 官网](https://mooeen.com/fleet/) 进入，由 **cloud** 提供下载；GitHub / Gitee 只保留源码、tag 与 Release 说明，**不再上传安装包**。Windows 对外提供 cloud 上的免安装 `Moo-Fleet-<version>-windows-x64.exe`（NSIS setup 仅构建/内部使用，不对外发布）。

## 仓库工作台

- 从受信任根目录扫描并添加 Git worktree，也可预览并导入受信任根目录内的 `PACKAGES.md`；从列表移出仓库只改本机配置，不删除磁盘目录。用「浏览」选完目录即刻添加为扫描根目录，不必再点一次「添加目录」（手写路径时仍可点「添加目录」）。**点 01 里的目录行即直接扫描该目录**（新增目录后也会自动扫描），02 只保留扫描结果、不再有单独的「选目录 + 扫描」工具条。仓库工作台工具栏常驻「添加仓库」与「克隆远端」两个次级入口，克隆不必再进设置；克隆被认证拒绝时就地补填用户名与访问令牌，保存到系统钥匙串后自动重试一次（SSH 指纹、公钥与主机解析问题只给对应指引）。
- 跨机迁移配置：设置 →「配置迁移」导出仓库清单（含每个仓库的远端地址，URL 里的账号密码会被剥掉）、界面主题与 DeepSeek Key，在另一台电脑选好目标目录后预览分类——已在工作台 / 只需登记 / 将克隆 / 无远端 / 冲突——勾选后逐条从远端克隆并登记，分组、标签、置顶、启用状态、AI 提交策略（含 `disabled` 这类隐私限制）与六个能力开关一并带过去；界面与 AI 设置是独立的勾选项，会把主题、字体与 Key 覆盖到本机（导出文件含 Key 明文，需自行保管）。旧版导出文件缺少策略与能力字段时按「默认策略 + 全开」处理。导入只增不删，不导出 git 凭证与会话。macOS 应用里导出直接写进下载目录（权限 0600）并显示完整路径，导入走系统文件对话框——WKWebView 不支持浏览器的下载与 `<input type="file">`，走浏览器那套会「提示成功但什么也没发生」。
- 集中展示分支、Dirty、Staged、Ahead / Behind、Stash、最近 Tag 和最近提交。缺失路径仍保留在列表中，但不计入仓库总数，可经“清理缺失仓库”二次核验后移出配置。每行仓库名右侧有一枚复制按钮，点一下即把仓库名写进剪贴板——成功只在按钮上换勾，失败会明确提示而不会假装复制成功；浏览器剪贴板接口不可用（非安全上下文、权限被拒）时自动退回 `execCommand('copy')`，macOS 应用内同样可用。
- 仓库详情采用三栏工作台：左侧导航和本地/远端分支，中间查看与勾选变化文件，右侧直接预览 Diff；文件名与目录分层展示，支持文件搜索与分栏调整，打开详情自动预览首个变化文件。详见[仓库详情工作台](docs/REPOSITORY-WORKSPACE.md)。
- 全仓历史汇集本地分支、远端跟踪分支、标签及当前 HEAD 的可达提交；也可单独浏览某个分支。分页固定读取起点，支持服务端搜索消息正文、作者姓名/邮箱与 SHA 前缀。从工作区或提交变化进入单文件历史，可跨重命名查看当时路径与对应 Diff。默认一页 20 条，上限 100，详见[Tower 功能对照与实现](docs/TOWER-FUNCTION-REVIEW.md)。
- 独立的整页「提交图」视图：默认拓扑序（合并与旁支成组），可切时间序；按当前分支或全部分支浏览，按标题/作者/SHA 前缀搜索。泳道颜色稳定、合并提交单独标记，长历史自动加载到 1000 行后改为手动「继续加载更多」，↑/↓ 只移动焦点、Enter 打开提交。
- 默认将冲突、进行中操作、分叉、工作区改动和远端差异等“有动静”仓库排在前面；支持置顶、搜索、分组、今日待处理、需要关注、工作区改动、待推送、待拉取、久未 Fetch 等筛选，以及多种排序方式。
- 支持手工刷新、单仓或批量 Fetch / Pull / Push，以及浏览器打开期间的定时自动 Fetch（周期可选 15 分钟到 4 小时）。自动 Fetch 是**后台批次**：你随时可以点批量 Pull / Push / 多分支推送，它会在下一次取仓库前整批让路，把仓库让出来（剩余的标成「已让路」，20 秒后自动补跑，连续被挤才逐步退到 2 分钟），按钮也不会因为它正在跑而变灰。调度按到期时刻精确排程，不再每分钟盲扫一次。批量范围可手动勾选（表头支持三态全选当前结果），也可按当前筛选结果自动决定；批量操作按配置限制并发（`networkConcurrency`，默认 3），单仓失败不会中断其他仓库，失败或被安全阻止的条目可重新预检后重试（沿用原批次的整合方式与目标分支）。操作记录可「加载更早记录」翻查 30 天历史。执行中按钮显示转圈与 `x/y` 计数，工具栏范围标签显示「X 执行中 · 完成/总数」，仓库行就地显示「排队中 / 拉取中 / 推送中 / 合并中」；不自动打开操作记录抽屉，需要明细再点历史图标。批次运行中可在操作记录抽屉里「停止（剩余跳过）」：正在执行的仓库会跑完，其余标为跳过，不计入「需处理」。
- Pull 默认在可快进时快进；本地与远端分叉时在确认框里选择 Merge（产生合并提交）或 Rebase（线性历史），也可勾选「只允许快进」直接停止。Push 会先 Fetch、复核远端状态并使用明确 refspec，永不 force。没有 upstream 时可关联可验证的远端分支，或经确认首次 Push 后建立 upstream。Push 与同步的确认框会写明 `本地分支 → upstream`；本地分支名和 upstream 的远端分支名不同时（如把 origin/master 检出并改名为 Test），必须额外勾选确认实际会更新 origin/master 而不是新建 Test，工作区也会常驻同样提示，并提供「改推同名分支…」——确认后先 Fetch 复核同名远端分支尚未存在，再推送并改绑 upstream。Fetch / Push 的传输过程会显示接收对象等实时进度；操作反馈以浮层显示，不占布局高度，出现/消失不会顶动列表或抽屉。
- 多分支推送：Push 右侧的分支入口可一次勾选多个本地分支（典型是 dev + main / dev + master，一次最多 10 个），按各自 upstream 一次推送。主分支名不写死——优先读 `refs/remotes/<remote>/HEAD`，没有时才按 main → master 兜底；预选为当前分支、远端默认分支与 dev。一个分支被拒不影响其他分支，同样永不 force；预览之后分支又长了提交会拒推那一条，不会顺手带上去。
- 工作台的批量 Push 也有同样入口（Push 右侧的 `⌄`）：先按「当前分支 / 主分支 / dev」三档逐仓读分支快照，弹窗逐仓列出会推哪几条、哪几条被跳过及原因，可整仓取消，再一次性入队。执行时按弹窗里看到的 head 复核，档位可随时切换并重读；某仓没有 dev 就只推一条并说明原因，不会静默少推。
- 多分支拉取：Pull 右侧的 `⌄` 一次把当前分支、dev 与主分支都从远端更新下来（**工作台批量栏与单仓抽屉都有这个 `⌄`**，后者范围就是当前这一仓）。当前分支走标准 Pull（按确认框里的 Merge / Rebase / 只允许快进选择），其余分支只用 `git fetch <remote> <branch>:<branch>` 把本地 ref 快进到远端——**不切分支、不动工作区**，本地有远端没有的提交时 Git 直接拒绝，绝不覆盖本地提交。弹窗同样按「当前分支 / 主分支 / dev」三档逐仓列出哪几条落后、哪几条被跳过及原因，可整仓取消；工作区不干净只挡当前分支那一条，其余分支照常快进，预检只读本机已有的远端跟踪 ref、不额外打网络。
- 双线合并（批量区的「合并」，或打开单个仓库后操作栏里的「合并」）：把仓库里**所有非双线分支**（不含 dev / develop / main / master）依次合进本地 dev 与主分支，弹窗逐仓列出「哪条分支 → 哪条线 → 快进还是合并提交、带几个提交」，可整仓取消。只做本地合并、不推送，也不自动 stash：工作区有未提交改动、冲突中、Detached HEAD 或缺少目标线的仓库整仓跳过并说明原因。执行完自动切回你原来的分支（如果本来就站在 dev / main 上，就留在那条线）；一旦某条合并冲突就当场停下，仓库留在目标线上等你处理（不可能是「偷偷切回去」的半成品）。分支在弹窗打开后又长了提交，那一条会被跳过，不会把没看过的内容合进去。可勾选「合并后删除已合并的任务分支」：**只删成果已完全合进每一条目标线的非双线分支**（逐线用 `merge-base --is-ancestor` 复核，没合过去的一律保留），删完若原分支已被清理会切到主分支（main / master），绝不丢提交；即使仓库**已经同步、没有可合并内容**，也能只勾选清理来删掉遗留的已合并任务分支。工作区有未提交改动时不做合并，但**非当前分支的已合并分支仍可清理**；要清理当前分支会明确提示「先提交或收起」（不把未提交改动挪到别的分支）。单仓抽屉里执行的合并/多分支拉取完成后**留在仓库抽屉并自动刷新**、给出结果提示，不再跳回主界面；只有工作台批量才把进度放进「操作记录」抽屉。
- 分支管理：新建（可选同时检出）、重命名、删除本地分支，切换已有本地分支，以及把远端分支检出为本地分支。远端分支可用右键、Shift+F10 或菜单键打开操作菜单，「创建本地分支并切换…」允许在确认弹窗里自定义本地名称（默认沿用远端分支名），创建后仍跟踪原远端分支。有本地改动时可取消「创建后切换」仅创建分支引用，创建并切换仍要求工作区干净；检出远端分支与切换本地分支同语义，兼容的改动随分支带过去，会覆盖时 Git 拒绝。当前分支也可重命名，但仍不可删除。双击已有本地分支或按 Enter 直接切换，不再重复确认；兼容的未提交修改随分支保留，无需先 Commit。执行前复核当前分支、HEAD、工作区和关联 Worktree 占用；会覆盖本地内容时 Git 拒绝切换，不自动 Stash，不强制覆盖文件。删除本地分支前先预览「删除会失去哪些引用」：提交仍被其他 ref 引用时可直接删除，只有该分支独有的提交才要求勾选强制删除（可顺手备份成 `fleet-backup/` 标签，否则那些提交只留在 reflog 里）。远端分支也能删除，删除前用远端当前 sha 做租约复核，目标是远端主分支时还需额外勾选。删除远端（远端地址 / 远端分支 / 远端标签）与永久删除 Stash 都走危险色确认框：正文列清不可逆影响与「只删哪一侧」，点确认按钮二次确认；删除远端主分支额外要求勾选一次。
- 详情侧栏为有待推送提交的本地分支显示淡蓝色 `↗数量` 按钮，HEAD/WT 使用低对比灰色标记；完整数量及 upstream 状态保留在悬停说明和分支详情中，未知状态与 0 区分。远端分支按远端名称折叠分组，组内保留主分支、dev 优先顺序。打开详情时，有改动显示工作区；工作区为空时直接浏览当前本地分支历史，之后保留手动视图选择。
- 分支对比：选择两个本地或远端跟踪分支，中栏分页显示来源独有提交，右栏切换累计端点差异和单条提交变化；交换方向查看另一方独有提交。两端 SHA 固定，不执行合并或切换分支。
- 待拉取清单：点击本地分支的淡黄色 `↙数量` 或下方“待拉取”，分页查看 upstream 独有提交并搜索完整范围。基于最近 Fetch 的本地引用，不自动 Pull。
- 失效的 Worktree 记录可在分支栏「清理失效」里移除，清理后对应分支恢复可切换/重命名/删除。
- 提交详情可浏览此版本的完整文件树，按目录分页、搜索，并查看历史内容或 Blame 行归属（Blame 读取完整文件，最大 8 MB；预览仍只载入前 200 KB／2000 行）；点击作者／SHA 追溯归属提交。工作区提供 HEAD 版本 Blame，明确不包含未提交修改。Reflog 可阅读 HEAD 或本地分支的引用移动记录，并查看目标提交与变化；固定快照分页，仅供阅读，不执行回滚。提交详情与 Reflog 目标提交的 hash 旁有复制按钮，可一键复制完整 40 位 SHA。新视图支持 `Alt/⌥ + ←/→` 阅读返回，见[历史与冲突检查](docs/HISTORY-INSPECTION-PLAN.md)。
- Diff 提供 staged / unstaged 切换、双行号、Git 红绿语义和轻量语法染色，也支持未跟踪文件的全新增预览。
- 支持 Stage / Unstage，并可精确到 Hunk：按 Hunk 把选中的改动块加入或移出暂存区。文件勾选直接纳入提交，半选保留部分暂存；在文件清单下方填写标题和可选说明即可本地 Commit，无二次确认。AI 生成的文案可继续编辑，Push 在顶部单独操作。另有 Stash 创建、查看内容、应用、应用并删除（pop）和永久删除；列表直接显示来源分支与文件数，应用时只阻止与备份路径重叠的本地改动。Commit 与 AI 建议都绑定当前 staged fingerprint，暂存区、分支或 HEAD 变化后必须重新预览。
- 冲突解决：右栏预览基线与冲突双方的固定内容，rebase 明确区分接收基准与正在重放的提交；采用预览版本前复核 index、HEAD 和操作快照，拒绝过期预览。支持标记已解决、撤销解决，以及继续或终止进行中的 merge、rebase、cherry-pick、revert。
- 分支合并：本地或远端跟踪分支拖到当前 HEAD，或从顶部「合并」选来源；预览来源、目标和待合入提交后确认。默认快进，可选择始终生成合并提交。只有本地改动会被本次合并覆盖时才需要先提交或存入 Stash（弹窗可直接勾选）；冲突返回工作区处理，不自动切换、Push 或删除来源。见[分支合并方案](docs/BRANCH-MERGE-PLAN.md)。
- Tag 管理：列出本地 Tag，创建轻量或附注 Tag（可在任意历史提交上创建），点击标签可浏览其历史与文件树、也可作为分支对比的一端；远端同名标签会按指向提交比对，指向不同时标出「远端不同」；删除本地 Tag，并可推送或删除远端 Tag（显式 refspec，永不 force；推送默认用仓库配置的远端，远端已有同名 Tag 时由 Git 拒绝，交给用户决定）。已在远端的标签会标出「已在远端」，对它的「推送」置灰、如实区分「已推送 / 已是最新」，不会假报成功。
- 提交详情可「与当前 HEAD 对比」：复用分支对比视图查看两端独有提交与累计文件差异，无需先造临时分支。
- 冲突与中断操作收口：merge / rebase / cherry-pick / revert 暂停后可「继续」或「终止」；rebase / cherry-pick / revert 还支持「跳过此提交」，用于空提交或补丁已存在的场景，不会因此丢掉已完成的其他解决进度。冲突组支持「全部取当前侧 / 全部取合入侧」，二进制与删除/修改冲突会逐条跳过并说明；已解决的文件进入「已解决」区，可一键撤销解决恢复冲突标记。
- 本地 rebase / amend 后与远端分叉时，Push 旁会出现「强推…」：先列出远端将被覆盖的提交，再用 `--force-with-lease` 推送；确认后远端再有变化会被拒绝，不会盲目覆盖。
- 丢弃改动有单文件、按块与整仓三级。执行前重新校验文件身份；工作区内容与仅存在于索引里的暂存内容（纯暂存后删除工作区文件、MM 的暂存版本）都会先备份到系统废纸篓，再恢复 Git 版本；未提交的新文件（含已 `git add` 的 A）先取消暂存再进废纸篓；冲突、重命名、子模块等复杂状态拒绝或跳过并逐条说明。Diff 里可按块「丢弃此块」，只撤销选中的未暂存块；工作区「全部丢弃」一键还原所有本地改动（含已暂存与未跟踪新文件）；⌘/Ctrl+⇧+⌫ 丢弃当前 diff 文件的本地改动。
- 文件行右键可把文件加入 `.gitignore`（随仓库提交）或仅在本机排除（`.git/info/exclude`，不进入版本控制），各含「仅此项 / 所有同名项 / 按模式…」三档；同一菜单还能在访达中显示、在编辑器中打开或复制相对路径。工作区可按需只读展开被 Git 忽略的文件，右键「不再忽略」由 Git 定位生效规则；「编辑仓库配置」里列出两个忽略文件的每条规则（含行号），可逐条删除或用编辑器打开，规则来自嵌套 `.gitignore` 或全局 excludes 时只提示来源、不改动文件。
- 文件清单可在平铺与按目录折叠的树形之间切换：工作区与提交详情、分支对比、Stash/Tag、Reflog 的文件清单共用一个开关，选择会记住；树形下方向键浏览、左右键与空格折叠展开，搜索会自动展开命中文件所在的目录。
- 已跟踪文件可标记为 `assume-unchanged`，让它的本地修改不再进入提交（标记只在本机、不进提交，文件被提交后自动失效）；工作区可展开「已标记」清单查看与取消。
- 可从系统文件管理器、终端、VS Code 或支持的代码托管网站打开仓库；Gitee、GitHub、GitLab 等可识别远端的最近 Commit 也可直接访问。
- 顶栏常驻 GitHub 入口与「检查更新」（设置里也有）：版本、构建号与下载地址统一来自云端 `/api/v1/updates/check`（不再用 GitHub latest），按版本号与构建号比较（同版本更高构建号也会提示），不跟页面轮询；发现新版本可在**应用内下载**——服务端流式下载安装包并显示进度条，完成后「打开安装包 / 在访达中显示」，也可退回浏览器打开；拿不到更新时在面板里写明原因，不弹全局提示。
- 操作记录通过 SSE 实时更新，并区分成功、失败、正常无操作和安全阻止；日志按日期、大小和保留天数轮转。
- 键盘操作：`⌘/Ctrl + K` 搜索当前页面、`R` 刷新、`H` 打开操作记录、`J` / `K` 或 `↑` / `↓` 在仓库行之间移动焦点、`↓` 从搜索框进入仓库列表、`Enter` 打开所选仓库详情、`Esc` 关闭工作台、抽屉或弹窗、`?` 显示快捷键帮助（帮助只列当前工作区生效的键）。详情中 `⌘/Ctrl + K` 搜索变化文件，`↓` 从文件搜索进入匹配清单，文件按钮上的 `↑` / `↓` 浏览相邻文件、空格切换勾选（焦点不在任何控件上时，`↑` / `↓` 同样在当前文件前后移动）；分支按钮上的 `↑` / `↓` 选择信息、`Enter` 切换，分栏手柄上的 `←` / `→` 调整宽度、`Home` 恢复默认、`End` 拉到最宽。AI 会话页用 `↓` 从搜索框进入会话清单，`↑` / `↓` 在会话之间移动焦点。输入框聚焦时，除 `Esc` 和 `↓` 外的单键快捷键自动停用；弹层或抽屉打开时，被遮住的后台内容会置为 `inert`。

![仓库详情三栏工作台](docs/images/moo-fleet-workbench.png)

## 数据分析

按时间段与仓库范围查看提交热力图、代码量、非上班时间、活跃度和排行。工具栏右侧的「仓库范围」默认包含全部启用仓库，支持搜索、多选、全选和清空；点击「应用」后整页重新统计，选择会写入本机配置，重启后恢复。清空并应用会显示未选仓库的提示。

## 全局动态

这是打开应用后的首屏：把全部仓库的提交和你在本机做过的 Git 操作（推送、拉取、合并、建分支、打标签、暂存……）合成一条按天分组的时间线。默认近 15 天，可切到 7 / 30 / 60 / 90 / 180 / 365 天，支持按仓库范围筛选、按提交消息/仓库/作者/操作文案搜索，以及「只看我」（按本机全局 git 身份和各仓库本地身份匹配）。

同仓库、同作者、间隔不超过 2 小时的提交会合并成一张卡；同一次批量推送/拉取/合并涉及的多个仓库也合成一张卡，展开可逐仓查看。点提交行会在右侧抽屉里看这次提交（标题、作者、时间、变化摘要与逐文件补丁，和仓库抽屉里的是同一套展示），提交行也能用键盘聚焦后按 Enter / Space 打开；点仓库名或卡片空隙才进仓库；提交行可复制完整哈希（成功就地变勾，失败在卡片里说明）。页面打开时每 60 秒检查一次新动态，底部会提示「有新的动态」，点击才刷新、不会打断正在看的位置。动态只读本地副本：提交来自本机 `git log`，操作来自操作记录（默认保留 30 天）。自动 Fetch 的成功记录不进动态，失败的 Fetch 会保留——失败才是需要看一眼的东西。

## AI 会话

- 自动发现本机 Claude / Codex JSONL 会话，可搜索、筛选、排序、查看最近 200 条可读消息；列表支持按当前筛选结果多选，并把单条或一批本机会话移到系统废纸篓。
- 用一个自己管理的私有 Git 仓库在两台电脑间备份和恢复会话。Fleet 只读取所选仓库自己的 `origin`，不保存用户填写的 Git 地址。
- 本机 JSONL 是真相源，备份仓是 Fleet 管理的派生副本。内容相同或只有严格前后延伸时自动采用更完整的一方，真正分叉或遇到跨机删除时才要求用户决定。
- 远端不可用不阻塞本机备份；未推送的备份提交会在后续同步时继续上传。
- 详情可生成并复制 `claude --resume` 或 `codex resume` 命令，可选择附加 provider 的跳过权限确认参数。Fleet 只生成命令，不替用户启动 Claude 或 Codex。

完整规则见 [AI 会话备份与恢复](docs/AI-SESSION-SYNC.md)。

![Moo Fleet AI 会话备份](docs/images/moo-fleet-sessions.png)

## 外观

![五套深色主题与字体设置](docs/images/moo-fleet-appearance.png)

- 五套深色主题，在「个人配置 → 界面显示」里即时切换并自动保存：**Fleet Blue**（默认，品牌蓝黑）、**Mooeen**（纯黑 + 青柠，母品牌配色）、**Dark Modern**、**Monokai**、**Dark High Contrast**。
- 状态色五套一致：红=冲突或失败、黄=待处理、蓝=远端差异、绿=同步。换主题只改配色，不改语义，Git 的增删红绿也不会变意思。
- 界面字体默认 Inter，也可切到系统字体、IBM Plex Sans、冬青黑体、黑体、宋体，或五款等宽字体；界面字号 12–16 px 可选，默认 14 px。
- 每套主题的色值与对比度见 [配色方案稿](docs/prototypes/theme-palettes.html)，品牌规范见 [品牌源稿](docs/brand/README.md)。

同一界面在 **Mooeen** 主题下（纯黑底 + 青柠品牌色）：

![Mooeen 主题下的仓库工作台](docs/images/moo-fleet-theme-mooeen.png)

## macOS 应用

macOS 原生壳使用 WKWebView，后端使用随 App 打包并校验的官方 Node 运行时，不是 Electron 应用（Windows / Linux 版另用 Electron 外壳，见下一节）。构建链支持 Apple Silicon (`arm64`) 与 Intel (`x64`) 的独立安装包，最低支持 macOS 13.5，不生成 Universal 2。

关闭按钮只收起窗口，本地服务与工作台继续运行；点 Dock 图标或菜单「窗口 → 显示主窗口」(`⌘0`) 可重新打开，退出请用 `⌘Q` 或应用菜单的「退出 Moo Fleet」。Windows / Linux 版没有托盘图标，仍是关窗即退出。

```bash
npm ci
npm run build:mac       # Apple Silicon arm64
npm run build:mac:x64   # Intel x64
```

Apple Silicon 构建机安装 Rosetta 后，可运行 `npm run build:mac:all` 顺序构建两种架构。产物按架构隔离：

- `release/macos-arm64/Moo Fleet.app`
- `release/Moo-Fleet-<version>-macos-arm64.dmg`
- `release/macos-x64/Moo Fleet.app`
- `release/Moo-Fleet-<version>-macos-x64.dmg`

无 Developer ID 身份时生成 ad-hoc 签名的内测 DMG，并附带自包含的安装说明和辅助安装器；Developer ID 构建默认不包含内测安装文件。正式公开分发还必须完成 App 与 DMG 的签名、公证、装订和最终校验。

真实安装门禁会退出 App、挂载 DMG 并操作 `/Applications`，只有维护者明确确认后才能运行：

```bash
MOO_FLEET_INSTALL_E2E_CONFIRM=1 npm run test:mac-install-e2e
MOO_FLEET_INSTALL_E2E_CONFIRM=1 npm run test:mac-install-e2e:x64
```

构建、公证、Intel runner 和五回真实安装的完整流程见 [安装、升级与故障排查](docs/OPERATIONS.md)。

## Windows / Linux 桌面版

macOS 之外的桌面版使用 Electron 外壳（`native/desktop/`），通过 `ELECTRON_RUN_AS_NODE` 复用 Electron 自带的 Node 拉起**同一个服务端 bundle**，因此与 macOS 版共用全部业务代码。窗口行为与 macOS 原生壳一致：挑一个 loopback 空闲端口、拉起本地服务、健康检查通过后再加载页面、外部链接交给系统浏览器、退出时收掉后端。两套壳唯一的差别在关闭按钮：macOS 版关闭窗口只收起工作台（本地服务继续运行），这里关窗即退出。

```bash
npm ci
npm run build:desktop:linux   # AppImage + deb
npm run build:desktop:win     # NSIS 安装器 + 免安装版
npm run build:desktop:all     # 两个平台
```

产物落在 `release/desktop/`：

- `Moo-Fleet-<version>-linux-x86_64.AppImage` — 免安装，`chmod +x` 后直接运行
- `Moo-Fleet-<version>-linux-amd64.deb` — Debian / Ubuntu
- `Moo-Fleet-<version>-windows-x64-setup.exe` — NSIS 安装器（可选安装目录）
- `Moo-Fleet-<version>-windows-x64.exe` — 免安装单文件

说明：

- 构建工作区默认在临时目录（`${TMPDIR}/moo-fleet-desktop-build`）而非仓库内，可用 `MOO_FLEET_DESKTOP_WORK` 覆盖；`MOO_FLEET_DESKTOP_ARCH` 选目标架构（默认 `x64`，也可 `arm64`），`MOO_FLEET_DESKTOP_OUTPUT` 覆盖输出目录。只有最终安装包会拷回 `release/desktop`。
- 包体收口：Electron 自带 Chromium，产物天生接近 100 MB。构建时只保留 `zh-CN` / `en-US` 两个语言包（`electronLanguages`），并让 AppImage 用 xz 压缩（`appImage.compression`）——收口后 AppImage、deb 与免安装版都在 100 MiB 以内。**安装包统一走 cloud 分发**：Windows 对外的 cloud 包是免安装 `Moo-Fleet-<version>-windows-x64.exe`；NSIS setup 仅构建/内部使用，不发 GitHub / Gitee，也不上 cloud 八件清单。
- 在 macOS 上跨平台构建：Linux 目标无需额外依赖；Windows 目标依赖 electron-builder 自动下载的 wine bundle，Apple Silicon 还需要 Rosetta。
- 当前产物**未做代码签名**（Windows 会出现 SmartScreen 提示），也**未做 Apple 公证**，仅供内部测试。签名流水线已就位：Windows 提供 `CSC_LINK` / `CSC_KEY_PASSWORD` 即由 electron-builder 签名，Linux 用 `npm run release:checksum` 生成 `SHA256SUMS` 后再 `zsh scripts/release-signing.sh sign` 做 GPG 分离签名——缺的只是证书。
- 本机跑不了 Windows / Linux，所以用 `npm run verify:desktop` 解包核对载荷结构（主程序、`dist/{client,server}`、无 `app.asar`、deb 的 `.desktop` 与 appId 对齐、Windows 主程序是 x86-64 PE），`npm run release:verify` 逐件报告签名状态。这验的是打包正确性，不等于在真机上运行通过，详见[安装、升级与故障排查](docs/OPERATIONS.md)。
- 部分发行版默认禁用非特权用户命名空间，AppImage 需要 `--no-sandbox` 或先启用 user namespaces；deb 安装会正确设置 `chrome-sandbox` 权限。
- 平台能力差异：废纸篓在 Windows 走回收站（`Microsoft.VisualBasic`）、Linux 走 `gio trash`；剪贴板读取在 Windows 走 `Get-Clipboard`、Linux 走 `wl-paste` / `xclip`。
- 目录选择器：仓库根目录与会话备份文件夹都可调起系统选择窗口，三平台各有实现（osascript / PowerShell / zenity）。选择器不可用时可在输入框里手动粘贴绝对路径。
- 安装、数据目录与完整的能力对照见 [安装、升级与故障排查](docs/OPERATIONS.md)。

## 本地开发

需要 Node.js 20 或更高版本和 Git 命令行工具：

```bash
npm ci
FLEET_DEV_DATA="$(mktemp -d)"
mkdir -p "$FLEET_DEV_DATA/fleet" "$FLEET_DEV_DATA/claude" "$FLEET_DEV_DATA/codex"
GIT_FLEET_HOME="$FLEET_DEV_DATA/fleet" \
GIT_FLEET_CLAUDE_HOME="$FLEET_DEV_DATA/claude" \
GIT_FLEET_CODEX_HOME="$FLEET_DEV_DATA/codex" \
npm run dev
```

- Web：<http://127.0.0.1:5173>
- API：<http://127.0.0.1:8787>
- Vite 使用 `strictPort`；5173 被占用时会直接失败，不会自动换端口。
- Vite 的 `/api` 代理固定指向 `127.0.0.1:8787`，开发时不要单独修改 API 端口。
- 支持视口：1024 CSS px 及以上；移动端不在支持和验收范围内。

生产构建和源码模式启动：

```bash
npm run build
npm start
```

生产模式由 Fastify 在同一端口托管前端和 API，打开 <http://127.0.0.1:8787>。

常用检查：

```bash
npm run typecheck
npm test
npm run build
```

改主题或界面之后，文档产物也能重新生成：

```bash
npm run docs:palettes     # 配色文档与 styles.css 的 token 比对
npm run docs:capture      # 重拍 docs/images 下的界面配图（隔离夹具，不碰真实数据）
```

五套主题的 token 完整性与对比度下限由 `npm test` 守着（`src/client/theme-tokens.test.ts`）。

## 数据与安全

- 桌面版按平台存放自有数据：macOS 为 `~/Library/Application Support/Moo Fleet`，Windows 为 `%APPDATA%\Moo Fleet`，Linux 为 `$XDG_DATA_HOME/moo-fleet`（未设置时 `~/.local/share/moo-fleet`），保存配置、操作记录、AI Token、会话备份绑定和外壳日志。
- 源码模式设置 `GIT_FLEET_HOME` 后，所有 Fleet 自有数据统一位于该目录。未设置时，常规配置、操作记录和 `deepseek_token` 使用当前工作目录，但会话备份绑定仍按平台数据目录解析；因此开发和自动化应显式设置临时 `GIT_FLEET_HOME`，涉及会话页时还要隔离 `GIT_FLEET_CLAUDE_HOME` 与 `GIT_FLEET_CODEX_HOME`。
- 服务默认只监听 `127.0.0.1`。写接口要求当前进程生成的 session token，并校验可信 Origin、Host 和受信任根目录。
- Git 凭据交给 SSH Agent、macOS Keychain 或 Git Credential Manager 管理；Fleet 禁止交互式凭据提示，也不保存托管平台账号、密码、Token 或 SSH 私钥。
- DeepSeek Key 只保存在 `GIT_FLEET_HOME/deepseek_token` 或进程环境中。每个仓库可禁用 AI、仅发送 Diff 统计，或发送脱敏 Patch；敏感路径始终强制留在本机。
- AI 会话同步只保存完整、换行结束且可恢复的 JSONL 记录，不复制源码、登录凭据、缓存、SQLite sidecar、锁文件或机器配置。
- 会话备份位置只允许空目录、无提交的空 Git 仓、Fleet 管理的备份仓，或经再次确认的可识别旧版 Vault；其他有内容仓库始终拒绝。

## 文档

- [安装、升级与故障排查](docs/OPERATIONS.md)
- [AI 会话备份与恢复](docs/AI-SESSION-SYNC.md)
- [实施设计与验证档案](GIT-FLEET-PLAN.md)

项目目录和 npm 包名继续使用 `moo-git-fleet`，产品名称为 `Moo Fleet`。

## License

MIT — 见 [LICENSE](LICENSE)。
