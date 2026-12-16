import { z } from 'zod';
import { codeFonts, configurationExportKind, darkThemes, defaultDarkTheme, interfaceFonts, maxMergeSourceSelection, maxPushBranchSelection, maxStashFileSelection } from './contracts.js';
import { normalizeAnalyticsRepositoryScope } from './analytics-scope.js';

export const analyticsRepositoryScopeSchema = z.array(z.string().min(1).max(120)).max(10_000)
  .nullable().transform(normalizeAnalyticsRepositoryScope);

export const analyticsQuerySchema = z.object({
  weeks: z.unknown().optional(),
  // 首屏只等提交数，代码量后台算（见 CommitHeatmapData.volumePending）
  deferVolume: z.unknown().optional(),
  // 自定义时间段：`start` / `end` 都是本地日期串，服务端按「早 → 晚」精确到天裁剪
  start: z.unknown().optional(),
  end: z.unknown().optional(),
  repositoryIds: z.preprocess((value) => {
    if (typeof value !== 'string') return value;
    try { return JSON.parse(value); } catch { return value; }
  }, analyticsRepositoryScopeSchema.optional()),
});

/**
 * 动态页查询。
 *
 * `repositoryIds` 同时接受 JSON（客户端）与逗号串（手写调试）：两者都指向
 * 「明确选中的仓库」，解析失败就当作没传，不要让一个只读页因为参数格式白屏。
 */
export const activityQuerySchema = z.object({
  range: z.unknown().optional(),
  repositoryIds: z.preprocess((value) => {
    if (typeof value !== 'string') return value;
    const text = value.trim();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return text.split(',').map((entry) => entry.trim()).filter(Boolean);
    }
  }, z.union([z.array(z.string().min(1).max(200)).max(10_000), z.null()]).optional()),
  author: z.unknown().optional(),
  q: z.string().max(120).optional(),
  cursor: z.string().min(1).max(500).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  refresh: z.unknown().optional(),
});

/**
 * 深色主题取值。
 *
 * 旧版只有 `moon` 一个主题，它已被五套深色主题取代；这里把历史配置里的
 * `'moon'` 归一化成默认主题，让升级后的 profile.yaml 仍能读出来，并在下次写入时落成新值。
 */
const darkThemeSchema = z.preprocess(
  (value) => (value === 'moon' ? defaultDarkTheme : value),
  z.enum(darkThemes).default(defaultDarkTheme),
);

export const profileViewPreferencesSchema = z.object({
  repositorySort: z.enum(['activity', 'name', 'group', 'commit', 'fetch']).default('activity'),
  repositoryFilter: z.enum(['all', 'today', 'attention', 'dirty', 'ahead', 'behind', 'stale']).default('all'),
  repositoryGroup: z.string().trim().min(1).max(80).nullable().default(null),
  batchScope: z.enum(['visible', 'all']).default('visible'),
  interfaceFont: z.enum(interfaceFonts).optional(),
  interfaceFontSize: z.number().int().min(12).max(16).optional(),
  codeFont: z.enum(codeFonts).optional(),
  codeFontSize: z.number().int().min(12).max(16).optional(),
  fileListView: z.enum(['flat', 'tree']).optional(),
  analyticsRepositoryIds: analyticsRepositoryScopeSchema.optional(),
});

export const profileConfigSchema = z.object({
  version: z.literal(1),
  profile: z.object({
    displayName: z.string().trim().min(1).max(80),
    avatar: z.string().trim().max(500).nullable(),
    locale: z.enum(['zh-CN', 'en-US']),
    theme: darkThemeSchema,
    preferredCommitLanguage: z.enum(['zh-CN', 'en-US']),
    // 旧配置可能写过 auto-commit；该模式已移除，读取时一次性回落到「生成后确认」，
    // 避免历史 profile 因枚举收窄而整份解析失败。
    aiCommitMode: z.preprocess((value) => (value === 'auto-commit' ? 'review' : value), z.literal('review')),
    autoFetchIntervalMinutes: z.union([
      z.literal(0),
      z.literal(15),
      z.literal(30),
      z.literal(60),
      z.literal(120),
      z.literal(240),
    ]).default(0),
    viewPreferences: profileViewPreferencesSchema.default({
      repositorySort: 'activity',
      repositoryFilter: 'all',
      repositoryGroup: null,
      batchScope: 'visible',
    }),
  }),
  gitIdentity: z.object({ source: z.literal('git-config') }),
  migrations: z.object({
    activitySortDefault: z.boolean().default(false),
  }).default({ activitySortDefault: false }),
});

