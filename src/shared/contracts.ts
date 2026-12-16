import type { RemoteProtocol } from './remote-url.js';

/**
 * 可选深色主题。
 *
 * - `fleet-blue` 取自品牌设计稿（深蓝 `#0B3D91` / 亮蓝 `#2563EB` / 绿 `#28BF3F`），默认项：
 *   蓝色承担链接、焦点与选中，绿色只留给「已同步 / 成功」，语义不重叠。
 * - `mooeen` 取自母品牌官网的青柠绿（`#84AF3F` / `#A8D452`），纯黑底。
 * - 后三套取自 VS Code 内置深色主题的公开色值，按 Moo Fleet 的语义 token 重新分配，
 *   不是像素级复刻。
 *
 * 品牌绿 `#28bf3f` 是 Moo Fleet 的身份色，在除 `mooeen`（改用青柠）外的各套里保持一致。
 */
export const darkThemes = ['fleet-blue', 'mooeen', 'dark-modern', 'monokai', 'dark-high-contrast'] as const;
export type DarkTheme = typeof darkThemes[number];
export const defaultDarkTheme: DarkTheme = 'fleet-blue';

/** AI Commit 只有「先生成、再确认」一条路径；auto 模式已移除。 */
export type AiCommitMode = 'review';
export type AiCommitRepositoryPolicy = 'disabled' | 'stat-only' | 'redacted-patch';
export type RepositorySortMode = 'activity' | 'name' | 'group' | 'commit' | 'fetch';
export type RepositoryFilterMode = 'all' | 'today' | 'attention' | 'dirty' | 'ahead' | 'behind' | 'stale';
export type BatchScope = 'visible' | 'all';
export type AutoFetchIntervalMinutes = 0 | 15 | 30 | 60 | 120 | 240;
/** 界面字体；`inter` 是品牌字体并作为默认，后 5 项与 `codeFonts` 同源。 */
export const interfaceFonts = [
  'inter',
  'system',
  'plex',
  'hiragino',
  'heiti',
  'songti',
  'jetbrains-mono',
  'ibm-plex-mono',
  'fira-code',
  'source-code-pro',
  'cascadia-code',
] as const;
export type InterfaceFont = typeof interfaceFonts[number];
/** 未设置界面字体时的默认值。 */
export const defaultInterfaceFont: InterfaceFont = 'inter';

/** 代码与等宽区域的字体；默认 JetBrains Mono，与改动前的行为一致。 */
export const codeFonts = ['jetbrains-mono', 'ibm-plex-mono', 'fira-code', 'source-code-pro', 'cascadia-code'] as const;
export type CodeFont = typeof codeFonts[number];

/**
 * 代码字体与界面字号的默认值。
 *
 * 提成常量是因为它们有两个使用点：页面初始化的 ref 回退，以及「配置迁移」应用外部
 * 外观时对缺失字段的回退。两处各写一遍字面量，改一处忘另一处那天就会出现
 * 「导入后字号莫名变成 14」的错位。
 */
export const defaultCodeFont: CodeFont = 'jetbrains-mono';
export const defaultInterfaceFontSize = 14;

export interface ProfileViewPreferences {
  repositorySort: RepositorySortMode;
  repositoryFilter: RepositoryFilterMode;
  repositoryGroup: string | null;
  batchScope: BatchScope;
  interfaceFont?: InterfaceFont;
  interfaceFontSize?: number;
  codeFont?: CodeFont;
  /** 省略表示代码字号跟随界面字号（改动前的默认行为）。 */
  codeFontSize?: number;
  /** 文件清单的呈现方式；省略表示平铺（改动前的默认行为）。 */
  fileListView?: 'flat' | 'tree';
  /** 分析页的本机仓库范围，省略或 null 为全部启用仓库。 */
  analyticsRepositoryIds?: AnalyticsRepositoryScope;
}

export interface ProfileConfig {
  version: 1;
  profile: {
    displayName: string;
    avatar: string | null;
    locale: 'zh-CN' | 'en-US';
    theme: DarkTheme;
    preferredCommitLanguage: 'zh-CN' | 'en-US';
    aiCommitMode: AiCommitMode;
    autoFetchIntervalMinutes: AutoFetchIntervalMinutes;
    viewPreferences: ProfileViewPreferences;
  };
  gitIdentity: {
    source: 'git-config';
  };
  migrations: {
    activitySortDefault: boolean;
  };
}

export interface RepositoryCapabilities {
  fetch: boolean;
  pull: boolean;
  stage: boolean;
  commit: boolean;
  stash: boolean;
  push: boolean;
}

export interface RepositoryConfig {
  id: string;
  name: string;
  root: string;
  path: string;
  group: string;
  enabled: boolean;
  pinned: boolean;
  order: number;
  tags: string[];
  aiCommitPolicy: AiCommitRepositoryPolicy;
  capabilities: RepositoryCapabilities;
}

export interface RepositoriesConfig {
  version: 1;
  settings: {
    roots: Record<string, string>;
    defaultRemote: string;
    scanDepth: number;
    localScanConcurrency: number;
    networkConcurrency: number;
  };
  repositories: RepositoryConfig[];
}

export interface RepositoryRootMutationResult {
  roots: Record<string, string>;
  rootId: string;
  canonicalPath: string;
  created: boolean;
}

export interface PruneMissingRepositoriesResult {
  removed: string[];
  skipped: string[];
}

export interface ScanCandidate {
  rootId: string;
  name: string;
  relativePath: string;
  absolutePath: string;
  branch: string | null;
  remote: string | null;
  /** 该目录是 Moo Fleet 的会话备份仓（含 fleet.json 标记），不建议当作代码仓库加入 */
  sessionBackup: boolean;
  alreadyAdded: boolean;
  repositoryId: string | null;
}

export type RepositoryManifestCandidateStatus = 'ready' | 'existing' | 'missing' | 'ambiguous' | 'remote-mismatch';

export interface RepositoryManifestCandidate {
  name: string;
  group: string;
  sourceRemote: string | null;
  status: RepositoryManifestCandidateStatus;
  detail: string;
  rootId: string | null;
  relativePath: string | null;
  absolutePath: string | null;
  branch: string | null;
  localRemote: string | null;
  repositoryId: string | null;
}

export interface RepositoryManifestPreview {
  sourcePath: string;
  total: number;
  ready: number;
  existing: number;
  missing: number;
  ambiguous: number;
  mismatch: number;
  candidates: RepositoryManifestCandidate[];
}

export interface RepositoryImportCandidate {
  rootId: string;
  relativePath: string;
  name: string;
  group: string;
}

/**
 * 跨机配置导出。
 *
 * 带「重建工作台需要的事实」：仓库身份、分组、标签、置顶、启用、AI 提交策略、
 * 能力开关与**远端地址**。远端地址必须随包导出，因为它不在 `repositories.yaml` 里——
 * 它只存在于各仓库的 `.git/config`，换一台电脑就没有了，而这正是「新项目在 A 机有、
 * B 机没有」时唯一能重建仓库的依据。
 *
 * 明确**不导出**：git 凭证、会话内容、排序模式与筛选这类「看当下列表」的临时视角。
 * `remote` 已按 `sanitizeRemote` 去掉 userinfo，URL 里内嵌的令牌不会随文件外泄；
 * 但 DeepSeek Key 与主题是刻意带的（见 `appearance` / `ai`），所以这份文件本身
 * 是敏感文件，界面必须提醒用户别外传。
 */
export const configurationExportKind = 'moo-fleet-configuration';

export interface ConfigurationExportRepository {
  name: string;
  group: string;
  tags: string[];
  pinned: boolean;
  enabled: boolean;
  /**
   * AI 提交流程对这个仓库的隐私策略。它决定「这个仓库会不会把 diff 发给远端模型」，
   * 漏掉就会在目标机器上悄悄放开限制——所以必须随包走。
   */
  aiCommitPolicy: AiCommitRepositoryPolicy;
  /** 允许在这台机器上对这个仓库做哪些操作；关掉的开关是用户的明确决定。 */
  capabilities: RepositoryCapabilities;
  /** 源机器上的根目录 id；导入时仅作展示，不参与目标路径计算。 */
  root: string;
  /** 源机器上相对根目录的路径。 */
  path: string;
  remote: string | null;
}

/**
 * 界面外观：主题 + 字体字号。
 *
 * 只带「换台电脑也想要一致」的那部分。`repositorySort`、筛选、分析范围这些是
 * 看当下仓库列表的临时视角，跟着机器走才是对的，所以不进导出包。
 */
export interface ConfigurationAppearance {
  theme: DarkTheme;
  interfaceFont?: InterfaceFont;
  interfaceFontSize?: number;
  codeFont?: CodeFont;
  codeFontSize?: number;
}

export interface ConfigurationExport {
  kind: typeof configurationExportKind;
  version: 1;
  exportedAt: string;
  machine: string;
  roots: Record<string, string>;
  repositories: ConfigurationExportRepository[];
  /** 旧版导出没有这两块；导入端按「缺失 = 不应用」处理，不要求重导。 */
  appearance?: ConfigurationAppearance;
  ai?: {
    /** DeepSeek Key 明文。导出文件因此是敏感文件。 */
    apiKey: string | null;
  };
}

