import { chmod, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultDarkTheme } from '../../shared/contracts.js';
import { detectDefaultRoots, isPathInside, migrateProfileDefaults } from './store.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('detectDefaultRoots', () => {
  it('does not seed a developer-specific path when it is unavailable', async () => {
    const parent = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-missing-root-'));
    expect(detectDefaultRoots(path.join(parent, 'not-created'))).toEqual({});
  });

  it('keeps an available default root for existing development installs', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-default-root-'));
    expect(detectDefaultRoots(root)).toEqual({ dev: root });
  });
});

describe('isPathInside', () => {
  const root = path.join(os.tmpdir(), 'fleet-path-root');

  it('接受子路径与以 .. 开头的合法名字，拒绝真正的上级路径', () => {
    expect(isPathInside(root, root)).toBe(true);
    expect(isPathInside(root, path.join(root, 'sub', 'file'))).toBe(true);
    expect(isPathInside(root, path.join(root, '..foo'))).toBe(true);
    expect(isPathInside(root, path.join(root, 'sub', '..bar'))).toBe(true);
    expect(isPathInside(root, path.join(root, '..'))).toBe(false);
    expect(isPathInside(root, path.dirname(root))).toBe(false);
    expect(isPathInside(root, path.join(root, 'sub', '..', '..'))).toBe(false);
  });
});

describe('profile default migrations', () => {
  it('moves the legacy name default to activity only once', () => {
    const legacy = {
      version: 1 as const,
      profile: {
        displayName: 'Developer',
        avatar: null,
        locale: 'zh-CN' as const,
        theme: defaultDarkTheme,
        preferredCommitLanguage: 'zh-CN' as const,
        aiCommitMode: 'review' as const,
        autoFetchIntervalMinutes: 0 as const,
        viewPreferences: {
          repositorySort: 'name' as const,
          repositoryFilter: 'all' as const,
          repositoryGroup: null,
          batchScope: 'visible' as const,
        },
      },
      gitIdentity: { source: 'git-config' as const },
      migrations: { activitySortDefault: false },
    };

    const migrated = migrateProfileDefaults(legacy);
    expect(migrated.profile.viewPreferences.repositorySort).toBe('activity');
    expect(migrated.migrations.activitySortDefault).toBe(true);
    expect(migrateProfileDefaults({
      ...migrated,
      profile: {
        ...migrated.profile,
        viewPreferences: { ...migrated.profile.viewPreferences, repositorySort: 'name' },
      },
    }).profile.viewPreferences.repositorySort).toBe('name');
  });
});

describe('theme migration', () => {
  it('normalizes a stored moon theme to the default when loading a legacy profile', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-theme-migration-'));
    await mkdir(path.join(home, 'config'), { recursive: true });
    await writeFile(
      path.join(home, 'config/profile.yaml'),
      [
        'version: 1',
        'profile:',
        '  displayName: Legacy User',
        '  avatar: null',
        '  locale: zh-CN',
        '  theme: moon',
        '  preferredCommitLanguage: zh-CN',
        '  aiCommitMode: review',
        '  autoFetchIntervalMinutes: 0',
        '  viewPreferences:',
        '    repositorySort: activity',
        '    repositoryFilter: all',
        '    repositoryGroup: null',
        '    batchScope: visible',
        'gitIdentity:',
        '  source: git-config',
        'migrations:',
        '  activitySortDefault: true',
        '',
      ].join('\n'),
      { mode: 0o600 },
    );
    vi.stubEnv('GIT_FLEET_HOME', home);
    vi.resetModules();
    const { loadProfile } = await import('./store.js');

    expect((await loadProfile()).profile.theme).toBe(defaultDarkTheme);
  });
});

describe('config parse cache', () => {
  it('returns an isolated copy and still notices edits made outside the app', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-config-cache-'));
    vi.stubEnv('GIT_FLEET_HOME', home);
    vi.resetModules();
    const { loadRepositories } = await import('./store.js');

    const first = await loadRepositories();
    // 命中缓存时返回克隆：调用方原地改返回值不能污染后续请求。
    first.settings.roots.mutated = '/tmp/mutated';
    expect((await loadRepositories()).settings.roots.mutated).toBeUndefined();

    // 外部（编辑器 / 另一个进程）改了文件，必须按 mtime 重新解析。
    await writeFile(
      path.join(home, 'config/repositories.yaml'),
      [
        'version: 1',
        'settings:',
        '  roots:',
        '    external: /tmp/external-root',
        '  defaultRemote: origin',
        '  scanDepth: 2',
        '  localScanConcurrency: 6',
        '  networkConcurrency: 3',
        'repositories: []',
        '',
      ].join('\n'),
      { mode: 0o600 },
    );
    const reloaded = await loadRepositories();
    expect(reloaded.settings.roots).toEqual({ external: '/tmp/external-root' });
  });
});

describe('config read failures', () => {
  it('配置文件因权限读不到时原样保留，不会被默认值覆盖', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-config-eacces-'));
    vi.stubEnv('GIT_FLEET_HOME', home);
    vi.resetModules();
    const { loadRepositories } = await import('./store.js');
    await loadRepositories();
    const file = path.join(home, 'config', 'repositories.yaml');
    const before = await readFile(file, 'utf8');
    await chmod(path.dirname(file), 0o000);
    try {
      await expect(loadRepositories()).rejects.toThrow();
    } finally {
      await chmod(path.dirname(file), 0o700);
    }
    expect(await readFile(file, 'utf8')).toBe(before);
  });
});

describe('config update transactions', () => {
  it('preserves concurrent profile changes instead of overwriting a stale snapshot', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-profile-transaction-'));
    vi.stubEnv('GIT_FLEET_HOME', home);
    vi.resetModules();
    const { loadProfile, updateProfile } = await import('./store.js');

    await Promise.all([
      updateProfile(async (current) => {
        await new Promise((resolve) => setTimeout(resolve, 30));
        return { ...current, profile: { ...current.profile, displayName: 'Fleet User' } };
      }),
      updateProfile((current) => ({
        ...current,
        profile: { ...current.profile, locale: 'en-US' },
      })),
    ]);

    const profile = await loadProfile();
    expect(profile.profile.displayName).toBe('Fleet User');
    expect(profile.profile.locale).toBe('en-US');
  });

  it('preserves concurrent repository config changes and continues after a failed update', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'git-fleet-repositories-transaction-'));
    vi.stubEnv('GIT_FLEET_HOME', home);
    vi.resetModules();
    const { loadRepositories, updateRepositories } = await import('./store.js');

    await Promise.all([
      updateRepositories(async (current) => {
        await new Promise((resolve) => setTimeout(resolve, 30));
        current.settings.roots.first = '/tmp/first';
        return current;
      }),
      updateRepositories((current) => {
        current.settings.roots.second = '/tmp/second';
        return current;
      }),
    ]);
    await expect(
      updateRepositories(() => {
        throw new Error('test failure');
      }),
    ).rejects.toThrow('test failure');
    await updateRepositories((current) => {
      current.settings.roots.third = '/tmp/third';
      return current;
    });

    const config = await loadRepositories();
    expect(config.settings.roots).toMatchObject({
      first: '/tmp/first',
      second: '/tmp/second',
      third: '/tmp/third',
    });
  });
});
