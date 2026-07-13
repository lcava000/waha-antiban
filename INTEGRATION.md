# Production rollout behind nginx (multiple WAHA instances)

This guide shows how to put `waha-antiban` in front of one or more existing WAHA
instances that run behind an nginx reverse proxy. It is engine-agnostic — the
same steps apply to NOWEB, GOWS and WEBJS instances.

Example assumptions (adapt to your setup):

| Instance | Public domain      | Engine | WAHA host port    | Middleware host port |
|----------|--------------------|--------|-------------------|----------------------|
| A        | `waha-a.example`   | GOWS   | `127.0.0.1:4001`  | `127.0.0.1:4101`     |
| B        | `waha-b.example`   | NOWEB  | `127.0.0.1:4002`  | `127.0.0.1:4102`     |

## Target flow

```
Internet → nginx (waha-a.example) → 127.0.0.1:4101  (middleware)
                                        │  REST: gate on sends, proxy the rest
                                        │  WebSocket /ws: transparent tunnel
                                        └─→ waha:3000 (compose-internal network)
WAHA ── global webhook ──→ antiban:3100/webhook   (anti-ban feed only)
     ── per-session webhook ──→ your backend       (unchanged, keeps working)
```

Design: **one middleware container per WAHA** (isolated per-instance state), added
to the same `docker-compose.yml`, sharing the `waha` service network. The
middleware also tunnels WebSockets, so nginx only needs a `proxy_pass` port change.

## Step 0 — get the image

```bash
docker pull ghcr.io/lcava000/waha-antiban:latest
# or build locally: docker build -t waha-antiban:latest .
```

## Step 1 — add the `antiban` service to each compose

In the instance's `docker-compose.yml`, under `services:` (use a distinct host
port per instance, e.g. `4101`):

```yaml
  antiban:
    image: ghcr.io/lcava000/waha-antiban:latest
    restart: always
    depends_on:
      - waha
    env_file:
      - .env                         # inherits WAHA_API_KEY
    environment:
      WAHA_BASE_URL: http://waha:3000 # override the public URL for internal calls
      ANTIBAN_PRESET: moderate
      ANTIBAN_MAX_DELAY_MS: '60000'
      HUMAN_ENTROPY_ENABLED: 'true'
      STATE_DIR: /app/.state
      WEBHOOK_PATH: /webhook
    volumes:
      - './antiban-state:/app/.state'
    ports:
      - '127.0.0.1:4101:3100/tcp'
```

The caller's `X-Api-Key` is forwarded to WAHA, so authentication stays enforced by
WAHA. `WAHA_API_KEY` (from `.env`) is used only for background human-entropy calls.

## Step 2 — enable the webhook feed

Add to each WAHA instance's env:

```dotenv
WHATSAPP_HOOK_URL=http://antiban:3100/webhook
WHATSAPP_HOOK_EVENTS=message,message.any,message.ack,session.status
```

WAHA **adds** this global webhook to any per-session webhooks (they are combined,
not replaced), so your existing backend integrations keep receiving everything.
The feed powers contact-graph, delivery-rate and reply-ratio. **Without it** the
engine, seeing no deliveries, throttles conservatively.

## Step 3 — repoint nginx to the middleware (port change only)

In the site's nginx config, change the `proxy_pass` of the main `location` block
from the WAHA port to the middleware port. The existing `Upgrade`/`Connection`
headers make WebSockets pass through the middleware, which tunnels them to WAHA.

```nginx
    location ^~ / {
        proxy_pass http://127.0.0.1:4101;       # was the WAHA port
        proxy_set_header Host $http_host;
        proxy_set_header Upgrade $http_upgrade;   # keep — WebSocket support
        proxy_set_header Connection "upgrade";
        # ...keep the rest of your existing proxy_set_header directives...
    }
```

```bash
nginx -t && nginx -s reload
```

## Step 4 — bring it up (per instance)

To avoid any window where nginx points to a port that isn't listening yet, start
the middleware **before** reloading nginx:

```bash
# 1) start only the middleware (does NOT touch the running WAHA)
docker compose up -d --no-deps antiban
curl -s http://127.0.0.1:4101/antiban/health        # expect status: ok

# 2) switch public traffic to the middleware (zero-downtime; WAHA still up)
nginx -t && nginx -s reload

# 3) recreate WAHA to activate the webhook feed (brief reconnect)
docker compose up -d
```

> Do steps 2 and 3 in the same maintenance window: the feed (step 3) is what keeps
> the adaptive limiter from over-throttling on an apparent 0% delivery rate.

## Verify

```bash
# sessions appear on first traffic (state is created lazily per session):
curl -s http://127.0.0.1:4101/antiban/health | jq '.sessions'
curl -s http://127.0.0.1:4101/antiban/stats/<SESSION> | jq '{health,warmUp,deliveryTracker,rateLimiter}'
```

In WAHA's logs you should see each event delivered to **both** your backend URL
**and** `http://antiban:3100/webhook` (status 200) — proof the additive feed works.

## Rollback (immediate)

Revert the `proxy_pass` back to the WAHA port and `nginx -s reload`. Traffic goes
straight to WAHA again. You can leave the `antiban` container running (inert) or
`docker compose stop antiban`. Remove `WHATSAPP_HOOK_URL` if you no longer want the
feed.

## Notes

- The engine is behavioural and **engine-agnostic** — same preset for GOWS/NOWEB/WEBJS.
- The *fingerprint* layer stays with WAHA/the engine: keep WAHA current (GOWS
  inherits whatsmeow's `unified_session`). Not the middleware's job.
- **Warmup applies to existing sessions too**: they start at "day 1" of the
  middleware's warmup. For mature, high-volume numbers, raise `ANTIBAN_PRESET`
  (e.g. `high-volume`) or tune the warmup accordingly.