/**
 * 导入包里「界面与 AI 设置」相对本机的状态。
 *
 * - `none`：导出包里没有 Key；
 * - `new`：本机没配置，会写入；
 * - `same`：与本机一致，不动；
 * - `overwrite`：本机已有不同的 Key，应用会覆盖。
 */
export type ConfigurationApiKeyState = 'none' | 'new' | 'same' | 'overwrite';

export interface ConfigurationImportSettings {
  appearance: ConfigurationAppearance | null;
  apiKeyState: ConfigurationApiKeyState;
}

export interface ConfigurationSettingsResult {
  appearance: ConfigurationAppearance | null;
  apiKeyApplied: boolean;
  /**
   * Key 写进去之后**是否真的生效**。
   *
   * 为 false 的唯一现实原因是当前进程由 `GIT_FLEET_AI_API_KEY` 提供 Key：
   * 那种情况下文件写了也读不到它，界面必须说明，否则用户会以为迁移成功了。
   */
  apiKeyEffective: boolean;
  message: string;
}

/**
 * 导入候选的处置方式。
 *
 * - `existing`：已在当前工作台（按真实路径或规范化远端匹配），不动；
 * - `link`：目标目录已是一个 Git 仓库，只需登记；
 * - `clone`：目标目录不存在，且有远端可克隆；
 * - `no-remote`：目标目录不存在又没有远端，无法重建；
 * - `conflict`：目标目录被占用、不是 Git 仓库，或远端与导出记录不一致。
 */
export type ConfigurationImportStatus = 'existing' | 'link' | 'clone' | 'no-remote' | 'conflict';

export interface ConfigurationImportCandidate {
  /** 稳定键：由服务端从导出内容推导，客户端只回传，不自行构造。 */
  key: string;
  name: string;
  group: string;
  tags: string[];
  /** 源机器上的相对路径，用于展示「落点为什么会变」。 */
  sourcePath: string;
  /** 目标根目录下的相对路径（单层）。 */
  relativePath: string;
  targetPath: string;
  remote: string | null;
  status: ConfigurationImportStatus;
  detail: string;
  repositoryId: string | null;
}

export interface ConfigurationImportPreview {
  sourceMachine: string;
  exportedAt: string;
  rootId: string;
  rootPath: string;
  total: number;
  counts: {
    existing: number;
    link: number;
    clone: number;
    noRemote: number;
    conflict: number;
  };
  candidates: ConfigurationImportCandidate[];
  settings: ConfigurationImportSettings;
}

export interface ConfigurationImportResult {
  key: string;
  name: string;
  status: 'cloned' | 'linked' | 'existing' | 'applied' | 'failed';
  message: string;
  repositoryId: string | null;
}

/**
 * 服务端把导出包写到磁盘的结果。
 *
 * 为什么要服务端写：macOS 原生外壳是 WKWebView，`<a download>` 触发的 blob 下载
 * 在没有 `WKDownloadDelegate` 时**什么都不会发生**——连报错都没有，界面却照常
 * 显示「已导出」。改成服务端落盘后，成功与否都是真实的，界面还能把路径直接告诉用户。
 */
export interface ConfigurationExportFileResult {
  path: string;
  fileName: string;
  bytes: number;
  /** 仓库条数，用于界面提示。 */
  repositories: number;
  /** 包里是否带了界面外观 / DeepSeek Key，界面据此复述「含什么」。 */
  includesAppearance: boolean;
  includesApiKey: boolean;
}

/**
 * 系统文件选择框选中的配置。
 *
 * 只回内容不回可写路径：选择动作发生在服务端，客户端拿到的就是一份已校验的包。
 * `sourcePath` 仅用于界面展示「来自哪个文件」，不接受它反向上传。
 */
export interface ConfigurationPickedFile {
  sourcePath: string;
  fileName: string;
  payload: ConfigurationExport;
}

export type RepositoryState =
  | 'missing'
  | 'invalid'
  | 'conflict'
  | 'operation-in-progress'
  | 'diverged'
  | 'dirty'
  | 'ahead'
  | 'behind'
  | 'clean'
  | 'remote-unknown';

/** 可能因冲突而中断、需要用户「继续」或「终止」的 Git 操作。 */
export type RepositoryOperation = 'merge' | 'rebase' | 'cherry-pick' | 'revert' | 'bisect';

export type ConflictResolutionStrategy = 'ours' | 'theirs' | 'mark-resolved' | 'restore';

export interface ResolveConflictRequest {
  fileId: string;
  strategy: ConflictResolutionStrategy;
  expectedConflictFingerprint?: string;
}

export interface ResolveConflictsBulkResult {
  strategy: 'ours' | 'theirs';
  resolved: string[];
  skipped: Array<{ path: string; reason: string }>;
}

export interface GitTextContent {
  objectId: string;
  content: string | null;
  size: number;
  binary: boolean;
  truncated: boolean;
}
export interface RevisionTreeEntry {
  name: string;
  path: string;
  objectId: string;
  mode: string;
  kind: 'directory' | 'file' | 'symlink' | 'submodule';
  size: number | null;
}
export interface RevisionTreePage {
  commit: string;
  path: string;
  entries: RevisionTreeEntry[];
  total: number;
  hasMore: boolean;
}
export interface RevisionFile extends GitTextContent {
  commit: string;
  path: string;
  kind: RevisionTreeEntry['kind'];
}
export interface BlameLine {
  line: number;
  originalLine: number;
  hash: string;
  author: string;
  authoredAt: string;
  subject: string;
  originalPath: string;
  text: string;
  boundary: boolean;
}
export interface FileBlame {
  commit: string;
  path: string;
  lines: BlameLine[];
}
export interface ReflogEntry {
  hash: string;
  selector: string;
  actor: string;
  occurredAt: string;
  message: string;
}
export interface ReflogPage {
  ref: string;
  snapshot: string;
  entries: ReflogEntry[];
  hasMore: boolean;
  truncated: boolean;
}
export interface ConflictSide {
  /** 该版本所在的路径：重命名冲突里三侧可能分别位于不同路径。 */
  path?: string | null;
  stage: 1 | 2 | 3;
  label: string;
  source: string;
  commit: string | null;
  mode: string | null;
  file: GitTextContent | null;
}
export interface ConflictPreview {
  path: string;
  operation: RepositoryOperation | null;
  fingerprint: string;
  note: string;
  sides: ConflictSide[];
  /** 这条冲突是 rename/rename 冲突的一部分：三侧分别位于不同路径。 */
  renameConflict?: boolean;
}

export interface RepositoryStatus {
  config: RepositoryConfig;
  absolutePath: string;
  available: boolean;
  branch: string | null;
  detached: boolean;
  upstream: string | null;
  remoteUrl: string | null;
  ahead: number | null;
  behind: number | null;
  changedFiles: number;
  staged: number;
  modified: number;
  deleted: number;
  renamed: number;
  untracked: number;
  conflicted: number;
  stashCount: number;
  inProgressOperation: RepositoryOperation | null;
  lastFetchedAt: string | null;
  state: RepositoryState;
  lastCommit: RepositoryCommit | null;
  latestTag: {
    name: string;
    createdAt: string | null;
  } | null;
  gitIdentity: {
    name: string | null;
    email: string | null;
    complete: boolean;
  };
  scannedAt: string;
  error: string | null;
}

export interface RepositoryCommit {
  hash: string;
  subject: string;
  author: string;
  committedAt: string;
  tags: string[];
  /**
   * 指向该提交的分支名（本地去掉 `HEAD -> ` 前缀，远端保留 `origin/main` 形式）。
   * 提交图用它在行内显示分支标签；仅列表接口返回，历史详情按需再取。
   */
  branches?: string[];
  /**
   * 父提交哈希列表（第一父在前）。合并提交有多个父；根提交为空。
   * 提交图泳道布局依赖它判断连线走向；缺失时只画节点、不画父边。
   */
  parents?: string[];
  /** 仅单文件历史返回当时的路径。 */
  filePath?: string;
}

/** 提交历史分页结果；`hasMore` 由服务端多取一条得出，不额外做 count 查询。 */
export interface CommitPage {
  commits: RepositoryCommit[];
  hasMore: boolean;
  /** 固定本轮分页的提交起点，避免分支更新后 offset 重复或漏项。 */
  tip?: string | null;
  /** 全仓历史固定引用集合的短期读取凭据。 */
  snapshot?: string;
  /** 范围分页固定的排除端提交（upstream、本地或对比基准）。 */
  excludeTip?: string;
  /** 仓是浅克隆：历史只到本地已有边界，界面必须提示，不能当成完整拓扑。 */
  shallow?: boolean;
}

export interface CommitPageQuery {
  limit?: number;
  skip?: number;
  /** HEAD 或完整的 refs/heads/...、refs/remotes/...，浏览不执行 checkout。 */
  ref?: string;
  tip?: string;
  scope?: 'all' | 'ref' | 'outgoing' | 'incoming' | 'compare';
  baseRef?: string;
  excludeTip?: string;
  snapshot?: string;
  search?: string;
  searchField?: 'message' | 'author' | 'hash';
  filePath?: string;
  /**
   * 提交排序：默认 `date`（提交时间倒序，列表自然按时间铺开）；
   * `topo` 为拓扑序，分支内提交连续、合并与旁支相邻，但 master 这类长合并链会同时挂起很多泳道。
   */
  order?: 'date' | 'topo';
}

