/**
 * Concrete end-to-end demo of what the middleware's send-gate does.
 * Runs the REAL baileys-antiban engine (preset "moderate") — same code path
 * as antibanManager.beforeSend() in the middleware. Numbers below are real.
 *
 * Run:  npx tsx examples/demo.ts
 */
import { AntiBan } from 'baileys-antiban';

const STRANGER = '39331000001@c.us';
const KNOWN = '39331000002@c.us';

const antiban = new AntiBan('moderate');

function fmt(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}

let step = 0;
async function trySend(to: string, text: string, label: string): Promise<void> {
  step += 1;
  const d = await antiban.beforeSend(to, text);
  const verdict = d.allowed ? `ALLOW  wait ${fmt(d.delayMs).padStart(6)}` : 'BLOCK ⛔';
  const reason = d.reason ? `  (${d.reason})` : '';
  console.log(
    `#${String(step).padStart(2)} ${label.padEnd(26)} -> ${verdict}` +
      `  [warmup day ${d.warmUpDay}, health ${d.health.risk}]${reason}`,
  );
  if (d.allowed) antiban.afterSend(to, text, `msg-${step}`);
}

async function main(): Promise<void> {
  console.log('=== Preset "moderate", numero NUOVO (giorno 1 di warmup) ===\n');

  console.log('-- Scenario A: primo messaggio a uno SCONOSCIUTO --');
  await trySend(STRANGER, 'Ciao!', 'a sconosciuto');

  console.log('\n-- Scenario B: lo sconosciuto ci risponde (diventa "noto") --');
  antiban.onIncomingMessage(STRANGER, 'Chi sei?');
  await trySend(STRANGER, 'Sono Marco', 'a contatto che ha risposto');

  console.log('\n-- Scenario C: raffica di 12 invii a un contatto noto --');
  antiban.onIncomingMessage(KNOWN, 'hey');
  for (let i = 1; i <= 12; i += 1) {
    await trySend(KNOWN, `msg raffica ${i}`, `raffica ${i}/12`);
  }

  console.log('\n=== Stats finali della sessione ===');
  const s = antiban.getStats();
  console.log({
    inviatiPermessi: s.messagesAllowed,
    bloccati: s.messagesBlocked,
    ritardoTotale: fmt(s.totalDelayMs),
    warmup: s.warmUp,
    healthRisk: s.health.risk,
  });

  antiban.destroy();
}

void main();
