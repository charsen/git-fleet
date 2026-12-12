import { access, chmod, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RepositoriesConfig } from '../../shared/contracts.js';
import { runGitText } from '../git/runner.js';
import { backupStatus, initializeBackup } from './backup-repo.js';
import { isKeptCopy } from '../../shared/session-sync.js';
import { listBackupSessions, readBackupMeta, readBackupTranscript, transcriptPath, writeBackupTombstone } from './backup-store.js';
import { encodeClaudeProjectPath } from './discovery.js';
import { resolveSessionSync, runSessionSync, trashLocalSession, trashLocalSessions } from './sync-run.js';

const trashed: string[] = [];
const trashFailures = new Set<string>();
vi.mock('../system/trash.js', () => ({
  movePathToTrash: async (filePath: string) => {
    if (trashFailures.has(filePath)) throw new Error('模拟废纸篓不可用');
    trashed.push(filePath);
    await rm(filePath, { force: true });
  },
}));

let workspace = '';
let remotePath = '';

interface Machine {
  name: string;
  backupPath: string;
  claudeHome: string;
  projectPath: string;
  options: () => Record<string, unknown>;
}

/** 两台电脑上的同一个项目：本机路径不同，但 Git 远端相同，因此 projectId 相同。 */
function repositoriesFor(projectPath: string, registered: boolean): RepositoriesConfig {
  return {
    version: 1,
    settings: {
      roots: { fixture: path.dirname(projectPath) },
      defaultRemote: 'origin',
      scanDepth: 2,
      localScanConcurrency: 1,
      networkConcurrency: 1,
    },
    repositories: registered
      ? [{ id: 'project', name: 'project', root: 'fixture', path: 'project' } as RepositoriesConfig['repositories'][number]]
      : [],
  } as RepositoriesConfig;
}

async function makeMachine(
  name: string,
  config: { remote?: boolean; registered?: boolean; cloneFrom?: string; upgradeLegacy?: boolean } = {},
): Promise<Machine> {
  const withRemote = config.remote ?? true;
  const registered = config.registered ?? true;
  const root = path.join(workspace, name);
  const claudeHome = path.join(root, 'claude');
  await mkdir(path.join(claudeHome, 'projects'), { recursive: true });
  await mkdir(path.join(root, 'project'), { recursive: true });
  // macOS 的 /var 是 /private/var 的软链，仓库注册表按 realpath 记录项目位置。
  const projectPath = await realpath(path.join(root, 'project'));
  await runGitText(projectPath, ['init', '--initial-branch=main']);
  await runGitText(projectPath, ['remote', 'add', 'origin', 'https://example.test/acme/project.git']);
  const bindingPath = path.join(root, 'config', 'session-backup.json');
  // 备份仓的 remote 从仓库自身的 origin 读出来，所以要跨电脑同步就先把 origin 配好。
  const backupPath = path.join(root, 'backup');
  if (config.cloneFrom) {
    // 用户自己 clone 私仓的路径：本地分支由远端 HEAD 决定，不一定是 main。
    await runGitText(root, ['clone', config.cloneFrom, backupPath]);
  } else if (withRemote) {
    await mkdir(backupPath, { recursive: true });
    await runGitText(backupPath, ['init', '--initial-branch=main']);
    await runGitText(backupPath, ['remote', 'add', 'origin', remotePath]);
  }
  const status = await initializeBackup(
    { backupPath, upgradeLegacy: config.upgradeLegacy },
    { bindingPath, fleetRepositoryPath: path.join(workspace, 'fleet-source') },
  );
  return {
    name,
    backupPath: status.backupPath!,
    claudeHome,
    projectPath,
    options: () => ({
      bindingPath,
      fleetRepositoryPath: path.join(workspace, 'fleet-source'),
      repositories: repositoriesFor(projectPath, registered),
      claudeHome,
      codexHome: path.join(root, 'codex'),
    }),
  };
}

function claudeSessionPath(machine: Machine, sessionId: string): string {
  return path.join(machine.claudeHome, 'projects', encodeClaudeProjectPath(machine.projectPath), `${sessionId}.jsonl`);
}

