import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CommitPreview, RepositoryConfig } from '../../shared/contracts.js';
import { aiCommitPolicy, aiProviderStatus, readDeepSeekApiKey, saveDeepSeekApiKey, suggestCommit } from './provider.js';

const repository: RepositoryConfig = {
  id: 'provider-test',
  name: 'provider-test',
  root: 'test',
  path: '.',
  group: 'tests',
  enabled: true,
  pinned: false,
  order: 10,
  tags: [],
  aiCommitPolicy: 'redacted-patch',
  capabilities: { fetch: true, pull: true, stage: true, commit: true, stash: true, push: true },
};

const preview: CommitPreview = {
  fingerprint: 'a'.repeat(64),
  files: ['README.md'],
  stat: ' README.md | 1 +',
  patch: 'diff --git a/README.md b/README.md\n+updated',
  truncated: false,
  sensitive: false,
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('AI commit provider', () => {
  it('reports provider readiness without exposing the API key', async () => {
    vi.stubEnv('GIT_FLEET_AI_ENABLED', 'true');
    vi.stubEnv('GIT_FLEET_AI_API_KEY', 'test-key');
    vi.stubEnv('GIT_FLEET_AI_MODEL', 'deepseek-test');

    await expect(aiProviderStatus()).resolves.toEqual({
      configured: true,
      provider: 'deepseek',
      model: 'deepseek-test',
      keyError: null,
    });
  });

  it('拒绝含空白字符的 API Key，并把它当作不可用而不是发出去', async () => {
    await expect(saveDeepSeekApiKey('sk-secret-AAAA\nBBBB')).rejects.toThrow('空白');
    vi.stubEnv('GIT_FLEET_AI_API_KEY', 'sk-secret-AAAA\nBBBB');
    const state = await readDeepSeekApiKey();
    expect(state.apiKey).toBeNull();
    expect(state.error).toContain('空白');
  });

  it('地址里带凭据时回退本地，响应里不回显凭据', async () => {
    vi.stubEnv('GIT_FLEET_AI_ENABLED', 'true');
    vi.stubEnv('GIT_FLEET_AI_API_KEY', 'test-key');
    vi.stubEnv('GIT_FLEET_AI_BASE_URL', 'https://user:pass@example.test');
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const suggestion = await suggestCommit(process.cwd(), repository, preview, 'zh-CN');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(suggestion.summary).toContain('凭据');
    expect(suggestion.summary).not.toContain('pass');
  });

  it('accepts a null optional scope from OpenAI-compatible responses', async () => {
    vi.stubEnv('GIT_FLEET_AI_ENABLED', 'true');
    vi.stubEnv('GIT_FLEET_AI_API_KEY', 'test-key');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    type: 'docs',
                    scope: null,
                    subject: 'docs: 更新项目说明',
                    body: ['补充本地工具说明'],
                    summary: '更新 README 文档',
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      ),
    );

    const suggestion = await suggestCommit(process.cwd(), repository, preview, 'zh-CN');

    expect(suggestion.source).toBe('deepseek');
    expect(suggestion.message).toBe('docs: 更新项目说明\n\n补充本地工具说明');
  });

  it('diff 被截断时在 prompt 里明确告诉模型不要描述未展示的内容', async () => {
    vi.stubEnv('GIT_FLEET_AI_ENABLED', 'true');
    vi.stubEnv('GIT_FLEET_AI_API_KEY', 'test-key');
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ type: 'docs', scope: null, subject: 'docs: 说明', body: [], summary: '说明' }) } }],
    }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    await suggestCommit(process.cwd(), repository, { ...preview, truncated: true }, 'zh-CN');

    const request = JSON.parse(fetchMock.mock.calls[0]![1].body as string) as { messages: Array<{ role: string; content: string }> };
    const user = request.messages.find((message) => message.role === 'user')?.content ?? '';
    expect(user).toContain('diff truncated by Moo Fleet');
  });

  it('AI 返回体超过上限时回退本地，不把整段读进内存', async () => {
    vi.stubEnv('GIT_FLEET_AI_ENABLED', 'true');
    vi.stubEnv('GIT_FLEET_AI_API_KEY', 'test-key');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('x'.repeat(2 * 1024 * 1024 + 32), { status: 200 })));

    const suggestion = await suggestCommit(process.cwd(), repository, preview, 'zh-CN');
    expect(suggestion.source).toBe('local');
    expect(suggestion.summary).toContain('过大');
  });

  it('never calls AI when a staged path looks sensitive', async () => {
    vi.stubEnv('GIT_FLEET_AI_ENABLED', 'true');
    vi.stubEnv('GIT_FLEET_AI_API_KEY', 'test-key');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const suggestion = await suggestCommit(
      process.cwd(),
      repository,
      { ...preview, files: ['deepseek_token'], patch: '+super-secret-token' },
      'zh-CN',
    );

    expect(suggestion.source).toBe('local');
    expect(suggestion.aiPolicy.mode).toBe('local-sensitive');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('describes the data boundary before an AI request is made', async () => {
    vi.stubEnv('GIT_FLEET_AI_ENABLED', 'true');
    vi.stubEnv('GIT_FLEET_AI_API_KEY', 'test-key');

    await expect(aiCommitPolicy(repository, preview)).resolves.toMatchObject({
      mode: 'redacted-patch',
      label: 'DeepSeek · 脱敏后发送',
    });
  });

  it('uses local rules without reading remote AI when the repository disables AI', async () => {
    vi.stubEnv('GIT_FLEET_AI_ENABLED', 'true');
    vi.stubEnv('GIT_FLEET_AI_API_KEY', 'test-key');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const suggestion = await suggestCommit(
      process.cwd(),
      { ...repository, aiCommitPolicy: 'disabled' },
      preview,
      'zh-CN',
    );

    expect(suggestion.source).toBe('local');
    expect(suggestion.aiPolicy.mode).toBe('local-policy-disabled');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('omits staged patch content when the repository allows stat only', async () => {
    vi.stubEnv('GIT_FLEET_AI_ENABLED', 'true');
    vi.stubEnv('GIT_FLEET_AI_API_KEY', 'test-key');
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  type: 'docs',
                  scope: '',
                  subject: 'docs: 更新项目说明',
                  body: [],
                  summary: '更新 README 文档',
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const suggestion = await suggestCommit(
      process.cwd(),
      { ...repository, aiCommitPolicy: 'stat-only' },
      preview,
      'zh-CN',
    );
    const request = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined;
    const payload = JSON.parse(String(request?.body)) as { messages: Array<{ content: string }> };
    const prompt = payload.messages[1]?.content ?? '';

    expect(suggestion.source).toBe('deepseek');
    expect(suggestion.aiPolicy.mode).toBe('stat-only');
    expect(prompt).toContain('README.md | 1 +');
    expect(prompt).toContain('[omitted by stat-only policy]');
    expect(prompt).not.toContain('+updated');
  });

  it('falls back to local rules when the provider is unavailable', async () => {
    vi.stubEnv('GIT_FLEET_AI_ENABLED', 'true');
    vi.stubEnv('GIT_FLEET_AI_API_KEY', 'test-key');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 429 })));

    const suggestion = await suggestCommit(process.cwd(), repository, preview, 'zh-CN');

    expect(suggestion.source).toBe('local');
    expect(suggestion.aiPolicy.mode).toBe('local-fallback');
    expect(suggestion.summary).toContain('AI 请求失败（HTTP 429）');
    expect(suggestion.summary).toContain('回退到本地规则');
  });
});
