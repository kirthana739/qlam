import type { QuestionToAsk } from "@qlam/core";
import { readForm } from "../readForm.js";
import { detectCaptcha } from "../captcha.js";
import { fillIfPresent, selectIfPresent, isDryRun as checkIsDryRun } from "./common.js";
import {
  buildCopyableProfileFields,
  runPostFillGates,
  runPostSubmitChecks,
} from "./gates.js";
import { clickSubmitButton } from "./form-runner.js";
import { resolveFieldAnswer } from "../answerEngine.js";
import type { ApplyResult } from "../types.js";
import {
  type GreenhouseProfileData,
  type UserAnswerData,
  type ApplyGreenhouseOptions,
} from "./greenhouse-fields.js";

export type { GreenhouseProfileData, UserAnswerData, ApplyGreenhouseOptions };
export { detectCaptcha };

export async function applyGreenhouse(
  options: ApplyGreenhouseOptions
): Promise<ApplyResult> {
  const { page, url, profile, answers, resumePdfPath, captureScreenshot } = options;

  const isDryRun = checkIsDryRun();

  // Guard: if profile has no inbox_alias, end run as needs_user
  if (!profile.inbox_alias || !profile.inbox_alias.trim()) {
    return {
      success: false,
      dryRun: isDryRun,
      filledFields: {},
      screenshotPaths: [],
      needsUser: true,
      needsUserReason: "Your Qlam inbox address is missing. We will fix this.",
    };
  }

  const inboxDomain = process.env.QLAM_INBOX_DOMAIN || "mail.qlam.app";
  const inboxEmail = `${profile.inbox_alias}@${inboxDomain}`;

  await page.goto(url, { waitUntil: "domcontentloaded" });

  if (await detectCaptcha(page)) {
    return {
      success: false,
      dryRun: isDryRun,
      filledFields: buildCopyableProfileFields(profile, inboxEmail),
      screenshotPaths: [],
      needsUser: true,
      needsUserReason: "captcha",
    };
  }

  // 3. Inspect all form fields
  const fields = await readForm(page);
  const filledFields: Record<string, string> = {};
  const unansweredRequired: string[] = [];

  const fullName = (profile.name || "").trim();
  const nameParts = fullName.split(/\s+/);
  const firstName = nameParts[0] || "";
  const lastName = nameParts.slice(1).join(" ") || nameParts[0] || "";

  // 4. Fill standard known Greenhouse fields
  await fillIfPresent(page, ['#first_name', 'input[name="job_application[first_name]"]', 'input[autocomplete="given-name"]'], firstName, "First Name", filledFields);
  await fillIfPresent(page, ['#last_name', 'input[name="job_application[last_name]"]', 'input[autocomplete="family-name"]'], lastName, "Last Name", filledFields);
  if (inboxEmail && inboxEmail !== `@${inboxDomain}`) {
    await fillIfPresent(page, ['#email', 'input[name="job_application[email]"]', 'input[type="email"]'], inboxEmail, "Email", filledFields);
  }
  if (profile.phone) {
    await fillIfPresent(page, ['#phone', 'input[name="job_application[phone]"]', 'input[type="tel"]'], profile.phone, "Phone", filledFields);
  }
  const location = profile.city || "";
  if (location) {
    await fillIfPresent(page, ['#job_application_location', 'input[name="job_application[location]"]', '#location'], location, "Location", filledFields);
  }
  const links = profile.links || {};
  const linkedInUrl = links.linkedin || links.LinkedIn || links.Linkedin || "";
  if (linkedInUrl) {
    await fillIfPresent(page, ['input[name*="linkedin" i]', 'input[id*="linkedin" i]', 'input[name*="urls[LinkedIn]"]'], linkedInUrl, "LinkedIn", filledFields);
  }
  const websiteUrl = links.portfolio || links.website || links.github || "";
  if (websiteUrl) {
    await fillIfPresent(page, ['input[name*="website" i]', 'input[id*="website" i]', 'input[name*="urls[Website]"]'], websiteUrl, "Website", filledFields);
  }

  const fileInput = await page.$(
    'input[type="file"]#resume, input[type="file"][name*="resume"], input[type="file"]'
  );
  if (fileInput && resumePdfPath) {
    await fileInput.setInputFiles(resumePdfPath);
    filledFields["Resume"] = "Uploaded tailored PDF";
  }

  // 5. Custom / Additional fields resolved through answerEngine
  const questionsNeedingUser: QuestionToAsk[] = [];

  for (const field of fields) {
    if (
      /first.*name/i.test(field.label) ||
      /last.*name/i.test(field.label) ||
      /email/i.test(field.label) ||
      /phone/i.test(field.label) ||
      /location/i.test(field.label) ||
      /linkedin/i.test(field.label) ||
      /code|otp/i.test(field.label) ||
      field.type === "file"
    ) {
      continue;
    }

    const resolution = await resolveFieldAnswer({
      field,
      answers,
      profile,
      job: options.job || {
        title: "Role",
        companyName: "Company",
      },
      embedFn: options.embedFn,
      aiGenerateFn: options.aiGenerateFn,
    });

    if (resolution.answer && resolution.confidence >= 0.8) {
      if (field.type === "select") {
        await selectIfPresent(page, field.selector, resolution.answer, field.label, filledFields);
      } else if (field.type === "radio" || field.type === "checkbox") {
        const optionSelector = `${field.selector}[value="${resolution.answer}"], input[name="${field.name || ""}"]`;
        const el = await page.$(optionSelector);
        if (el) {
          await el.click().catch(() => {});
          filledFields[field.label] = resolution.answer;
        } else {
          await fillIfPresent(page, [field.selector], resolution.answer, field.label, filledFields);
        }
      } else {
        await fillIfPresent(page, [field.selector], resolution.answer, field.label, filledFields);
      }
    } else if (field.required) {
      questionsNeedingUser.push({
        key: field.name || field.label.toLowerCase().replace(/[^a-z0-9_]/g, "_"),
        text: field.label,
        type: field.type,
        options: field.options,
        required: true,
        selector: field.selector,
      });
      unansweredRequired.push(field.label);
    }
  }

  // If unanswered required questions exist, set needs_user
  if (unansweredRequired.length > 0) {
    return {
      success: false,
      dryRun: isDryRun,
      filledFields,
      screenshotPaths: [],
      needsUser: true,
      needsUserReason: `Missing required questions: ${JSON.stringify(questionsNeedingUser)}`,
      unansweredQuestions: unansweredRequired,
    };
  }

  // 6. Screenshot after filling (proof)
  const filledScreenshotPath = await captureScreenshot("filled");
  const screenshotPaths: string[] = [filledScreenshotPath];

  // 7. Post-fill safety & approval gates (CAPTCHA, review-before-submit, pre-submit OTP)
  const gateStop = await runPostFillGates({
    page,
    isDryRun,
    filledFields,
    screenshotPaths,
    reviewBeforeSubmit: options.reviewBeforeSubmit,
    reviewApproved: options.reviewApproved,
    supabaseClient: options.supabaseClient,
    userId: options.userId,
    runStartedAt: options.runStartedAt,
    otpPollIntervalMs: options.otpPollIntervalMs,
    otpMaxWaitMs: options.otpMaxWaitMs,
  });
  if (gateStop) return gateStop;

  // 8. Dry Run Gate: Live submit requires BOTH DRY_RUN=false AND ALLOW_LIVE_SUBMIT=true
  if (isDryRun) {
    return {
      success: true,
      dryRun: true,
      confirmationText: "[DRY RUN] Form filled successfully - submission skipped per DRY_RUN mode.",
      filledFields,
      screenshotPaths,
    };
  }

  // 9. Live Submission
  await clickSubmitButton(
    page,
    'input[type="submit"]#submit_app, button[type="submit"], input[type="submit"], button#submit_app'
  );

  const { stopResult, confirmationText } = await runPostSubmitChecks({
    page,
    filledFields,
    screenshotPaths,
    confirmationSelector:
      '#application_confirmation, .application-confirmation, [data-qa="confirmation"]',
    supabaseClient: options.supabaseClient,
    userId: options.userId,
    runStartedAt: options.runStartedAt,
    otpPollIntervalMs: options.otpPollIntervalMs,
    otpMaxWaitMs: options.otpMaxWaitMs,
  });
  if (stopResult) return stopResult;

  const submittedScreenshotPath = await captureScreenshot("submitted");
  screenshotPaths.push(submittedScreenshotPath);

  return {
    success: true,
    dryRun: false,
    confirmationText,
    filledFields,
    screenshotPaths,
    submittedAt: new Date().toISOString(),
  };
}
