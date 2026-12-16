import { describe, expect, it } from 'vitest';
import { darkThemes, defaultDarkTheme, maxPushBranchSelection, maxStashFileSelection } from './contracts.js';
import {
  addRootSchema,
  batchRequestSchema,
  commitRequestSchema,
  commitPageQuerySchema,
  commitSuggestionRequestSchema,
  createStashSchema,
  profileConfigSchema,
  profileViewPreferencesSchema,
  pushBranchesSchema,
  repositoryConfigSchema,
  upstreamRepairSchema,
  switchBranchSchema,
  themeUpdateSchema,
} from './schemas.js';

describe('addRootSchema', () => {
  it('accepts a directory path without exposing an internal id field', () => {
    expect(addRootSchema.parse({ path: '/Users/Developer/Projects/研发项目' })).toEqual({
      path: '/Users/Developer/Projects/研发项目',
    });
    expect(addRootSchema.parse({ id: 'legacy-root', path: '/Volumes/Code' })).toEqual({
      id: 'legacy-root',
      path: '/Volumes/Code',
    });
  });
});

describe('profileConfigSchema', () => {
  it('fills current defaults when parsing a legacy profile', () => {
    const profile = profileConfigSchema.parse({
      version: 1,
      profile: {
        displayName: 'Developer',
        avatar: null,
        locale: 'zh-CN',
        theme: 'moon',
        preferredCommitLanguage: 'zh-CN',
        aiCommitMode: 'review',
      },
      gitIdentity: { source: 'git-config' },
    });
    expect(profile.profile.aiCommitMode).toBe('review');
    expect(profile.profile.autoFetchIntervalMinutes).toBe(0);
    expect(profile.profile.viewPreferences).toEqual({
      repositorySort: 'activity',
      repositoryFilter: 'all',
      repositoryGroup: null,
      batchScope: 'visible',
    });
  });

  it('把已移除的 auto-commit 模式回落为 review', () => {
    const parsed = profileConfigSchema.parse({
      version: 1,
      profile: {
        displayName: 'Developer',
        avatar: null,
        locale: 'zh-CN',
        theme: 'fleet-blue',
        preferredCommitLanguage: 'zh-CN',
        aiCommitMode: 'auto-commit',
      },
      gitIdentity: { source: 'git-config' },
    });
    expect(parsed.profile.aiCommitMode).toBe('review');
  });

  it('migrates the retired moon theme to the default and accepts every current theme', () => {
    const base = {
      version: 1,
      profile: {
        displayName: 'Developer',
        avatar: null,
        locale: 'zh-CN',
        preferredCommitLanguage: 'zh-CN',
        aiCommitMode: 'review',
      },
      gitIdentity: { source: 'git-config' },
    };

    expect(profileConfigSchema.parse({ ...base, profile: { ...base.profile, theme: 'moon' } }).profile.theme).toBe(defaultDarkTheme);
    for (const theme of darkThemes) {
      expect(profileConfigSchema.parse({ ...base, profile: { ...base.profile, theme } }).profile.theme).toBe(theme);
    }
    expect(() => profileConfigSchema.parse({ ...base, profile: { ...base.profile, theme: 'solarized' } })).toThrow();
  });

  it('keeps the theme update endpoint narrow', () => {
    expect(themeUpdateSchema.parse({ theme: 'monokai' })).toEqual({ theme: 'monokai' });
    expect(themeUpdateSchema.parse({ theme: 'moon' })).toEqual({ theme: defaultDarkTheme });
    expect(() => themeUpdateSchema.parse({ theme: 'monokai', displayName: 'x' })).toThrow();
  });

  it('accepts the persisted today filter', () => {
    expect(profileViewPreferencesSchema.parse({ repositoryFilter: 'today' })).toEqual({
      repositorySort: 'activity',
      repositoryFilter: 'today',
      repositoryGroup: null,
      batchScope: 'visible',
    });
  });
  it('validates optional appearance settings without changing legacy profile defaults', () => {
    expect(profileViewPreferencesSchema.parse({ interfaceFont: 'system', interfaceFontSize: 16 })).toMatchObject({ interfaceFont: 'system', interfaceFontSize: 16 });
    expect(() => profileViewPreferencesSchema.parse({ interfaceFont: 'url(example)' })).toThrow();
    expect(() => profileViewPreferencesSchema.parse({ interfaceFontSize: 11 })).toThrow();
    expect(() => profileViewPreferencesSchema.parse({ interfaceFontSize: 17 })).toThrow();
  });

});