/** 两个固定提交端点的差异；不代表执行合并后的结果。 */
export interface BranchComparison {
  tip: string;
  baseTip: string;
  sourceOnly: number;
  baseOnly: number;
  files: CommitFileChange[];
  truncated: boolean;
}

/** 单条提交的完整详情，含元信息、diffstat 与补丁正文。 */
export interface CommitDetail {
  hash: string;
  subject: string;
  author: string;
  committedAt: string;
  body: string;
  parents: string[];
  tags: string[];
  stat: string;
  patch: string;
  truncated: boolean;
  files?: CommitFileChange[];
}

export interface CommitFileChange {
  path: string;
  originalPath: string | null;
  status: string;
  /** null 表示整份补丁截断后该文件没有完整预览。 */
  patch: string | null;
}

export interface DashboardPayload {
  profile: ProfileConfig;
  ai: {
    configured: boolean;
    provider: 'deepseek' | 'openai-compatible';
    model: string;
    /**
     * Token 已存在但读不出来时的原因；为 null 表示「没配置」或「读取正常」。
     * 刻意不用异常表达：首页要能照常打开，用户才有地方去改设置。
     */
    keyError: string | null;
  };
  roots: Record<string, string>;
  repositories: RepositoryStatus[];
  scan: {
    startedAt: string;
    completedAt: string;
    durationMs: number;
  };
}

export interface FileChange {
  id: string;
  path: string;
  originalPath: string | null;
  indexStatus: string;
  worktreeStatus: string;
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
  conflicted: boolean;
}

/** 工作区里被 Git 忽略的条目；被忽略的目录折叠成一条，`path` 以 `/` 结尾。 */
export interface IgnoredEntry {
  /** 注册表 token，用于「在访达中显示 / 在编辑器中打开」。 */
  id: string;
  path: string;
  directory: boolean;
}

/** `gitignore` 写入仓库的 `.gitignore`（随仓库共享）；`exclude` 写入本机的 `.git/info/exclude`。 */
export type IgnoreTarget = 'gitignore' | 'exclude';

/** `path` 只匹配当前路径；`name` 匹配仓库内所有同名项；`custom` 用客户端提交的模式。 */
export type IgnoreScope = 'path' | 'name' | 'custom';

export interface IgnoreRuleRequest {
  fileId: string;
  target: IgnoreTarget;
  scope: IgnoreScope;
  /** 仅 `scope === 'custom'` 必填。 */
  pattern?: string;
}

export interface IgnoreRuleResult {
  target: IgnoreTarget;
  /** 实际写入（或已存在）的规则行，用于提示与回显。 */
  pattern: string;
  /** false 表示规则已存在，没有改动文件。 */
  created: boolean;
}

/** 忽略规则文件里的一行；`line` 从 1 开始。 */
export interface IgnoreRuleLine {
  line: number;
  text: string;
  /** comment / blank 不提供删除按钮。 */
  kind: 'rule' | 'comment' | 'blank';
}

/** 规则列表里的一个文件（仓库根 `.gitignore` 或本机 `info/exclude`）。 */
export interface IgnoreFileRules {
  target: IgnoreTarget;
  /** 展示用路径：`.gitignore` 或 Git 报告的 `.git/info/exclude`。 */
  displayPath: string;
  exists: boolean;
  lines: IgnoreRuleLine[];
}

export interface RemoveIgnoreRuleRequest {
  target: IgnoreTarget;
  line: number;
  /** 必须与当前该行内容一致，否则 409；避免列表过期时删错行。 */
  pattern: string;
}

export interface RemoveIgnoreRuleResult {
  target: IgnoreTarget;
  line: number;
  pattern: string;
  displayPath: string;
}

/** 被标记为 assume-unchanged 的已跟踪文件（本机索引标记，不进提交）。 */
export interface MarkedFile {
  /** 注册表 token，用于「取消标记」。 */
  id: string;
  path: string;
}

export interface AssumeUnchangedRequest {
  fileId: string;
  /** true 标记；false 取消标记。 */
  assumed: boolean;
}

/** 单个本地 Tag。 */
export interface TagEntry {
  name: string;
  /** 标签对象本身：附注标签是 tag 对象，轻量标签就是提交。 */
  hash: string;
  /** 标签最终指向的提交。 */
  targetHash: string;
  annotated: boolean;
  createdAt: string | null;
  /** 附注标签的说明；轻量标签为空。 */
  message: string;
  /** 目标提交的标题。 */
  commitSubject: string;
}

export interface CreateTagRequest {
  name: string;
  /** 目标提交，通常是 HEAD 或列表里的某个 hash。 */
  target: string;
  /** 非空则创建附注标签，为空则创建轻量标签。 */
  message: string;
  /** 创建后是否立即推送到远端。 */
  push: boolean;
}

export interface DeleteTagRequest {
  name: string;
  expectedHash: string;
}

export interface PushTagRequest {
  name: string;
  /** 省略时服务端用仓库配置里的 defaultRemote。 */
  remote?: string;
}

export interface ApplyHunksRequest {
  fileId: string;
  /**
   * `unstaged` 按块暂存；`staged` 按块取消暂存；`discard` 按块丢弃工作区改动
   * （`git apply --reverse` 不带 `--cached`，只改工作区不动索引）。
   */
  kind: 'staged' | 'unstaged' | 'discard';
  hunkIndexes: number[];
}

export interface AppliedHunksResult {
  path: string;
  kind: 'staged' | 'unstaged' | 'discard';
  applied: number[];
  /** kind 为 `discard` 时为真：apply 前已把文件当前内容以副本形式备份进系统废纸篓。 */
  backedUp?: boolean;
}

/** 「丢弃全部本地改动」的批量结果。 */
export interface DiscardAllResult {
  /** 已还原到 HEAD 的已跟踪文件。 */
  restored: string[];
  /** 移进废纸篓的未提交新文件（真删除，不是备份）。 */
  trashed: string[];
  /** 还原前把工作区内容或仅存在于索引里的暂存内容备份进废纸篓的已跟踪文件。 */
  backedUp: string[];
  skipped: Array<{ path: string; reason: string }>;
}

export interface WorktreeInfo {
  path: string;
  head: string;
  branch: string | null;
  current: boolean;
  prunable: boolean;
  locked: boolean;
  lockReason: string | null;
  /** 本次读取时该 Worktree 是否有未提交改动；prunable/读取失败时为 null。 */
  dirty: boolean | null;
}

export interface LocalBranch {
  name: string;
  head: string;
  current: boolean;
  upstream: string | null;
  /**
   * upstream 配置还在，但对应的远端跟踪引用已不存在（远端分支被删除并 prune）。
   * 这种分支既不能 Pull 也不能 Push，必须当作「没有可用 upstream」处理，否则
   * 修复入口会以为它有 upstream 而拒绝打开。
   */
  upstreamGone?: boolean;
  ahead: number | null;
  behind: number | null;
  worktreePath: string | null;
}

/** 远端跟踪分支；用于「检出远端分支并建立跟踪」。 */
export interface RemoteBranch {
  /** 形如 `origin/main`。 */
  name: string;
  remote: string;
  branch: string;
  head: string;
  /** 本地是否已有同名分支。 */
  hasLocal: boolean;
}

export interface BranchesSnapshot {
  currentBranch: string | null;
  head: string;
  branches: LocalBranch[];
  remoteBranches: RemoteBranch[];
  worktrees: WorktreeInfo[];
}

export interface SwitchBranchRequest {
  branch: string;
  expectedBranch: string | null;
  expectedHead: string;
}

export interface MergeSource {
  kind: 'local' | 'remote';
  name: string;
}
export const mergePausedErrorCode = 'merge-paused';

export interface MergePreviewRequest {
  source: MergeSource;
  expectedBranch: string;
  expectedHead: string;
  expectedSourceHead: string;
}

export interface MergePreview {
  source: MergeSource;
  sourceHead: string;
  targetBranch: string;
  targetHead: string;
  incomingCommits: number;
  kind: 'up-to-date' | 'fast-forward' | 'merge-commit';
  /** 工作区是否有任何改动（暂存、未暂存或未跟踪）。 */
  dirty: boolean;
  /** 会被本次合并覆盖、同时本地已改动的路径，最多前 20 条。 */
  conflicting: string[];
  /** 冲突路径里是否含未跟踪文件，决定「包含未跟踪文件」的默认值。 */
  conflictingUntracked: boolean;
  /** 无法自动解决的阻塞：进行中的操作、无共同历史、仓库配置禁止。 */
  blocker: string | null;
}

export interface MergeBranchRequest extends MergePreviewRequest {
  noFastForward: boolean;
  /** 合并前先把当前改动存入 Stash；只能由用户显式选择。 */
  stashFirst: boolean;
  /** 仅 stashFirst 生效。 */
  stashIncludeUntracked: boolean;
}

export interface CreateBranchRequest {
  branch: string;
  /** 创建后是否立即切换过去。 */
  checkout: boolean;
  expectedBranch: string | null;
  expectedHead: string;
}

