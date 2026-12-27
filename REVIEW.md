# Backend acceptance review · 27 December 2026

The implementation covers M1–M7 and G1–G2. The temporary challenge API and CI results are linked in the README. The submitter separately confirmed successful real browser GPS and sustained 50,000 orders/day tests. No raw measurements were supplied for those two checks. The historical runs below describe only the automated baseline. Independent grading and permanent production hosting remain outstanding.

| Criterion | Local evidence |
| --- | --- |
| Contract | Live /docs-json includes every required path. Test actor and offer responses use the requested fields. Fetch menu IDs from GET /api/catalog/restaurants/{id}. |
| M1 | Four JWT roles, bcrypt, Zod input checks, structured errors, Redis rate limits. Playwright exercised all four sign-ins, unauthorized and foreign-order requests. |
| M2 | Paid legal transitions and delivery release tested. Eight simultaneous identical submissions gave one ID. Changed payload returned 409. |
| M3 | GEO and TTL presence, periodic sampling and cleanup. A 61-second silent nearest rider was excluded in favor of a farther live rider. |
| M4 | Two BullMQ workers, SQL row locks, capacity checks, unique assignment, expiry wake-ups. Late acceptance returned 409 after reassignment. Eight simultaneous claims produced one success. |
| M5 | Authenticated SSE, Pub/Sub, heartbeat, snapshots and ETA. Playwright moved browser geolocation and observed the customer's updated ETA, pickup and delivery. |
| M6 | Signed exact-body webhooks, timestamp window, concurrent duplicate acknowledgment, forged and stale event tests. |
| M7 | Authorized data tools, delay classifications, persisted customer conversation, deterministic fallback. Cross-account support rejected. Payment pending classification verified. Tested both location and delay questions through the API with local Ollama qwen2.5-coder:7b. |
| G1 and G2 | Real database and queue integration tests, configurable 200 or 300 order simulator with 100 moving riders. |
| Bonus | Redis rate limiting verified with 20 validation responses followed by two HTTP 429 responses for the same customer. Multiple rider slots work. No route-optimized batching or surge assignment. |

## Load observations

Windows host, Docker Compose, two workers, PostgreSQL and Redis. Each run used 100 riders, capacity two, ten restaurants, fifty customers, signed payments, simulated five-second GPS and accelerated preparation and travel. The baseline acceptance probability was one. Expected duplicate claim conflicts are excluded from API errors. Latency measures READY until assignment including rider polling.

| Measure | First run | Second run with both workers restarted |
| --- | ---: | ---: |
| Wall seconds | 120.096 | 120.064 |
| Requests | 10,564 | 10,592 |
| Created / assigned / delivered / released | 300 / 300 / 300 / 300 | 300 / 300 / 300 / 300 |
| Concurrent acceptance races | 28 | 56 |
| Duplicate assignments / capacity breaches | 0 / 0 | 0 / 0 |
| Unassigned / expired offers / unexpected errors | 0 / 0 / 0 | 0 / 0 / 0 |
| Mean / p95 milliseconds | 1244 / 2304 | 1247 / 2237 |

Run IDs d6b0d2d8-a72d-4c02-87fe-d2cc9bfeefc9 and 927c5311-2a36-433d-ae44-92bd95aec8a0. SQL confirmed distinct assignments and all releases. The second run also had zero mismatches between counters and reservations plus open assignments. Restart was controlled. No hard crash, extended Redis outage or 24-hour soak was tested. Timeout behavior was exercised separately.

## Release gaps

- npm ci and npm audit (including development dependencies) reported zero known vulnerabilities after upgrading NestJS, Next.js, Zod and BullMQ and resolving transitive dependencies. This is not a security certification.
- Build and TypeScript checks, two API unit tests and 14 Playwright tests passed locally. Both migrations applied to an empty test database. The production Compose configuration was parsed locally. Production rollout requires an authorized deployment runner and host.
- Maps use Leaflet, external tiles, animated straight-line legs and a density overlay over a recent sample. GPS was tested with browser emulation. No physical phone or road-navigation test. Admin analytics cover the most recent 100 orders. No full SLA, live queue dashboard or citywide historical demand model.
- The development age cutoff leaves 123 historical unassigned test orders intact. Database records from simulated deliveries also remain available. Production deployment does not set this cutoff.
- Classification uses operational thresholds and stored evidence. Exact delay causes may be unknown. Evaluation mode issues real user tokens and must be isolated. Production requires private credentials, managed infrastructure, TLS, monitoring and backups.
