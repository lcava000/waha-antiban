import { EventEmitter } from 'node:events';
import * as waha from './wahaClient.js';

/**
 * baileys-antiban's HumanEntropyService was written for WaSP (a Baileys session
 * manager). It only touches two surfaces:
 *   - wasp.on('MESSAGE_RECEIVED', cb)           -> to learn recent contacts
 *   - wasp.getProvider(session).socket.{sendPresenceUpdate, readMessages}
 *
 * We don't have a Baileys socket here — we have WAHA's HTTP API. This shim
 * satisfies that exact contract by translating the socket calls into WAHA
 * HTTP requests, so HumanEntropyService runs unmodified on top of WAHA.
 */

interface PresenceSocket {
  sendPresenceUpdate(state: 'composing' | 'paused' | 'available' | 'unavailable', jid?: string): Promise<void>;
  readMessages(keys: Array<{ remoteJid: string; id: string }>): Promise<void>;
}

class WaspShim extends EventEmitter {
  getProvider(session: string): { socket: PresenceSocket } {
    return {
      socket: {
        async sendPresenceUpdate(state, jid) {
          switch (state) {
            case 'composing':
              if (jid) await waha.startTyping(session, jid);
              return;
            case 'paused':
              if (jid) await waha.stopTyping(session, jid);
              return;
            case 'available':
              await waha.setPresence(session, 'online');
              return;
            case 'unavailable':
              await waha.setPresence(session, 'offline');
              return;
          }
        },
        async readMessages(keys) {
          for (const key of keys) {
            await waha.sendSeen(session, key.remoteJid, key.id);
          }
        },
      },
    };
  }

  /** Feed a WAHA incoming-message webhook payload into the entropy tracker. */
  emitIncoming(session: string, payload: { from?: string; fromMe?: boolean; id?: string }): void {
    const from = payload.from;
    if (!from) return;
    this.emit('MESSAGE_RECEIVED', {
      sessionId: session,
      data: {
        fromMe: Boolean(payload.fromMe),
        from,
        chatId: from,
        id: payload.id,
        key: { remoteJid: from, id: payload.id, fromMe: Boolean(payload.fromMe) },
        isGroup: from.endsWith('@g.us'),
      },
    });
  }
}

export const wasp = new WaspShim();
