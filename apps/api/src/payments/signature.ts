import { createHmac, timingSafeEqual } from "crypto";
import { ApiError } from "../common/api-error";

export function signWebhook(rawBody: string, secret: string, timestamp = Math.floor(Date.now() / 1000)) {
  const v1 = createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
  return { timestamp, header: `t=${timestamp},v1=${v1}` };
}

export function verifyWebhookSignature(rawBody: Buffer, header: string | undefined, secret: string, toleranceSeconds: number) {
  if (!header) throw new ApiError(401, "SIGNATURE_INVALID", "The payment signature is missing.");
  const parts = new Map<string, string>();
  for (const piece of header.split(",")) {
    const index = piece.indexOf("=");
    if (index > 0) parts.set(piece.slice(0, index).trim(), piece.slice(index + 1).trim());
  }
  const timestamp = parts.get("t");
  const signature = parts.get("v1");
  if (!timestamp || !signature || !/^\d+$/.test(timestamp)) {
    throw new ApiError(401, "SIGNATURE_INVALID", "The payment signature is malformed.");
  }
  const age = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
  if (age > toleranceSeconds) {
    throw new ApiError(400, "SIGNATURE_STALE", "The payment webhook timestamp is outside the allowed tolerance.");
  }
  const expected = createHmac("sha256", secret).update(`${timestamp}.`).update(rawBody).digest("hex");
  if (!safeEqualHex(expected, signature)) {
    throw new ApiError(401, "SIGNATURE_INVALID", "The payment signature is invalid.");
  }
}

function safeEqualHex(expected: string, received: string) {
  if (!/^[0-9a-f]+$/i.test(received) || expected.length !== received.length) return false;
  return timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(received, "hex"));
}
