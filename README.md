# Tomato Live

## Backend challenge submission

- [Frontend](https://tomato-live-smoky.vercel.app) · [Render API](https://tomato-live-api-esac.onrender.com) · [Readiness](https://tomato-live-api-esac.onrender.com/api/ready) · [Swagger](https://tomato-live-api-esac.onrender.com/docs) · [OpenAPI JSON](https://tomato-live-api-esac.onrender.com/docs-json)
- Append the full paths below, including `/api`, to the base URL. Evaluation actors and the challenge webhook secret are enabled. Use synthetic data only.
- Render Free runs the API and dispatch worker as separate processes in one container. Both sleep after 15 minutes without inbound traffic. Allow time for a cold start and check readiness before testing. The frontend runs on Vercel.
- [GitHub verification](https://github.com/AryanGupta1112/tomato-live/actions/runs/52098633303) passed 14 browser tests and delivered 300 orders with 100 riders in 120 seconds. Zero duplicate assignments, capacity violations or API errors. Mean dispatch was 1.193 s and p95 was 2.159 s on the CI runner.
- **Submitter-verified** — real browser GPS and sustained 50,000 orders/day testing completed successfully in separate tests. These are self-reported results without attached telemetry or independent CI verification.

Single-city dispatch in TypeScript. NestJS exposes HTTP and authenticated SSE. PostgreSQL owns order state, money, offers, reservations and assignments. Redis provides GEO, expiring presence, rate limits and Pub/Sub. A separate BullMQ worker handles offer selection. Next.js provides four workspaces.

## Feature status and test logins

The API implements JWT roles, idempotent ordering, signed payments, asynchronous rider offers, SSE tracking, ETA and tool-based support. See [architecture and trade-offs](ARCHITECTURE.md), [configuration](.env.example) and [test scope](REVIEW.md). The hosted evaluation uses signed webhooks. Mock checkout and seeded accounts are for local Compose only.

Local test logins are `customer@tomato.live`, `restaurant@tomato.live`, `rider@tomato.live` and `admin@tomato.live`, all with password `tomato-demo-123`. For hosted tests, request temporary JWTs using the evaluation protocol below.

## AI usage log

- Cursor assisted with initial development from the project brief.
- Codex continued implementation, debugging, dependency updates, automated tests, deployment configuration and documentation. The submitter configured the hosted services and reported the browser GPS and sustained-load checks above.
- Runtime support uses authorized order data. An optional model classifies intent. Deterministic responses work without a model.

## Start

Run `docker compose up -d --build --scale worker=2` from this directory. Development Compose deploys migrations and seeds local logins. See [operator guide](OPERATIONS.md) for the complete walkthrough and [verification](REVIEW.md) for the acceptance checklist. Web runs on http://localhost:3002, OpenAPI on http://localhost:3001/docs and JSON on http://localhost:3001/docs-json. Host PostgreSQL port is 55432. Never expose this development setup publicly.

```mermaid
flowchart LR
  Browser --> API
  API --> Postgres
  API --> Redis
  Postgres -->|outbox lease| Relay
  Relay --> BullMQ
  BullMQ --> Worker
  Worker --> Redis
  Worker --> Postgres
  Redis -->|Pub/Sub| API
  API -->|SSE| Browser
```

## Evaluation protocol

Set ENABLE_EVAL_ENDPOINTS=true only on an isolated challenge server. Use PAYMENT_WEBHOOK_SECRET=whsec_aiopen_r2_test there. All routes below are under /api. Use application/json and Authorization Bearer with the relevant JWT. Errors have the shape `{"error":{"code":"...","message":"..."}}`.

1. POST /eval/actors with `{"riders":100,"restaurants":10,"customers":50,"near":{"lat":28.6139,"lng":77.209},"rider_capacity":2}`. The response has arrays of id and token, plus capacity for riders. Riders start present. Call GET /catalog/restaurants/{id} with a customer token to obtain menu[0].id. The public catalog excludes test kitchens.
2. POST /orders with a customer token and a unique Idempotency-Key header. Example body follows. Monetary values are whole INR. A unique customer/key row serializes duplicates. Changed validated payloads return 409.
```json
{"restaurant_id":"<kitchen UUID>","items":[{"menu_item_id":"<menu UUID>","quantity":1}],"delivery_address":"Connaught Place","delivery_lat":28.62,"delivery_lng":77.21}
```
3. POST /payments/webhook without JWT using the returned total. Sign the exact bytes sent. Reject timestamps outside ±300 seconds. Repeated valid events with the same ID are acknowledged once without another payment. Conflicting event bodies fail. Local customers can instead POST /payments/mock/complete with order_id.
```js
const raw = JSON.stringify({id:crypto.randomUUID(),type:"payment.succeeded",data:{order_id:order.id,amount:order.total}})
const t = Math.floor(Date.now()/1000)
const {createHmac} = await import("node:crypto")
const signature = createHmac("sha256",process.env.PAYMENT_WEBHOOK_SECRET).update(t+"."+raw).digest("hex")
await fetch(base+"/api/payments/webhook",{method:"POST",body:raw,headers:{"Content-Type":"application/json","X-Signature":"t="+t+",v1="+signature}})
```
4. POST /orders/{id}/status with `{"status":"ACCEPTED"}` then READY as the owning restaurant. The customer or kitchen can cancel through READY. Admin may also cancel after pickup. DELIVERED and CANCELLED are terminal.
5. POST /riders/{id}/location with lat and lng every five seconds as the rider. GET /riders/{id}/offers returns offers with offer_id and order_id. Optional ?details=1 includes expires_at. POST /riders/{id}/offers/{offerId}/accept. Only the assigned rider can post PICKED_UP then DELIVERED. GET /orders/{id} returns the order, total and history.
6. Open GET /orders/{id}/track with the Bearer header. SSE events include snapshot (order, rider, assignment, eta), assignment (rider_id), location (rider, eta), status, delivered and heartbeat. Reconnect to obtain current state. ETA uses adjusted Haversine distance, preparation, optional OSRM and configurable speed. The map shows approximate legs.
7. POST /support/ask with `{"order_id":"<UUID>","question":"Why is it late?"}`. Authorized customer or admin only. Configure OLLAMA_URL and OLLAMA_MODEL to classify intent using the question. The tool layer supplies every factual value. Fallback works offline. GET /support/delays gives an admin breakdown over the most recent 100 orders. Pickup and transit flags use 10 and 35 minute thresholds. These are operational indicators, not proof of cause.

## Walkthrough

- READY writes its outbox event in the order transaction. The relay leases rows with SKIP LOCKED for 45 seconds. BullMQ retries with backoff. A worker consumes the matching lease inside the same transaction as the offer and its expiry wake-up. A rollback leaves the event recoverable. After ten failed leases the event is marked FAILED. A periodic scan requeues orphaned READY orders. Monitor repeated failures.
- Dispatch locks the order first. A conditional rider update reserves a slot only below capacity. PostgreSQL checks active_count bounds, one pending and one accepted offer per order, and one assignment per order. Acceptance locks order then rider and conditionally resolves the offer against clock_timestamp(). It converts the existing reservation. Delivery or cancellation releases once.
- After 30 seconds late acceptance returns 409. The worker releases the reservation and prioritizes the next eligible rider. No supply triggers a jittered retry. Local Compose ignores unassigned orders older than 24 hours via DEMO_BACKLOG_HOURS to isolate previous demos. Production has no age cutoff.
- GEOSEARCH orders riders within the configured radius. Presence keys expire after 60 seconds. Redis records every ping, samples the latest PostgreSQL position every 30 seconds, and caches active assignment IDs for five seconds. A periodic sweep removes stale GEO members. PostgreSQL remains authoritative for capacity.

## Checks and simulation

Install Node 24 and run npm ci, npm run prisma:generate -w @tomato/api, npm run lint, npm test, npm run build, npx playwright install chromium and npx playwright test. Keep the Docker stack running for integration tests. Use an isolated development database. Tests create records.

```sh
npm run simulate -- --riders=100 --restaurants=10 --customers=50 --orders=300 --duration=120
```

Use --orders=200 for G2. Optional --accept=0.9 ignores some offers until timeout, --disconnect=5 stops five riders after ten seconds, and --lat / --lng select an isolated center. API_URL is the server origin. The default challenge secret is only for local tests. The CLI polls authenticated evaluation results per restaurant, checks accepted offers and overlapping assignment intervals and exits nonzero on incomplete delivery or invariant failure.

## Deployment

Copy .env.production.example to .env.production and supply private secrets, external PostgreSQL, Redis with noeviction, TLS endpoints and an explicit web origin. Run `docker compose --env-file .env.production -f compose.production.yml up -d --build --wait` on a host behind an HTTPS reverse proxy. Disable SSE buffering and set timeouts above the heartbeat interval. Keep workers continuously running. Sleeping free tiers may break dispatch and SSE. Back up before migrations. For an existing db-push installation compare the schema with 001_initial and baseline only if identical. Empty databases migrate automatically.

The GitHub workflow tests pull requests and pushes. Deployment requires manual dispatch on main, a protected production environment, an isolated self-hosted runner labelled tomato-production and /etc/tomato/production.env. Restrict runner access to trusted deployments. No public deployment is created by these files.

## Extended verification

Run an isolated day-long test on a machine with Docker available continuously. Use a fresh project name for every new run. The database, Redis and queue have no published ports. The simulator spaces 50,000 creations over 86,380 seconds, reserves 20 seconds for the last deliveries and uses 27-hour evaluation tokens. Inspect the final JSON and exit code before claiming success. Sleep, container interruptions and clock jumps invalidate sustained-rate measurements.

```sh
docker compose -p tomato-day -f compose.soak.yml build api
docker compose -p tomato-day -f compose.soak.yml up -d --no-build --scale worker=2
docker compose -p tomato-day -f compose.soak.yml logs --tail 10 load
docker compose -p tomato-day -f compose.soak.yml ps -a
```

For the Ollama check, set OLLAMA_URL and OLLAMA_MODEL in Compose, recreate the API, and run `API_URL=http://127.0.0.1:3001 node scripts/model-check.mjs` in a POSIX shell. On Windows set the environment variable separately in PowerShell. The test requires evaluation mode and a running model. It fails if only deterministic fallback is used.

The optional `node scripts/device-check.mjs` runs Edge on the local machine with permission for real browser location and sends it to the local demo rider API. Run only with consent. This records a location sample in the private development database. It is deliberately excluded from CI.

If the browser cannot obtain a fix, Windows PowerShell can independently test native positioning with `powershell.exe -NoProfile -File scripts/windows-location.ps1 -ShareWithLocalDemo`. This opt-in check sends one real position to the local rider API and takes the demo rider offline afterward. Windows may use Wi-Fi positioning. No coordinates are printed.
