import { describe, expect, it } from 'vitest';
import type { ActivityCommitGroupEvent, ActivityOperationEvent } from '../shared/contracts';
import {
  activityDayKey,
  activityDayLabel,
  activityRetentionNote,
  avatarColor,
  batchStateLabel,
  commitCountLabel,
  commitRefs,
  groupActivityByDay,
  hasNewActivity,
  operationStateLabel,
  operationTitle,
  operationVerb,
  shortHash,
} from './activity';

const now = new Date(2026, 11, 11, 21, 0, 0);
const at = (year: number, month: number, day: number, hour = 10): string =>
  new Date(year, month - 1, day, hour, 0, 0).toISOString();

function op(overrides: Partial<ActivityOperationEvent> = {}): ActivityOperationEvent {
  return {
    kind: 'operation',
    id: 'op-1',
    at: at(2026, 12, 11),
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

describe('动态日期', () => {
  it('日期键与本地日期一致，跨时区不偏移', () => {
    expect(activityDayKey(at(2026, 12, 11, 23))).toBe('2026-12-11');
    expect(activityDayKey(at(2026, 1, 1, 0))).toBe('2026-01-01');
    expect(activityDayKey('not-a-date')).toBe('1970-01-01');
  });

  it('今天/昨天用口语，同年不写年份，跨年补年份', () => {
    expect(activityDayLabel('2026-12-11', now)).toBe('今天');
    expect(activityDayLabel('2026-12-10', now)).toBe('昨天');
    expect(activityDayLabel('2026-12-09', now)).toBe('12月9日 周三');
    expect(activityDayLabel('2025-12-31', now)).toBe('2025年12月31日 周三');
  });

  it('按本地日期分组，组内保持服务端顺序', () => {
    const events = [
      op({ id: 'a', at: at(2026, 12, 11, 18) }),
      op({ id: 'b', at: at(2026, 12, 11, 9) }),
      op({ id: 'c', at: at(2026, 12, 10, 22) }),
    ];
    const groups = groupActivityByDay(events, now);
    expect(groups.map((group) => group.date)).toEqual(['2026-12-11', '2026-12-10']);
    expect(groups[0]!.events.map((event) => event.id)).toEqual(['a', 'b']);
    expect(groups[0]!.label).toBe('今天');
    expect(groups[1]!.label).toBe('昨天');
  });
});

describe('动态文案', () => {
  it('操作按类型给出中文动词，未知类型原样回退', () => {
    expect(operationVerb('push')).toBe('推送');
    expect(operationVerb('merge-branches')).toBe('合并分支');
    expect(operationVerb('cherry-pick')).toBe('拣选提交');
    expect(operationVerb('weird' as never)).toBe('weird');
    expect(operationTitle(op())).toBe('在 acme-web 推送');
  });

  it('状态文案覆盖成功/失败/跳过', () => {
    expect(operationStateLabel('success')).toBe('成功');
    expect(operationStateLabel('failed')).toBe('失败');
    expect(operationStateLabel('skipped')).toBe('已跳过');
  });

  it('提交数量与短哈希', () => {
    expect(commitCountLabel(3)).toBe('提交 3 次');
    expect(shortHash('abcdef0123456789')).toBe('abcdef0');
  });

  it('提交的引用只取前几个，标签带前缀', () => {
    const commit: ActivityCommitGroupEvent['commits'][number] = {
      hash: 'a'.repeat(40), subject: 'x', at: at(2026, 12, 11), branches: ['main', 'dev'], tags: ['v1'],
    };
    expect(commitRefs(commit)).toEqual(['tag: v1', 'main']);
    expect(commitRefs(commit, 10)).toHaveLength(3);
  });
});

describe('动态头像与来源说明', () => {
  it('同一身份永远得到同一个颜色，不同身份尽量分开', () => {
    expect(avatarColor('me@example.test')).toBe(avatarColor('me@example.test'));
    expect(avatarColor('me@example.test')).not.toBe(avatarColor('other@example.test'));
  });

  it('范围超过操作日志保留期时给出说明', () => {
    expect(activityRetentionNote(15, 30)).toBeNull();
    expect(activityRetentionNote(90, 30)).toContain('30 天');
  });
});

describe('批量操作文案', () => {
  it('整体状态区分成功/失败/部分失败', () => {
    expect(batchStateLabel('success')).toBe('成功');
    expect(batchStateLabel('failed')).toBe('失败');
    expect(batchStateLabel('partial')).toBe('部分失败');
  });
});

describe('新动态提示', () => {
  it('第一条 id 变了才算有新动态', () => {
    expect(hasNewActivity('a', 'b')).toBe(true);
    expect(hasNewActivity('a', 'a')).toBe(false);
    expect(hasNewActivity(null, 'a')).toBe(true);
    expect(hasNewActivity(undefined, 'a')).toBe(true);
    expect(hasNewActivity('a', null)).toBe(false);
    expect(hasNewActivity('a', undefined)).toBe(false);
  });
});
