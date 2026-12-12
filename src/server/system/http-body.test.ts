import { describe, expect, it } from 'vitest';
import { readBodyCapped, ResponseBodyTooLargeError } from './http-body.js';

describe('readBodyCapped', () => {
  it('在上限内完整读取', async () => {
    await expect(readBodyCapped(new Response('hello'), 1024)).resolves.toBe('hello');
  });

  it('超过上限立即中止并抛专用错误', async () => {
    const response = new Response('x'.repeat(2048));
    await expect(readBodyCapped(response, 1024)).rejects.toBeInstanceOf(ResponseBodyTooLargeError);
  });

  it('没有响应体时返回空串', async () => {
    await expect(readBodyCapped(new Response(null, { status: 204 }), 1024)).resolves.toBe('');
  });
});