export const capabilitiesSchema = z.object({
  fetch: z.boolean(),
  pull: z.boolean(),
  stage: z.boolean(),
  commit: z.boolean(),
  stash: z.boolean().default(true),
  push: z.boolean(),
});

export const repositoryConfigSchema = z.object({
  id: z.string().min(3).max(120),
  name: z.string().trim().min(1).max(120),
  root: z.string().min(1).max(80),
  path: z.string().min(1).max(1000),
  group: z.string().trim().min(1).max(80),
  enabled: z.boolean(),
  pinned: z.boolean(),
  order: z.number().int().min(0).max(100000),
  tags: z.array(z.string().trim().min(1).max(40)).max(20),
  aiCommitPolicy: z.enum(['disabled', 'stat-only', 'redacted-patch']).default('redacted-patch'),
  capabilities: capabilitiesSchema,
});

export const repositoriesConfigSchema = z.object({
  version: z.literal(1),
  settings: z.object({
    roots: z.record(z.string().min(1), z.string().min(1)),
    defaultRemote: z.string().min(1).max(80),
    scanDepth: z.number().int().min(1).max(5),
    localScanConcurrency: z.number().int().min(1).max(20),
    networkConcurrency: z.number().int().min(1).max(10),
  }),
  repositories: z.array(repositoryConfigSchema),
});

export const profileUpdateSchema = profileConfigSchema.shape.profile;
/**
 * 只改主题的窄接口。
 *
 * 切换主题是即时动作，不该把表单里其它未保存改动一起落盘，所以这里用 `.strict()`
 * 明确拒绝多余字段——否则调用方会以为它可以当整体 profile 更新用。
 */
export const themeUpdateSchema = z.object({ theme: darkThemeSchema }).strict();
export const viewPreferencesUpdateSchema = profileViewPreferencesSchema;

export const addRootSchema = z.object({
  // `id` is retained only for older clients. New clients submit a path and
  // let the server generate the opaque internal key.
  id: z.string().trim().regex(/^[a-z][a-z0-9-]{0,31}$/).optional(),
  path: z.string().trim().min(1).max(2000),
});

export const scanRootSchema = z.object({ rootId: z.string().min(1).max(80) });

export const directoryPickerSchema = z.object({
  initialPath: z.string().trim().min(1).max(2000).optional(),
});

export const nativeFolderPickerSchema = z.object({
  prompt: z.string().trim().min(1).max(120).default('选择会话备份文件夹'),
});

export const repositoryManifestPreviewSchema = z.object({
  sourcePath: z.string().trim().min(1).max(2000),
});

export const repositoryImportCandidateSchema = z.object({
  rootId: z.string().min(1).max(80),
  relativePath: z.string().min(1).max(1000),
  name: z.string().trim().min(1).max(120),
  group: z.string().trim().min(1).max(80),
});

export const repositoryManifestImportSchema = z.object({
  sourcePath: z.string().trim().min(1).max(2000),
  candidates: z.array(repositoryImportCandidateSchema).min(1).max(100),
});

/**
 * 跨机配置导入的载荷。
 *
 * 这份 JSON 来自用户自己另一台电脑（或手工编辑过），属于**不可信输入**：
 * 路径、名字、远端地址都可能被改坏。所以逐字段限长限形，并对仓库数量设上限
 * （一次最多 1000 个，否则预览阶段就会把机器跑满）。`.strict()` 让多出来的字段
 * 直接报错——静默忽略会让人以为某个字段生效了。
 */

/**
 * 导出包里的能力开关：允许整段缺失（早于这个字段的导出文件），也允许只写几项。
 *
 * 缺失一律按 `true` 补齐，与新建仓库的默认值一致。反过来「缺了就当 false」会让
 * 旧文件导进来后一堆仓库不能提交、不能推送，用户完全看不出是字段没带导致的。
 */
const exportCapabilitiesSchema = z
  .object({
    fetch: z.boolean().optional(),
    pull: z.boolean().optional(),
    stage: z.boolean().optional(),
    commit: z.boolean().optional(),
    stash: z.boolean().optional(),
    push: z.boolean().optional(),
  })
  .strict()
  .default({})
  .transform((value) => ({
    fetch: value.fetch ?? true,
    pull: value.pull ?? true,
    stage: value.stage ?? true,
    commit: value.commit ?? true,
    stash: value.stash ?? true,
    push: value.push ?? true,
  }));

