import type { FastifyReply, FastifyRequest } from 'fastify';
import { config } from './config.js';
import { logger } from './logger.js';

const HOP_BY_HOP = new Set([
  'host',
  'connection',
  'content-length',
  'transfer-encoding',
  'content-encoding',
  'keep-alive',
]);

/**
 * Transparent reverse proxy: forwards any request the middleware doesn't
 * explicitly handle straight to the upstream WAHA instance, preserving method,
 * path, query, headers (incl. the API key) and body.
 */
export async function proxyToWaha(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const url = `${config.waha.baseUrl}${request.url}`;

  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(request.headers)) {
    if (value == null || HOP_BY_HOP.has(key.toLowerCase())) continue;
    headers[key] = Array.isArray(value) ? value.join(', ') : value;
  }

  const method = request.method.toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';
  const body = hasBody ? (request.body as Buffer | undefined) : undefined;

  let upstream: Response;
  try {
    upstream = await fetch(url, {
      method: method,
      headers: headers,
      body: body && body.length > 0 ? body : undefined,
    });
  } catch (error) {
    logger.error({ url, err: (error as Error).message }, 'upstream WAHA proxy failed');
    await reply.code(502).send({ error: 'bad_gateway', message: 'WAHA upstream unreachable' });
    return;
  }

  reply.code(upstream.status);
  upstream.headers.forEach((value, key) => {
    if (!HOP_BY_HOP.has(key.toLowerCase())) reply.header(key, value);
  });

  const buffer = Buffer.from(await upstream.arrayBuffer());
  await reply.send(buffer);
}
