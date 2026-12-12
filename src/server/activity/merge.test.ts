import { describe, expect, it } from 'vitest';
import type { ActivityOperationEvent, OperationRecord } from '../../shared/contracts.js';
import {
  buildActivityEvents,
  decodeActivityCursor,
  filterActivityEvents,
  filterCommitsByAuthor,
  groupOperationBatches,
  paginateActivity,
  summarizeActivity,
  summarizeActivityEvents,
  type ActivityCommitRaw,
  type OperationEventWithBatch,
} from './merge.js';
import { decideWindowTruncation, parseActivityCommits, toOperationEvents } from './service.js';

const at = (minute: number): string => new Date(Date.UTC(2026, 11, 11, 10, minute, 0)).toISOString();

function raw(minute: number, overrides: Partial<ActivityCommitRaw> = {}): ActivityCommitRaw {
  return {
    repositoryId: 'acme',
    repositoryName: 'acme-web',
    hash: 'a'.repeat(39) + String(minute % 10),
    subject: 'commit ' + minute,
    at: at(minute),
    authorName: 'A',
    authorEmail: 'a@example.test',
    branches: [],
    tags: [],
    ...overrides,
  };
}

function operation(id: string, minute: number, overrides: Partial<ActivityOperationEvent> = {}): ActivityOperationEvent {
  return {
    kind: 'operation',
    id,
    at: at(minute),
    repositoryId: 'acme',
    repositoryName: 'acme-web',
    type: 'push',
    state: 'success',
    message: '已推送',
    durationMs: 1200,
    details: null,
    ...overrides,
  };
}

describe('动态合并与分组', () => {
  it('同仓库同作者、间隔不超过 2 小时的提交合成一张卡', () => {
    const events = buildActivityEvents([raw(30), raw(20), raw(5)], []);
    expect(events).toHaveLength(1);
    const group = events[0]!;
    if (group.kind !== 'commit-group') throw new Error('类型');
    expect(group.commits.map((commit) => commit.subject)).toEqual(['commit 30', 'commit 20', 'commit 5']);
    expect(group.at).toBe(at(30));
  });

  it('间隔超过 2 小时、作者不同或仓库不同都不合并', () => {
    expect(buildActivityEvents([raw(150), raw(0)], [])).toHaveLength(2);
    expect(buildActivityEvents([raw(30), raw(20, { authorEmail: 'b@example.test' })], [])).toHaveLength(2);
    expect(buildActivityEvents([raw(30), raw(20, { repositoryId: 'beta' })], [])).toHaveLength(2);
  });

  it('中间夹了一条推送就断开，不把跨过推送的提交继续粘在一起', () => {
    const events = buildActivityEvents([raw(30), raw(20), raw(5)], [operation('op-1', 15)]);
    expect(events.map((event) => event.kind)).toEqual(['commit-group', 'operation', 'commit-group']);
    const first = events[0];
    const last = events[2];
    if (first?.kind !== 'commit-group' || last?.kind !== 'commit-group') throw new Error('类型');
    expect(first.commits).toHaveLength(2);
    expect(last.commits).toHaveLength(1);
  });

  it('时间相同时按 id 倒序，翻页不会因为顺序抖动而重复', () => {
    const left = operation('op-b', 10);
    const right = operation('op-a', 10);
    expect(buildActivityEvents([], [left, right]).map((event) => event.id)).toEqual(['op-b', 'op-a']);
  });

  it('同刻的提交和批量卡按事件 id 排序，游标翻页不会漏掉其中一张', () => {
    const batch = {
      kind: 'operation-batch' as const,
      id: 'batch:zzz',
      at: at(10),
      type: 'push' as const,
      state: 'success' as const,
      repositories: [{
        repositoryId: 'acme',
        repositoryName: 'acme-web',
        state: 'success' as const,
        message: '已推送',
        durationMs: 1200,
        details: null,
      }],
      successCount: 1,
      failedCount: 0,
    };
    const events = buildActivityEvents([raw(10)], [batch]);
    // 事件 id 是 commits:<repo>:<hash> 与 batch:<id>；排序与游标必须用同一把尺子。
    expect(events.map((event) => event.id)).toEqual([
      'commits:acme:' + 'a'.repeat(39) + '0',
      'batch:zzz',
    ]);
    const firstPage = paginateActivity(events, null, 1);
    const secondPage = paginateActivity(events, decodeActivityCursor(firstPage.nextCursor), 1);
    expect([...firstPage.events, ...secondPage.events].map((event) => event.id))
      .toEqual(events.map((event) => event.id));
  });
});

