const DEFAULT_INBOX_DOMAIN = "mail.qlam.app";
const ALIAS_PATTERN = /^[a-z0-9._-]+$/;

/**
 * Splits a single header string or array of recipient strings into individual email addresses,
 * stripping optional display names like "Ada Lovelace <ada+tag@mail.qlam.app>".
 */
export function parseRecipientAddresses(to: string | string[]): string[] {
  const rawItems = Array.isArray(to) ? to : [to];
  const addresses: string[] = [];

  for (const item of rawItems) {
    // Split on commas outside quoted segments / angle brackets
    const parts = item.split(",");
    for (const part of parts) {
      const trimmed = part.trim();
      if (!trimmed) continue;

      const angleMatch = trimmed.match(/<([^<>@\s]+@[^<>@\s]+)>/);
      const candidate = angleMatch?.[1] ?? trimmed;
      const cleaned = candidate.trim().toLowerCase();
      if (cleaned.includes("@")) {
        addresses.push(cleaned);
      }
    }
  }

  return addresses;
}

/**
 * Extracts normalized, deduplicated Qlam inbox aliases from one or more recipients.
 * Case-insensitive on local part and domain; strips +tags (e.g. alias+job@domain -> alias).
 */
export function extractInboxAliases(
  to: string | string[],
  inboxDomain?: string
): string[] {
  const targetDomain = (
    inboxDomain ||
    process.env.QLAM_INBOX_DOMAIN ||
    DEFAULT_INBOX_DOMAIN
  )
    .trim()
    .toLowerCase();

  const addresses = parseRecipientAddresses(to);
  const aliases = new Set<string>();

  for (const addr of addresses) {
    const atIndex = addr.lastIndexOf("@");
    if (atIndex <= 0) continue;

    const localPart = addr.slice(0, atIndex);
    const domain = addr.slice(atIndex + 1);
    if (domain !== targetDomain) continue;

    const plusIndex = localPart.indexOf("+");
    const baseAlias = (plusIndex >= 0 ? localPart.slice(0, plusIndex) : localPart).trim();

    if (baseAlias && ALIAS_PATTERN.test(baseAlias)) {
      aliases.add(baseAlias);
    }
  }

  return Array.from(aliases);
}