export interface RenameBranchRequest {
  branch: string;
  nextBranch: string;
  expectedBranch: string | null;
  expectedHead: string;
}

export interface DeleteBranchRequest {
  branch: string;
  expectedBranch: string | null;
  /** 请求时的仓库 HEAD，用于复核工作区快照。 */
  expectedHead: string;
  /**
   * 预览里看到的目标分支 head。强制删除必须带上：不一致说明分支在预览之后被推进过，
   * 直接删会静默丢掉新提交，因此必须重新预览。
   */
  expectedBranchHead?: string;
  /** 仅在预览确认过「普通删除会被 Git 拒绝」后才允许为 true；缺省等同普通删除。 */
  force?: boolean;
  /** 强制删除前先把分支备份成一个本地标签。 */
  backupTag?: boolean;
}

/**
 * 删除前的影响预览。
 *
 * `unmerged` 与 `git branch -d` 的判据对齐：普通删除会被拒绝时为 true。它与 `lostCount`
 * 是**两个独立维度**——分支设有 upstream 且该 ref 可解析时 Git 只按 upstream 判定，
 * 所以「已合并到当前 HEAD、删除不丢任何提交」的分支仍可能是 `unmerged: true`。
 * `lostCommits` 是删除后不再被任何 ref 引用的提交。已经推到远端（remote-tracking ref
 * 还在）或已合并到其他分支的提交不计入。
 */
export interface BranchDeletionPreview {
  branch: string;
  head: string;
  /** 普通删除是否会被 Git 拒绝（upstream 可解析时按它判定，否则按当前 HEAD）。 */
  unmerged: boolean;
  lostCommits: Array<{ hash: string; subject: string }>;
  lostCount: number;
  lostTruncated: boolean;
}

export interface DeleteRemoteBranchRequest {
  remote: string;
  /** 远端分支名，不含 remote 前缀。 */
  branch: string;
  expectedHead: string;
  /** 目标是该远端的主分支（main/master）时必须显式为 true。 */
  confirmPrimary: boolean;
}

export interface DeleteRemoteTagRequest {
  name: string;
  /** 本地 tag 的 hash；推送删除前用它做 lease 复核。 */
  expectedHash: string;
}

export interface CheckoutRemoteBranchRequest {
  remote: string;
  /** 远端分支名，不含 remote 前缀。 */
  branch: string;
  /** 要创建的本地分支名。 */
  localBranch: string;
  expectedBranch: string | null;
  expectedHead: string;
}

export interface UpstreamRemote {
  name: string;
  url: string | null;
  default: boolean;
}

export type UpstreamCandidateReason = 'same-name' | 'same-head';

export interface UpstreamCandidate {
  upstream: string;
  remote: string;
  branch: string;
  head: string;
  reason: UpstreamCandidateReason;
  ahead: number | null;
  behind: number | null;
}

export interface UpstreamRepairPlan {
  branch: string;
  head: string;
  upstream: string | null;
  remotes: UpstreamRemote[];
  candidates: UpstreamCandidate[];
  recommendedUpstream: string | null;
  /** 没有可关联候选时，才允许首次 Push 并创建远端同名分支。 */
  canPublish: boolean;
}

export type UpstreamRepairRequest =
  | {
      mode: 'track';
      upstream: string;
      expectedBranch: string;
      expectedHead: string;
    }
  | {
      mode: 'publish';
      remote: string;
      expectedBranch: string;
      expectedHead: string;
      /**
       * 当前分支的 upstream 指向另一个远端分支（与本地分支不同名）时，是否允许改绑：
       * 先确认远端还没有同名分支，再把它推成同名远端分支并将 upstream 指过去。
       */
      replaceUpstream?: boolean;
    };

export interface UpstreamRepairResult {
  status: RepositoryStatus;
  branches: BranchesSnapshot;
  upstream: string;
}

export interface CommitPreview {
  fingerprint: string;
  files: string[];
  stat: string;
  patch: string;
  truncated: boolean;
  /** 暂存区里是否包含敏感路径（含重命名的旧路径）；AI 闸门直接用它。 */
  sensitive: boolean;
  aiPolicy?: AiCommitPolicy;
}

export type AiCommitPrivacyMode =
  | 'redacted-patch'
  | 'stat-only'
  | 'local-policy-disabled'
  | 'local-sensitive'
  | 'local-disabled'
  | 'local-fallback';

export interface AiCommitPolicy {
  mode: AiCommitPrivacyMode;
  label: string;
  detail: string;
}

export interface CommitSuggestion {
  source: 'deepseek' | 'openai-compatible' | 'local';
  message: string;
  subject: string;
  body: string[];
  summary: string;
  fingerprint: string;
  aiPolicy: AiCommitPolicy;
}

/**
 * 一次「只备份选中文件」最多接受多少个文件。
 *
 * 写接口 schema、客户端预检与工作区按钮共用这一个上限，避免三处各写一个 100 之后漂移。
 */
export const maxStashFileSelection = 100;

export interface StashEntry {
  ref: string;
  hash: string;
  message: string;
  createdAt: string;
  stat: string;
  /** 创建这条 stash 时所在的分支（从 `On <branch>:` / `WIP on <branch>:` 前缀解析）。 */
  branch?: string | null;
  /** `git stash show --stat` 里的文件数；解析不出时为 null。 */
  fileCount?: number | null;
}

/** 单条 Stash 的补丁预览；`truncated` 表示补丁超过上限被截断。 */
export interface StashDetail {
  hash: string;
  patch: string;
  truncated: boolean;
}

/**
 * 多分支推送的候选分支。
 *
 * `blocker` 为空表示可以推；非空是**禁用原因**（没有 upstream、落后远端、已是最新等）。
 * 与 `PushBranchesPlan.blocker` 不同：后者一旦非空，整个仓库都不能推。
 */
export interface PushBranchCandidate {
  name: string;
  head: string;
  /** 形如 `origin/dev`；没有 upstream 时为 null。 */
  upstream: string | null;
  /** upstream 指向的远端名；没有 upstream 时为 null。 */
  remote: string | null;
  /** 推送目的 ref，如 `refs/heads/dev`；没有 upstream 时为 null。 */
  remoteRef: string | null;
  ahead: number | null;
  behind: number | null;
  current: boolean;
  blocker: string | null;
}

/**
 * 推送多分支前的候选清单。
 *
 * `suggested` 是服务端给出的预选：当前分支 + 远端默认分支（`origin/HEAD`，无则按
 * main → master 兜底）。不同仓库主分支名不同，所以这个判断留在服务端，客户端不猜。
 */
export interface PushBranchesPlan {
  defaultRemote: string;
  defaultBranch: string | null;
  suggested: string[];
  /** 可推的分支排在前面，其余（被 blocker 挡下的）在后；两组内部保持清单原顺序。 */
  branches: PushBranchCandidate[];
  /** 整仓级阻塞（仓库不可用、冲突中、禁用推送等）；非空时任何分支都不能推。 */
  blocker: string | null;
}

/**
 * 一次最多勾几个分支。
 *
 * 放在 contracts 而不是 schemas：客户端要用它在上限处直接禁用复选框，
 * 而 schema 依赖 zod，不该被拖进浏览器包。
 */
export const maxPushBranchSelection = 10;

export interface PushBranchesRequest {
  /**
   * 客户端看到的每个分支的 head。
   *
   * 服务端按这个 hash 作为推送源并复核分支当前 tip：用户在窗口打开后切过分支、
   * 或另一个终端加了提交，都不会把没看过的内容推上去。
   */
  branches: Array<{ name: string; head: string }>;
}

export type PushedBranchState = 'pushed' | 'up-to-date' | 'rejected' | 'skipped' | 'failed';

/** 单个分支的推送结果；一个分支被拒不影响其他分支（刻意不用 `--atomic`）。 */
export interface PushedBranchResult {
  name: string;
  upstream: string | null;
  remote: string | null;
  state: PushedBranchState;
  message: string;
  ahead: number | null;
}

export interface PushBranchesResult {
  branches: PushedBranchResult[];
  /** 推送结束后的当前仓库状态。 */
  status: RepositoryStatus;
  /** 一句话总结，写进操作记录。 */
  summary: string;
}

/**
 * 批量多分支推送时「要推哪些分支」的规则档位。
 *
 * 用档位而不是具体分支名：批量范围里几十个仓库的主分支名各不相同（main / master），
 * 逐个写死等于让用户自己维护一张表。三档分别对应：
 * - `current`：每个仓库的当前分支；
 * - `default`：远端默认分支（读 `refs/remotes/<remote>/HEAD`，无则 main → master）；
 * - `dev`：`dev` 或 `develop`（实际用法里最常见的集成分支）。
 */
export type BatchPushBranchMode = 'current' | 'default' | 'dev';

/** 批量预检里每个仓库的结论。 */
export interface BatchPushBranchRepositoryPlan {
  repositoryId: string;
  repositoryName: string;
  /** 整仓级阻塞（仓库不可用、冲突中、禁用推送、没配远端）；非空时整仓不参与。 */
  blocker: string | null;
  /** 按档位选中、且真正可推的分支；`head` 由客户端回传，执行时据此复核分支没有变化。 */
  targets: Array<{ name: string; upstream: string | null; ahead: number | null; head: string }>;
  /** 按档位选中但被挡下的分支，带原因，供弹窗逐条说明。 */
  skipped: Array<{ name: string; reason: string }>;
}

