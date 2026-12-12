/**
 * 版本号解析与比较，给「检查更新」用。
 *
 * 只认 `MAJOR.MINOR.PATCH`：发布 tag 带 `v` 前缀，预发布后缀（`-beta.1`）与构建元数据
 * （`+sha`）都不参与比较。解析不出来时返回 `null` 而不是当成 `0`，调用方才能区分
 * 「确实更旧」和「格式不认识」——后者不该提示「有新版本」。
 */
export function parseVersion(value: string): [number, number, number] | null {
  const normalized = (value.trim().replace(/^v/i, '').split(/[-+]/, 1)[0] ?? '').trim();
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(normalized);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** 比较两个版本号：`left` 更新返回 1，相同返回 0，更旧返回 -1；任意一侧无法解析返回 `null`。 */
export function compareVersions(left: string, right: string): number | null {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a || !b) return null;
  for (let index = 0; index < 3; index += 1) {
    const diff = a[index] - b[index];
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

/** `candidate` 是否比 `baseline` 更新。无法解析时一律返回 false，宁可不提示。 */
export function isNewerVersion(candidate: string | null | undefined, baseline: string): boolean {
  if (!candidate) return false;
  return compareVersions(candidate, baseline) === 1;
}

/**
 * 构建号：`major * 10000 + minor * 100 + patch`，与 `scripts/build-macos-app.sh`
 * 写 `CFBundleVersion` 的公式一致。版本无法解析时返回 null。
 */
export function buildNumber(version: string): number | null {
  const parsed = parseVersion(version);
  if (!parsed) return null;
  const [major, minor, patch] = parsed;
  return Math.max(1, major * 10_000 + minor * 100 + patch);
}

/**
 * 是否需要提示更新。
 *
 * 版本号更高当然要提示；同版本但云端构建号更高（本项目会重打同版本包）也算更新——
 * 只看版本号会让这类补丁永远发不出去。任一侧构建号未知时退回纯版本比较。
 */
export function isNewerRelease(
  latest: string | null | undefined,
  latestBuild: number | null | undefined,
  current: string,
  currentBuild: number | null | undefined,
): boolean {
  if (!latest) return false;
  const comparison = compareVersions(latest, current);
  if (comparison === 1) return true;
  if (comparison !== 0) return false;
  return typeof latestBuild === 'number'
    && typeof currentBuild === 'number'
    && latestBuild > currentBuild;
}