export const configurationExportRepositorySchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    // 空串按「未分组」处理：手改过的文件里 `"group": ""` 很常见，
    // 原样写进配置会让仓库列表多出一个没有名字的分组。
    group: z.string().trim().max(80).default('未分组').transform((value) => value || '未分组'),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
    pinned: z.boolean().default(false),
    enabled: z.boolean().default(true),
    // 旧导出文件没有这两项：按「默认策略 + 全开」处理，行为与加字段之前一致。
    aiCommitPolicy: z.enum(['disabled', 'stat-only', 'redacted-patch']).default('redacted-patch'),
    capabilities: exportCapabilitiesSchema,
    root: z.string().trim().max(80).default(''),
    path: z.string().trim().min(1).max(1000),
    remote: z.string().trim().min(1).max(2048).nullable().default(null),
  })
  .strict();

export const configurationAppearanceSchema = z
  .object({
    // 历史配置里可能出现 `moon`，走同一个归一化。
    theme: darkThemeSchema,
    interfaceFont: z.enum(interfaceFonts).optional(),
    interfaceFontSize: z.number().int().min(12).max(16).optional(),
    codeFont: z.enum(codeFonts).optional(),
    codeFontSize: z.number().int().min(12).max(16).optional(),
  })
  .strict();

/** Key 允许为空串（手改过的文件），读取方按「没带 Key」处理，不为难整份配置。 */
export const configurationAiSchema = z
  .object({
    apiKey: z.string().trim().max(500).nullable().default(null),
  })
  .strict();

export const configurationExportSchema = z
  .object({
    kind: z.literal(configurationExportKind),
    version: z.literal(1),
    exportedAt: z.string().trim().min(1).max(64),
    machine: z.string().trim().max(120).default(''),
    roots: z.record(z.string().min(1).max(80), z.string().min(1).max(2000)).default({}),
    // 条数上限只用来挡畸形文件，不是产品约束。早先的 200 是个真实的坑：
    // 导出端不校验条数，201 个仓库的舰队能导出、却导不回来，报错还只是
    // 「请求参数无效」。1000 条按每条约 250 字节算是 250 KB，
    // 远在 2 MB 的请求体边界之内。
    repositories: z.array(configurationExportRepositorySchema).max(1000),
    appearance: configurationAppearanceSchema.optional(),
    ai: configurationAiSchema.optional(),
  })
  .strict();

export const configurationImportPreviewSchema = z.object({
  payload: configurationExportSchema,
  rootId: z.string().min(1).max(80),
});

export const configurationSettingsSchema = z.object({
  payload: configurationExportSchema,
});

export const configurationImportSchema = z.object({
  payload: configurationExportSchema,
  rootId: z.string().min(1).max(80),
  key: z.string().trim().min(1).max(400),
});

export const addRepositorySchema = z.object({
  rootId: z.string().min(1).max(80),
  relativePath: z.string().min(1).max(1000),
  name: z.string().trim().min(1).max(120).optional(),
  group: z.string().trim().min(1).max(80).default('未分组'),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
});

export const updateRepositorySchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  group: z.string().trim().min(1).max(80).optional(),
  enabled: z.boolean().optional(),
  pinned: z.boolean().optional(),
  order: z.number().int().min(0).max(100000).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  aiCommitPolicy: z.enum(['disabled', 'stat-only', 'redacted-patch']).optional(),
  capabilities: capabilitiesSchema.partial().optional(),
});

export const pruneMissingRepositoriesSchema = z.object({
  ids: z.array(z.string().min(1).max(120)).min(1).max(500),
});

export const fileSelectionSchema = z.object({
  fileIds: z.array(z.string().uuid()).min(1).max(100),
});

export const fileActionSchema = z.object({ fileId: z.string().uuid() });

// 解决后文件可能因内容与 HEAD 一致而从列表消失，因此允许只传 path；fileId 仅用于
// 文件仍存在时做一次身份校验。
export const unresolveConflictSchema = z.object({
  fileId: z.string().uuid().optional(),
  path: z.string().min(1).max(4096).optional(),
}).refine((value) => Boolean(value.fileId || value.path), { message: '需要 fileId 或 path' });

export const pushForceSchema = z.object({
  expectedRemoteHead: z.string().regex(/^[a-f0-9]{40,64}$/, '远端提交哈希无效'),
  // 预览时看到的本机 HEAD。确认框到执行之间本机可能又提交/amend，必须绑定。
  expectedLocalHead: z.string().regex(/^[a-f0-9]{40,64}$/, '本机提交哈希无效'),
});

