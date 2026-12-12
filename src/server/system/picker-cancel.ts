/**
 * 系统目录/文件选择器被用户取消时的判定。
 *
 * 三个选择器（文件、文件夹、跨平台目录）原来各写一份：macOS 看 osascript 的
 * `User canceled` / `(-128)`，Linux 看 zenity 的退出码 1。统一到这里，
 * 调用方只需说明平台，避免某处漏判后把「取消」当成真实错误弹给用户。
 */
export function wasPickerCancelled(error: unknown, platform: NodeJS.Platform = process.platform): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { code?: number | string; killed?: boolean; signal?: string | null; stderr?: string };
  if (candidate.killed || candidate.signal) return true;
  if (platform === 'linux' && candidate.code === 1) return true;
  return platform === 'darwin' && /User canceled|\(-128\)/i.test(candidate.stderr ?? '');
}
