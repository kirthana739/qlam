import crypto from "node:crypto";

export const SIGNATURE_HEADER = "x-qlam-signature";
export const TIMESTAMP_HEADER = "x-qlam-timestamp";
export const MAX_TIMESTAMP_AGE_SECONDS = 300; // 5 minutes

export interface VerifySignatureOptions {
  rawBody: Uint8Array;
  signatureHeader: string | null;
  timestampHeader: string | null;
  secret: string;
  nowMs?: number;
  maxAgeSeconds?: number;
}

export interface VerifySignatureResult {
  valid: boolean;
  reason?: string;
}

/**
 * Computes the hex HMAC-SHA256 signature over "<timestamp>.<rawBodyBytes>".
 */
export function signWebhookPayload(
  rawBody: Uint8Array | string,
  timestampSeconds: number,
  secret: string
): string {
  const bodyBytes =
    typeof rawBody === "string" ? Buffer.from(rawBody, "utf8") : Buffer.from(rawBody);
  const prefix = Buffer.from(`${timestampSeconds}.`, "utf8");
  const signedBytes = Buffer.concat([prefix, bodyBytes]);
  return crypto.createHmac("sha256", secret).update(signedBytes).digest("hex");
}

function normalizeHexSignature(headerValue: string): string {
  const trimmed = headerValue.trim();
  if (trimmed.toLowerCase().startsWith("sha256=")) {
    return trimmed.slice("sha256=".length).trim().toLowerCase();
  }
  return trimmed.toLowerCase();
}

/**
 * Verifies the generic HMAC-SHA256 webhook signature over raw body bytes
 * and rejects timestamps older than 5 minutes (or drifted > 5 minutes ahead).
 */
export function verifyWebhookSignature(
  options: VerifySignatureOptions
): VerifySignatureResult {
  const {
    rawBody,
    signatureHeader,
    timestampHeader,
    secret,
    nowMs = Date.now(),
    maxAgeSeconds = MAX_TIMESTAMP_AGE_SECONDS,
  } = options;

  if (!secret || !secret.trim()) {
    return { valid: false, reason: "missing_secret" };
  }

  if (!signatureHeader || !timestampHeader) {
    return { valid: false, reason: "missing_signature_headers" };
  }

  const parsedTs = Number(timestampHeader.trim());
  if (!Number.isFinite(parsedTs) || !Number.isInteger(parsedTs) || parsedTs <= 0) {
    return { valid: false, reason: "invalid_timestamp" };
  }

  const nowSeconds = Math.floor(nowMs / 1000);
  if (Math.abs(nowSeconds - parsedTs) > maxAgeSeconds) {
    return { valid: false, reason: "stale_timestamp" };
  }

  const providedHex = normalizeHexSignature(signatureHeader);
  if (!/^[0-9a-f]{64}$/.test(providedHex)) {
    return { valid: false, reason: "malformed_signature" };
  }

  const expectedHex = signWebhookPayload(rawBody, parsedTs, secret);
  const providedBuf = Buffer.from(providedHex, "hex");
  const expectedBuf = Buffer.from(expectedHex, "hex");

  if (providedBuf.length !== expectedBuf.length) {
    return { valid: false, reason: "signature_mismatch" };
  }

  const matches = crypto.timingSafeEqual(providedBuf, expectedBuf);
  return matches ? { valid: true } : { valid: false, reason: "signature_mismatch" };
}