/**
 * 批量多分支推送的预检结果。
 *
 * 单独出一个接口而不是复用列表里的 ahead：列表状态只知道**当前分支**，
 * 用它算「预计可推 N 个仓库」会在 dev / 主分支才是待推对象时给出错误数字。
 */
export interface BatchPushBranchesPlan {
  modes: BatchPushBranchMode[];
  /**
   * 至少有一个分支可推的仓库排在前面，其余在后；两组内部保持批量范围的原顺序。
   * 只是展示顺序，批量执行与「哪些仓库可推」只看 `targets` / `blocker`。
   */
  repositories: BatchPushBranchRepositoryPlan[];
  /** 至少有一个分支可推的仓库数。 */
  eligible: number;
  total: number;
}

/**
 * 批量执行时回传的「预览快照」：每个仓库推哪几个分支、各自是哪个 commit。
 *
 * 预检与执行之间用户可能关掉窗口去终端补提交；不带上这份清单的话，服务端只能
 * 重新按档位算一遍，等于把「你看到的是这两笔」降级成「现在有什么推什么」。
 * 带上之后走的是与单仓相同的复核：head 变了就拒推那条分支，而不是顺手带上去。
 */
export type BatchPushBranchTargets = Array<{
  repositoryId: string;
  branches: Array<{ name: string; head: string }>;
}>;

/**
 * 多分支 Pull 的档位，与多分支推送共用同一套名字与语义：
 * `current` 当前分支、`default` 远端默认分支、`dev` dev 或 develop。
 */
export type BatchPullBranchMode = 'current' | 'default' | 'dev';

/**
 * 一条分支打算怎么更新。
 *
 * - `pull`：当前分支，走的是和单仓 Pull 完全一样的那条路（Fetch + 按仓库设置 merge / rebase）；
 * - `fast-forward`：非当前分支，只允许把本地 ref 快进到远端，**不切分支、不动工作区**，
 *   本地有远端没有的提交时直接拒掉。
 */
export type PullBranchStrategy = 'pull' | 'fast-forward';

export interface BatchPullBranchPlanItem {
  name: string;
  strategy: PullBranchStrategy;
  /** 相对 `<remote>/<branch>` 的落后 / 领先提交数；读不到远端分支时都是 0。 */
  behind: number;
  ahead: number;
  /** 这条分支不能更新的原因（本地没有、分叉、被别的 worktree 检出、工作区不干净…）。 */
  blocker: string | null;
}

export interface BatchPullBranchRepositoryPlan {
  repositoryId: string;
  repositoryName: string;
  /** 整仓级阻塞；非空时整仓不参与。 */
  blocker: string | null;
  currentBranch: string | null;
  /** 按档位选中的分支；`up-to-date` 的也留着，弹窗要能回答「为什么这条没动」。 */
  branches: BatchPullBranchPlanItem[];
  /** 档位指向但仓库里没有的分支，或整档缺席的原因。 */
  skipped: Array<{ name: string; reason: string }>;
  /** 真正会拉取的分支数（behind > 0 且没有 blocker）。 */
  pending: number;
}

/**
 * 多分支 Pull 的预检结果。
 *
 * 数字基于**本机已有的远端跟踪 ref**（上一次 Fetch 的状态），不再单独打一次网络：
 * 批量范围几十个仓库时，预检多一轮 Fetch 会让弹窗空转十几秒。真正执行时会重新
 * Fetch，所以预览只会略保守，不会把没验证过的内容写进工作区。
 */
export interface BatchPullBranchesPlan {
  modes: BatchPullBranchMode[];
  repositories: BatchPullBranchRepositoryPlan[];
  /** 至少有一条分支可更新的仓库数。 */
  eligible: number;
  total: number;
}

/** 批量执行时回传的「这一仓要拉哪几条分支」；服务端仍会重新核对这些分支存在且可更新。 */
export type BatchPullBranchTargets = Array<{
  repositoryId: string;
  branches: string[];
}>;

export type PulledBranchState = 'pulled' | 'up-to-date' | 'skipped' | 'failed';

export interface PulledBranchResult {
  name: string;
  strategy: PullBranchStrategy;
  state: PulledBranchState;
  /** 实际拉下来的提交数；拿不到时为 null。 */
  behind: number | null;
  message: string;
}

export interface PullBranchesResult {
  branches: PulledBranchResult[];
  status: RepositoryStatus;
  summary: string;
}


/**
 * 一次双线合并最多带多少个源分支。
 *
 * 「所有非双线分支」在一个跑了几年的仓库里可能是几十条历史分支。没有上限的话，
 * 误点一次会把它们全部合进 dev 和主分支，产生一堆没人需要的 merge commit。
 * 超限的仓库在预检里整仓标阻塞，让用户自己去清分支，而不是替他挑几个。
 */
export const maxMergeSourceSelection = 20;

/**
 * 双线合并：把仓库里所有非双线分支合回 dev（或 develop）与主分支（main / master）。
 *
 * 与单仓合并的关键差别是**要切分支**：目标线通常不是当前 HEAD，得先 checkout 过去，
 * 合完再切回来。所以它的准入门槛比推送严格得多——工作区不干净、有进行中的
 * Git 操作、缺目标线，都整仓不参与，绝不替用户 stash 或者强行切换。
 */

/** 一条「源分支 → 目标线」的形态预判。 */
export interface MergeIntoLinePreview {
  target: string;
  kind: 'up-to-date' | 'fast-forward' | 'merge-commit';
  incomingCommits: number;
}

/** 单仓预检：哪些源分支要合、各合到哪几条线、各自会是什么形态。 */
export interface BatchMergeRepositoryPlan {
  repositoryId: string;
  repositoryName: string;
  /** 整仓级阻塞；非空时该仓库整仓不参与本轮。 */
  blocker: string | null;
  /** 预检时的当前分支；全部合完要切回这里。冲突暂停时切不回来。 */
  currentBranch: string | null;
  /** 实际存在的目标线，例如 `['dev', 'main']`。 */
  targets: string[];
  /** 该仓全部本地分支名（供弹窗「合并到」候选，允许选任意本地分支作为目标线）。 */
  localBranches: string[];
  /** 源分支 = 非双线分支，且至少有一条线不是「已包含」。 */
  sources: Array<{
    name: string;
    head: string;
    /** 逐线预判；`up-to-date` 的线在执行时直接跳过，不产生空 merge。 */
    merges: MergeIntoLinePreview[];
    /** 这条源分支整体被挡下的原因（无共同历史等）。 */
    blocker: string | null;
  }>;
  /** 被识别为双线、因此不作为源的分支，供弹窗解释「它为什么不在列表里」。 */
  excluded: string[];
  /**
   * 已经完整合进每条目标线的非双线分支（含「本来就已同步」的）。
   *
   * 用于「没有可合并内容时也能清理」：这类分支不是源（没有待合并的线），但可以在
   * 勾选「合并后删除已合并的任务分支」时安全删除（删除前仍会逐线复核祖先关系）。
   */
  mergedBranches: string[];
  /** 工作区有未提交改动：此时不能合并（要切分支会带脏改动）；但非当前分支的已合并分支仍可清理。 */
  worktreeDirty: boolean;
  /** 因「是当前分支且工作区脏」而无法清理的分支说明；为空表示没有这类阻塞。 */
  cleanupBlockedReason: string | null;
  /** 实际要执行的合并条数（已排除 up-to-date），用于提示规模。 */
  pendingMerges: number;
}

export interface BatchMergeBranchesPlan {
  /** 有可执行合并的仓库排在前面；只是展示顺序，执行范围看各仓的 `sources` / `blocker`。 */
  repositories: BatchMergeRepositoryPlan[];
  eligible: number;
  total: number;
}

/**
 * 执行时回传的预览快照。
 *
 * 与推送同一套理由：预检和执行之间用户可能又提交了东西。带上 head 后，服务端只合
 * 它看过的那一版；分支变了就跳过那条，而不是顺手把新提交也合进去。
 */
export type BatchMergeTargets = Array<{
  repositoryId: string;
  /** 该仓库要合并的源分支；按预览顺序执行。 */
  sources: Array<{ name: string; head: string }>;
  /** 目标线，按预览顺序执行。 */
  targets: string[];
}>;

/** 单条「源分支 → 目标线」的最终结果。 */
export interface MergedIntoLineResult {
  source: string;
  target: string;
  /**
   * `merged` = 产生了合并提交，`fast-forward` = 直接快进，`up-to-date` = 已包含，
   * `conflict` = 合并暂停（仓库停在该目标线上），`skipped` / `failed` = 未执行或出错。
   */
  state: 'merged' | 'fast-forward' | 'up-to-date' | 'conflict' | 'skipped' | 'failed';
  message: string;
}

