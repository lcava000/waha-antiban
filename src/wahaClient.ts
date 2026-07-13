import { config } from './config.js';
import { logger } from './logger.js';

export interface WahaResponse {
  status: number;
  data: unknown;
}

async function wahaFetch(path: string, init: RequestInit): Promise<Response> {
  return fetch(`${config.waha.baseUrl}${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      'x-api-key': config.waha.apiKey,
      ...(init.headers ?? {}),
    },
  });
}

/**
 * Forward an intercepted send request to the real WAHA instance.
 * The caller's API key is passed through so WAHA still enforces auth — the
 * middleware never authenticates on the client's behalf.
 */
export async function forwardSend(
  path: string,
  body: unknown,
  apiKey?: string,
): Promise<WahaResponse> {
  const headers = apiKey ? { 'x-api-key': apiKey } : undefined;
  let res: Response;
  try {
    res = await wahaFetch(path, { method: 'POST', body: JSON.stringify(body), headers });
  } catch (error) {
    logger.error({ path, err: (error as Error).message }, 'forward send to WAHA failed');
    return { status: 502, data: { error: 'bad_gateway', message: 'WAHA upstream unreachable' } };
  }
  const text = await res.text();
  let data: unknown = text;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // keep raw text
  }
  return { status: res.status, data };
}

/** Fire-and-forget helper — human-entropy actions must never break the flow. */
async function silentPost(path: string, body: unknown): Promise<void> {
  try {
    const res = await wahaFetch(path, { method: 'POST', body: JSON.stringify(body) });
    if (!res.ok) {
      logger.debug({ path, status: res.status }, 'waha silent post non-2xx');
    }
  } catch (error) {
    logger.debug({ path, err: (error as Error).message }, 'waha silent post failed');
  }
}

export function startTyping(session: string, chatId: string): Promise<void> {
  return silentPost('/api/startTyping', { session, chatId });
}

export function stopTyping(session: string, chatId: string): Promise<void> {
  return silentPost('/api/stopTyping', { session, chatId });
}

export function sendSeen(session: string, chatId: string, messageId?: string): Promise<void> {
  return silentPost('/api/sendSeen', { session, chatId, messageId });
}

export function setPresence(session: string, presence: 'online' | 'offline'): Promise<void> {
  return silentPost(`/api/${encodeURIComponent(session)}/presence`, { presence });
}