async function writeLocalSession(machine: Machine, sessionId: string, lines: string[]): Promise<void> {
  const filePath = claudeSessionPath(machine, sessionId);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${lines.join('\n')}\n`);
}

function line(text: string, at = '2026-07-30T10:00:00.000Z'): string {
  return JSON.stringify({ type: 'user', timestamp: at, cwd: '/project', message: { role: 'user', content: text } });
}

beforeEach(async () => {
  trashed.length = 0;
  trashFailures.clear();
  workspace = await mkdtemp(path.join(os.tmpdir(), 'fleet-sync-run-'));
  await mkdir(path.join(workspace, 'fleet-source'), { recursive: true });
  await runGitText(path.join(workspace, 'fleet-source'), ['init', '--initial-branch=main']);
  remotePath = path.join(workspace, 'remote.git');
  await mkdir(remotePath, { recursive: true });
  await runGitText(remotePath, ['init', '--bare', '--initial-branch=main']);
});

afterEach(async () => {
  await rm(workspace, { recursive: true, force: true });
});

describe('runSessionSync', () => {
  it('A 机备份、B 机恢复：一次点击完成，不需要用户决定', async () => {
    const a = await makeMachine('a');
    await writeLocalSession(a, 'session-1', [line('第一条'), line('第二条')]);

    const first = await runSessionSync(a.options());
    expect(first.backedUp).toBe(1);
    expect(first.pending).toEqual([]);
    expect(first.pushed).toBe(true);
    expect(await readBackupTranscript(a.backupPath, 'claude', 'session-1')).toContain('第一条');

    const b = await makeMachine('b');
    const second = await runSessionSync(b.options());
    expect(second.restored).toBe(1);
    expect(second.pending).toEqual([]);
    expect(await readFile(claudeSessionPath(b, 'session-1'), 'utf8')).toContain('第二条');
  });

  it('本机继续写下去：只把新增部分推上去，不需要用户决定', async () => {
    const a = await makeMachine('a');
    await writeLocalSession(a, 'session-1', [line('第一条')]);
    await runSessionSync(a.options());

    await writeLocalSession(a, 'session-1', [line('第一条'), line('第二条')]);
    const result = await runSessionSync(a.options());

    expect(result.backedUp).toBe(1);
    expect(result.pending).toEqual([]);
    expect(await readBackupTranscript(a.backupPath, 'claude', 'session-1')).toContain('第二条');
  });

  it('另一台电脑写长了：自动追加到本机', async () => {
    const a = await makeMachine('a');
    const b = await makeMachine('b');
    await writeLocalSession(a, 'session-1', [line('第一条')]);
    await runSessionSync(a.options());
    await runSessionSync(b.options());

    await writeLocalSession(a, 'session-1', [line('第一条'), line('A 机续写')]);
    await runSessionSync(a.options());
    const result = await runSessionSync(b.options());

    expect(result.restored).toBe(1);
    expect(result.pending).toEqual([]);
    expect(await readFile(claudeSessionPath(b, 'session-1'), 'utf8')).toContain('A 机续写');
  });

  it('两边各写各的：停下来问用户，并给出三个选择', async () => {
    const a = await makeMachine('a');
    const b = await makeMachine('b');
    await writeLocalSession(a, 'session-1', [line('第一条')]);
    await runSessionSync(a.options());
    await runSessionSync(b.options());

    await writeLocalSession(a, 'session-1', [line('第一条'), line('A 机写的')]);
    await runSessionSync(a.options());
    await writeLocalSession(b, 'session-1', [line('第一条'), line('B 机写的')]);
    const result = await runSessionSync(b.options());

    expect(result.pending).toHaveLength(1);
    expect(result.pending[0]?.relation).toBe('diverged');
    expect(result.pending[0]?.commonLines).toBe(1);
    expect(result.pending[0]?.choices).toEqual(['keep-local', 'keep-backup', 'keep-both']);
    // 让人不用打开任何东西就能看出两边分别写了什么，再决定保留哪份。
    expect(result.pending[0]?.localFirstDiff).toBe('B 机写的');
    expect(result.pending[0]?.backupFirstDiff).toBe('A 机写的');
  });

  it('没有变化时不产生新提交', async () => {
    const a = await makeMachine('a');
    await writeLocalSession(a, 'session-1', [line('第一条')]);
    await runSessionSync(a.options());
    const before = await runGitText(a.backupPath, ['rev-parse', 'HEAD']);

    const result = await runSessionSync(a.options());
    expect(result.skipped).toBe(1);
    expect(result.backedUp).toBe(0);
    expect(await runGitText(a.backupPath, ['rev-parse', 'HEAD'])).toBe(before);
  });

  it('备份里的会话文件丢了会补回来，而不是被快速通道永远跳过', async () => {
    // 没有远端时不会有 reset --hard 把删掉的文件从 HEAD 带回来，正好覆盖
    // 「墓碑写了一半 / 坏 checkout 之后无远端备份仓永远不自愈」的场景。
    const a = await makeMachine('a', { remote: false });
    await writeLocalSession(a, 'session-1', [line('第一条')]);
    await runSessionSync(a.options());

    await rm(transcriptPath(a.backupPath, 'claude', 'session-1'));
    const result = await runSessionSync(a.options());

    expect(result.backedUp).toBe(1);
    expect(await readBackupTranscript(a.backupPath, 'claude', 'session-1')).toContain('第一条');
  });

  it('本机会话读不到时两个方向都不动，不会用备份覆盖它', async () => {
    const a = await makeMachine('a');
    const b = await makeMachine('b');
    await writeLocalSession(a, 'session-1', [line('第一条')]);
    await runSessionSync(a.options());
    await runSessionSync(b.options());

    // B 机续写并上传，备份比 A 本机多一行。
    await writeLocalSession(b, 'session-1', [line('第一条'), line('B 机续写')]);
    await runSessionSync(b.options());

    const localPath = claudeSessionPath(a, 'session-1');
    await chmod(localPath, 0o000);
    let result;
    try {
      result = await runSessionSync(a.options());
    } finally {
      await chmod(localPath, 0o600);
    }

    expect(result.restored).toBe(0);
    expect(result.notes.join('\n')).toContain('读不到');
    const content = await readFile(localPath, 'utf8');
    expect(content).toContain('第一条');
    expect(content).not.toContain('B 机续写');
  });

  it('项目位置变了以后仍写回已配对的旧文件，不会再多出一份', async () => {
    const a = await makeMachine('a');
    const b = await makeMachine('b');
    await writeLocalSession(a, 'session-1', [line('第一条')]);
    await runSessionSync(a.options());
    await runSessionSync(b.options());
    await writeLocalSession(b, 'session-1', [line('第一条'), line('B 机续写')]);
    await runSessionSync(b.options());

    // A 的项目换了位置：远端相同（projectId 不变），但 projectPaths 现在指向新目录。
    const movedRoot = path.join(workspace, 'moved', 'project');
    await mkdir(movedRoot, { recursive: true });
    await runGitText(movedRoot, ['init', '--initial-branch=main']);
    await runGitText(movedRoot, ['remote', 'add', 'origin', 'https://example.test/acme/project.git']);
    const movedPath = await realpath(movedRoot);
    const movedOptions = () => ({
      ...a.options(),
      repositories: repositoriesFor(movedPath, true),
    });

    const oldPath = claudeSessionPath(a, 'session-1');
    const result = await runSessionSync(movedOptions());

    expect(result.restored).toBe(1);
    expect(await readFile(oldPath, 'utf8')).toContain('B 机续写');
    // 旧实现会按新项目路径再写一份；这里不能出现第二个文件。
    const newPath = path.join(a.claudeHome, 'projects', encodeClaudeProjectPath(movedPath), 'session-1.jsonl');
    await expect(access(newPath)).rejects.toThrow();
  });

  it('会话文件名不安全时只跳过那一条，不会中止整次同步', async () => {
    const a = await makeMachine('a');
    await writeLocalSession(a, 'good', [line('正常会话')]);
    const directory = path.dirname(claudeSessionPath(a, 'good'));
    await writeFile(path.join(directory, 'weird..name.jsonl'), `${line('怪名字')}\n`);

    const result = await runSessionSync(a.options());

    expect(result.backedUp).toBe(1);
    expect(result.notes.join('\n')).toContain('不能安全');
    expect(await readBackupTranscript(a.backupPath, 'claude', 'good')).toContain('正常会话');
  });

  it('本机最后一行还没写完时不会用备份整文件覆盖', async () => {
    const a = await makeMachine('a');
    const b = await makeMachine('b');
    await writeLocalSession(a, 'session-1', [line('第一条')]);
    await runSessionSync(a.options());
    await runSessionSync(b.options());

    await writeLocalSession(b, 'session-1', [line('第一条'), line('B 机续写')]);
    await runSessionSync(b.options());

    // A 本地的第二行只写了一半：provider 还拿着 fd，备份那边已经是完整的一行。
    const aPath = claudeSessionPath(a, 'session-1');
    await writeFile(aPath, `${line('第一条')}\n{"type":"user","partial":`);

    const result = await runSessionSync(a.options());
    expect(result.restored).toBe(0);
    expect(result.notes.join('\n')).toContain('正在写入');
    const content = await readFile(aPath, 'utf8');
    expect(content).toContain('"partial"');
    expect(content).not.toContain('B 机续写');
  });

  it('恢复备份时按字节复制，非法 UTF-8 不会被替换成 U+FFFD', async () => {
    const a = await makeMachine('a');
    const b = await makeMachine('b');
    await writeLocalSession(a, 'session-1', [line('第一条')]);
    await runSessionSync(a.options());

    // 直接改写备份原文，注入非法字节（历史会话里并不罕见），再提交推送。
    const backupFile = transcriptPath(a.backupPath, 'claude', 'session-1');
    const original = await readFile(backupFile);
    await writeFile(backupFile, Buffer.concat([Buffer.from([0xff, 0xfe]), original]));
    await runGitText(a.backupPath, ['add', '-A']);
    await runGitText(a.backupPath, ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-m', 'inject invalid utf8']);
    const head = await runGitText(a.backupPath, ['rev-parse', 'HEAD']);
    const branch = await runGitText(a.backupPath, ['symbolic-ref', '--short', 'HEAD']);
    await runGitText(a.backupPath, ['push', 'origin', `${head}:refs/heads/${branch}`]);

    const result = await runSessionSync(b.options());
    expect(result.restored).toBe(1);
    const localBytes = await readFile(claudeSessionPath(b, 'session-1'));
    expect(localBytes.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xfe]));
  });

  it('只在本机备份（没有远端）也能用', async () => {
    const a = await makeMachine('a', { remote: false });
    await writeLocalSession(a, 'session-1', [line('第一条')]);

    const result = await runSessionSync(a.options());
    expect(result.backedUp).toBe(1);
    expect(result.pushed).toBe(false);
    expect(await readBackupTranscript(a.backupPath, 'claude', 'session-1')).toContain('第一条');
  });

  it('私仓默认分支是 master 时跟着 master 走，远端不会多出一个 main', async () => {
    const masterRemote = path.join(workspace, 'remote-master.git');
    await mkdir(masterRemote, { recursive: true });
    await runGitText(masterRemote, ['init', '--bare', '--initial-branch=master']);

    const a = await makeMachine('a', { cloneFrom: masterRemote });
    await writeLocalSession(a, 'session-1', [line('第一条'), line('第二条')]);
    const first = await runSessionSync(a.options());

    expect(first.backedUp).toBe(1);
    expect(first.pushed).toBe(true);
    expect(await runGitText(masterRemote, ['for-each-ref', '--format=%(refname:short)', 'refs/heads'])).toBe('master');

    const b = await makeMachine('b', { cloneFrom: masterRemote });
    const second = await runSessionSync(b.options());

    expect(second.restored).toBe(1);
    expect(second.pending).toEqual([]);
    expect(await readFile(claudeSessionPath(b, 'session-1'), 'utf8')).toContain('第二条');
    expect(await runGitText(masterRemote, ['for-each-ref', '--format=%(refname:short)', 'refs/heads'])).toBe('master');
  });
});

describe('从旧版备份仓升级上来', () => {
  /** 把远端 tip 做成 v0.3 的旧格式内容，模拟「本机升级过了，但远端还是老样子」。 */
  async function seedLegacyRemote(): Promise<void> {
    const seed = path.join(workspace, 'legacy-seed');
    await runGitText(workspace, ['clone', remotePath, seed]);
    await mkdir(path.join(seed, 'events'), { recursive: true });
    await mkdir(path.join(seed, 'objects', 'ab'), { recursive: true });
    await mkdir(path.join(seed, '.fleet'), { recursive: true });
    await writeFile(path.join(seed, 'vault.yaml'), 'schemaVersion: 3\n');
    await writeFile(path.join(seed, '.gitignore'), '*.tmp\n');
    await writeFile(path.join(seed, 'events', '0001.json'), '{"type":"checkpoint"}\n');
    await writeFile(path.join(seed, 'objects', 'ab', 'cdef.bin'), 'blob\n');
    await writeFile(path.join(seed, '.fleet', 'state.json'), '{}\n');
    await runGitText(seed, ['add', '-A']);
    await runGitText(seed, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-m', 'checkpoint: 旧版会话']);
    await runGitText(seed, ['push', 'origin', 'HEAD:main']);
    await rm(seed, { recursive: true, force: true });
  }

  it('远端 tip 还是旧格式时，一次同步就把工作树和远端一起清干净，墓碑不受影响', async () => {
    await seedLegacyRemote();
    const a = await makeMachine('a', { cloneFrom: remotePath, upgradeLegacy: true });
    await writeLocalSession(a, 'session-1', [line('第一条'), line('第二条')]);
    // 本机还有一条未推送的删除记录：清理只动顶层，sessions/ 下的墓碑必须留住。
    await writeBackupTombstone({
      backupPath: a.backupPath,
      provider: 'claude',
      providerSessionId: 'session-gone',
      device: 'a',
      now: new Date('2026-08-01T10:00:00.000Z'),
    });

    const result = await runSessionSync(a.options());

    expect(result).toMatchObject({ backedUp: 1, pushed: true });
    // 对齐远端会把旧格式内容拉回工作树，这次同步必须把它清掉。
    for (const name of ['vault.yaml', '.gitignore', 'events', 'objects', '.fleet']) {
      await expect(readFile(path.join(a.backupPath, name), 'utf8')).rejects.toThrow();
    }
    expect(JSON.parse(await readFile(path.join(a.backupPath, 'fleet.json'), 'utf8'))).toMatchObject({
      kind: 'moo-fleet-session-backup',
    });
    // 远端也跟着干净了：清理的删除随这次同步的提交一起推了上去。
    const remoteFiles = (await runGitText(remotePath, ['ls-tree', '-r', '--name-only', 'main'])).split('\n');
    expect(remoteFiles.sort()).toEqual([
      'fleet.json',
      'sessions/claude/session-1.json',
      'sessions/claude/session-1.jsonl',
      'sessions/claude/session-gone.json',
    ]);
    expect(await readBackupMeta(a.backupPath, 'claude', 'session-gone')).toMatchObject({ deleted: true });
    expect(await readBackupTranscript(a.backupPath, 'claude', 'session-1')).toContain('第二条');
    // 旧内容仍然留在 Git 历史里。
    expect(await runGitText(a.backupPath, ['log', '--format=%s'])).toContain('checkpoint: 旧版会话');
  });

  it('marker 被 clean 掉也能自愈', async () => {
    const a = await makeMachine('a');
    await writeLocalSession(a, 'session-1', [line('第一条')]);
    await runSessionSync(a.options());
    await rm(path.join(a.backupPath, 'fleet.json'), { force: true });

    await runSessionSync(a.options());

    expect(JSON.parse(await readFile(path.join(a.backupPath, 'fleet.json'), 'utf8'))).toMatchObject({
      kind: 'moo-fleet-session-backup',
    });
  });
});

describe('resolveSessionSync', () => {
  async function divergedPair(): Promise<{ a: Machine; b: Machine }> {
    const a = await makeMachine('a');
    const b = await makeMachine('b');
    await writeLocalSession(a, 'session-1', [line('第一条')]);
    await runSessionSync(a.options());
    await runSessionSync(b.options());
    await writeLocalSession(a, 'session-1', [line('第一条'), line('A 机写的')]);
    await runSessionSync(a.options());
    await writeLocalSession(b, 'session-1', [line('第一条'), line('B 机写的')]);
    await runSessionSync(b.options());
    return { a, b };
  }

  it('用本机：备份被本机内容覆盖', async () => {
    const { b } = await divergedPair();

    await resolveSessionSync({ provider: 'claude', providerSessionId: 'session-1', decision: 'keep-local' }, b.options());

    expect(await readBackupTranscript(b.backupPath, 'claude', 'session-1')).toContain('B 机写的');
    expect(await readFile(claudeSessionPath(b, 'session-1'), 'utf8')).toContain('B 机写的');
  });

  it('用备份：本机被另一台电脑的内容覆盖', async () => {
    const { b } = await divergedPair();

    await resolveSessionSync({ provider: 'claude', providerSessionId: 'session-1', decision: 'keep-backup' }, b.options());

    expect(await readFile(claudeSessionPath(b, 'session-1'), 'utf8')).toContain('A 机写的');
  });

  it('用备份但本机目录无法写入时，不会先把本机文件移走', async () => {
    const { b } = await divergedPair();
    const localPath = claudeSessionPath(b, 'session-1');
    const directory = path.dirname(localPath);
    await chmod(directory, 0o500);
    try {
      await expect(resolveSessionSync(
        { provider: 'claude', providerSessionId: 'session-1', decision: 'keep-backup' },
        b.options(),
      )).rejects.toThrow();
    } finally {
      await chmod(directory, 0o700);
    }
    // 写临时文件就失败了，本机原文件必须原地不动（内容仍是 B 机那份）。
    expect(await readFile(localPath, 'utf8')).toContain('B 机写的');
  });

  it('两份都留：本机多出一份另存的会话，备份里两份都在', async () => {
    const { b } = await divergedPair();

    await resolveSessionSync({ provider: 'claude', providerSessionId: 'session-1', decision: 'keep-both' }, b.options());

    const entries = await listBackupSessions(b.backupPath);
    expect(entries).toHaveLength(2);
    const copy = entries.find((entry) => entry.meta.providerSessionId !== 'session-1');
    expect(copy).toBeTruthy();
    // 副本要能在界面上一眼认出来，靠的是 ID 后缀而不是标题（标题来自会话内容，两份一样）。
    expect(isKeptCopy(copy!.meta.providerSessionId)).toBe(true);
    expect(isKeptCopy('session-1')).toBe(false);
    expect(await readBackupTranscript(b.backupPath, 'claude', 'session-1')).toContain('B 机写的');
    expect(await readBackupTranscript(b.backupPath, 'claude', copy!.meta.providerSessionId)).toContain('A 机写的');
    expect(await readFile(claudeSessionPath(b, copy!.meta.providerSessionId), 'utf8')).toContain('A 机写的');
  });

  it('设备名里带 .. 时另存副本仍能创建', async () => {
    const { b } = await divergedPair();
    vi.stubEnv('GIT_FLEET_DEVICE_NAME', 'a..b');
    try {
      const result = await resolveSessionSync(
        { provider: 'claude', providerSessionId: 'session-1', decision: 'keep-both' },
        b.options(),
      );
      expect(result.restored).toBe(1);
    } finally {
      vi.unstubAllEnvs();
    }
    const entries = await listBackupSessions(b.backupPath);
    expect(entries.some((entry) => entry.meta.providerSessionId !== 'session-1' && isKeptCopy(entry.meta.providerSessionId))).toBe(true);
  });

  it('同步后再同步不会重新提出同一个冲突', async () => {
    const { b } = await divergedPair();
    await resolveSessionSync({ provider: 'claude', providerSessionId: 'session-1', decision: 'keep-local' }, b.options());

    const result = await runSessionSync(b.options());
    expect(result.pending).toEqual([]);
  });
});

describe('删除与墓碑', () => {
  it('批量删除单项失败不会中断其他会话，并返回逐项原因', async () => {
    const a = await makeMachine('a');
    await writeLocalSession(a, 'session-1', [line('第一条')]);
    await writeLocalSession(a, 'session-2', [line('第二条')]);
    trashFailures.add(claudeSessionPath(a, 'session-2'));

    const result = await trashLocalSessions({
      items: [
        { provider: 'claude', providerSessionId: 'session-1' },
        { provider: 'claude', providerSessionId: 'session-2' },
        { provider: 'claude', providerSessionId: 'missing' },
      ],
      alsoRemoveFromBackup: false,
    }, a.options());

    expect(result.items).toEqual([
      { provider: 'claude', providerSessionId: 'session-1', trashed: true, backupRemoved: false, error: null },
      expect.objectContaining({ providerSessionId: 'session-2', trashed: false, error: expect.stringContaining('模拟废纸篓不可用') }),
      expect.objectContaining({ providerSessionId: 'missing', trashed: false, error: expect.stringContaining('找不到') }),
    ]);
    expect(trashed).toEqual([claudeSessionPath(a, 'session-1')]);
    expect(await readFile(claudeSessionPath(a, 'session-2'), 'utf8')).toContain('第二条');
  });

  it('批量移出备份只为成功项写墓碑，并合并成一次 Git 提交', async () => {
    const a = await makeMachine('a');
    await writeLocalSession(a, 'session-1', [line('第一条')]);
    await writeLocalSession(a, 'session-2', [line('第二条')]);
    await runSessionSync(a.options());

    const result = await trashLocalSessions({
      items: [
        { provider: 'claude', providerSessionId: 'session-1' },
        { provider: 'claude', providerSessionId: 'session-2' },
      ],
      alsoRemoveFromBackup: true,
    }, a.options());

    expect(result.items.every((item) => item.trashed && item.backupRemoved && !item.error)).toBe(true);
    expect(result.pushed).toBe(true);
    expect(await readBackupTranscript(a.backupPath, 'claude', 'session-1')).toBeNull();
    expect(await readBackupTranscript(a.backupPath, 'claude', 'session-2')).toBeNull();
    expect((await runGitText(a.backupPath, ['log', '--oneline'])).split('\n')).toHaveLength(2);
  });

  it('选择移出备份但备份配置失效时，在移动任何本机文件前阻止整批', async () => {
    const a = await makeMachine('a');
    await writeLocalSession(a, 'session-1', [line('第一条')]);
    const options = a.options();
    await rm(options.bindingPath as string, { force: true });

    await expect(trashLocalSessions({
      items: [{ provider: 'claude', providerSessionId: 'session-1' }],
      alsoRemoveFromBackup: true,
    }, options)).rejects.toThrow('还没有设置会话备份位置');

    expect(trashed).toEqual([]);
    expect(await readFile(claudeSessionPath(a, 'session-1'), 'utf8')).toContain('第一条');
  });

  it('绑定路径被替换成普通 Git 仓库时，在移动任何本机文件前阻止整批', async () => {
    const a = await makeMachine('a');
    await writeLocalSession(a, 'session-1', [line('第一条')]);
    await rm(a.backupPath, { recursive: true, force: true });
    await mkdir(a.backupPath, { recursive: true });
    await runGitText(a.backupPath, ['init', '--initial-branch=main']);

    await expect(trashLocalSessions({
      items: [{ provider: 'claude', providerSessionId: 'session-1' }],
      alsoRemoveFromBackup: true,
    }, a.options())).rejects.toThrow('已不是 Moo Fleet 管理的会话备份仓');

    expect(trashed).toEqual([]);
    expect(await readFile(claudeSessionPath(a, 'session-1'), 'utf8')).toContain('第一条');
  });

  it('删除本机会话时可以同时在备份里留删除记录，另一台电脑不会把它同步回来', async () => {
    const a = await makeMachine('a');
    const b = await makeMachine('b');
    await writeLocalSession(a, 'session-1', [line('第一条')]);
    await runSessionSync(a.options());
    await runSessionSync(b.options());

    await trashLocalSession(
      { provider: 'claude', providerSessionId: 'session-1', alsoRemoveFromBackup: true },
      a.options(),
    );
    expect(trashed).toHaveLength(1);
    expect(await readBackupTranscript(a.backupPath, 'claude', 'session-1')).toBeNull();

    const result = await runSessionSync(b.options());
    expect(result.pending).toHaveLength(1);
    expect(result.pending[0]?.relation).toBe('backup-deleted');
    expect(result.pending[0]?.choices).toEqual(['keep-local', 'delete-local']);
  });

  it('跟随删除：本机会话进废纸篓', async () => {
    const a = await makeMachine('a');
    const b = await makeMachine('b');
    await writeLocalSession(a, 'session-1', [line('第一条')]);
    await runSessionSync(a.options());
    await runSessionSync(b.options());
    await trashLocalSession(
      { provider: 'claude', providerSessionId: 'session-1', alsoRemoveFromBackup: true },
      a.options(),
    );
    await runSessionSync(b.options());

    await resolveSessionSync(
      { provider: 'claude', providerSessionId: 'session-1', decision: 'delete-local' },
      b.options(),
    );

    expect(trashed).toContain(claudeSessionPath(b, 'session-1'));
    const result = await runSessionSync(b.options());
    expect(result.pending).toEqual([]);
  });

  it('保留本机：删除记录被本机内容取代，另一台电脑下次同步会拿回来', async () => {
    const a = await makeMachine('a');
    const b = await makeMachine('b');
    await writeLocalSession(a, 'session-1', [line('第一条')]);
    await runSessionSync(a.options());
    await runSessionSync(b.options());
    await trashLocalSession(
      { provider: 'claude', providerSessionId: 'session-1', alsoRemoveFromBackup: true },
      a.options(),
    );
    await runSessionSync(b.options());

    await resolveSessionSync(
      { provider: 'claude', providerSessionId: 'session-1', decision: 'keep-local' },
      b.options(),
    );

    const result = await runSessionSync(a.options());
    expect(result.restored).toBe(1);
    expect(await readFile(claudeSessionPath(a, 'session-1'), 'utf8')).toContain('第一条');
  });

  it('默认删除只动本机，不动备份', async () => {
    const a = await makeMachine('a');
    await writeLocalSession(a, 'session-1', [line('第一条')]);
    await runSessionSync(a.options());

    await trashLocalSession({ provider: 'claude', providerSessionId: 'session-1' }, a.options());

    expect(await readBackupTranscript(a.backupPath, 'claude', 'session-1')).toContain('第一条');
  });

  it('默认删除之后，同步不会把这条会话拿回来', async () => {
    const a = await makeMachine('a');
    await writeLocalSession(a, 'session-1', [line('第一条')]);
    await runSessionSync(a.options());

    await trashLocalSession({ provider: 'claude', providerSessionId: 'session-1' }, a.options());
    const result = await runSessionSync(a.options());

    expect(result.restored).toBe(0);
    expect(await readFile(claudeSessionPath(a, 'session-1'), 'utf8').catch(() => null)).toBeNull();
    // 备份里那份还在：删除只是「这台电脑不再需要它」。
    expect(await readBackupTranscript(a.backupPath, 'claude', 'session-1')).toContain('第一条');
    expect(result.notes.join()).toContain('在这台电脑上删过');
  });

  it('从废纸篓捞回来后，忽略项自动作废', async () => {
    const a = await makeMachine('a');
    await writeLocalSession(a, 'session-1', [line('第一条')]);
    await runSessionSync(a.options());
    await trashLocalSession({ provider: 'claude', providerSessionId: 'session-1' }, a.options());

    // 用户把文件从废纸篓拖回原来的位置。
    await writeLocalSession(a, 'session-1', [line('第一条'), line('捞回来又写了一句')]);
    const result = await runSessionSync(a.options());

    expect(result.backedUp).toBe(1);
    expect(await readBackupTranscript(a.backupPath, 'claude', 'session-1')).toContain('捞回来又写了一句');
  });
});

describe('会话正在被写入时', () => {
  /** 直接写一个没有换行结尾的文件，模拟 provider 正在写最后一行。 */
  async function writePartialSession(machine: Machine, sessionId: string, lines: string[], tail: string): Promise<void> {
    const filePath = claudeSessionPath(machine, sessionId);
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, `${lines.map((entry) => `${entry}\n`).join('')}${tail}`);
  }

  it('半行不会进备份，那行写完之后也不会被误判成分叉', async () => {
    const a = await makeMachine('a');
    await writePartialSession(a, 'session-1', [line('第一条')], '{"type":"user","message":{"role":"user","con');

    const first = await runSessionSync(a.options());
    expect(first.backedUp).toBe(1);
    expect(await readBackupTranscript(a.backupPath, 'claude', 'session-1')).toBe(`${line('第一条')}\n`);

    // provider 把那一行写完。
    await writeLocalSession(a, 'session-1', [line('第一条'), line('写完了')]);
    const second = await runSessionSync(a.options());

    expect(second.pending).toEqual([]);
    expect(second.backedUp).toBe(1);
    expect(await readBackupTranscript(a.backupPath, 'claude', 'session-1')).toContain('写完了');
  });

  it('只有半行的会话不会在备份里留下半截内容', async () => {
    const a = await makeMachine('a');
    await writePartialSession(a, 'session-1', [], '{"type":"user"');

    await runSessionSync(a.options());

    expect(await readBackupTranscript(a.backupPath, 'claude', 'session-1')).toBe('');
  });
});

describe('项目身份', () => {
  it('本机没注册这个项目时，不会把备份里已有的 projectId 覆盖成未识别', async () => {
    const a = await makeMachine('a');
    // B 机不登记任何仓库，且项目目录不存在 —— 它认不出这条会话属于哪个项目。
    const b = await makeMachine('b', { registered: false });
    await writeLocalSession(a, 'session-1', [line('第一条')]);
    await runSessionSync(a.options());
    const original = await readBackupMeta(a.backupPath, 'claude', 'session-1');
    expect(original?.projectId).toMatch(/^remote:/);

    await runSessionSync(b.options());
    // B 机接着往这条会话里写。
    await writeLocalSession(b, 'session-1', [line('第一条'), line('B 机续写')]);
    await runSessionSync(b.options());

    expect((await readBackupMeta(b.backupPath, 'claude', 'session-1'))?.projectId).toBe(original?.projectId);
  });
});

describe('并发保护', () => {
  it('同时点多次同步会排队执行，不会撞在同一个 git 仓上', async () => {
    const a = await makeMachine('a');
    await writeLocalSession(a, 'session-1', [line('第一条')]);

    const results = await Promise.all([
      runSessionSync(a.options()),
      runSessionSync(a.options()),
      runSessionSync(a.options()),
    ]);

    // 只有第一轮真的写了备份，后面两轮发现没变化。
    expect(results.map((result) => result.backedUp)).toEqual([1, 0, 0]);
    expect(results.every((result) => result.pending.length === 0)).toBe(true);
    expect((await runGitText(a.backupPath, ['log', '--oneline'])).split('\n')).toHaveLength(1);
  });

  it('同步与删除同时发生时也串行，备份仓不会留下半截状态', async () => {
    const a = await makeMachine('a');
    await writeLocalSession(a, 'session-1', [line('第一条')]);
    await writeLocalSession(a, 'session-2', [line('另一条')]);
    await runSessionSync(a.options());

    await Promise.all([
      runSessionSync(a.options()),
      trashLocalSession(
        { provider: 'claude', providerSessionId: 'session-2', alsoRemoveFromBackup: true },
        a.options(),
      ),
    ]);

    expect(await runGitText(a.backupPath, ['status', '--porcelain'])).toBe('');
    expect(await readBackupTranscript(a.backupPath, 'claude', 'session-1')).toContain('第一条');
    expect(await readBackupTranscript(a.backupPath, 'claude', 'session-2')).toBeNull();
  });
});

describe('离线与未推送的删除', () => {
  /** 把远端仓库挪走来模拟断网。 */
  async function goOffline(): Promise<void> {
    await rm(`${remotePath}.away`, { recursive: true, force: true });
    await rename(remotePath, `${remotePath}.away`);
  }

  async function goOnline(): Promise<void> {
    await rename(`${remotePath}.away`, remotePath);
  }

  it('连不上私有 Git 时照样在本机备份，只是如实说一声', async () => {
    const a = await makeMachine('a');
    await writeLocalSession(a, 'session-1', [line('第一条')]);
    await goOffline();

    const result = await runSessionSync(a.options());

    expect(result.backedUp).toBe(1);
    expect(result.pushed).toBe(false);
    expect(result.notes.join()).toContain('只在本机备份');
    expect(await readBackupTranscript(a.backupPath, 'claude', 'session-1')).toContain('第一条');
  });

  it('恢复联网后把落下的提交一起带上去', async () => {
    const a = await makeMachine('a');
    await writeLocalSession(a, 'session-1', [line('第一条')]);
    await goOffline();
    await runSessionSync(a.options());
    await goOnline();

    const result = await runSessionSync(a.options());

    expect(result.pushed).toBe(true);
    const b = await makeMachine('b');
    expect((await runSessionSync(b.options())).restored).toBe(1);
  });

  it('离线时做的删除不会在下次同步被悄悄撤销', async () => {
    const a = await makeMachine('a');
    const b = await makeMachine('b');
    await writeLocalSession(a, 'session-1', [line('第一条')]);
    await runSessionSync(a.options());
    await runSessionSync(b.options());

    // A 机断网时删掉这条会话，墓碑只存在本机。
    await goOffline();
    await trashLocalSession(
      { provider: 'claude', providerSessionId: 'session-1', alsoRemoveFromBackup: true },
      a.options(),
    );
    await goOnline();

    // 恢复联网后同步：对齐远端会丢掉本机提交，墓碑必须被补回去。
    const result = await runSessionSync(a.options());

    expect(result.restored).toBe(0);
    expect(await readBackupTranscript(a.backupPath, 'claude', 'session-1')).toBeNull();
    expect(await readBackupMeta(a.backupPath, 'claude', 'session-1')).toMatchObject({ deleted: true });
    // B 机随后会看到这条删除，而不是继续持有一条"复活"的会话。
    expect((await runSessionSync(b.options())).pending[0]?.relation).toBe('backup-deleted');
  });
});

describe('备份目录不再归 Moo Fleet 所有', () => {
  /** 把备份目录挪走，在同一个路径放一个用户自己的仓库——绑定还指着这个路径。 */
  async function replaceBackupWithUserRepository(machine: Machine): Promise<string> {
    await rename(machine.backupPath, `${machine.backupPath}-moved`);
    await mkdir(machine.backupPath, { recursive: true });
    await runGitText(machine.backupPath, ['init', '--initial-branch=main']);
    const filePath = path.join(machine.backupPath, 'notes.md');
    await writeFile(filePath, '用户自己的文件\n');
    await runGitText(machine.backupPath, ['add', 'notes.md']);
    await runGitText(machine.backupPath, ['-c', 'user.name=t', '-c', 'user.email=t@e', 'commit', '-m', 'own']);
    return filePath;
  }

  it('同步被拒绝，并且没有 reset / clean 掉那个仓库', async () => {
    const a = await makeMachine('a');
    await writeLocalSession(a, 'session-1', [line('第一条')]);
    await runSessionSync(a.options());
    const ownFile = await replaceBackupWithUserRepository(a);
    const headBefore = await runGitText(a.backupPath, ['rev-parse', 'HEAD']);

    await expect(runSessionSync(a.options())).rejects.toThrow(/已经不是一个 Moo Fleet 会话备份仓/);

    expect(await readFile(ownFile, 'utf8')).toBe('用户自己的文件\n');
    expect(await runGitText(a.backupPath, ['rev-parse', 'HEAD'])).toBe(headBefore);
  });

  it('用户选了冲突处理也一样被拒绝', async () => {
    const a = await makeMachine('a');
    await writeLocalSession(a, 'session-1', [line('第一条')]);
    await runSessionSync(a.options());
    const ownFile = await replaceBackupWithUserRepository(a);

    await expect(resolveSessionSync(
      { provider: 'claude', providerSessionId: 'session-1', decision: 'keep-local' },
      a.options(),
    )).rejects.toThrow(/已经不是一个 Moo Fleet 会话备份仓/);
    expect(await readFile(ownFile, 'utf8')).toBe('用户自己的文件\n');
  });
});

describe('处理冲突时不静默覆盖本机那份', () => {
  it('用另一台电脑的：本机原文件先进废纸篓', async () => {
    const a = await makeMachine('a');
    const b = await makeMachine('b');
    await writeLocalSession(a, 'session-1', [line('第一条')]);
    await runSessionSync(a.options());
    await runSessionSync(b.options());
    await writeLocalSession(a, 'session-1', [line('第一条'), line('A 机写的')]);
    await runSessionSync(a.options());
    await writeLocalSession(b, 'session-1', [line('第一条'), line('B 机写的')]);
    await runSessionSync(b.options());

    const result = await resolveSessionSync(
      { provider: 'claude', providerSessionId: 'session-1', decision: 'keep-backup' },
      b.options(),
    );

    expect(result.restored).toBe(1);
    const localPath = claudeSessionPath(b, 'session-1');
    expect(trashed).toContain(localPath);
    expect(await readFile(localPath, 'utf8')).toContain('A 机写的');
    expect(result.notes.join()).toContain('系统废纸篓');
  });

  it('两边内容完全一致时不留废纸篓垃圾', async () => {
    const a = await makeMachine('a');
    const b = await makeMachine('b');
    await writeLocalSession(a, 'session-1', [line('第一条')]);
    await runSessionSync(a.options());
    await runSessionSync(b.options());

    await resolveSessionSync(
      { provider: 'claude', providerSessionId: 'session-1', decision: 'keep-backup' },
      b.options(),
    );

    expect(trashed).toEqual([]);
  });
});

describe('远端没推上去时状态卡要说实话', () => {
  async function goOffline(): Promise<void> {
    await rm(`${remotePath}.away`, { recursive: true, force: true });
    await rename(remotePath, `${remotePath}.away`);
  }

  async function goOnline(): Promise<void> {
    await rename(`${remotePath}.away`, remotePath);
  }

  it('本机备份成功但推送失败：lastRemoteError 记下原因，恢复联网后清掉', async () => {
    const a = await makeMachine('a');
    await writeLocalSession(a, 'session-1', [line('第一条')]);
    await goOffline();

    const offline = await runSessionSync(a.options());
    expect(offline.pushed).toBe(false);

    const status = await backupStatus(a.options());
    // 本机那半件事是成功的，不能算成「上次同步没完成」。
    expect(status.lastError).toBeNull();
    expect(status.lastSyncAt).toBeTruthy();
    // 但远端那半件没做成，状态卡不能继续说「会话已同步」。
    expect(status.lastRemoteError).toContain('没有连上');

    await goOnline();
    await runSessionSync(a.options());
    expect((await backupStatus(a.options())).lastRemoteError).toBeNull();
  });
});
