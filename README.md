# waha-antiban

> Anti-ban **reverse-proxy middleware** for [WAHA](https://github.com/devlikeapro/waha) (WhatsApp HTTP API).

[![Build & publish Docker image](https://github.com/lcava000/waha-antiban/actions/workflows/docker-publish.yml/badge.svg)](https://github.com/lcava000/waha-antiban/actions/workflows/docker-publish.yml)
[![GHCR image](https://img.shields.io/badge/ghcr.io-waha--antiban-2496ED?logo=docker&logoColor=white)](https://github.com/lcava000/waha-antiban/pkgs/container/waha-antiban)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![Status: WIP](https://img.shields.io/badge/status-work%20in%20progress-red.svg)](#-disclaimer--work-in-progress--do-not-use-in-production)

> ## ⚠️ Disclaimer — work in progress · DO NOT use in production
>
> WhatsApp changes its anti-automation and protection systems **almost daily**. That
> makes reverse-engineering a constantly moving target that is genuinely hard to keep
> up with. **There is no guarantee this middleware works — or keeps working tomorrow.**
>
> This project is **actively under development**, experimental, and provided **as-is**
> for research and learning only. It has **not** been validated against WhatsApp's
> current detection and may reduce, do nothing about, or in some cases not prevent bans.
>
> **Do not run it in production** or on numbers/accounts you cannot afford to lose.
> No anti-ban technique is guaranteed; bans are behavioural and Meta actively updates
> detection. Use entirely at your own risk.

Sit it **in front of an existing WAHA instance** and it applies the behavioural
anti-ban controls of [`baileys-antiban`](https://github.com/kobie3717/baileys-antiban)
— rate limiting with Gaussian jitter, 7-day warmup, per-contact risk delays,
delivery-rate monitoring, reply-ratio and health checks, plus background
**human entropy** (typing / read / presence noise) — **without modifying WAHA**.

Because it works at the HTTP layer, it is **engine-agnostic**: it protects
`NOWEB` (Baileys), `GOWS` (whatsmeow) and `WEBJS` sessions alike. Your clients
change one thing only: the base URL.

---

## Why

WhatsApp bans have two layers:

1. **Fingerprint / handshake** — how the connection looks. Largely handled by the
   engines themselves (e.g. whatsmeow's `unified_session` telemetry, inherited by
   WAHA's GOWS engine). Keep WAHA current and this is mostly covered.
2. **Behavioural** — *what the account does*: send volume, jitter, messaging
   non-contacts, duplicate messages, new-number warmup, delivery/read ratios.
   **Neither WAHA nor the engines enforce this** — and it is the dominant ban
   cause today.

`waha-antiban` owns layer 2. There is **no guaranteed anti-ban**; treat it as
risk reduction, not immunity.

## How it works

```
client ──▶  waha-antiban  ──▶  WAHA HTTP API  ──▶  WhatsApp
             │  one AntiBan instance per session
             │  intercepts POST /api/sendText, /sendImage, … :
             │     beforeSend() → allow | delay(jitter/warmup/contact-risk) | block(429)
             │  proxies everything else transparently (REST + WebSocket, API key passed through)
             ◀── WAHA webhook ── message / ack  → onIncomingMessage / onDeliveryReceipt
             │  HumanEntropy → /startTyping, /sendSeen, /{session}/presence on WAHA
             └─ per-session state persisted to STATE_DIR (survives restarts)
```

On a gated send (`POST /api/sendText` and the other `SEND_PATHS`):

- `allowed: false` → **429** `blocked_by_antiban` (+ reason & health).
- `delayMs > ANTIBAN_MAX_DELAY_MS` → **429** `antiban_delay_exceeds_cap`.
- `delayMs > 0` → the request is held, then forwarded (transparent to the client).
- success → records the send; non-2xx → records a failure.

## Demo — what happens to every send

![What waha-antiban does to every send](./assets/burst-demo.svg)

A send is not just delayed by a "semi-human" jitter — it flows through the whole
`beforeSend()` pipeline:

- **warmup cap** — new numbers are limited per day and ramp up over 7 days
- **contact graph** — strangers are penalised harder than known contacts (×)
- **rate limit + Gaussian jitter** — no robotic fixed intervals
- **health / ban-risk** — auto-pause when risk signals spike
- **delivery-adaptive** — throttles when the delivery rate drops (e.g. #4 is *held*)
- over-cap sends are **blocked with 429**, and **reply-ratio** is tracked too

Meanwhile the **webhook feed** teaches the engine (incoming messages → contacts,
acks → delivery), **human entropy** runs in the background on its own timer
(typing / delayed reads / presence), and the proxy stays transparent for REST +
WebSocket with the API key passed through. Reproduce the numbers with
`npx tsx examples/demo.ts`.

## Features

- 🎲 **Rate limiting with Gaussian jitter** — no robotic fixed intervals
- 🌱 **7-day warmup** — new numbers ramp up gradually
- 👥 **Contact-graph risk delays** — strangers throttled harder than known contacts
- 📉 **Delivery & reply-ratio monitoring** — auto-throttle on soft-ban signals
- 🧑 **Human entropy** — background typing / delayed reads / presence cycles
- 🔌 **Engine-agnostic** — NOWEB, GOWS, WEBJS
- 🔁 **Transparent proxy** — REST **and** WebSocket (`/ws`) tunnelled through
- 🔐 **Auth preserved** — the caller's `X-Api-Key` is forwarded to WAHA
- 💾 **Persistent state** — per-session snapshots survive restarts

## Quick start (Docker)

```bash
docker run -d --name waha-antiban \
  -p 127.0.0.1:3100:3100 \
  -e WAHA_BASE_URL=http://host.docker.internal:3000 \
  -e WAHA_API_KEY=your-waha-key \
  -e ANTIBAN_PRESET=moderate \
  -v "$PWD/antiban-state:/app/.state" \
  ghcr.io/lcava000/waha-antiban:latest
```

Then point your clients at `http://localhost:3100` instead of WAHA, and point
WAHA's global webhook at the middleware so it can learn delivery/contacts:

```dotenv
# in WAHA's env
WHATSAPP_HOOK_URL=http://waha-antiban:3100/webhook
WHATSAPP_HOOK_EVENTS=message,message.any,message.ack,session.status
```

> WAHA **adds** the global webhook to any per-session webhooks, so existing
> integrations keep working — the middleware just receives its own copy.

### docker-compose (alongside WAHA)

```yaml
services:
  waha:
    image: devlikeapro/waha:noweb
    # ...your existing WAHA config, plus:
    environment:
      WHATSAPP_HOOK_URL: http://antiban:3100/webhook
      WHATSAPP_HOOK_EVENTS: message,message.any,message.ack,session.status

  antiban:
    image: ghcr.io/lcava000/waha-antiban:latest
    restart: always
    depends_on: [waha]
    environment:
      WAHA_BASE_URL: http://waha:3000
      WAHA_API_KEY: your-waha-key
      ANTIBAN_PRESET: moderate
    volumes:
      - ./antiban-state:/app/.state
    ports:
      - '127.0.0.1:3100:3100'
```

A full production rollout behind nginx (multiple engines) is documented in
[`INTEGRATION.md`](./INTEGRATION.md).

## Configuration

| Var | Default | Purpose |
|-----|---------|---------|
| `WAHA_BASE_URL` | `http://localhost:3000` | Upstream WAHA instance |
| `WAHA_API_KEY` | — | Used for background human-entropy calls |
| `ANTIBAN_ENABLED` | `true` | Master switch for the send gate |
| `ANTIBAN_PRESET` | `moderate` | `conservative` \| `moderate` \| `aggressive` \| `high-volume` |
| `ANTIBAN_MAX_DELAY_MS` | `60000` | Delays above this reject with 429 instead of blocking the request |
| `HUMAN_ENTROPY_ENABLED` | `true` | Background typing/read/presence noise |
| `STATE_DIR` | `./.state` | Per-session antiban snapshots |
| `STATE_SAVE_INTERVAL_MS` | `30000` | How often state is flushed to disk |
| `WEBHOOK_PATH` | `/webhook` | Where WAHA posts events |
| `WEBHOOK_DESTINATION_URL` | — | Optional: forward events downstream after processing |
| `SEND_PATHS` | see `.env.example` | WAHA endpoints gated by the engine |
| `PORT` / `HOST` | `3100` / `0.0.0.0` | Listen address |

## Endpoints added by the middleware

- `GET /antiban/health` — status + active sessions
- `GET /antiban/stats/:session` — full engine stats (health, warmup, rate limiter, contact graph, delivery tracker…)

Everything else is proxied to WAHA unchanged.

## Development

```bash
npm install
cp .env.example .env      # set WAHA_BASE_URL + WAHA_API_KEY
npm run dev               # tsx watch
npm run build             # tsc -> dist/
npx tsx examples/demo.ts  # see the engine's real decisions on a sample sequence
```

## Limitations

- Only the **POST** send endpoints are gated. The `GET /api/sendText` convenience
  variant is proxied ungated.
- Media/large responses are buffered in memory by the proxy.
- Recipient is taken from `chatId`.

## Credits & disclaimer

- Anti-ban engine: [`baileys-antiban`](https://github.com/kobie3717/baileys-antiban) (MIT).
- Built for [WAHA](https://github.com/devlikeapro/waha) — WhatsApp HTTP API.

This project is **not affiliated with WhatsApp/Meta, WAHA, or Baileys**. Automating
WhatsApp may violate its Terms of Service; use at your own risk. No anti-ban
technique is guaranteed — bans are behavioural and Meta actively updates detection.

**It is experimental and under active development — see the [disclaimer at the top](#-disclaimer--work-in-progress--do-not-use-in-production). Do not use it in production.**

## License

[MIT](./LICENSE)
