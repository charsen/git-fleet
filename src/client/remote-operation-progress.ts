/** 远端删除的 busy key 与进度文案；供组件和测试共用。 */
export type RemoteDeleteTarget = { kind: 'branch' | 'tag'; name: string; remote?: string };

const branchPrefix = 'delete-remote-branch:';
const tagPrefix = 'delete-remote-tag:';

export function parseRemoteDeleteBusyKey(key: string | null | undefined): RemoteDeleteTarget | null {
  if (!key) return null;
  if (key.startsWith(branchPrefix)) return { kind: 'branch', name: key.slice(branchPrefix.length) };
  if (key.startsWith(tagPrefix)) return { kind: 'tag', name: key.slice(tagPrefix.length) };
  return null;
}

export function remoteDeleteProgressText(target: RemoteDeleteTarget): string {
  return target.kind === 'branch'
    ? `正在删除远端分支 ${target.remote ? `${target.remote}/` : ''}${target.name}，等待远端确认…`
    : `正在删除远端标签 ${target.name}，等待远端确认…`;
}
