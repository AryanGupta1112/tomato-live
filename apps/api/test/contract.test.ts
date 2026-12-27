import test from "node:test";
import assert from "node:assert/strict";
import { canTransition } from "../src/auth/auth.types";
import { signWebhook, verifyWebhookSignature } from "../src/payments/signature";

test("order state machine rejects skipped transitions", () => {
  assert.equal(canTransition("PLACED", "READY"), false);
  assert.equal(canTransition("PLACED", "ACCEPTED"), true);
  assert.equal(canTransition("DELIVERED", "CANCELLED"), false);
});

test("payment signatures verify exact payloads", () => {
  const raw = JSON.stringify({ id: "evt_1" });
  const signed = signWebhook(raw, "test-secret");
  assert.doesNotThrow(() => verifyWebhookSignature(Buffer.from(raw), signed.header, "test-secret", 300));
  assert.throws(() => verifyWebhookSignature(Buffer.from(raw + "x"), signed.header, "test-secret", 300));
});
