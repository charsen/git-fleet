import { describe, expect, it } from 'vitest';
import type { NoticeOwner } from './notices';
import { createRemoteProgress, parseRemoteDeleteBusyKey, remoteDeleteProgressText } from './remote-operation-progress';

describe('remote delete busy key', () => {
  it('识别远端分支与远端标签', () => {
    expect(parseRemoteDeleteBusyKey('delete-remote-branch:feature/x')).toEqual({ kind: 'branch', name: 'feature/x' });
    expect(parseRemoteDeleteBusyKey('delete-remote-tag:v1.0.0')).toEqual({ kind: 'tag', name: 'v1.0.0' });
  });

  it('不把本地删除误判为远端删除', () => {
    expect(parseRemoteDeleteBusyKey('delete:feature/x')).toBeNull();
    expect(parseRemoteDeleteBusyKey('merge')).toBeNull();
    expect(parseRemoteDeleteBusyKey(null)).toBeNull();
  });

  it('生成对应的中文进度文案', () => {
    expect(remoteDeleteProgressText({ kind: 'branch', name: 'feature/x', remote: 'origin' })).toBe('正在删除远端分支 origin/feature/x，等待远端确认…');
    expect(remoteDeleteProgressText({ kind: 'tag', name: 'v1.0.0' })).toBe('正在删除远端标签 v1.0.0，等待远端确认…');
  });
});

describe('createRemoteProgress', () => {
  let owner: NoticeOwner = 'repository:repo-1';
  let notice: { severity: 'progress' | 'error'; text: string } | undefined;
  const progress = createRemoteProgress({
    getOwner: () => owner,
    notify: (severity, text) => { notice = { severity, text }; },
    noticeFor: () => notice,
    dismiss: () => { notice = undefined; },
  });

  it('写入时记住当前容器', () => {
    owner = 'repository:repo-1';
    progress.value = '正在删除远端分支 origin/feature…';
    expect(notice?.text).toContain('origin/feature');
    owner = 'settings';
  });

  it('结束时只清写入时那个容器的 progress', () => {
    owner = 'repository:repo-1';
    notice = { severity: 'progress', text: '正在删除…' };
    progress.value = '';
    expect(notice).toBeUndefined();
  });

  it('已被 error 接替时不会清掉错误', () => {
    owner = 'repository:repo-1';
    notice = { severity: 'error', text: '删除失败' };
    progress.value = '';
    expect(notice?.text).toBe('删除失败');
  });

  it('没有进度时清空是 no-op', () => {
    notice = undefined;
    progress.value = '';
    expect(notice).toBeUndefined();
  });
});