describe('repositoryConfigSchema', () => {
  it('migrates existing repositories to redacted patch AI input', () => {
    const repository = repositoryConfigSchema.parse({
      id: 'legacy-repository',
      name: 'Legacy Repository',
      root: 'dev',
      path: 'legacy-repository',
      group: 'Legacy',
      enabled: true,
      pinned: false,
      order: 10,
      tags: [],
      capabilities: { fetch: true, pull: true, stage: true, commit: true, stash: true, push: true },
    });

    expect(repository.aiCommitPolicy).toBe('redacted-patch');
  });
});

describe('commit request schemas', () => {
  it('keeps post-commit Push disabled unless the browser explicitly requests it', () => {
    const fingerprint = 'a'.repeat(64);
    expect(commitRequestSchema.parse({ message: 'feat: test', fingerprint }).pushAfterCommit).toBe(false);
    expect(commitSuggestionRequestSchema.parse({ fingerprint })).toEqual({ fingerprint });
    expect(commitRequestSchema.parse({ message: 'feat: test', fingerprint, pushAfterCommit: true }).pushAfterCommit).toBe(true);
  });
});

describe('batchRequestSchema', () => {
  it('supports an explicit repository scope while preserving all-repository compatibility', () => {
    expect(batchRequestSchema.parse({ type: 'fetch' })).toEqual({ type: 'fetch' });
    expect(batchRequestSchema.parse({ type: 'pull', repositoryIds: ['repository-1', 'repository-2'] })).toEqual({
      type: 'pull',
      repositoryIds: ['repository-1', 'repository-2'],
    });
    expect(() => batchRequestSchema.parse({ type: 'push', repositoryIds: [] })).toThrow();
  });

  it('accepts a preview snapshot of per-repository branches and keeps the head opaque', () => {
    const head = 'b'.repeat(40);
    const payload = {
      type: 'push-branches',
      repositoryIds: ['repository-1'],
      targets: [{ repositoryId: 'repository-1', branches: [{ name: 'dev', head }] }],
    };
    expect(batchRequestSchema.parse(payload)).toEqual(payload);
    // 同一个仓库出现两遍说明客户端组装错了，早报比推两次好。
    expect(() => batchRequestSchema.parse({
      ...payload,
      targets: [payload.targets[0], payload.targets[0]],
    })).toThrow('批量分支清单包含重复仓库');
    // head 必须是完整的对象 id，短 sha 会让服务端的复核失去意义。
    expect(() => batchRequestSchema.parse({
      ...payload,
      targets: [{ repositoryId: 'repository-1', branches: [{ name: 'dev', head: head.slice(0, 7) }] }],
    })).toThrow();
  });

  it('marks a batch as background only when explicitly asked', () => {
    // 不传就是前台：手点的批次绝不能变成「会让路」的那一类。
    expect(batchRequestSchema.parse({ type: 'fetch' }).background).toBeUndefined();
    expect(batchRequestSchema.parse({ type: 'fetch', background: true }).background).toBe(true);
    expect(() => batchRequestSchema.parse({ type: 'fetch', background: 'yes' })).toThrow();
  });

  it('accepts a multi-branch pull snapshot of branch names only', () => {
    const payload = {
      type: 'pull-branches',
      repositoryIds: ['repository-1'],
      pullTargets: [{ repositoryId: 'repository-1', branches: ['dev', 'main'] }],
    };
    expect(batchRequestSchema.parse(payload)).toEqual(payload);
    // 同一仓库重复、或同一分支重复都说明客户端组装错了。
    expect(() => batchRequestSchema.parse({
      ...payload,
      pullTargets: [payload.pullTargets[0], payload.pullTargets[0]],
    })).toThrow('拉取清单包含重复仓库');
    expect(() => batchRequestSchema.parse({
      ...payload,
      pullTargets: [{ repositoryId: 'repository-1', branches: ['dev', 'dev'] }],
    })).toThrow('分支清单包含重复项');
  });
});

describe('pushBranchesSchema', () => {
  it('caps one push at the shared limit and says so in Chinese', () => {
    const branches = Array.from({ length: maxPushBranchSelection + 1 }, (_, index) => ({
      name: `branch-${index}`,
      head: 'c'.repeat(40),
    }));
    // 上限只有一个真值源（contracts），客户端也读它来禁用复选框；文案要能直接给用户看。
    expect(() => pushBranchesSchema.parse({ branches })).toThrow(`一次最多推送 ${maxPushBranchSelection} 个分支`);
    expect(pushBranchesSchema.parse({ branches: branches.slice(0, maxPushBranchSelection) }).branches).toHaveLength(
      maxPushBranchSelection,
    );
    expect(() => pushBranchesSchema.parse({ branches: [branches[0], branches[0]] })).toThrow('分支列表包含重复项');
  });
});

