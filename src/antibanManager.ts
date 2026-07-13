import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  AntiBan,
  createHumanEntropyService,
  type AntibanSnapshot,
  type SendDecision,
} from 'baileys-antiban';
import { config } from './config.js';
import { logger } from './logger.js';
import { wasp } from './waspShim.js';

type EntropyService = ReturnType<typeof createHumanEntropyService>;

interface SessionState {
  antiban: AntiBan;
  entropy: EntropyService | null;
}

function stateFile(session: string): string {
  const safe = session.replace(/[^a-zA-Z0-9_.-]/g, '_');
  return join(config.state.dir, `${safe}.json`);
}

export class AntibanManager {
  private readonly sessions = new Map<string, SessionState>();
  private saveTimer: NodeJS.Timeout | null = null;

  async init(): Promise<void> {
    await mkdir(config.state.dir, { recursive: true });
    await this.restoreAll();
    this.saveTimer = setInterval(() => {
      void this.persistAll();
    }, config.state.saveIntervalMs);
    this.saveTimer.unref?.();
  }

  private async restoreAll(): Promise<void> {
    let files: string[] = [];
    try {
      files = await readdir(config.state.dir);
    } catch {
      return;
    }
    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      const session = file.slice(0, -'.json'.length);
      try {
        const raw = await readFile(join(config.state.dir, file), 'utf8');
        const snapshot = JSON.parse(raw) as AntibanSnapshot;
        const state = this.create(session);
        state.antiban.importState(snapshot);
        logger.info({ session }, 'restored antiban state');
      } catch (error) {
        logger.warn({ session, err: (error as Error).message }, 'failed to restore antiban state');
      }
    }
  }

  private create(session: string): SessionState {
    const antiban = new AntiBan(config.antiban.preset);
    let entropy: EntropyService | null = null;
    if (config.humanEntropy.enabled) {
      entropy = createHumanEntropyService(wasp, session, { enabled: true });
      entropy.start();
    }
    const state: SessionState = { antiban: antiban, entropy: entropy };
    this.sessions.set(session, state);
    return state;
  }

  private get(session: string): SessionState {
    return this.sessions.get(session) ?? this.create(session);
  }

  async beforeSend(session: string, recipient: string, content: string): Promise<SendDecision> {
    return this.get(session).antiban.beforeSend(recipient, content);
  }

  afterSend(session: string, recipient: string, content: string, msgId?: string): void {
    this.get(session).antiban.afterSend(recipient, content, msgId);
  }

  afterSendFailed(session: string, error?: string): void {
    this.get(session).antiban.afterSendFailed(error);
  }

  onIncoming(session: string, jid: string, text?: string): void {
    this.get(session).antiban.onIncomingMessage(jid, text);
  }

  onDeliveryReceipt(session: string, msgId: string): void {
    this.get(session).antiban.onDeliveryReceipt(msgId);
  }

  getStats(session: string): unknown {
    return this.get(session).antiban.getStats();
  }

  listSessions(): string[] {
    return [...this.sessions.keys()];
  }

  private async persistAll(): Promise<void> {
    for (const [session, state] of this.sessions) {
      try {
        const snapshot = state.antiban.exportState();
        await writeFile(stateFile(session), JSON.stringify(snapshot), 'utf8');
      } catch (error) {
        logger.warn({ session, err: (error as Error).message }, 'failed to persist antiban state');
      }
    }
  }

  async shutdown(): Promise<void> {
    if (this.saveTimer) clearInterval(this.saveTimer);
    await this.persistAll();
    for (const state of this.sessions.values()) {
      state.entropy?.stop();
      state.antiban.destroy();
    }
    this.sessions.clear();
  }
}

export const antibanManager = new AntibanManager();
