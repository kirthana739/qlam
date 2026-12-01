import type { SupabaseClient } from "@supabase/supabase-js";
import { z, type Database } from "@qlam/core";
import { MAX_WEBHOOK_BODY_BYTES, readRawBodyWithLimit } from "./body-limit.js";
import {
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
  verifyWebhookSignature,
} from "./signature.js";
import { processInboundEmail } from "./processor.js";

export interface HandleWebhookDeps {
  secret: string | undefined;
  supabase: SupabaseClient<Database>;
  inboxDomain?: string;
  maxBodyBytes?: number;
  nowMs?: number;
}

export interface WebhookHttpResponse {
  status: number;
  body: Record<string, unknown>;
}

/**
 * Provider-agnostic HTTP webhook handler:
 * 1. Rejects missing server secret
 * 2. Enforces body size limit before buffering full body
 * 3. Verifies HMAC-SHA256 signature over raw body bytes + timestamp (<= 5 min) BEFORE JSON.parse
 * 4. Parses JSON and processes inbound email idempotently
 */
export async function handleInboundWebhookRequest(
  request: Request,
  deps: HandleWebhookDeps
): Promise<WebhookHttpResponse> {
  if (!deps.secret || !deps.secret.trim()) {
    return {
      status: 500,
      body: { error: "Inbound webhook secret is not configured." },
    };
  }

  const bodyResult = await readRawBodyWithLimit(
    request,
    deps.maxBodyBytes ?? MAX_WEBHOOK_BODY_BYTES
  );
  if (!bodyResult.ok) {
    return {
      status: bodyResult.status,
      body: { error: bodyResult.error },
    };
  }

  const sigCheck = verifyWebhookSignature({
    rawBody: bodyResult.bytes,
    signatureHeader: request.headers.get(SIGNATURE_HEADER),
    timestampHeader: request.headers.get(TIMESTAMP_HEADER),
    secret: deps.secret,
    nowMs: deps.nowMs,
  });

  if (!sigCheck.valid) {
    return {
      status: 401,
      body: { error: "Invalid or expired webhook signature." },
    };
  }

  let parsedJson: unknown;
  try {
    const rawText = Buffer.from(bodyResult.bytes).toString("utf8");
    parsedJson = JSON.parse(rawText);
  } catch {
    return {
      status: 400,
      body: { error: "Invalid JSON payload." },
    };
  }

  try {
    const result = await processInboundEmail(parsedJson, {
      supabase: deps.supabase,
      inboxDomain: deps.inboxDomain,
    });

    if (result.status === "stored") {
      return {
        status: 200,
        body: {
          status: result.status,
          category: result.category,
          hasOtpCode: result.hasOtpCode,
        },
      };
    }

    return {
      status: 200,
      body: { status: result.status },
    };
  } catch (err) {
    if (err instanceof z.ZodError) {
      return {
        status: 400,
        body: { error: "Invalid inbound email payload." },
      };
    }
    console.error(
      "[inbox-webhook] Failed to process inbound email:",
      err instanceof Error ? err.message : "unknown error"
    );
    return {
      status: 500,
      body: { error: "Failed to process inbound email." },
    };
  }
}
