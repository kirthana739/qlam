import type { Page } from "playwright";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@qlam/core";

export interface VerificationPrompt {
  inputSelector: string;
  submitSelector?: string;
}

export interface PollOtpOptions {
  supabase: SupabaseClient<Database>;
  userId: string;
  runStartedAt: string | Date;
  pollIntervalMs?: number;
  maxWaitMs?: number;
}

/**
 * Inspects the page to determine if a verification/OTP code is requested.
 */
export async function detectVerificationPrompt(page: Page): Promise<VerificationPrompt | null> {
  const codeSelectors = [
    'input[autocomplete="one-time-code"]',
    'input[name*="verification_code" i]',
    'input[id*="verification_code" i]',
    'input[name*="otp" i]',
    'input[id*="otp" i]',
    'input[name="code"]',
    'input#code',
    'input[placeholder*="verification code" i]',
    'input[placeholder*="enter code" i]',
    'input[placeholder*="6-digit" i]',
    'input[aria-label*="verification code" i]',
  ];

  for (const sel of codeSelectors) {
    const el = await page.$(sel);
    if (el) {
      const isVisible = await el.isVisible().catch(() => true);
      if (isVisible) {
        // Look for associated verify/submit button
        let submitSelector: string | undefined;
        const candidateButtons = [
          'button:has-text("Verify")',
          'button:has-text("Confirm")',
          'button:has-text("Submit Code")',
          'button:has-text("Continue")',
          'input[type="submit"]',
          'button[type="submit"]',
        ];

        for (const btnSel of candidateButtons) {
          const btn = await page.$(btnSel);
          if (btn && (await btn.isVisible().catch(() => true))) {
            submitSelector = btnSel;
            break;
          }
        }

        return { inputSelector: sel, submitSelector };
      }
    }
  }

  // Check page text for verification code prompts
  const pageText = await page.evaluate(() => document.body?.innerText || "").catch(() => "");
  if (/verification\s*code|security\s*code|we sent a code/i.test(pageText)) {
    const fallbackInput = await page.$('input[type="text"], input[type="number"], input:not([type="hidden"])');
    if (fallbackInput && (await fallbackInput.isVisible().catch(() => true))) {
      return {
        inputSelector: 'input[type="text"], input[type="number"], input:not([type="hidden"])',
        submitSelector: 'button[type="submit"], input[type="submit"], button',
      };
    }
  }

  return null;
}

/**
 * Polls the emails table for an OTP code received after the run started.
 * Ensures:
 * - Checks real created_at timestamp column (created_at >= runStartedAt)
 * - Only accepts codes received after the run started
 * - Marks email as read so old codes are never reused
 * - Bounded by maxWaitMs (default 3 min = 180s, well within 5-min limit)
 * - NEVER logs codes, email bodies, phone numbers, or emails
 */
export async function pollForOtpCode(options: PollOtpOptions): Promise<string | null> {
  const {
    supabase,
    userId,
    runStartedAt,
    pollIntervalMs = 5000,
    maxWaitMs = 180_000,
  } = options;

  if (!userId) {
    return null;
  }

  const runStartedIso =
    typeof runStartedAt === "string"
      ? runStartedAt
      : runStartedAt.toISOString();

  const startTime = Date.now();

  while (Date.now() - startTime < maxWaitMs) {
    const { data: emails, error } = await supabase
      .from("emails")
      .select("id, otp_code, created_at, read")
      .eq("user_id", userId)
      .eq("read", false)
      .gte("created_at", runStartedIso)
      .not("otp_code", "is", null)
      .order("created_at", { ascending: false })
      .limit(1);

    if (!error && emails && emails.length > 0) {
      const emailRecord = emails[0];
      if (emailRecord) {
        const code = emailRecord.otp_code?.trim();
        if (code) {
          // Mark as read immediately to ensure code is never reused
          await supabase
            .from("emails")
            .update({ read: true })
            .eq("id", emailRecord.id);

          return code;
        }
      }
    }

    const elapsed = Date.now() - startTime;
    const remaining = maxWaitMs - elapsed;
    if (remaining <= 0) break;

    const sleepTime = Math.min(pollIntervalMs, remaining);
    await new Promise((resolve) => setTimeout(resolve, sleepTime));
  }

  return null;
}

/**
 * Types the OTP code into the verification input and clicks submit/verify.
 * Never logs the code!
 */
export async function fillAndSubmitVerificationCode(
  page: Page,
  prompt: VerificationPrompt,
  code: string
): Promise<void> {
  await page.fill(prompt.inputSelector, code);

  if (prompt.submitSelector) {
    await Promise.all([
      page.waitForLoadState("domcontentloaded").catch(() => {}),
      page.click(prompt.submitSelector).catch(() => {}),
    ]);
  } else {
    await page.press(prompt.inputSelector, "Enter").catch(() => {});
  }
}

/**
 * Checks for verification prompt and resolves it with OTP polling if present.
 */
export async function checkAndHandleVerification(options: {
  page: Page;
  supabase?: SupabaseClient<Database>;
  userId?: string;
  runStartedAt?: string | Date;
  pollIntervalMs?: number;
  maxWaitMs?: number;
}): Promise<{ handled: boolean; timedOut: boolean }> {
  const prompt = await detectVerificationPrompt(options.page);
  if (!prompt) {
    return { handled: false, timedOut: false };
  }

  let client = options.supabase;
  if (!client) {
    try {
      const { getServiceClient } = await import("../utils/supabase.js");
      client = getServiceClient();
    } catch {
      return { handled: true, timedOut: true };
    }
  }

  if (!client || !options.userId) {
    return { handled: true, timedOut: true };
  }

  const code = await pollForOtpCode({
    supabase: client,
    userId: options.userId,
    runStartedAt: options.runStartedAt || new Date(),
    pollIntervalMs: options.pollIntervalMs,
    maxWaitMs: options.maxWaitMs,
  });

  if (!code) {
    return { handled: true, timedOut: true };
  }

  await fillAndSubmitVerificationCode(options.page, prompt, code);
  return { handled: true, timedOut: false };
}