describe('动态摘要与作者筛选', () => {
  it('提交按条数计，操作按事件计，按本地日期分桶', () => {
    const commits = [raw(30), raw(20)];
    const events = buildActivityEvents(commits, [operation('op-1', 15)]);
    const summary = summarizeActivity(events, commits);
    expect(summary.commits).toBe(2);
    expect(summary.operations).toBe(1);
    expect(summary.repositories).toBe(1);
    expect(summary.authors).toBe(1);
    expect(summary.days['2026-12-11']).toEqual({ commits: 2, operations: 1 });
  });

  it('跨午夜的提交卡按卡片所在的日期汇总，日期头与卡里的条数一致', () => {
    // 本地 23:50 与次日 00:10，间隔 20 分钟会合成一张卡；卡片展示在次日。
    const firstAt = new Date(2026, 11, 11, 23, 50, 0);
    const secondAt = new Date(2026, 11, 12, 0, 10, 0);
    const commits = [
      raw(0, { at: firstAt.toISOString() }),
      raw(0, { at: secondAt.toISOString(), hash: 'b'.repeat(40) }),
    ];
    const events = buildActivityEvents(commits, []);
    expect(events).toHaveLength(1);
    const summary = summarizeActivity(events, commits);
    expect(summary.commits).toBe(2);
    expect(summary.days['2026-12-11']).toBeUndefined();
    expect(summary.days['2026-12-12']).toEqual({ commits: 2, operations: 0 });
  });

  it('只看我按邮箱（不区分大小写）筛选提交，操作不受影响', () => {
    const commits = [raw(30), raw(20, { authorEmail: 'B@Example.test' })];
    const filtered = filterCommitsByAuthor(commits, new Set(['b@example.test']));
    expect(filtered.map((commit) => commit.subject)).toEqual(['commit 20']);
    expect(filterCommitsByAuthor(commits, null)).toHaveLength(2);
  });
});

describe('动态分页', () => {
  const events = buildActivityEvents([], [
    operation('op-3', 30),
    operation('op-2', 20),
    operation('op-1', 10),
  ]);

  it('第一页给出下一页游标，页与页之间不重不漏', () => {
    const first = paginateActivity(events, null, 2);
    expect(first.events.map((event) => event.id)).toEqual(['op-3', 'op-2']);
    expect(first.nextCursor).not.toBeNull();
    const second = paginateActivity(events, decodeActivityCursor(first.nextCursor), 2);
    expect(second.events.map((event) => event.id)).toEqual(['op-1']);
    expect(second.nextCursor).toBeNull();
  });

  it('最后一页之后继续翻得到空页，而不是从头再来', () => {
    const last = events.at(-1)!;
    const cursor = decodeActivityCursor(last.at + '|' + last.id);
    expect(paginateActivity(events, cursor, 2).events).toEqual([]);
  });

  it('坏游标当作没有游标，从第一页开始', () => {
    expect(decodeActivityCursor('not-a-cursor')).toBeNull();
    expect(decodeActivityCursor('')).toBeNull();
    expect(paginateActivity(events, decodeActivityCursor('bad'), 2).events.map((event) => event.id))
      .toEqual(['op-3', 'op-2']);
  });
});

describe('提交解析', () => {
  it('解析 -z 输出，取 committer date 并保留分支/标签装饰', () => {
    const fields = [
      'b'.repeat(40), '修复登录', '张三', 'zhang@example.test', '2026-12-11T10:00:00+08:00', 'HEAD -> main, tag: v1.0',
      'c'.repeat(40), '补测试', '李四', 'li@example.test', '2026-12-11T09:00:00Z', '',
    ];
    const commits = parseActivityCommits(fields.join('\0') + '\0');
    expect(commits).toHaveLength(2);
    expect(commits[0]).toMatchObject({
      hash: 'b'.repeat(40),
      subject: '修复登录',
      authorName: '张三',
      branches: ['main'],
      tags: ['v1.0'],
      at: new Date('2026-12-11T10:00:00+08:00').toISOString(),
    });
    expect(commits[1]!.at).toBe('2026-12-11T09:00:00.000Z');
  });

  it('字段数不对时整段失败，不把半截数据当结果', () => {
    expect(() => parseActivityCommits('bad\0' + 'x'.repeat(40) + '\0')).toThrow();
  });
});