export const resolveConflictsBulkSchema = z.object({
  strategy: z.enum(['ours', 'theirs']),
});

export const resolveConflictSchema = z.object({
  fileId: z.string().uuid(),
  strategy: z.enum(['ours', 'theirs', 'mark-resolved', 'restore']),
  expectedConflictFingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional(),
});

export const applyHunksSchema = z.object({
  fileId: z.string().uuid(),
  // `discard` 是按块丢弃工作区改动（git apply --reverse，不带 --cached）。
  kind: z.enum(['staged', 'unstaged', 'discard']),
  hunkIndexes: z.array(z.number().int().min(0).max(10_000)).min(1).max(500),
});

// Tag 名的权威校验由服务端 `check-ref-format refs/tags/<name>` 完成；这里只做长度兜底。
const tagNameSchema = z.string().min(1).max(250);

export const createTagSchema = z.object({
  name: tagNameSchema,
  target: z.string().min(1).max(1024),
  message: z.string().max(2000).default(''),
  push: z.boolean().default(false),
});

export const pushTagSchema = z.object({
  name: tagNameSchema,
  // 省略时服务端用仓库配置里的 defaultRemote，避免客户端写死 remote 名。
  remote: z.string().regex(/^[A-Za-z0-9._-]+$/).max(255).optional(),
});

/**
 * 多分支推送的请求体。
 *
 * 分支名本身只做长度兜底，权威校验是服务端的 `check-ref-format`；`head` 必须是完整的
 * 对象 id，服务端拿它当推送源并复核分支 tip 没变。
 */
export const pushBranchesSchema = z.object({
  branches: z
    .array(
      z.object({
        name: z.string().min(1).max(255),
        head: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/),
      }),
    )
    .min(1)
    .max(maxPushBranchSelection, { message: `一次最多推送 ${maxPushBranchSelection} 个分支` })
    .refine(
      (branches) => new Set(branches.map((branch) => branch.name)).size === branches.length,
      { message: '分支列表包含重复项' },
    ),
});

const gitObjectIdSchema = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);

/** 提交历史分页查询；上限 100，默认一页 20 条。 */
export const commitPageQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  skip: z.coerce.number().int().min(0).max(100_000).default(0),
  ref: z.string().min(1).max(1024).refine((value) => value === 'HEAD' || /^refs\/(heads|remotes|tags)\/.+/.test(value) || /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value), '引用无效').optional(),
  tip: gitObjectIdSchema.optional(),
  scope: z.enum(['all', 'ref', 'outgoing', 'incoming', 'compare']).optional(),
  baseRef: z.string().min(1).max(1024).refine(value => /^refs\/(heads|remotes|tags)\/.+/.test(value) || /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value), '对比基准引用无效').optional(),
  excludeTip: gitObjectIdSchema.optional(),
  snapshot: z.string().uuid().optional(),
  search: z.string().trim().max(300).refine(value => !/[\0\r\n]/.test(value), '搜索内容必须为单行文本').optional(),
  searchField: z.enum(['message', 'author', 'hash']).optional(),
  order: z.enum(['date', 'topo']).optional(),
  filePath: z.string().min(1).max(4096).refine(value => !value.includes('\0') && !value.startsWith('/') && !value.split('/').some(part => part === '..' || part === '.' || part === '') && !/^[A-Za-z]:/.test(value), '文件路径无效').optional(),
});

