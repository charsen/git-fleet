import { describe, expect, it } from 'vitest';
import { gitFailureReason } from './failure.js';

describe('gitFailureReason', () => {
  it('取第一行非空内容并裁到 200 字', () => {
    expect(gitFailureReason(new Error('\n  fatal: not a git repository  \nmore'))).toBe('fatal: not a git repository');
    const long = gitFailureReason(new Error('x'.repeat(300)));
    expect(long).toHaveLength(201);
    expect(long.endsWith('…')).toBe(true);
  });

  it('空输出使用调用方给的兜底文案', () => {
    expect(gitFailureReason(new Error('  '))).toBe('git 命令执行失败');
    expect(gitFailureReason(new Error(''), '未知错误')).toBe('未知错误');
  });
});
