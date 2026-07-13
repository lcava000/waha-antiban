import 'dotenv/config';
import type { PresetName } from 'baileys-antiban';

function bool(value: string | undefined, fallback: boolean): boolean {
  if (value == null || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
}

function num(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function list(value: string | undefined, fallback: string[]): string[] {
  if (!value) return fallback;
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

const DEFAULT_SEND_PATHS = [
  '/api/sendText',
  '/api/sendImage',
  '/api/sendFile',
  '/api/sendVoice',
  '/api/sendVideo',
  '/api/sendButtons',
  '/api/sendList',
  '/api/sendPoll',
  '/api/sendLocation',
  '/api/sendContactVcard',
  '/api/forwardMessage',
];

export const config = {
  port: num(process.env.PORT, 3100),
  host: process.env.HOST ?? '0.0.0.0',
  waha: {
    baseUrl: (process.env.WAHA_BASE_URL ?? 'http://localhost:3000').replace(/\/+$/, ''),
    apiKey: process.env.WAHA_API_KEY ?? '',
  },
  antiban: {
    enabled: bool(process.env.ANTIBAN_ENABLED, true),
    preset: (process.env.ANTIBAN_PRESET ?? 'moderate') as PresetName,
    maxDelayMs: num(process.env.ANTIBAN_MAX_DELAY_MS, 60_000),
  },
  humanEntropy: {
    enabled: bool(process.env.HUMAN_ENTROPY_ENABLED, true),
  },
  state: {
    dir: process.env.STATE_DIR ?? './.state',
    saveIntervalMs: num(process.env.STATE_SAVE_INTERVAL_MS, 30_000),
  },
  webhook: {
    path: process.env.WEBHOOK_PATH ?? '/webhook',
    destinationUrl: process.env.WEBHOOK_DESTINATION_URL ?? '',
  },
  sendPaths: list(process.env.SEND_PATHS, DEFAULT_SEND_PATHS),
};

export type AppConfig = typeof config;
