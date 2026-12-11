#!/usr/bin/env node
/**
 * 给动态页验收补一批「批量操作」记录。
 *
 * 批量操作由真实的批量推送/合并产生，夹具里不会自然出现；这里按真实日志格式
 * 往当天操作日志里追加两条批次：一条 3 仓库全成功，一条 2 仓库部分失败。
 * 使用 dashboard 里的真实仓库 id（带哈希后缀），和线上记录保持一致。
 *
 * 用法：GIT_FLEET_PORT=8787 node seed-activity-batch.mjs <夹具根目录>
 */
import fs from 'node:fs';
import path from 'node:path';

const root = process.argv[2];
if (!root) {
  console.error('缺少夹具根目录');
  process.exit(2);
}
const port = process.env.GIT_FLEET_PORT ?? '8787';
const dashboard = await (await fetch('http://127.0.0.1:' + port + '/api/dashboard')).json();
const ids = new Map(dashboard.repositories.map((repository) => [repository.config.name, repository.config.id]));

const now = Date.now();
const records = [];
const id = (name) => ids.get(name) ?? name;
const push = (name, minutes, state, message) => {
  records.push(record({
    id: 'verify-batch-push-' + name,
    name,
    type: 'push',
    state,
    minutes,
    batchId: 'verify-batch-push',
    message,
  }));
};
const merge = (name, minutes, state, message, details) => {
  records.push(record({
    id: 'verify-batch-merge-' + name,
    name,
    type: 'merge-branches',
    state,
    minutes,
    batchId: 'verify-batch-merge',
    message,
    details,
  }));
};

function record(input) {
  const at = new Date(now - input.minutes * 60_000).toISOString();
  return {
    id: input.id,
    batchId: input.batchId,
    repositoryId: id(input.name),
    repositoryName: input.name,
    type: input.type,
    state: input.state,
    startedAt: at,
    finishedAt: at,
    durationMs: 1800,
    message: input.message,
    details: input.details ?? null,
    skipReason: null,
    warning: null,
  };
}

push('acme-web', 22, 'success', '已推送 main');
push('northwind-api', 21, 'success', '已推送 dev');
push('analytics-etl', 20, 'success', '已推送 main');
merge('docs-site', 19, 'success', '已合并 feature → main', ['main：快进 2 个提交']);
merge('demo-mobile', 18, 'failed', '合并冲突：app/index.ts', ['main：冲突，未合并']);

const directory = path.join(root, 'fleet', '.data', 'operations');
fs.mkdirSync(directory, { recursive: true });
const date = new Date(now).toISOString().slice(0, 10);
const file = path.join(directory, 'operations-' + date + '.jsonl');
let existing = [];
try {
  existing = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
} catch {
  // 今天还没有任何操作记录：只写这一批。
}
const merged = [...existing, ...records].sort((left, right) =>
  String(left.finishedAt ?? left.startedAt).localeCompare(String(right.finishedAt ?? right.startedAt)));
fs.writeFileSync(file, merged.map((entry) => JSON.stringify(entry)).join('\n') + '\n', { mode: 0o600 });
console.log('    动态批量操作夹具：3 仓推送成功 + 2 仓合并部分失败');
