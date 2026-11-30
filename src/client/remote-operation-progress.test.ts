import { describe, expect, it } from 'vitest';
import { parseRemoteDeleteBusyKey, remoteDeleteProgressText } from './remote-operation-progress';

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