describe('switchBranchSchema', () => {
  it('supports attached and detached expected states with exact Git object IDs', () => {
    const expectedHead = 'a'.repeat(40);
    expect(switchBranchSchema.parse({ branch: 'feature/example', expectedBranch: 'master', expectedHead })).toEqual({
      branch: 'feature/example',
      expectedBranch: 'master',
      expectedHead,
    });
    expect(switchBranchSchema.parse({ branch: 'master', expectedBranch: null, expectedHead })).toMatchObject({
      expectedBranch: null,
    });
    expect(() => switchBranchSchema.parse({ branch: '', expectedBranch: 'master', expectedHead })).toThrow();
    expect(() => switchBranchSchema.parse({ branch: 'main', expectedBranch: 'master', expectedHead: 'a'.repeat(41) })).toThrow();
  });
});


describe('createStashSchema', () => {
  const fileId = '2f6a3d9e-7c41-4b8a-9f2d-6b1c0a5e8d74';

  it('omits fileIds for a whole-worktree backup and accepts tokens for a partial one', () => {
    expect(createStashSchema.parse({}).fileIds).toBeUndefined();
    expect(createStashSchema.parse({ fileIds: [fileId] }).fileIds).toEqual([fileId]);
  });

  it('only accepts file tokens, not raw paths or unbounded selections', () => {
    // 浏览器不直接传路径：token 绑定仓库 + 路径 + 状态快照，路由会按当前工作区复核。
    expect(createStashSchema.safeParse({ fileIds: ['src/a.ts'] }).success).toBe(false);
    expect(createStashSchema.safeParse({ fileIds: [] }).success).toBe(false);
    // 边界按共享常量取，不写死 100：上调上限时这里应当继续通过，只有越界才是缺陷。
    expect(createStashSchema.safeParse({ fileIds: Array(maxStashFileSelection).fill(fileId) }).success).toBe(true);
    expect(createStashSchema.safeParse({ fileIds: Array(maxStashFileSelection + 1).fill(fileId) }).success).toBe(false);
  });
});

describe('upstreamRepairSchema', () => {
  const snapshot = { expectedBranch: 'Test', expectedHead: 'a'.repeat(40) };

  it('accepts an explicit same-name rebind request on publish only', () => {
    expect(upstreamRepairSchema.parse({
      mode: 'publish', remote: 'origin', ...snapshot, replaceUpstream: true,
    })).toMatchObject({ mode: 'publish', replaceUpstream: true });
    // track 分支不需要改绑语义；不合入该字段，避免误用。
    expect(upstreamRepairSchema.parse({
      mode: 'track', upstream: 'origin/master', ...snapshot, replaceUpstream: true,
    })).not.toHaveProperty('replaceUpstream');
  });
});

describe('branch commit page query', () => {
  it('accepts full branch references and validates pagination anchors', () => {
    expect(commitPageQuerySchema.parse({ ref: 'refs/remotes/origin/dev', tip: 'a'.repeat(40) })).toMatchObject({ limit: 20, skip: 0, ref: 'refs/remotes/origin/dev' });
    expect(commitPageQuerySchema.safeParse({ ref: '--all' }).success).toBe(false);
    expect(commitPageQuerySchema.safeParse({ ref: 'dev' }).success).toBe(false);
    expect(commitPageQuerySchema.safeParse({ tip: 'HEAD~1' }).success).toBe(false);
  });
  it('accepts outgoing scope with pinned upstream OIDs and rejects revision expressions', () => {
    expect(commitPageQuerySchema.parse({ scope: 'outgoing', ref: 'refs/heads/main', tip: 'a'.repeat(40), excludeTip: 'b'.repeat(40) })).toMatchObject({ scope: 'outgoing', excludeTip: 'b'.repeat(40) });
    expect(commitPageQuerySchema.safeParse({ excludeTip: 'HEAD~1' }).success).toBe(false);
  });
  it('validates all-history, search and literal single-file paths', () => {
    expect(commitPageQuerySchema.parse({ scope: 'all', search: ' body ', searchField: 'message' })).toMatchObject({ scope: 'all', search: 'body' });
    expect(commitPageQuerySchema.parse({ filePath: '中文\nname\t[x].txt' })).toMatchObject({ filePath: '中文\nname\t[x].txt' });
    for (const filePath of ['../secret', '/absolute', 'a/../b', 'a\0b', 'C:/outside']) expect(commitPageQuerySchema.safeParse({ filePath }).success).toBe(false);
    expect(commitPageQuerySchema.safeParse({ searchField: 'unsupported' }).success).toBe(false);
    expect(commitPageQuerySchema.safeParse({ search: 'a\0b' }).success).toBe(false);
    expect(commitPageQuerySchema.safeParse({ snapshot: 'HEAD~1' }).success).toBe(false);
  });
});
