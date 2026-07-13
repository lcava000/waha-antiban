import type { FastifyReply, FastifyRequest } from 'fastify';
import { antibanManager } from './antibanManager.js';
import { config } from './config.js';
import { parseJsonBody } from './http.js';
import { logger } from './logger.js';
import { wasp } from './waspShim.js';

interface WahaWebhookEvent {
  event?: string;
  session?: string;
  payload?: Record<string, unknown> & {
    from?: string;
    fromMe?: boolean;
    body?: string;
    id?: string;
    ack?: number;
  };
}

const DEFAULT_SESSION = 'default';
// WAHA numeric ack: 1=sent, 2=delivered, 3=read. >=2 counts as delivered.
const DELIVERED_ACK = 2;

function processEvent(event: WahaWebhookEvent): void {
  const session = event.session ?? DEFAULT_SESSION;
  const payload = event.payload ?? {};

  switch (event.event) {
    case 'message':
    case 'message.any': {
      if (!payload.fromMe && payload.from) {
        antibanManager.onIncoming(session, payload.from, payload.body);
        wasp.emitIncoming(session, payload);
      }
      break;
    }
    case 'message.ack':
    case 'message.ack.group': {
      if (typeof payload.ack === 'number' && payload.ack >= DELIVERED_ACK && payload.id) {
        antibanManager.onDeliveryReceipt(session, payload.id);
      }
      break;
    }
    default:
      break;
  }
}

async function forwardWebhook(rawBody: Buffer | string, contentType: string): Promise<void> {
  if (!config.webhook.destinationUrl) return;
  try {
    await fetch(config.webhook.destinationUrl, {
      method: 'POST',
      headers: { 'content-type': contentType || 'application/json' },
      body: rawBody,
    });
  } catch (error) {
    logger.warn({ err: (error as Error).message }, 'failed to forward webhook downstream');
  }
}

export async function handleWebhook(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const raw = request.body as Buffer | string;
  try {
    const event = parseJsonBody(raw) as WahaWebhookEvent;
    processEvent(event);
  } catch (error) {
    logger.warn({ err: (error as Error).message }, 'failed to process webhook');
  }

  const contentType = (request.headers['content-type'] as string) ?? 'application/json';
  void forwardWebhook(raw, contentType);

  await reply.code(200).send({ ok: true });
}