describe('操作转动态事件', () => {
  const record = (overrides: Partial<OperationRecord>): OperationRecord => ({
    id: 'op-1',
    batchId: null,
    repositoryId: 'acme',
    repositoryName: 'acme-web',
    type: 'push',
    state: 'success',
    startedAt: '2026-12-11T10:00:00.000Z',
    finishedAt: '2026-12-11T10:00:02.000Z',
    durationMs: 2000,
    message: '已推送',
    details: null,
    ...overrides,
  });

  it('保留用户动作，剔除提交（已有提交卡）与成功的自动 Fetch', () => {
    const events = toOperationEvents([
      record({ id: 'push', type: 'push' }),
      record({ id: 'commit', type: 'commit' }),
      record({ id: 'fetch', type: 'fetch' }),
      record({ id: 'fetch-failed', type: 'fetch', state: 'failed', message: '连接超时' }),
      record({ id: 'fetch-batch-failed', type: 'fetch', state: 'failed', batchId: 'batch-1', message: '自动 Fetch 失败' }),
      record({ id: 'queued', state: 'running' }),
    ], null);
    expect(events.map((event) => event.id)).toEqual(['push', 'fetch-failed']);
    expect(events[1]).toMatchObject({ state: 'failed', at: '2026-12-11T10:00:02.000Z', durationMs: 2000 });
  });

  it('仓库范围之外的操作不出现，空选择就是空', () => {
    const records = [record({ id: 'push' })];
    expect(toOperationEvents(records, new Set(['beta']))).toEqual([]);
    expect(toOperationEvents(records, new Set(['acme']))).toHaveLength(1);
  });
});

describe('动态搜索', () => {
  const events = buildActivityEvents(
    [raw(30, { subject: '修复登录跳转' }), raw(20, { subject: 'chore: 升级依赖' })],
    [operation('op-1', 15, { message: '已推送 main、dev', details: ['main：成功', 'dev：成功'] })],
  );

  it('按提交消息、作者、仓库和操作文案匹配，不区分大小写', () => {
    expect(filterActivityEvents(events, '登录').map((event) => event.kind)).toEqual(['commit-group']);
    expect(filterActivityEvents(events, 'CHORE')).toHaveLength(1);
    expect(filterActivityEvents(events, 'acme')).toHaveLength(events.length);
    expect(filterActivityEvents(events, 'push')).toHaveLength(1);
    expect(filterActivityEvents(events, 'dev：成功')).toHaveLength(1);
    expect(filterActivityEvents(events, '   ')).toBe(events);
  });

  it('多个关键词必须全部命中', () => {
    expect(filterActivityEvents(events, 'acme 登录')).toHaveLength(1);
    expect(filterActivityEvents(events, 'acme 不存在的词')).toEqual([]);
  });

  it('搜索批量卡时只保留命中的仓库并重算状态', () => {
    const grouped = groupOperationBatches([
      { ...operation('a', 10), batchId: 'batch-1', repositoryId: 'acme', repositoryName: 'acme', state: 'success' },
      { ...operation('b', 20), batchId: 'batch-1', repositoryId: 'beta', repositoryName: 'beta', state: 'failed' },
    ]);
    const matched = filterActivityEvents(grouped, 'acme');
    expect(matched).toHaveLength(1);
    const batch = matched[0]!;
    if (batch.kind !== 'operation-batch') throw new Error('类型');
    expect(batch.repositories.map((item) => item.repositoryId)).toEqual(['acme']);
    expect(batch).toMatchObject({ state: 'success', successCount: 1, failedCount: 0 });
    // 命中批次级文案（类型）时保留整批，不能把同批的其它仓库裁掉。
    expect(filterActivityEvents(grouped, 'push')).toHaveLength(1);
  });

  it('搜索后的摘要只统计命中的事件', () => {
    const matched = filterActivityEvents(events, '推送');
    const summary = summarizeActivityEvents(matched);
    expect(summary).toMatchObject({ commits: 0, operations: 1, repositories: 1, authors: 0 });
    expect(summary.days['2026-12-11']).toEqual({ commits: 0, operations: 1 });
    const commitOnly = summarizeActivityEvents(filterActivityEvents(events, '登录'));
    // 命中的是整张提交卡：卡里两条提交一起展示，摘要也按两条计。
    expect(commitOnly).toMatchObject({ commits: 2, operations: 0, authors: 1 });
  });
});

