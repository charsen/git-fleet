import type { NoticeOwner, NoticeSeverity } from './notices';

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

export interface RemoteProgressStore {
  getOwner(): NoticeOwner;
  notify(severity: 'progress', text: string, owner: NoticeOwner): void;
  noticeFor(owner: NoticeOwner): { severity: NoticeSeverity } | undefined;
  dismiss(owner: NoticeOwner): void;
}

/** 长耗时远端操作的进度归属：写入时记住容器，结束时只清对应容器的 progress。 */
export function createRemoteProgress(store: RemoteProgressStore): { value: string } {
  let owner: NoticeOwner | null = null;
  return {
    get value(): string {
      return '';
    },
    set value(text: string) {
      if (text) {
        owner = store.getOwner();
        store.notify('progress', text, owner);
        return;
      }
      if (!owner) return;
      const current = store.noticeFor(owner);
      // 失败时 error 已接替 progress，结束时不能把错误一起 dismiss。
      if (current?.severity === 'progress') store.dismiss(owner);
      owner = null;
    },
  };
}
