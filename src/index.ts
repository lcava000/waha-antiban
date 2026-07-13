import { antibanManager } from './antibanManager.js';
import { config } from './config.js';
import { logger } from './logger.js';
import { buildServer } from './server.js';
import { attachWsProxy } from './wsProxy.js';

async function main(): Promise<void> {
  await antibanManager.init();
  const app = await buildServer();
  attachWsProxy(app.server);
  await app.listen({ port: config.port, host: config.host });

  logger.info(
    {
      port: config.port,
      upstream: config.waha.baseUrl,
      preset: config.antiban.preset,
      antibanEnabled: config.antiban.enabled,
      humanEntropyEnabled: config.humanEntropy.enabled,
      webhookPath: config.webhook.path,
    },
    'waha-antiban middleware listening',
  );

  let closing = false;
  async function shutdown(signal: string): Promise<void> {
    if (closing) return;
    closing = true;
    logger.info({ signal }, 'shutting down');
    try {
      await app.close();
    } catch (error) {
      logger.warn({ err: (error as Error).message }, 'error closing server');
    }
    await antibanManager.shutdown();
    process.exit(0);
  }

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((error) => {
  logger.error({ err: (error as Error).message }, 'fatal startup error');
  process.exit(1);
});
