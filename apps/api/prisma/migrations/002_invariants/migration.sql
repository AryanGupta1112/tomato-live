BEGIN;
ALTER TABLE riders ADD CONSTRAINT rider_slots CHECK(capacity > 0 AND active_count BETWEEN 0 AND capacity);
CREATE UNIQUE INDEX one_pending_offer ON dispatch_offers(order_id) WHERE status='PENDING';
CREATE UNIQUE INDEX one_accepted_offer ON dispatch_offers(order_id) WHERE status='ACCEPTED';
ALTER TABLE assignments ADD CONSTRAINT assignment_offer_fk FOREIGN KEY(offer_id) REFERENCES dispatch_offers(id);
ALTER TABLE orders ADD CONSTRAINT positive_total CHECK(total>0);
CREATE INDEX ready_backlog ON orders(ready_at) WHERE status='READY' AND rider_id IS NULL;
CREATE INDEX dispatch_recovery ON outbox_events ((payload->>'orderId'),available_at) WHERE status='PENDING';
COMMIT;
