import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { config } from './config.js';
import { logger } from './logger.js';

// Headers worth carrying to the upstream WS handshake (auth / session).
const FORWARD_HEADERS = ['x-api-key', 'cookie', 'authorization'];

/**
 * Transparent WebSocket proxy. WAHA exposes its events/dashboard socket on
 * `/ws` (raw ws). Fastify does not handle HTTP upgrades on its own, so we attach
 * a handler to the underlying server and tunnel frames both ways to WAHA. This
 * lets nginx point *everything* (REST + WS) at the middleware — no `/ws`
 * carve-out needed.
 */
export function attachWsProxy(server: Server): void {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const path = req.url ?? '/';
    const target = `${config.waha.baseUrl.replace(/^http/, 'ws')}${path}`;

    wss.handleUpgrade(req, socket, head, (client) => {
      const headers: Record<string, string> = {};
      for (const name of FORWARD_HEADERS) {
        const value = req.headers[name];
        if (typeof value === 'string') headers[name] = value;
      }

      const upstream = new WebSocket(target, { headers: headers });
      const pending: Array<{ data: WebSocket.RawData; binary: boolean }> = [];

      function closeBoth(): void {
        try {
          client.close();
        } catch {
          /* ignore */
        }
        try {
          upstream.close();
        } catch {
          /* ignore */
        }
      }

      client.on('message', (data, isBinary) => {
        if (upstream.readyState === WebSocket.OPEN) {
          upstream.send(data, { binary: isBinary });
        } else {
          pending.push({ data: data, binary: isBinary });
        }
      });

      upstream.on('open', () => {
        for (const frame of pending) upstream.send(frame.data, { binary: frame.binary });
        pending.length = 0;
      });

      upstream.on('message', (data, isBinary) => {
        if (client.readyState === WebSocket.OPEN) client.send(data, { binary: isBinary });
      });

      client.on('close', closeBoth);
      upstream.on('close', closeBoth);
      client.on('error', closeBoth);
      upstream.on('error', (error) => {
        logger.debug({ target, err: error.message }, 'upstream WS error');
        closeBoth();
      });
    });
  });

  logger.info('websocket proxy attached (/ws and any upgrade tunnelled to WAHA)');
}
