import type { FastifyReply, FastifyRequest } from 'fastify';
import { antibanManager } from './antibanManager.js';
import { config } from './config.js';
import { parseJsonBody, sleep } from './http.js';
import { logger } from './logger.js';
import { forwardSend } from './wahaClient.js';

const DEFAULT_SESSION = 'default';

function extractContent(body: Record<string, unknown>): string {
  const value = body.text ?? body.caption ?? body.message ?? '';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function extractMsgId(data: unknown): string | undefined {
  if (data && typeof data === 'object' && 'id' in data) {
    const id = (data as { id: unknown }).id;
    if (typeof id === 'string') return id;
  }
  return undefined;
}

/** Handler for every gated WAHA send endpoint. */
export async function handleGatedSend(
  path: string,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const body = parseJsonBody(request.body);
  const session = typeof body.session === 'string' ? body.session : DEFAULT_SESSION;
  const recipient = typeof body.chatId === 'string' ? body.chatId : '';
  const apiKeyHeader = request.headers['x-api-key'];
  const apiKey = Array.isArray(apiKeyHeader) ? apiKeyHeader[0] : apiKeyHeader;

  // Nothing to gate on (or disabled) — straight passthrough.
  if (!config.antiban.enabled || !recipient) {
    const passthrough = await forwardSend(path, body, apiKey);
    await reply.code(passthrough.status).send(passthrough.data);
    return;
  }

  const content = extractContent(body);
  const decision = await antibanManager.beforeSend(session, recipient, content);

  if (!decision.allowed) {
    logger.warn({ session, recipient, reason: decision.reason }, 'send blocked by antiban');
    await reply.code(429).send({
      error: 'blocked_by_antiban',
      reason: decision.reason,
      health: decision.health,
      warmUpDay: decision.warmUpDay,
    });
    return;
  }

  if (decision.delayMs > config.antiban.maxDelayMs) {
    logger.warn(
      { session, recipient, delayMs: decision.delayMs, cap: config.antiban.maxDelayMs },
      'antiban delay exceeds cap, rejecting',
    );
    await reply.code(429).send({
      error: 'antiban_delay_exceeds_cap',
      reason: decision.reason,
      delayMs: decision.delayMs,
      maxDelayMs: config.antiban.maxDelayMs,
    });
    return;
  }

  if (decision.delayMs > 0) {
    logger.debug({ session, recipient, delayMs: decision.delayMs }, 'antiban delaying send');
    await sleep(decision.delayMs);
  }

  const result = await forwardSend(path, body, apiKey);
  if (result.status >= 200 && result.status < 300) {
    antibanManager.afterSend(session, recipient, content, extractMsgId(result.data));
  } else {
    antibanManager.afterSendFailed(session, `HTTP ${result.status}`);
  }
  await reply.code(result.status).send(result.data);
}
