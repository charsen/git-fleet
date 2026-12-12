/**
 * 有上限地读取 HTTP 响应体。
 *
 * 服务端解析外部响应时不能直接 `response.json()`：对方异常或恶意时可以把
 * 整段流读进内存。这里按块累计，超过上限立即取消并抛专用错误，调用方再决定
 * 是回退到本地规则还是给出业务错误。
 */
export class ResponseBodyTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(`响应内容超过 ${maxBytes} 字节上限`);
    this.name = 'ResponseBodyTooLargeError';
  }
}

export async function readBodyCapped(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new ResponseBodyTooLargeError(maxBytes);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}