export const commitHashParamsSchema = z.object({ hash: gitObjectIdSchema });
export const commitDetailQuerySchema = commitPageQuerySchema.pick({ filePath: true });
export const branchComparisonQuerySchema = z.object({ tip: gitObjectIdSchema, baseTip: gitObjectIdSchema });
export const revisionFileQuerySchema = z.object({ commit: gitObjectIdSchema, path: commitPageQuerySchema.shape.filePath.unwrap() });
export const revisionTreeQuerySchema = revisionFileQuerySchema.extend({
  path: revisionFileQuerySchema.shape.path.or(z.literal('')).default(''),
  skip: z.coerce.number().int().min(0).max(100_000).default(0),
  limit: z.coerce.number().int().min(1).max(200).default(100),
  search: z.string().trim().max(300).default(''),
});
export const reflogQuerySchema = z.object({
  ref: z.string().min(1).max(1024).refine(value => value === 'HEAD' || value.startsWith('refs/heads/'), 'Reflog 引用无效').default('HEAD'),
  snapshot: z.string().uuid().optional(),
  skip: z.coerce.number().int().min(0).max(10_000).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const deleteTagSchema = z.object({
  name: tagNameSchema,
  expectedHash: gitObjectIdSchema,
});

export const switchBranchSchema = z.object({
  branch: z.string().min(1).max(1024),
  expectedBranch: z.string().min(1).max(1024).nullable(),
  expectedHead: gitObjectIdSchema,
});

// 分支名的权威校验由服务端 `check-ref-format --branch` 完成；这里只做长度与形态兜底。
const branchNameSchema = z.string().min(1).max(1024).refine((value) => !value.startsWith('-'), {
  message: '分支名不能以连字符开头',
});

export const mergePreviewSchema = z.object({
  source: z.object({ kind: z.enum(['local', 'remote']), name: branchNameSchema }),
  expectedBranch: branchNameSchema,
  expectedHead: gitObjectIdSchema,
  expectedSourceHead: gitObjectIdSchema,
});
export const mergeBranchSchema = mergePreviewSchema.extend({
  noFastForward: z.boolean().default(false),
  stashFirst: z.boolean().default(false),
  stashIncludeUntracked: z.boolean().default(true),
});

/** Pull / Sync 的可选「自动 Stash」「rebase」「只允许快进」参数。ffOnly 优先于 rebase。 */
export const syncPullSchema = z.object({
  stashFirst: z.boolean().default(false),
  rebase: z.boolean().default(false),
  ffOnly: z.boolean().default(false),
});

export const createBranchSchema = z.object({
  branch: branchNameSchema,
  checkout: z.boolean().default(true),
  expectedBranch: z.string().min(1).max(1024).nullable(),
  expectedHead: gitObjectIdSchema,
});

export const renameBranchSchema = z.object({
  branch: branchNameSchema,
  nextBranch: branchNameSchema,
  expectedBranch: z.string().min(1).max(1024).nullable(),
  expectedHead: gitObjectIdSchema,
});

export const deleteBranchSchema = z.object({
  branch: branchNameSchema,
  expectedBranch: z.string().min(1).max(1024).nullable(),
  expectedHead: gitObjectIdSchema,
  expectedBranchHead: gitObjectIdSchema.optional(),
  force: z.boolean().default(false),
  backupTag: z.boolean().default(false),
});

export const deleteRemoteBranchSchema = z.object({
  remote: z.string().regex(/^[A-Za-z0-9._-]+$/).max(255),
  branch: branchNameSchema,
  expectedHead: gitObjectIdSchema,
  confirmPrimary: z.boolean().default(false),
});

export const deleteRemoteTagSchema = z.object({
  name: tagNameSchema,
  expectedHash: gitObjectIdSchema,
});

export const checkoutRemoteBranchSchema = z.object({
  remote: z.string().regex(/^[A-Za-z0-9._-]+$/).max(255),
  branch: branchNameSchema,
  localBranch: branchNameSchema,
  expectedBranch: z.string().min(1).max(1024).nullable(),
  expectedHead: gitObjectIdSchema,
});

const upstreamSnapshotSchema = z.object({
  expectedBranch: z.string().min(1).max(1024),
  expectedHead: gitObjectIdSchema,
});

export const upstreamRepairSchema = z.discriminatedUnion('mode', [
  upstreamSnapshotSchema.extend({
    mode: z.literal('track'),
    upstream: z.string().min(3).max(2048),
  }),
  upstreamSnapshotSchema.extend({
    mode: z.literal('publish'),
    remote: z.string().regex(/^[A-Za-z0-9._-]+$/).max(255),
    replaceUpstream: z.boolean().optional(),
  }),
]);

export const commitRequestSchema = z.object({
  message: z.string().trim().min(1).max(10_000),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  pushAfterCommit: z.boolean().default(false),
});

export const commitSuggestionRequestSchema = z.object({
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
});

export const batchRequestSchema = z.object({
  type: z.enum(['fetch', 'pull', 'pull-branches', 'push', 'push-branches', 'merge-branches']),
  repositoryIds: z.array(z.string().min(3).max(120)).min(1).max(100).optional(),
  /**
   * 后台批次：自动 Fetch 用它，用户一发起自己的批次就让路。
   *
   * 只有自动 Fetch 传 true；手点的批次一律当前台，否则用户会看到自己两个批次互相让路。
   */
  background: z.boolean().optional(),
  /** 只有 `type: 'pull'` / `pull-branches` 用；勾选后分叉直接停止，不产生合并提交。 */
  ffOnly: z.boolean().optional(),
  /** 只有 `type: 'pull'` / `pull-branches` 用；当前分支用 rebase 整合，不产生合并提交。 */
  rebase: z.boolean().optional(),
  /** 只有 `type: 'pull'` / `pull-branches` 用；当前分支可先自动 Stash。 */
  stashFirst: z.boolean().optional(),
  // 只有 `type: 'push-branches'` 用；其余类型带上也不报错，服务端忽略。
  modes: z
    .array(z.enum(['current', 'default', 'dev']))
    .min(1)
    .max(3)
    .refine((modes) => new Set(modes).size === modes.length, { message: '分支档位包含重复项' })
    .optional(),
  /**
   * 预检时每仓看到的分支快照，同样只有 `push-branches` 用。
   *
   * 不给就退回「按档位现算」——脚本或旧客户端仍能工作，但会失去「推的就是预览里
   * 那一版」这层保证。给了就以它为准，档位不再参与。
   */
  targets: z
    .array(z.object({
      repositoryId: z.string().min(3).max(120),
      branches: z
        .array(z.object({
          name: z.string().min(1).max(255),
          head: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/),
        }))
        .min(1)
        .max(maxPushBranchSelection, { message: `一次最多推送 ${maxPushBranchSelection} 个分支` }),
    }))
    .min(1)
    .max(100)
    .refine(
      (targets) => new Set(targets.map((target) => target.repositoryId)).size === targets.length,
      { message: '批量分支清单包含重复仓库' },
    )
    .optional(),
  /**
   * 双线合并的预览快照，只有 `type: 'merge-branches'` 用。
   *
   * 单独一个字段而不是复用上面的 `targets`：推送快照是「一仓多分支」，合并快照是
   * 「一仓多源分支 × 多目标线」，塞进同一个联合类型只会让两边都难读。
   */
  mergeTargets: z
    .array(z.object({
      repositoryId: z.string().min(3).max(120),
      // sources 允许为空：仓库已同步、没有可合并内容时，配合 deleteMergedBranches 只做清理。
      sources: z
        .array(z.object({
          name: z.string().min(1).max(255),
          head: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/),
        }))
        .max(maxMergeSourceSelection, { message: `一次最多合并 ${maxMergeSourceSelection} 个源分支` })
        .refine(
          (sources) => new Set(sources.map((source) => source.name)).size === sources.length,
          { message: '源分支列表包含重复项' },
        ),
      targets: z
        .array(z.string().min(1).max(255))
        .min(1)
        .max(2, { message: '一次最多合并到两条目标线' })
        .refine(
          (targets) => new Set(targets).size === targets.length,
          { message: '目标线包含重复项' },
        ),
    }))
    .min(1)
    .max(100)
    .refine(
      (targets) => new Set(targets.map((target) => target.repositoryId)).size === targets.length,
      { message: '合并清单包含重复仓库' },
    )
    .optional(),
  /**
   * 多分支 Pull 的预览快照，只有 `type: 'pull-branches'` 用。
   *
   * 只带分支名、不带 head：Pull 的对象是远端，执行时会重新 Fetch，能拉到的永远比
   * 预览时多，钉死 hash 只会让「远端刚好动了一下」变成一次莫名其妙的失败。
   */
  pullTargets: z
    .array(z.object({
      repositoryId: z.string().min(3).max(120),
      branches: z
        .array(z.string().min(1).max(255))
        .min(1)
        .max(10, { message: '一次最多拉取 10 条分支' })
        .refine(
          (branches) => new Set(branches).size === branches.length,
          { message: '分支清单包含重复项' },
        ),
    }))
    .min(1)
    .max(100)
    .refine(
      (targets) => new Set(targets.map((target) => target.repositoryId)).size === targets.length,
      { message: '拉取清单包含重复仓库' },
    )
    .optional(),
  /**
   * 双线合并完成后是否清理「已完全合进所有目标线」的非双线本地分支。
   *
   * 只有 `type: 'merge-branches'` 用；安全前提由服务端逐条复核（`merge-base --is-ancestor`
   * 对每一条目标线都成立才删），不会删还没合过去的分支。
   */
  deleteMergedBranches: z.boolean().optional(),
});

