/** Shared helpers for working with raw request bodies. */

export function parseJsonBody(body: unknown): Record<string, unknown> {
  if (Buffer.isBuffer(body)) {
    if (body.length === 0) return {};
    return JSON.parse(body.toString('utf8')) as Record<string, unknown>;
  }
  if (typeof body === 'string' && body.length > 0) {
    return JSON.parse(body) as Record<string, unknown>;
  }
  if (body && typeof body === 'object') {
    return body as Record<string, unknown>;
  }
  return {};
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
