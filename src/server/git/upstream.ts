import type {
  RepositoriesConfig,
  RepositoryConfig,
  UpstreamCandidate,
  UpstreamRemote,
  UpstreamRepairPlan,
  UpstreamRepairResult,
} from '../../shared/contracts.js';
import { conflictError, safetyBlockedError } from '../errors.js';
import { ensureRemoteName } from './guards.js';
import { listBranches } from './branches.js';
import { commitDivergence } from './divergence.js';
import { type ParsedRemoteRef, parseRemoteRefs } from './remote-refs.js';
import { runGit, runGitText } from './runner.js';
import { sanitizeRemote, scanRepository } from './scanner.js';
import { splitUpstreamName } from '../../shared/upstream-name.js';

type RemoteRef = ParsedRemoteRef;

function ensureExpectedSnapshot(
  plan: Pick<UpstreamRepairPlan, 'branch' | 'head'>,
  expected: { expectedBranch: string; expectedHead: string },
): void {
  if (plan.branch !== expected.expectedBranch || plan.head !== expected.expectedHead) {
    throw safetyBlockedError('当前分支或 HEAD 已变化，请重新预览 upstream 修复方案');
  }
}

async function repositoryRemotes(cwd: string, defaultRemote: string): Promise<UpstreamRemote[]> {
  const names = (await runGitText(cwd, ['remote']))
    .split('\n')
    .map((name) => name.trim())
    .filter(Boolean);
  return Promise.all(
    names.map(async (name) => {
      ensureRemoteName(name);
      const url = await runGitText(cwd, ['remote', 'get-url', name]).catch(() => '');
      return {
        name,
        url: url ? sanitizeRemote(url) : null,
        default: name === defaultRemote,
      };
    }),
  ).then((remotes) => remotes.sort((a, b) => Number(b.default) - Number(a.default) || a.name.localeCompare(b.name)));
}

async function remoteRefs(cwd: string, remotes: UpstreamRemote[]): Promise<RemoteRef[]> {
  const result = await runGit(cwd, [
    'for-each-ref',
    '--format=%(refname)%00%(objectname)',
    'refs/remotes',
  ]);
  if (result.exitCode !== 0) throw new Error(result.stderr || '读取远端分支失败');
  return parseRemoteRefs(result.stdout, remotes.map((remote) => remote.name));
}

async function repairCandidates(
  cwd: string,
  branch: string,
  head: string,
  remotes: UpstreamRemote[],
): Promise<UpstreamCandidate[]> {
  const refs = await remoteRefs(cwd, remotes);
  const candidates: Array<RemoteRef & Pick<UpstreamCandidate, 'reason'>> = [];
  for (const ref of refs) {
    if (ref.branch === branch) candidates.push({ ...ref, reason: 'same-name' });
    else if (ref.head === head) candidates.push({ ...ref, reason: 'same-head' });
  }
  const remoteOrder = new Map(remotes.map((remote, index) => [remote.name, index]));
  candidates.sort((a, b) => {
    const reason = Number(a.reason === 'same-head') - Number(b.reason === 'same-head');
    return reason || (remoteOrder.get(a.remote) ?? Number.MAX_SAFE_INTEGER) - (remoteOrder.get(b.remote) ?? Number.MAX_SAFE_INTEGER) || a.upstream.localeCompare(b.upstream);
  });
  return Promise.all(
    candidates.map(async (candidate) => ({
      ...candidate,
      ...(await commitDivergence(cwd, head, candidate.upstream)),
    })),
  );
}

export async function upstreamRepairPlan(
  config: RepositoriesConfig,
  repository: RepositoryConfig,
  cwd: string,
): Promise<UpstreamRepairPlan> {
  // 这份方案只用到「当前分支是哪个、它的 upstream 是什么」，每个分支的领先/落后
  // 在这里没有去处；而这个函数在一次发布流程里会被调三次，省下的是整批 rev-list。
  const branches = await listBranches(cwd, { divergence: false });
  if (!branches.currentBranch) throw safetyBlockedError('Detached HEAD 不能设置 upstream');
  if (!branches.head) throw conflictError('当前分支尚无 Commit，无法设置 upstream');
  const current = branches.branches.find((branch) => branch.current);
  const remotes = await repositoryRemotes(cwd, config.settings.defaultRemote);
  // upstream 配置还在但引用已不存在（远端分支被删除）时，按「没有可用 upstream」处理，
  // 否则修复弹窗会认为它已有 upstream 而拒绝打开，用户被永久卡在无法 Pull/Push 的状态。
  const usableUpstream = current?.upstream && !current.upstreamGone ? current.upstream : null;
  const candidates = usableUpstream
    ? []
    : await repairCandidates(cwd, branches.currentBranch, branches.head, remotes);
  // 只有同名分支才算「推荐关联」。同 HEAD 的其它分支（典型是本地的功能分支刚建成、
  // 与 origin/main 同一提交）如果被当成推荐，用户点「发布此分支」会关联到 main，
  // 之后的 Push 直接把功能分支推到 refs/heads/main。
  const recommended = candidates.find((candidate) => candidate.reason === 'same-name');
  return {
    branch: branches.currentBranch,
    head: branches.head,
    upstream: usableUpstream,
    remotes,
    candidates,
    recommendedUpstream: candidates.length === 1 && recommended ? recommended.upstream : null,
    // 只有「完全找不到可关联候选」才进入首次 Push。候选已经存在时再提供
    // 首次 Push，会先 fetch 再撞上刚出现的同名远端分支，把用户推进死循环。
    canPublish: Boolean(
      !usableUpstream &&
        candidates.length === 0 &&
        remotes.length > 0 &&
        repository.capabilities.fetch &&
        repository.capabilities.push,
    ),
  };
}