/** 批量多分支推送的预检请求：范围与档位跟真正执行时保持一致。 */
export const batchPushBranchesPlanRequestSchema = z.object({
  repositoryIds: z.array(z.string().min(3).max(120)).min(1).max(100).optional(),
  modes: z
    .array(z.enum(['current', 'default', 'dev']))
    .min(1)
    .max(3)
    .refine((modes) => new Set(modes).size === modes.length, { message: '分支档位包含重复项' }),
});

/** 双线合并的预检请求：只有范围，源分支与目标线由服务端按仓库实况解析。 */
export const batchMergeBranchesPlanRequestSchema = z.object({
  repositoryIds: z.array(z.string().min(3).max(120)).min(1).max(100).optional(),
  /** 用户选定的目标分支（全仓统一）；不传则服务端按 dev + 主分支兜底。 */
  targets: z
    .array(z.string().min(1).max(200))
    .min(1)
    .max(20)
    .refine((list) => new Set(list).size === list.length, { message: '目标分支包含重复项' })
    .optional(),
});

/** 多分支 Pull 的预检请求：范围与档位跟真正执行时保持一致。 */
export const batchPullBranchesPlanRequestSchema = z.object({
  repositoryIds: z.array(z.string().min(3).max(120)).min(1).max(100).optional(),
  /** 显式刷新远端跟踪 ref 后再预检；默认只读本地快照，避免几十仓无谓 Fetch。 */
  refresh: z.boolean().optional(),
  /** 当前分支落后且工作区有改动时，先自动 Stash 再 Pull。 */
  stashFirst: z.boolean().optional(),
  modes: z
    .array(z.enum(['current', 'default', 'dev']))
    .min(1)
    .max(3)
    .refine((modes) => new Set(modes).size === modes.length, { message: '分支档位包含重复项' }),
});

