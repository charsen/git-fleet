import { beforeEach, expect, it, vi } from 'vitest';

const gitMocks = vi.hoisted(() => ({
  runGit: vi.fn(),
  runGitText: vi.fn(),
}));

vi.mock('../git/runner.js', () => ({
  runGit: gitMocks.runGit,
  runGitText: gitMocks.runGitText,
}));

import { fetchBackupRemote, pushBackup } from './backup-repo.js';

beforeEach(() => {
  gitMocks.runGit.mockReset();
  gitMocks.runGitText.mockReset();
  gitMocks.runGitText.mockImplementation(async (_cwd: string, args: string[]) => {
    if (args[0] === 'symbolic-ref') return 'main';
    if (args[0] === 'rev-parse' && args[1] === 'HEAD') return 'abc123';
    if (args[0] === 'rev-parse') return 'remote-head';
    return '';
  });
});

it('fetch 超时（runner reject）降级成离线原因，不把整次同步带崩', async () => {
  gitMocks.runGit.mockRejectedValueOnce(new Error('Git 命令超时：git fetch'));
  await expect(fetchBackupRemote('/tmp/backup', 'origin')).resolves.toContain('超时');
});

it('push 超时降级成上传失败原因，不把已完成的本地备份报成失败', async () => {
  gitMocks.runGit.mockRejectedValueOnce(new Error('Git 命令超时：git push'));
  await expect(pushBackup('/tmp/backup', 'origin')).resolves.toContain('超时');
});