describe('窗口截断判定', () => {
  it('没取满上限时永不截断', () => {
    expect(decideWindowTruncation({ hitLimit: false, totalInWindow: 9_999, parsedInWindow: 10, fallbackTruncated: true })).toBe(false);
  });

  it('窗口内总数多于已解析数才算真的截断', () => {
    expect(decideWindowTruncation({ hitLimit: true, totalInWindow: 2_400, parsedInWindow: 2_000, fallbackTruncated: false })).toBe(true);
  });

  it('窗口内总数与已解析数相等时是完整覆盖', () => {
    expect(decideWindowTruncation({ hitLimit: true, totalInWindow: 2_000, parsedInWindow: 2_000, fallbackTruncated: true })).toBe(false);
  });

  it('统计失败或比已解析还少时退回尾部判据', () => {
    expect(decideWindowTruncation({ hitLimit: true, totalInWindow: null, parsedInWindow: 2_000, fallbackTruncated: true })).toBe(true);
    expect(decideWindowTruncation({ hitLimit: true, totalInWindow: 1_900, parsedInWindow: 2_000, fallbackTruncated: false })).toBe(false);
  });
});

describe('批量操作聚合', () => {
  const batched = (id: string, minute: number, batchId: string, overrides: Partial<ActivityOperationEvent> = {}): OperationEventWithBatch => ({
    ...operation(id, minute),
    batchId,
    ...overrides,
  });

  it('同一批次合成一张卡，保留每个仓库的结果', () => {
    const grouped = groupOperationBatches([
      batched('a', 10, 'batch-1', { repositoryId: 'alpha', repositoryName: 'alpha' }),
      batched('b', 20, 'batch-1', { repositoryId: 'beta', repositoryName: 'beta', at: at(20) }),
    ]);
    expect(grouped).toHaveLength(1);
    const batch = grouped[0]!;
    if (batch.kind !== 'operation-batch') throw new Error('类型');
    expect(batch).toMatchObject({ id: 'batch:batch-1', type: 'push', state: 'success', successCount: 2, failedCount: 0, at: at(20) });
    expect(batch.repositories.map((item) => item.repositoryId)).toEqual(['alpha', 'beta']);
  });

  it('有成功有失败时标为部分失败', () => {
    const grouped = groupOperationBatches([
      batched('a', 10, 'batch-1'),
      batched('b', 20, 'batch-1', { state: 'failed' }),
    ]);
    const batch = grouped[0]!;
    if (batch.kind !== 'operation-batch') throw new Error('类型');
    expect(batch).toMatchObject({ state: 'partial', successCount: 1, failedCount: 1 });
    expect(batch.repositories[1]!.state).toBe('failed');
  });

  it('只有一个仓库的批次保持普通操作卡，不凭空多一层', () => {
    const grouped = groupOperationBatches([batched('a', 10, 'batch-1')]);
    expect(grouped).toHaveLength(1);
    expect(grouped[0]!.kind).toBe('operation');
    expect(grouped[0]).not.toHaveProperty('batchId');
  });

  it('不同批次各成一张卡', () => {
    expect(groupOperationBatches([batched('a', 10, 'b1'), batched('b', 20, 'b2')])).toHaveLength(2);
  });

  it('摘要里一张批量卡算一次操作，仓库按组内并集计', () => {
    const grouped = groupOperationBatches([
      batched('a', 10, 'batch-1', { repositoryId: 'alpha' }),
      batched('b', 20, 'batch-1', { repositoryId: 'beta' }),
    ]);
    expect(summarizeActivityEvents(grouped)).toMatchObject({ operations: 1, repositories: 2 });
  });
});