export interface MergeBranchesResult {
  merges: MergedIntoLineResult[];
  /** 全部完成后切回的分支名；冲突暂停或切回失败时为 `null`。若原分支被清理，这里落在目标线上。 */
  restoredBranch: string | null;
  /** 可选清理：本轮删除的非双线本地分支（只删已完全合进所有目标线的）。 */
  deletedBranches: string[];
  /** 想删但没删的分支及原因（没合干净、被其他 worktree 占用、删除失败等）。 */
  deleteSkipped: Array<{ name: string; reason: string }>;
  status: RepositoryStatus;
  /** 一句话总结，写进操作记录。 */
  summary: string;
}

export type OperationType =
  | 'merge'
  | 'merge-branches'
  | 'fetch'
  | 'pull'
  | 'pull-branches'
  | 'sync'
  | 'push'
  | 'push-branches'
  | 'commit'
  | 'stash'
  | 'switch-branch'
  | 'set-upstream'
  | 'branch'
  | 'conflict'
  | 'tag'
  | 'remote-protocol'
  | 'remote'
  | 'undo-commit'
  | 'revert'
  | 'cherry-pick';
export type BatchOperationType = 'fetch' | 'pull' | 'pull-branches' | 'push' | 'push-branches' | 'merge-branches';
/**
 * 能单独重试的联网操作类型（单仓维度）。
 *
 * 刻意与 `BatchOperationType` 分开：两者此前共用同一个类型，导致「单仓能重试 sync」
 * 这件事被错误地表达成了「批量支持 sync」。批量不提供同步——合并加自动推送
 * 放在一次批量里风险太高，只能进单个仓库处理。
 */
export type RetryableOperationType = 'fetch' | 'pull' | 'sync' | 'push';
export type OperationState = 'queued' | 'running' | 'success' | 'failed' | 'skipped';
/**
 * `interrupted` 专给后台批次（自动 Fetch）用：用户发起了自己的操作，它把仓库让出去。
 *
 * 与 `blocked` 分开是为了不污染「需处理」——让路是设计内的行为，不是需要用户修的问题；
 * 也不该进重试清单，下一轮自动 Fetch 会重新覆盖这些仓库。
 */
export type OperationSkipReason = 'not-needed' | 'blocked' | 'disabled' | 'interrupted' | 'cancelled';

export interface OperationRecord {
  id: string;
  batchId: string | null;
  repositoryId: string;
  repositoryName: string;
  type: OperationType;
  state: OperationState;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  message: string;
  /** 多分支/双线批次的逐分支结果；普通单仓操作为空。 */
  details?: string[] | null;
  /** Optional for compatibility with operation logs written before skip classification existed. */
  skipReason?: OperationSkipReason | null;
  /**
   * 操作本身成功，但有一部分结果需要用户注意（目前用于「Auto Stash 恢复失败」：
   * 改动没回到工作区、仍安全留在 Stash 列表）。state 仍是 success，界面据此额外高亮，
   * 避免用户以为一切正常、直到下次提交才发现改动不见了。
   */
  warning?: string | null;
}

export interface BatchRecord {
  id: string;
  type: BatchOperationType;
  state: 'running' | 'completed';
  createdAt: string;
  finishedAt: string | null;
  total: number;
  completed: number;
  success: number;
  skipped: number;
  failed: number;
  /**
   * 后台批次（自动 Fetch）：只在前台没有操作时占用仓库，用户一发起自己的批次就收工。
   *
   * 缺省（undefined）表示前台批次，与旧记录兼容。
   */
  background?: boolean;
  /** 后台批次被前台操作提前收工，`completed` 里有一部分是「让路」而不是真的执行过。 */
  interrupted?: boolean;
  /** 用户主动停止了本轮批次；剩余未执行项记为 `cancelled`（不算需处理、不进重试清单）。 */
  cancelled?: boolean;
  /** 协作式停止标志：只影响调度（不再取新仓库），不是持久状态；界面不直接展示。 */
  cancelRequested?: boolean;
}

export interface OperationsPayload {
  batches: BatchRecord[];
  operations: OperationRecord[];
}

/**
 * 远端主机的凭证状态；服务于设置里的「远端访问」区。
 *
 * 为什么按 host 归并而不是按仓库：git 的凭证按 `protocol://host` 存取，
 * 同主机下的仓库共享同一条记录，用户只需录入一次。
 */
export interface RemoteCredentialHost {
  /** 主机名，例如 `gitee.com`。 */
  host: string;
  /** 传输协议。只有 `https` 需要凭证；`ssh` 走密钥，`other` 不做管理。 */
  protocol: 'https' | 'ssh' | 'other';
  /** 使用该主机的已启用仓库数量。 */
  repositoryCount: number;
  /** 仓库名样例（最多 3 个），用于让用户认出这条记录对应哪些仓库。 */
  repositories: string[];
  /** 是否已存有可用凭证。`ssh` / `other` 不适用，为 `null`。 */
  hasCredential: boolean | null;
}

export interface RemoteCredentialOverview {
  /** 按「需要处理的排前面」排序：https 缺凭证 → https 有凭证 → ssh → other。 */
  hosts: RemoteCredentialHost[];
  /**
   * 当前生效的 `credential.helper`。为空表示没有配置凭证助手，
   * 此时写入的凭证不会持久化——界面要提前告诉用户，而不是让写入静默失效。
   */
  credentialHelper: string | null;
}

/** 单个仓库的远端协议切换结果。 */
export interface RemoteProtocolSwitchResult {
  status: RepositoryStatus;
  /** 切换前地址。 */
  from: string;
  /** 切换后地址。 */
  to: string;
  /** 切换后只读探活的结论。 */
  verification: 'reachable' | 'needs-credential' | 'unverified';
  /** 需要向用户补充的说明；无需补充时为 null。 */
  note: string | null;
}

/** 批量切换远端协议的结果汇总；逐仓库给出成功 / 跳过 / 失败。 */
export interface RemoteProtocolBatchResult {
  target: RemoteProtocol;
  switched: Array<{ id: string; name: string; from: string; to: string; verification: 'reachable' | 'needs-credential' | 'unverified' }>;
  skipped: Array<{ id: string; name: string; reason: string }>;
  failed: Array<{ id: string; name: string; message: string }>;
}

export interface SaveRemoteCredentialRequest {
  host: string;
  username: string;
  /** 口令或私人令牌。只在请求体内传输，不写配置文件、不进日志。 */
  secret: string;
}

/**
 * 仓库里的一个远端（remote）。
 *
 * 舰队级操作（fetch / pull / push / 协议切换）只认配置里的默认远端，
 * 所以这里用 `isDefault` 标出来——用户改别的远端时界面必须能说明
 * 「这个改动不会影响舰队操作，除非它就是默认远端」。
 */
export interface RepositoryRemote {
  /** 远端名，例如 `origin`。 */
  name: string;
  /** fetch 地址。 */
  url: string;
  /** 与 fetch 不同的推送地址（`remote.<name>.pushurl`）；未单独设置或与 fetch 相同时为 `null`。 */
  pushUrl: string | null;
  /** 解析出的协议；识别不了时为 `null`。 */
  protocol: RemoteProtocol | 'other' | null;
  /** 解析出的主机名；识别不了时为 `null`。 */
  host: string | null;
  /** 是否是舰队配置里的默认远端。 */
  isDefault: boolean;
}

/** 某个仓库的远端列表。 */
export interface RepositoryRemotesSnapshot {
  /** 舰队配置里的默认远端名；fetch / pull / push 都以它为目标。 */
  defaultRemote: string;
  remotes: RepositoryRemote[];
}

/** 远端增删改之后的结果；一并带回最新状态，避免前端再取一次。 */
export interface RepositoryRemoteMutation {
  status: RepositoryStatus;
  defaultRemote: string;
  remotes: RepositoryRemote[];
  /** 需要提醒用户的风险（例如改动的是默认远端）；没有时为 `null`。 */
  warning: string | null;
}

/**
 * 历史改写（修正上次提交 / 撤销上次提交）的可行性快照。
 *
 * 界面要在**点下去之前**就说明三件事，因此一次把它读全：
 * 1. 上一次提交是什么、是否已经推送（改写已推送的提交会造成本地与远端分叉）；
 * 2. 当前暂存区 + 分支 + HEAD 的指纹（执行时必须原样带回，防止期间被改动）；
 * 3. 是否处于冲突 / 进行中的 Git 操作（此时禁止改写历史）。
 */
export interface LastCommitSnapshot {
  /** 上一次提交；仓库尚无提交时为 `null`。 */
  commit: {
    hash: string;
    subject: string;
    /** 按**本地**远端跟踪记录判断该提交是否已在远端分支上；不联网。 */
    pushed: 'yes' | 'no';
    /** 命中时最先命中的远端跟踪引用，供界面说明出处。 */
    pushedRef: string | null;
    /** 上次提交是否为合并提交（父提交多于一个）。 */
    merge: boolean;
    /** 是否存在更早的提交；为 `false` 说明这是仓库的第一个提交。 */
    hasParent: boolean;
  } | null;
  /**
   * 「当前分支 + HEAD」的指纹；执行改写时必须原样带回。
   *
   * 刻意不含暂存区：改写历史要守住的是「别把 HEAD 换掉的另一个提交改掉」，
   * 而暂存区在期间变了并不危险——amend 按执行时的实际暂存内容并入即可。
   * 若把暂存区算进来，用户每暂存一个文件都会让按钮失效，反而碍事。
   */
  fingerprint: string;
  /** 当前已暂存的文件数；amend 会把它们并入上次提交（实际并入数在执行时才最终确定）。 */
  stagedCount: number;
  /** 不允许改写历史的原因；可行时为 `null`。 */
  blocked: string | null;
}

