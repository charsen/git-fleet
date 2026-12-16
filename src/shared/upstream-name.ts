/**
 * upstream 短名（`origin/dev` 这类 `git for-each-ref %(upstream:short)` 的写法）的拆分。
 *
 * remote 名只允许 [A-Za-z0-9._-] 且不能含 `/`（shared/remote-name.ts），
 * 所以只按第一个 `/` 切；远端分支名本身可以包含 `/`（feature/x）。
 */
export interface UpstreamNameParts {
  remote: string;
  branch: string;
}

export function splitUpstreamName(upstream: string | null | undefined): UpstreamNameParts | null {
  if (!upstream) return null;
  const separator = upstream.indexOf('/');
  if (separator <= 0 || separator === upstream.length - 1) return null;
  return { remote: upstream.slice(0, separator), branch: upstream.slice(separator + 1) };
}

/**
 * 本地分支名与 upstream 的远端分支名是否不同。
 *
 * 不同名是合法状态（本地 master 跟踪 origin/main 很常见），但 Push 的目的地是
 * upstream 指向的远端分支，并不是一个与本地同名的远端分支。确认框不能只写
 * 「推送本地新提交到远端」——用户会把「Push 成功」误解成同名远端分支已创建。
 */
export function upstreamBranchDiffers(branch: string | null | undefined, upstream: string | null | undefined): boolean {
  if (!branch || !upstream) return false;
  const parts = splitUpstreamName(upstream);
  return Boolean(parts && parts.branch !== branch);
}
