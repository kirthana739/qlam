import { z, type EmailCategory } from "@qlam/core";

export const MAX_STORED_TEXT_CHARS = 100_000;

export const InboundEmailSchema = z.object({
  message_id: z.string().trim().min(1, "message_id is required").max(512),
  from: z.string().trim().min(1, "from is required").max(512),
  to: z.union([
    z.string().trim().min(1),
    z.array(z.string().trim().min(1)).min(1),
  ]),
  subject: z.string().max(2048).default(""),
  text: z.string().optional(),
  html: z.string().optional(),
  received_at: z.string().datetime({ offset: true }).optional(),
});

export type InboundEmailPayload = z.infer<typeof InboundEmailSchema>;

/**
 * Strips script/style/noscript tags, HTML comments, and HTML markup,
 * returning clean plain text with normalized whitespace.
 */
export function stripHtmlAndScripts(input: string): string {
  const withoutDangerous = input
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");

  const withoutTags = withoutDangerous
    .replace(/<\/(p|div|tr|li|h[1-6]|br)\s*>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ");

  return withoutTags
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t\r\f\v]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

/**
 * Produces safe, script-free plain text from either text or html input.
 * Attachments are never read or stored.
 */
export function extractPlainText(text?: string, html?: string): string {
  const raw = text && text.trim().length > 0 ? text : html || "";
  const cleaned = stripHtmlAndScripts(raw);
  return cleaned.length > MAX_STORED_TEXT_CHARS
    ? cleaned.slice(0, MAX_STORED_TEXT_CHARS)
    : cleaned;
}

const KEYWORD_PATTERN =
  /\b(?:security\s+code|verification\s+code|confirmation\s+code|one[- ]time\s+(?:code|passcode|password)|passcode|otp|verification|code)\b/gi;

const STANDALONE_DIGITS_PATTERN = /(?<!\d\.)(?<![\d\-/+(])\b(\d{4,8})\b(?![\d\-/]|(?:\.\d))/g;

/**
 * Extracts a 4-8 digit OTP code near verification keywords.
 * Returns null when no clear code exists or when multiple distinct candidates make it ambiguous.
 */
export function extractOtpCode(subject: string, textBody: string): string | null {
  const combined = `${subject}\n${textBody}`;
  const keywordMatches = Array.from(combined.matchAll(KEYWORD_PATTERN));
  if (keywordMatches.length === 0) {
    return null;
  }

  const candidates = new Set<string>();

  for (const kw of keywordMatches) {
    const kwStart = kw.index ?? 0;
    const kwEnd = kwStart + kw[0].length;
    const windowStart = Math.max(0, kwStart - 40);
    const windowEnd = Math.min(combined.length, kwEnd + 80);
    const snippet = combined.slice(windowStart, windowEnd);

    for (const digitMatch of snippet.matchAll(STANDALONE_DIGITS_PATTERN)) {
      const token = digitMatch[1];
      if (token) {
        candidates.add(token);
      }
    }
  }

  if (candidates.size !== 1) {
    return null;
  }

  return Array.from(candidates)[0] ?? null;
}

/**
 * Classifies an inbound email into Qlam's email_category enum.
 */
export function classifyEmailCategory(
  subject: string,
  textBody: string,
  otpCode: string | null
): EmailCategory {
  if (otpCode) {
    return "otp";
  }

  const combined = `${subject}\n${textBody}`;
  if (
    /\b(interview|schedule\s+a\s+call|coding\s+challenge|take[- ]home|availability\s+for\s+a\s+chat)\b/i.test(
      combined
    )
  ) {
    return "interview";
  }

  if (
    /\b(unfortunately|not\s+moving\s+forward|other\s+candidates|regret\s+to\s+inform|not\s+been\s+selected|decided\s+not\s+to\s+proceed)\b/i.test(
      combined
    )
  ) {
    return "rejection";
  }

  if (
    /\b(thank\s+you\s+for\s+applying|thanks\s+for\s+applying|application\s+(?:has\s+been\s+)?received|we\s+received\s+your\s+application|application\s+submitted)\b/i.test(
      combined
    )
  ) {
    return "confirmation";
  }

  return "other";
}