/** 历史改写的结果。 */
export interface CommitRewriteResult {
  status: RepositoryStatus;
  /** 改写后的 HEAD；撤销首个提交后仓库变成「尚无提交」，此时为 `null`。 */
  hash: string | null;
  /** 被改写的那个提交此前是否已在远端（依据本地跟踪记录）。 */
  pushed: 'yes' | 'no';
  pushedRef: string | null;
  /** 暂存内容是否完整进入新提交（amend）或完整退回暂存区（撤销）。 */
  consistent: boolean;
}

/** 把单个提交应用到当前分支的两种方式。 */
export type ReplayKind = 'revert' | 'cherry-pick';

/**
 * 应用单个提交的结果。
 *
 * 冲突时**不在这里表示暂停态**：抛的是带 `mergePausedErrorCode` 的冲突错误，
 * 界面据此切到工作区，之后由既有的「继续 / 中止」处理——与合并暂停走同一条路。
 */
export interface ReplayResult {
  kind: ReplayKind;
  /** 被应用的来源提交（完整 sha）。 */
  source: string;
  /** 新产生的提交。 */
  hash: string | null;
  /** 供结果提示使用的一句话。 */
  message: string;
}

/** 克隆远端仓库到根目录后的登记结果。 */
export interface CloneRepositoryResult {
  repository: RepositoryConfig;
  /** 克隆到的目录名（相对根目录）。 */
  directory: string;
}

/** 克隆进度轮询的响应。`progress` 为 `null` 表示这个 id 还没有（或已经过期）。 */
export interface CloneProgressResult {
  progress: CloneProgress | null;
}

/**
 * 克隆过程中 git 报出的阶段。
 *
 * 与 git 自己的阶段一一对应，**不做加权折算**：一个 2 GB 的仓库在
 * `receiving` 上花掉九成时间，把它折进一个总体百分比只会让进度条在
 * 阶段切换时倒退。界面因此显示「当前阶段 + 该阶段百分比」，
 * 阶段之间是并列关系，不是总进度的一段。
 */
export type ClonePhase = 'connecting' | 'counting' | 'compressing' | 'receiving' | 'resolving' | 'checkout';

/** 克隆进度快照。字段缺失表示该阶段没有可量化的信息（如 `connecting`）。 */
export interface CloneProgress {
  phase: ClonePhase;
  /** 当前阶段百分比 0-100；`null` 表示该阶段无量化的进度。 */
  percent: number | null;
  /** 当前阶段已完成数量（对象数 / 文件数）。 */
  current: number | null;
  /** 当前阶段总量。 */
  total: number | null;
  /** 「12.30 MiB」，只有接收阶段有值，原样取自 git 的文案。 */
  size: string | null;
  /** 「1.50 MiB/s」。 */
  speed: string | null;
}

/**
 * 检查更新的结果。
 *
 * 查询失败**不抛错**：它只是顶栏上一个可选提示，拿不到就照常工作。
 * `reason` 有值表示这次没查成，界面显示原因而不是「已是最新」——否则会把
 * 断网说成没有新版本。
 */
export interface ReleaseCheckResult {
  /** 上游最新版本号（已去掉 `v` 前缀）；查询失败或没有发布记录时为 null。 */
  latest: string | null;
  /** 最新版本的构建号；云端没给时为 null。同版本重打包靠它识别。 */
  latestBuild: number | null;
  /** 对应的发布页地址；可直接下载时就是安装包地址，否则是发布页。 */
  releaseUrl: string | null;
  /** 更新动作：应用内下载，或引导到应用商店。 */
  action: 'download' | 'open_store' | null;
  /** 只有 action=open_store 时非空。 */
  storeUrl: string | null;
  /** 是否强制更新（通常是安全修复）；界面要单独提示。 */
  mandatory: boolean;
  /**
   * 安装包的期望大小与 SHA-256。更新服务返回时用于下载后校验；
   * 没有时下载结果标记为未校验，并拒绝直接打开。
   */
  downloadSize: number | null;
  downloadSha256: string | null;
  checkedAt: string;
  reason: string | null;
}

/**
 * 应用内下载更新安装包的状态（服务端持有、前端轮询）。
 *
 * 为什么不直接在浏览器里 `fetch` 云端地址：客户端是走本机 loopback 的 WKWebView，
 * 跨域拉取 cloud/GitHub 会被 CORS 拦；交给服务端下载（无跨域限制）并落盘，
 * 前端只轮询进度，再把文件交给系统安装器。
 */
export interface UpdateDownloadStatus {
  status: 'idle' | 'downloading' | 'done' | 'error';
  /** 已接收字节数。 */
  receivedBytes: number;
  /** 安装包总字节数；服务器没给 content-length 时为 null。 */
  totalBytes: number | null;
  /** 落盘的绝对路径（仅 done 时有值）。 */
  filePath: string | null;
  /** 文件名，用于展示（仅下载中有意义）。 */
  fileName: string | null;
  /** 出错原因（仅 error 时有值）。 */
  error: string | null;
  /** 是否已按更新服务给的 size/SHA-256 校验通过；未校验的安装包不允许直接打开。 */
  verified: boolean;
  /** 本次下载对应的安装包地址；用于区分「上一次检查留下的已完成下载」。 */
  url: string | null;
}

/**
 * 单个仓库的提交汇总。
 *
 * 只回总数、不回日粒度明细：热力图只需要全局 daily，仓库榜只需要 total。
 * 明细按「仓库 × 天」展开是 O(仓库数 × 天数)，20 个仓库两年历史就是上千条键，
 * 而页面上一个字都用不到。
 */
export interface RepositoryCommitHeatmap {
  repositoryId: string;
  repositoryName: string;
  /** 该仓库在所选时间段内的提交总数（全部分支，不含合并提交） */
  total: number;
  /**
   * 最近一次提交的日期（YYYY-MM-DD）。没有提交记录时为 null。
   * 「多久没动」只能由客户端按当天日期算，所以这里给日期而不是天数。
   */
  lastCommitDate: string | null;
  /**
   * 所选时间段内的新增行（已剔除 lock / 构建产物 / 二进制等生成文件）。
   *
   * 与 `total` 同一窗口，只是统计方式不同：提交数来自 `git log`，行数要另跑一遍
   * numstat，所以两者由不同的缓存维护（见 `code-volume.ts`）。全历史口径的行数
   * 代价过高——要为每个仓库重走一遍 diff。
   */
  additions: number;
  /** 所选时间段内的删除行，口径同 `additions` */
  deletions: number;
  /** 该仓库的 numstat 失败；`additions/deletions` 不可信，界面应标记而不是显示 0 行 */
  volumeFailed?: boolean;
}

/**
 * 一个贡献者的身份与产出。
 *
 * `name` 是归并后的展示名，同一个人多种写法（大小写、带不带英文名、中英文名）
 * 已经被合并；`aliases` 保留其它写法，界面放在 title 里，让合并结果可核对。
 */
export interface AuthorContribution {
  name: string;
  /** 其它被合并进来的写法（已排除仅大小写不同的重复项） */
  aliases: string[];
  /** 所选时间段内的提交数 */
  commits: number;
  /** 所选时间段内新增行（已剔除生成文件） */
  additions: number;
  /** 所选时间段内删除行 */
  deletions: number;
}

/**
 * 所选时间段的代码量汇总。
 *
 * 提交数回答不了「做了多少」：一次依赖升级能刷出几万行 lock 文件，
 * 一次提交也可能只改一个错别字。这组数字才是产出量。
 */
export interface CommitCodeVolumeSummary {
  additions: number;
  deletions: number;
  /** 改动文件次（同一文件在两次提交里算两次） */
  files: number;
  /** 命中生成文件规则、被剔除的文件次 */
  excludedFiles: number;
  /** 二进制改动文件次，不计入行数 */
  binaryFiles: number;
}

/**
 * 非上班时间推算结果，单位均为分钟。
 *
 * 口径见 `src/server/analytics/overtime.ts`：相邻提交间隔 ≤90 分钟算同一工作段，
 * 每段开工前补 30 分钟准备时间，落在「工作日 08:30 前 / 18:00 后、周末全天」的部分
 * 记为非上班时间。提交数说明不了投入多久，这组数字才是时长。
 */
