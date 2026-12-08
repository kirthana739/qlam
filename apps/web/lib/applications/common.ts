import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@qlam/core";

export interface HandlerResponse {
  status: number;
  body: Record<string, unknown>;
}

export interface ApplicationRouteDeps {
  authClient: SupabaseClient<Database>;
  serviceClient: SupabaseClient<Database>;
}

export interface AuthOnlyRouteDeps {
  authClient: SupabaseClient<Database>;
}

/**
 * Returns true unless BOTH DRY_RUN is explicitly "false"
 * AND ALLOW_LIVE_SUBMIT is explicitly "true".
 */
export function isDryRunMode(): boolean {
  return !(
    process.env.DRY_RUN === "false" &&
    process.env.ALLOW_LIVE_SUBMIT === "true"
  );
}

/**
 * Parses a JSON request body safely, returning 400 on malformed JSON.
 */
export async function parseJsonBody(
  request: Request
): Promise<{ ok: true; data: unknown } | { ok: false; response: HandlerResponse }> {
  try {
    const data: unknown = await request.json();
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      response: {
        status: 400,
        body: { error: "Invalid JSON payload." },
      },
    };
  }
}

const EmptyObjectSchema = z.object({}).strict();

/**
 * Allows an empty request body or `{}` (rejecting malformed JSON or unexpected keys with 400).
 */
export async function parseOptionalEmptyBody(
  request: Request
): Promise<{ ok: true } | { ok: false; response: HandlerResponse }> {
  let rawText = "";
  try {
    rawText = await request.text();
  } catch {
    return {
      ok: false,
      response: { status: 400, body: { error: "Invalid request body." } },
    };
  }

  if (!rawText.trim()) {
    return { ok: true };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      response: { status: 400, body: { error: "Invalid JSON payload." } },
    };
  }

  const parsed = EmptyObjectSchema.safeParse(parsedJson);
  if (!parsed.success) {
    return {
      ok: false,
      response: { status: 400, body: { error: "Invalid request payload." } },
    };
  }

  return { ok: true };
}

export async function requireAuthenticatedUser(
  authClient: SupabaseClient<Database>
): Promise<{ ok: true; userId: string } | { ok: false; response: HandlerResponse }> {
  const {
    data: { user },
    error,
  } = await authClient.auth.getUser();

  if (error || !user) {
    return {
      ok: false,
      response: {
        status: 401,
        body: { error: "Unauthorized" },
      },
    };
  }

  return { ok: true, userId: user.id };
}