export const openRepositorySchema = z
  .object({
    target: z.enum(['finder', 'terminal', 'vscode', 'reveal', 'editor']),
    fileId: z.string().uuid().optional(),
    /** 打开 `.gitignore` / `.git/info/exclude`；与 `fileId` 互斥，服务端自己解析路径。 */
    ignoreFile: z.enum(['gitignore', 'exclude']).optional(),
  })
  .refine((value) => !['reveal', 'editor'].includes(value.target) || Boolean(value.fileId) !== Boolean(value.ignoreFile), {
    message: '打开单个文件需要 fileId 或 ignoreFile 之一',
  });

/** 打开关联 Worktree 的目录；path 服务端会与 git worktree list 复核，不接受任意路径。 */
export const openWorktreeSchema = z.object({
  path: z.string().min(1).max(4096),
  target: z.enum(['finder', 'terminal', 'vscode']),
});

export const ignoreRuleSchema = z
  .object({
    fileId: z.string().uuid(),
    target: z.enum(['gitignore', 'exclude']),
    scope: z.enum(['path', 'name', 'custom']),
    pattern: z.string().min(1).max(200).regex(/^[^\0\r\n]+$/, '忽略模式必须为单行文本').optional(),
  })
  .refine((value) => value.scope !== 'custom' || Boolean(value.pattern), {
    message: '自定义忽略模式不能为空',
  });

export const removeIgnoreRuleSchema = z.object({
  target: z.enum(['gitignore', 'exclude']),
  line: z.number().int().min(1).max(100_000),
  // 删除不设 200 的长度上限：已有规则可能比新建时的上限更长，仍需可删。
  pattern: z.string().min(1).max(1000).regex(/^[^\0\r\n]+$/, '忽略模式必须为单行文本'),
});

export const unignoreFileSchema = z.object({ fileId: z.string().uuid() });

export const assumeUnchangedSchema = z.object({
  fileId: z.string().uuid(),
  assumed: z.boolean(),
});

export const createStashSchema = z.object({
  message: z.string().trim().max(120).default(''),
  includeUntracked: z.boolean().default(true),
  /**
   * 只备份这些文件（内容寻址的文件 token，与 /stage 同口径）。缺省表示整仓备份。
   * 浏览器不直接传路径：token 绑定仓库 + 路径 + 状态快照，能挡住路径注入与过期列表。
   */
  fileIds: z.array(z.string().uuid()).min(1).max(maxStashFileSelection).optional(),
});

export const applyStashSchema = z.object({
  ref: z.string().regex(/^stash@\{\d+\}$/),
  expectedHash: z.string().regex(/^[a-f0-9]{40,64}$/),
});

/**
 * 主机名限制为字面量形式：它会以 `host=<值>` 拼进 git credential 的 stdin 负载，
 * 必须挡掉换行与其它控制字符，否则能伪造出额外的 credential 字段。
 */
