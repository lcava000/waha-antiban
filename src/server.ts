import Fastify from 'fastify';
import { antibanManager } from './antibanManager.js';
import { config } from './config.js';
import { logger } from './logger.js';
import { proxyToWaha } from './proxy.js';
import { handleGatedSend } from './sendGate.js';
import { handleWebhook } from './webhook.js';

export async function buildServer() {
  const app = Fastify({
    loggerInstance: logger,
    bodyLimit: 64 * 1024 * 1024,
    disableRequestLogging: true,
  });

  // Every body is kept as a raw Buffer: send routes JSON.parse it themselves,
  // the transparent proxy forwards it byte-for-byte.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));

  // Middleware admin/observability endpoints.
  app.get('/antiban/health', async () => ({
    status: 'ok',
    preset: config.antiban.preset,
    antibanEnabled: config.antiban.enabled,
    humanEntropyEnabled: config.humanEntropy.enabled,
    sessions: antibanManager.listSessions(),
  }));

  app.get('/antiban/stats/:session', async (request) => {
    const { session } = request.params as { session: string };
    return antibanManager.getStats(session);
  });

  // Ingest WAHA webhooks (updates antiban state, then forwards downstream).
  app.post(config.webhook.path, handleWebhook);

  // Gate the outbound send endpoints through the anti-ban engine.
  for (const path of config.sendPaths) {
    app.post(path, (request, reply) => handleGatedSend(path, request, reply));
  }

  // Everything else is proxied transparently to WAHA.
  app.all('/', proxyToWaha);
  app.all('/*', proxyToWaha);

  return app;
}