export interface CommitOvertimeSummary {
  /** 所有工作段合计的模型推算工时，含正常上班时段 */
  workMinutes: number;
  /** 落在非上班时段的总时长 = workdayMinutes + weekendMinutes */
  offHoursMinutes: number;
  /** 工作日 08:30 前 + 午休 + 18:00 后 */
  workdayMinutes: number;
  /** 周末全天 */
  weekendMinutes: number;
  /** 工作日 08:30 之前的部分 */
  earlyMinutes: number;
  /** 工作日 18:00 之后的部分 */
  eveningMinutes: number;
  /**
   * 午休 12:00–13:30 里**有提交锚定**的那部分。
   *
   * 跨过午休但午休内没有提交的时间不计入任何一档（既不算上班也不算加班），
   * 所以这个数通常远小于「午休时段有多长」。
   */
  lunchMinutes: number;
  /** 独立工作段数 */
  segments: number;
  /** 有非上班时间的自然日数 */
  activeDays: number;
  /**
   * 上面这些天里，非上班时长不足 15 分钟的天数。
   *
   * 典型来源是「下班前最后几分钟提交了一次」——它确实落在非上班时段，但把它读成
   * 「这一天有加班投入」并不合适。数字不剔（口径一旦带阈值就得年年解释），
   * 而是单列出来，让「涉及 796 天」这句话有第三个数可对读。
   */
  lightDays: number;
  /** offHoursMinutes ÷ 480，保留两位小数 */
  equivalentDays: number;
}

/** null 为全部启用仓库；空数组为明确的空选择。 */
export type AnalyticsRepositoryScope = string[] | null;

/** 同一时间窗口与仓库范围内的 Git commit 聚合数据。 */
export interface CommitHeatmapData {
  /** 本次实际请求的仓库范围；null 为全部，[] 为未选仓库。 */
  repositoryScope: AnalyticsRepositoryScope;
  /**
   * 本次统计实际用的时间窗口。
   *
   * 服务端算完回传：客户端据此显示「近一年 · 2025-10-27 ~ 2026-10-25」，
   * 也让「界面上的范围」和「服务端真正算的范围」有一处可以对账——
   * 之前两者各写各的，热力图标 52 周、非上班时间却是全部历史。
   */
  range: {
    /** 预设的周数；自定义范围（`kind: 'custom'`）为 null */
    weeks: number | null;
    /** 预设按钮之一，还是用户自选的起止日期 */
    kind: 'preset' | 'custom';
    label: string;
    start: string;
    end: string;
  };
  /** 日粒度全局 commit 计数；key 为本地日期（YYYY-MM-DD） */
  daily: Record<string, number>;
  /**
   * 提交时段分布：7 行（周一 → 周日）× 24 列（0–23 时）。
   * 小时取 `%aI` 里的**作者本地时间**——「他当时几点在写」比统一换算到某个时区更有意义。
   */
  hourly: number[][];
  /** 按仓库汇总，按总数降序 */
  byRepo: RepositoryCommitHeatmap[];
  /** 按作者拆分，按提交数降序（仅取前 50）；同一人的多种写法已归并 */
  byAuthor: AuthorContribution[];
  /** 所选时间段内的代码量汇总 */
  codeVolume: CommitCodeVolumeSummary;
  /**
   * 代码量还在后台算，`codeVolume` 是全零占位。
   *
   * 首屏只等提交数（全历史 log 合计 1.6 s），把逐提交 numstat（合计 15.1 s）
   * 放到后台，客户端看到这个标记就隔几秒补一次请求。缺省 / false 表示数字可信。
   */
  volumePending?: boolean;
  /** 至少一个仓库的代码量统计失败；汇总数字只含成功部分 */
  volumeFailed?: boolean;
  /** 非上班时间推算；没有提交时各项为 0 */
  overtime: CommitOvertimeSummary;
  /** 统计摘要 */
  summary: {
    totalCommits: number;
    /** 所选范围中参与统计的启用仓库数 */
    totalRepos: number;
    /** 有提交记录的仓库数（全部历史口径：只用来判断「有没有东西可看」） */
    activeRepos: number;
    /** 窗口内最早一次提交的日期 */
    firstDate: string | null;
    /** 窗口内最近一次提交的日期 */
    lastDate: string | null;
    /**
     * 读取失败的仓库（目录不存在、不是 Git 仓库、没有权限）。
     *
     * 与「没有提交」必须分开：前者是环境坏了，后者只是还没开始写。
     * 混成一堆的话，界面只能含糊地说「没有可统计的提交」，而用户
     * 真正该做的是去检查那个画了红叉的路径。
     */
    unreadable: {
      count: number;
      /** 仓库名，最多 10 个；超出部分只看 count */
      names: string[];
      /**
       * git 给出的失败原因（第一行，去重后取最常见的一条）。
       *
       * 界面原来自己写死了「目录不可访问或不是 Git 仓库」，可实际上读不到的原因
       * 远不止这两种——2026-10-23 就遇到 `xcode-select` 指向未接受许可的 Xcode，
       * `/usr/bin/git` 直接拒绝执行，53 个仓库全挂，界面却让用户去查路径。
       * 把 git 的原话交上来，才不会把人引到错的地方。
       */
      reason: string | null;
    };
  };
}


/** 动态页的作者筛选：全部作者，或只显示本机身份提交的内容。 */
export type ActivityAuthorMode = 'all' | 'me';

/** 一条提交在动态里的展示形态（分支/标签只含直接指向该提交的引用）。 */
export interface ActivityCommitItem {
  hash: string;
  subject: string;
  /** 提交落地时间（committer date），与排序、分组使用同一个时钟 */
  at: string;
  branches: string[];
  tags: string[];
}

/**
 * 同一仓库、同一作者、时间相邻的若干次提交。
 *
 * 一次提交一张卡会把「一个上午提交 12 次」刷成 12 屏，所以服务端按
 * 「同仓库 + 同作者 + 间隔不超过 2 小时」合并；中间夹了别的动态（推送、合并）
 * 就断开，时间线仍按真实顺序读。
 */
export interface ActivityCommitGroupEvent {
  kind: 'commit-group';
  /** 稳定 id：`commits:<repositoryId>:<组内最新提交哈希>` */
  id: string;
  /** 组内最新一次提交的时间；排序与分页都用它 */
  at: string;
  repositoryId: string;
  repositoryName: string;
  authorName: string;
  authorEmail: string;
  commits: ActivityCommitItem[];
}

/** 用户在本应用里做过的事：推送、拉取、合并、建分支、打标签…… */
export interface ActivityOperationEvent {
  kind: 'operation';
  id: string;
  /** 完成时间；没有完成时间时用开始时间 */
  at: string;
  repositoryId: string;
  repositoryName: string;
  type: OperationType;
  state: OperationState;
  message: string;
  durationMs: number | null;
  /** 多分支/双线批次的逐分支结果 */
  details: string[] | null;
}

/** 批量操作里的单个仓库结果；卡片可展开逐仓查看。 */
export interface ActivityOperationBatchItem {
  repositoryId: string;
  repositoryName: string;
  state: OperationState;
  message: string;
  durationMs: number | null;
  details: string[] | null;
}

/**
 * 一次批量操作（同一 batchId 的多条逐仓操作）合成的一张卡。
 *
 * 批量推送/拉取/合并会为每个仓库写一条操作记录；逐条展示会让一次动作刷出
 * 几十张几乎相同的卡。合并后卡片标题带总数，展开仍能看到每个仓库的结果。
 */
export interface ActivityOperationBatchEvent {
  kind: 'operation-batch';
  /** `batch:<batchId>` */
  id: string;
  /** 组内最晚的完成时间 */
  at: string;
  type: OperationType;
  /** 全部成功 / 全部失败 / 部分失败 */
  state: 'success' | 'failed' | 'partial';
  repositories: ActivityOperationBatchItem[];
  successCount: number;
  failedCount: number;
}

export type ActivityFeedEvent = ActivityCommitGroupEvent | ActivityOperationEvent | ActivityOperationBatchEvent;

/** 某一天的计数；动态页的日期头与顶部摘要共用。 */
export interface ActivityDayCounts {
  commits: number;
  operations: number;
}

export interface ActivityFeedSummary {
  /** 窗口内的提交总数（按提交条数，不是卡片数） */
  commits: number;
  /** 窗口内展示出来的操作数（已剔除自动 Fetch、提交等重复/背景事件） */
  operations: number;
  /** 有动态的仓库数 */
  repositories: number;
  /** 有提交的作者数（去重后的展示名） */
  authors: number;
  /** key 为本地日期 YYYY-MM-DD */
  days: Record<string, ActivityDayCounts>;
}

/**
 * 全局动态的一页数据。
 *
 * 游标是最后一条动态的 `at|id`，服务端从缓存的整窗结果里切片；同一窗口内
 * 翻页不会重复或漏项。换范围/换仓库/切作者都会重算，游标随之失效。
 */
export interface ActivityFeedData {
  events: ActivityFeedEvent[];
  nextCursor: string | null;
  range: {
    /** 预设天数：7 / 15 / 30 / 60 / 90 / 180 / 365 */
    days: number;
    label: string;
    /** 本地日期，含当天 */
    start: string;
    end: string;
  };
  summary: ActivityFeedSummary;
  sources: {
    commits: {
      /** 成功读取的仓库数 */
      scanned: number;
      /** 单仓提交超过上限、只取了最近 N 条的仓库数 */
      truncated: number;
      unreadable: {
        count: number;
        /** 仓库名，最多 10 个 */
        names: string[];
        /** git 给出的失败原因（第一行，去重后取最常见的一条） */
        reason: string | null;
      };
    };
    operations: {
      /** 操作日志的保留天数；动态范围超过它时，更早的时间只有提交 */
      retentionDays: number;
      /** 操作记录超过动态展示上限，只保留了最近的一部分 */
      truncated: boolean;
    };
  };
}
