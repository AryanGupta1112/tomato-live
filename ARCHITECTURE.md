# Tomato Live architecture

The Next.js client runs on Vercel. Render runs the NestJS API and BullMQ worker as separate processes sharing a free container. Local Compose can run multiple workers.

```mermaid
flowchart LR
  Client -->|JWT| API
  API -->|order and outbox transaction| PostgreSQL
  PostgreSQL -->|leased events| Relay
  Relay --> BullMQ --> Worker
  Worker -->|reserve or release| PostgreSQL
  Worker -->|nearby riders| Redis
  API -->|GPS and presence| Redis
  Redis -->|Pub/Sub| API
  API -->|SSE| Client
```

## Data model

```mermaid
erDiagram
  Customer ||--o{ Order : places
  Restaurant ||--o{ Order : prepares
  Restaurant ||--o{ MenuItem : lists
  Order ||--|{ OrderItem : contains
  MenuItem ||--o{ OrderItem : identifies
  Order ||--o{ StatusHistory : records
  Order ||--o{ DispatchOffer : generates
  Rider ||--o{ DispatchOffer : receives
  Order ||--o| Assignment : permits
  Rider ||--o{ Assignment : carries
  Order ||--o{ Payment : tracks
```

This is a logical view. A customer-scoped key and payload digest identify retries. Payment event IDs deduplicate signed deliveries. READY and its outbox record commit together. The relay leases work with SKIP LOCKED so a crash leaves recoverable work.

## Concurrency and trade-offs

Workers lock the order first and reserve capacity with a conditional rider update. A pending offer holds one slot for up to 30 seconds. This reduces available supply while a rider decides but prevents overbooking. Acceptance checks database time and converts the reservation without incrementing capacity again. Late claims return 409. A unique order assignment prevents duplicate winners. Delivery or cancellation releases the slot.

Redis GEO and 60-second presence keys keep five-second pings off the main SQL write path. Sampling sacrifices location history detail. PostgreSQL remains authoritative for ownership and capacity. Pub/Sub can miss updates during disconnects, so a new stream starts with a snapshot. ETA uses adjusted distance and speed estimates.

The free host can suspend both processes during inactivity. Delayed jobs resume after wake-up, so timeout processing can lag even though late claims are rejected. An always-on deployment should separate worker scaling from API traffic and disable evaluation endpoints.