async function repairResult(
  config: RepositoriesConfig,
  repository: RepositoryConfig,
  cwd: string,
  upstream: string,
): Promise<UpstreamRepairResult> {
  const [status, branches] = await Promise.all([
    scanRepository(config, repository),
    listBranches(cwd),
  ]);
  if (status.upstream !== upstream) throw conflictError('upstream 写入后校验失败，请检查仓库配置');
  return { status, branches, upstream };
}

export async function trackExistingUpstream(
  config: RepositoriesConfig,
  repository: RepositoryConfig,
  cwd: string,
  input: { upstream: string; expectedBranch: string; expectedHead: string },
): Promise<UpstreamRepairResult> {
  const plan = await upstreamRepairPlan(config, repository, cwd);
  ensureExpectedSnapshot(plan, input);
  if (plan.upstream) throw conflictError(`当前分支已有 upstream：${plan.upstream}`);
  const candidate = plan.candidates.find((item) => item.upstream === input.upstream);
  if (!candidate) throw conflictError('Upstream 候选已变化，请重新预览');

  const finalPlan = await upstreamRepairPlan(config, repository, cwd);
  ensureExpectedSnapshot(finalPlan, input);
  if (finalPlan.upstream) throw conflictError(`当前分支已有 upstream：${finalPlan.upstream}`);
  if (!finalPlan.candidates.some((item) => item.upstream === candidate.upstream && item.head === candidate.head)) {
    throw conflictError('Upstream 候选已变化，请重新预览');
  }

  await runGitText(cwd, [
    'branch',
    `--set-upstream-to=${candidate.upstream}`,
    '--',
    input.expectedBranch,
  ]);
  return repairResult(config, repository, cwd, candidate.upstream);
}

export async function publishCurrentBranch(
  config: RepositoriesConfig,
  repository: RepositoryConfig,
  cwd: string,
  input: { remote: string; expectedBranch: string; expectedHead: string; replaceUpstream?: boolean },
): Promise<{ result: UpstreamRepairResult; changedDuringPush: boolean }> {
  if (!repository.capabilities.fetch) throw safetyBlockedError('仓库配置禁止 fetch 操作');
  if (!repository.capabilities.push) throw safetyBlockedError('仓库配置禁止 push 操作');
  ensureRemoteName(input.remote);

  const plan = await upstreamRepairPlan(config, repository, cwd);
  ensureExpectedSnapshot(plan, input);
  // `replaceUpstream` 只用于纠正「upstream 指向另一个名字的远端分支」的绑定：
  // 例如「检出 origin/master 时把本地名改成 Test」会自动得到 origin/master 的 upstream，
  // 直接 Push 会更新 master。确认后可以改推同名的 origin/Test 并改绑。
  // 同名 upstream 或未授权改绑仍按原来的「当前分支已有 upstream」拒绝。
  const existingUpstreamBranch = plan.upstream ? splitUpstreamName(plan.upstream)?.branch ?? null : null;
  const replacingUpstream = input.replaceUpstream === true
    && existingUpstreamBranch !== null
    && existingUpstreamBranch !== input.expectedBranch;
  if (plan.upstream && !replacingUpstream) throw conflictError(`当前分支已有 upstream：${plan.upstream}`);
  if (!plan.remotes.some((remote) => remote.name === input.remote)) throw conflictError(`仓库缺少 remote：${input.remote}`);

  await runGitText(cwd, ['fetch', '--prune', input.remote], 300_000);
  const freshPlan = await upstreamRepairPlan(config, repository, cwd);
  ensureExpectedSnapshot(freshPlan, input);
  if (replacingUpstream ? freshPlan.upstream !== plan.upstream : Boolean(freshPlan.upstream)) {
    throw conflictError(`当前分支已有 upstream：${freshPlan.upstream ?? plan.upstream}`);
  }
  const upstream = `${input.remote}/${input.expectedBranch}`;
  // 不能用 freshPlan.candidates 判断：已有 upstream 时 upstreamRepairPlan 不再列候选。
  // 直接看 Fetch 之后的远端跟踪引用，避免把已有同名分支当「首次发布」覆盖。
  const sameNameRef = await runGit(cwd, ['rev-parse', '--verify', '--quiet', `refs/remotes/${input.remote}/${input.expectedBranch}`]);
  if (sameNameRef.exitCode === 0) {
    throw conflictError(`远端分支 ${upstream} 已出现，请重新预览后关联已有分支`);
  }

  const remoteRef = `refs/heads/${input.expectedBranch}`;
  await runGitText(cwd, ['check-ref-format', remoteRef]);
  const finalPlan = await upstreamRepairPlan(config, repository, cwd);
  ensureExpectedSnapshot(finalPlan, input);
  await runGitText(cwd, ['push', '--porcelain', input.remote, `${input.expectedHead}:${remoteRef}`], 300_000);
  await runGitText(cwd, ['fetch', '--prune', input.remote], 300_000);
  await runGitText(cwd, [
    'branch',
    `--set-upstream-to=${upstream}`,
    '--',
    input.expectedBranch,
  ]);

  const currentBranch = await runGitText(cwd, ['branch', '--show-current']);
  const currentHead = await runGitText(cwd, ['rev-parse', '--verify', 'HEAD^{commit}']);
  return {
    result: await repairResult(config, repository, cwd, upstream),
    changedDuringPush: currentBranch !== input.expectedBranch || currentHead !== input.expectedHead,
  };
}
