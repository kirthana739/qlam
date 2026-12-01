import type { SupabaseClient } from "@supabase/supabase-js";
import { sanitizeEventData, type Database, type EmailCategory } from "@qlam/core";
import { extractInboxAliases } from "./recipient.js";
import {
  InboundEmailSchema,
  classifyEmailCategory,
  extractOtpCode,
  extractPlainText,
} from "./parse.js";

export type InboundProcessResult =
  | {
      status: "stored";
      emailId: string;
      category: EmailCategory;
      hasOtpCode: boolean;
    }
  | {
      status: "duplicate";
    }
  | {
      status: "ignored";
      reason: "unknown_recipient";
    };

export interface ProcessInboundDeps {
  supabase: SupabaseClient<Database>;
  inboxDomain?: string;
  logger?: (message: string, meta: Record<string, unknown>) => void;
}

function defaultLogger(message: string, meta: Record<string, unknown>): void {
  console.info(message, JSON.stringify(sanitizeEventData(meta)));
}

function escapeIlikeLiteral(value: string): string {
  return value.replace(/[%_\\]/g, "\\$&");
}

/**
 * Provider-agnostic inbound email processor:
 * - Validates input with Zod
 * - Matches recipient alias case-insensitively (ignoring +tags)
 * - Drops unknown recipients without storing
 * - Strips scripts/HTML, ignores attachments, extracts safe 4-8 digit OTP if clear
 * - Stores idempotently by message_id with application_id = null
 * - Never logs bodies, OTP codes, or full email addresses
 */
export async function processInboundEmail(
  rawPayload: unknown,
  deps: ProcessInboundDeps
): Promise<InboundProcessResult> {
  const log = deps.logger ?? defaultLogger;
  const parsed = InboundEmailSchema.parse(rawPayload);

  const aliases = extractInboxAliases(parsed.to, deps.inboxDomain);
  if (aliases.length === 0) {
    log("[inbox] Dropped email: no matching Qlam domain recipient", {
      message_id: parsed.message_id,
    });
    return { status: "ignored", reason: "unknown_recipient" };
  }

  let matchedUserId: string | null = null;
  for (const alias of aliases) {
    const { data: profile, error: profError } = await deps.supabase
      .from("profiles")
      .select("user_id")
      .ilike("inbox_alias", escapeIlikeLiteral(alias))
      .limit(1)
      .maybeSingle();

    if (profError) {
      throw new Error(`Failed to look up inbox alias: ${profError.message}`);
    }

    if (profile?.user_id) {
      matchedUserId = profile.user_id;
      break;
    }
  }

  if (!matchedUserId) {
    log("[inbox] Dropped email: unknown recipient alias", {
      message_id: parsed.message_id,
    });
    return { status: "ignored", reason: "unknown_recipient" };
  }

  const textBody = extractPlainText(parsed.text, parsed.html);
  const otpCode = extractOtpCode(parsed.subject, textBody);
  const category = classifyEmailCategory(parsed.subject, textBody, otpCode);

  const insertRow: Database["public"]["Tables"]["emails"]["Insert"] = {
    user_id: matchedUserId,
    application_id: null,
    message_id: parsed.message_id,
    from_address: parsed.from,
    subject: parsed.subject,
    text_body: textBody || null,
    category,
    otp_code: otpCode,
    read: false,
    ...(parsed.received_at ? { created_at: parsed.received_at } : {}),
  };

  const { data: inserted, error: insertError } = await deps.supabase
    .from("emails")
    .upsert(insertRow, {
      onConflict: "message_id",
      ignoreDuplicates: true,
    })
    .select("id");

  if (insertError) {
    throw new Error(`Failed to store inbound email: ${insertError.message}`);
  }

  if (!inserted || inserted.length === 0) {
    log("[inbox] Duplicate inbound webhook ignored", {
      message_id: parsed.message_id,
      user_id: matchedUserId,
    });
    return { status: "duplicate" };
  }

  const emailId = inserted[0]?.id || "";
  log("[inbox] Stored inbound email", {
    message_id: parsed.message_id,
    user_id: matchedUserId,
    email_id: emailId,
    category,
    has_otp: Boolean(otpCode),
  });

  return {
    status: "stored",
    emailId,
    category,
    hasOtpCode: Boolean(otpCode),
  };
}
