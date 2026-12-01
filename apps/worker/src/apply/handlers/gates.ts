import type { Page } from "playwright";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@qlam/core";
import { detectCaptcha } from "../captcha.js";
import { checkAndHandleVerification } from "../verification-code.js";
import type { ApplyResult } from "../types.js";

/**
 * Builds copyable candidate fields solely from the signed-in user's saved profile
 * (never from page content), for manual completion fallback (e.g. CAPTCHA).
 */
export function buildCopyableProfileFields(
  profile: {
    name?: string | null;
    phone?: string | null;
    city?: string | null;
    links?: Record<string, string> | null;
    work_authorization?: string | null;
    needs_sponsorship?: boolean;
  },
  inboxEmail: string
): Record<string, string> {
  const fields: Record<string, string> = {};
  const fullName = (profile.name || "").trim();
  if (fullName) fields["Full Name"] = fullName;
  if (inboxEmail && !inboxEmail.startsWith("@")) fields["Email"] = inboxEmail;
  if (profile.phone?.trim()) fields["Phone"] = profile.phone.trim();
  if (profile.city?.trim()) fields["Location"] = profile.city.trim();

  const links = profile.links || {};
  const linkedIn = links.linkedin || links.LinkedIn || links.Linkedin || "";
  if (linkedIn.trim()) fields["LinkedIn"] = linkedIn.trim();
  const github = links.github || links.GitHub || "";
  if (github.trim()) fields["GitHub"] = github.trim();
  const website = links.portfolio || links.website || "";
  if (website.trim()) fields["Website"] = website.trim();

  if (profile.work_authorization?.trim()) {
    fields["Work Authorization"] = profile.work_authorization.trim();
  }
  if (typeof profile.needs_sponsorship === "boolean") {
    fields["Requires Sponsorship"] = profile.needs_sponsorship ? "Yes" : "No";
  }

  return fields;
}

export interface PostFillGateOptions {
  page: Page;
  isDryRun: boolean;
  filledFields: Record<string, string>;
  screenshotPaths: string[];
  reviewBeforeSubmit?: boolean;
  reviewApproved?: boolean;
  supabaseClient?: SupabaseClient<Database>;
  userId?: string;
  runStartedAt?: string | Date;
  otpPollIntervalMs?: number;
  otpMaxWaitMs?: number;
}

/**
 * Runs post-fill safety & approval gates: CAPTCHA check, review-before-submit pause,
 * and pre-submit verification code polling.
 */
export async function runPostFillGates(
  opts: PostFillGateOptions
): Promise<ApplyResult | null> {
  const { page, isDryRun, filledFields, screenshotPaths } = opts;

  if (await detectCaptcha(page)) {
    return {
      success: false,
      dryRun: isDryRun,
      filledFields,
      screenshotPaths,
      needsUser: true,
      needsUserReason: "captcha",
    };
  }

  if (opts.reviewBeforeSubmit && !opts.reviewApproved) {
    return {
      success: false,
      dryRun: isDryRun,
      filledFields,
      screenshotPaths,
      needsUser: true,
      needsUserReason: "review",
    };
  }

  const preVerify = await checkAndHandleVerification({
    page,
    supabase: opts.supabaseClient,
    userId: opts.userId,
    runStartedAt: opts.runStartedAt,
    pollIntervalMs: opts.otpPollIntervalMs,
    maxWaitMs: opts.otpMaxWaitMs,
  });
  if (preVerify.handled && preVerify.timedOut) {
    return {
      success: false,
      dryRun: isDryRun,
      filledFields,
      screenshotPaths,
      needsUser: true,
      needsUserReason: "verification_code",
    };
  }

  return null;
}

/**
 * Runs post-submit checks in order: CAPTCHA -> verification code -> confirmation text.
 */
export async function runPostSubmitChecks(
  opts: Omit<PostFillGateOptions, "isDryRun" | "reviewBeforeSubmit" | "reviewApproved"> & {
    confirmationSelector: string;
  }
): Promise<{ stopResult: ApplyResult | null; confirmationText: string }> {
  const { page, filledFields, screenshotPaths, confirmationSelector } = opts;

  if (await detectCaptcha(page)) {
    return {
      stopResult: {
        success: false,
        dryRun: false,
        filledFields,
        screenshotPaths,
        needsUser: true,
        needsUserReason: "captcha",
      },
      confirmationText: "",
    };
  }

  const postVerify = await checkAndHandleVerification({
    page,
    supabase: opts.supabaseClient,
    userId: opts.userId,
    runStartedAt: opts.runStartedAt,
    pollIntervalMs: opts.otpPollIntervalMs,
    maxWaitMs: opts.otpMaxWaitMs,
  });
  if (postVerify.handled && postVerify.timedOut) {
    return {
      stopResult: {
        success: false,
        dryRun: false,
        filledFields,
        screenshotPaths,
        needsUser: true,
        needsUserReason: "verification_code",
      },
      confirmationText: "",
    };
  }

  let confirmationText = "Application submitted successfully.";
  try {
    const confirmationEl = await page.waitForSelector(confirmationSelector, {
      state: "visible",
      timeout: 15_000,
    });
    if (confirmationEl) {
      const text = await confirmationEl.textContent();
      if (text) confirmationText = text.trim();
    }
  } catch {
    const heading = await page.$eval("h1, h2, h3", (h) => h.textContent).catch(() => null);
    if (heading && /thank|received|submitted|success/i.test(heading)) {
      confirmationText = heading.trim();
    }
  }

  return { stopResult: null, confirmationText };
}