const credentialHostSchema = z
  .string()
  .trim()
  .min(3)
  .max(255)
  .regex(/^[A-Za-z0-9.-]+(?::\d+)?$/, '主机名无效');

/** 用户名与凭证同样走 stdin 负载，一律限制为单行文本。 */
const credentialLineSchema = (label: string) =>
  z.string().min(1).max(1000).regex(/^[^\0\r\n]+$/, `${label}必须为单行文本`);

export const saveRemoteCredentialSchema = z.object({
  host: credentialHostSchema,
  username: credentialLineSchema('用户名'),
  secret: credentialLineSchema('凭证'),
});

export const removeRemoteCredentialSchema = z.object({ host: credentialHostSchema });

/** 远端协议切换：目标协议 + （批量时）仓库范围 + 是否探活。 */
export const remoteProtocolTargetSchema = z.enum(['https', 'ssh']);

export const remoteProtocolSchema = z.object({
  target: remoteProtocolTargetSchema,
  /** 切换后是否做一次只读探活（`git ls-remote`）；默认开启。 */
  verify: z.boolean().default(true),
});

export const remoteProtocolBatchSchema = z.object({
  target: remoteProtocolTargetSchema,
  repositoryIds: z.array(z.string().min(3).max(120)).min(1).max(200),
  verify: z.boolean().default(true),
});

/**
 * 远端名与远端地址的**边界**校验。
 *
 * 这里只限长度与基本形态，**语义校验交给服务端模块**：
 * 名字走 `ensureRequestedRemoteName`（与 branches / tags / remote-deletions 共用同一份
 * 安全判定，避免又出现「改一处漏一处」的副本），地址走 `parseRemoteTarget`
 * （与客户端预览共用同一份判定）。这样规则只有一处，且客户端能给出同样的原因。
 */
const repositoryRemoteNameSchema = z.string().trim().min(1).max(80);
const repositoryRemoteUrlSchema = z.string().trim().min(1).max(2048);

export const addRepositoryRemoteSchema = z.object({
  name: repositoryRemoteNameSchema,
  url: repositoryRemoteUrlSchema,
});

export const setRepositoryRemoteUrlSchema = z.object({
  name: repositoryRemoteNameSchema,
  url: repositoryRemoteUrlSchema,
});

export const renameRepositoryRemoteSchema = z.object({
  name: repositoryRemoteNameSchema,
  nextName: repositoryRemoteNameSchema,
});

export const removeRepositoryRemoteSchema = z.object({ name: repositoryRemoteNameSchema });

/**
 * 历史改写（修正上次提交 / 撤销上次提交）。
 *
 * 两者都只接受 fingerprint，不接受 hash：要改的永远是「当前 HEAD」，
 * 由服务端自己读，避免客户端传一个过期或伪造的目标进来。
 */
export const amendCommitSchema = z.object({
  message: z.string().trim().min(1).max(10_000),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
});

export const undoCommitSchema = z.object({
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
});

/**
 * 克隆远端仓库到已登记的根目录。
 *
 * 地址的语义校验交给 `parseRemoteTarget`（与远端管理共用一份判定）；
 * 目录名只做长度约束，安全性由服务端模块统一处理。
 *
 * `progressId` 是客户端自己生成的一次性标识，用来在克隆进行期间轮询进度
 * （`GET /api/repositories/clone/progress/:id`）。不传就不开进度槽——
 * 配置导入那种「逐条串行、已有条数进度」的调用方不需要它。
 */
export const cloneRepositorySchema = z.object({
  rootId: z.string().min(1).max(80),
  url: z.string().trim().min(1).max(2048),
  directory: z.string().trim().min(1).max(200).optional(),
  name: z.string().trim().min(1).max(120).optional(),
  group: z.string().trim().min(1).max(80).optional(),
  progressId: z.string().regex(/^[A-Za-z0-9-]{8,64}$/).optional(),
});

/** 把某个提交应用到当前分支（revert / cherry-pick 共用）。 */
export const replayCommitSchema = z.object({
  hash: z.string().trim().min(7).max(64),
});

/** 应用内下载更新：只允许服务端再校验一次主机白名单（https + 受信任域）。 */
export const updateDownloadRequestSchema = z.object({
  url: z.string().trim().url().max(2048),
});

/** 打开已下载的更新安装包；`reveal` 为 true 时在文件管理器里定位而不是直接打开。 */
export const updateDownloadOpenSchema = z.object({
  reveal: z.boolean().optional(),
});
