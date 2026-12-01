import type { Json } from "./types/enums.js";

/**
 * Sanitizes event/log data so no phone numbers, email addresses,
 * verification codes, or email bodies are stored or logged.
 */
export function sanitizeEventData(data: Record<string, unknown>): Json {
  const sanitized: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(data)) {
    const keyLower = key.toLowerCase();
    if (keyLower.includes("phone") || keyLower.includes("tel")) {
      sanitized[key] = "[REDACTED_PHONE]";
    } else if (
      keyLower.includes("email") ||
      keyLower.includes("mail") ||
      keyLower.includes("recipient") ||
      keyLower.includes("from_address") ||
      keyLower === "to" ||
      keyLower === "from"
    ) {
      sanitized[key] = "[REDACTED_EMAIL]";
    } else if (keyLower.includes("otp") || keyLower.includes("code")) {
      sanitized[key] = "[REDACTED_CODE]";
    } else if (keyLower.includes("body") || keyLower === "html" || keyLower === "text") {
      sanitized[key] = "[REDACTED_BODY]";
    } else if (typeof val === "string") {
      let str = val.replace(/[\w.+-]+@[\w.-]+\.\w+/g, "[REDACTED_EMAIL]");
      str = str.replace(
        /(?:\+?\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/g,
        "[REDACTED_PHONE]"
      );
      sanitized[key] = str;
    } else if (typeof val === "object" && val !== null && !Array.isArray(val)) {
      sanitized[key] = sanitizeEventData(val as Record<string, unknown>);
    } else if (Array.isArray(val)) {
      sanitized[key] = val.map((item) =>
        typeof item === "string"
          ? item
              .replace(/[\w.+-]+@[\w.-]+\.\w+/g, "[REDACTED_EMAIL]")
              .replace(
                /(?:\+?\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/g,
                "[REDACTED_PHONE]"
              )
          : typeof item === "object" && item !== null && !Array.isArray(item)
            ? sanitizeEventData(item as Record<string, unknown>)
            : item
      );
    } else {
      sanitized[key] = val;
    }
  }
  return sanitized as unknown as Json;
}
