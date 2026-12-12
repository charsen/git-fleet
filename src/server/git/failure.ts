/**
 * git 失败原因的统一呈现：取第一行非空内容，裁到 200 字，避免把多行 stderr 原样塞进界面。
 *
 * 动态、热力图、会话备份三处各自带了一份实现；其中备份同步的兜底文案不同，
 * 所以保留 `fallback` 参数，而不是强行统一成同一句话。
 */
export function gitFailureReason(error: unknown, fallback = 'git 命令执行失败'): string {
  const text = error instanceof Error ? error.message : String(error);
  const firstLine = text.split('\n').map((line) => line.trim()).find(Boolean) ?? '';
  if (!firstLine) return fallback;
  return firstLine.length > 200 ? `${firstLine.slice(0, 200)}…` : firstLine;
}
