import fs from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@qlam/core";
import { chromium, type Browser } from "playwright";
import { getServiceClient } from "../utils/supabase.js";
import { detectAtsSystem } from "./handlers/index.js";
import { isDryRun as checkIsDryRun } from "./handlers/common.js";
import { buildCopyableProfileFields } from "./handlers/gates.js";
import { runAtsBrowserSession } from "./browser-runner.js";
import { logApplyEvent } from "./logger.js";
import { downloadTailoredPdf } from "./pdf-helper.js";
import { recordApplicationResult } from "./result-recorder.js";
import { buildProfileContext } from "./profile-helper.js";
import { checkCompanySubmissionLimit } from "./rate-limiter.js";
import type { ApplyJobData, ApplyResult } from "./types.js";

export interface ApplyJobDeps {
  supabaseClient?: SupabaseClient<Database>;
  launchBrowser?: () => Promise<Browser>;
  downloadPdf?: typeof downloadTailoredPdf;
}

/**
 * Marks an in-flight application as failed if any unexpected error prevents completion.
 */
async function markApplicationFailed(
  supabase: SupabaseClient<Database>,
  applicationId: string,
  userId: string,
  err: unknown
): Promise<void> {
  const errorMsg = err instanceof Error ? err.message : String(err);
  const { error: updateError } = await supabase
    .from("applications")
    .update({
      run_status: "failed",
      error: errorMsg,
    })
    .eq("id", applicationId);

  if (updateError) {
    console.error(
      `[apply-job] Failed to mark application ${applicationId} as failed:`,
      updateError.message
    );
  }

  await logApplyEvent(
    userId,
    "apply_failed",
    {
      application_id: applicationId,
      error: errorMsg,
    },
    supabase
  );
}

/**
 * Core runner for the "apply" pg-boss queue.
 */
export async function runApplyJob(
  jobData: ApplyJobData,
  deps: ApplyJobDeps = {}
): Promise<ApplyResult> {
  const { applicationId } = jobData;
  const supabase = deps.supabaseClient ?? getServiceClient();
  const launchBrowser =
    deps.launchBrowser ?? (() => chromium.launch({ headless: true }));
  const downloadPdf = deps.downloadPdf ?? downloadTailoredPdf;

  // 1. Load application and job records
  const { data: application, error: appError } = await supabase
    .from("applications")
    .select("*")
    .eq("id", applicationId)
    .single();

  if (appError || !application) {
    throw new Error(
      `Application ${applicationId} not found: ${appError?.message ?? "empty"}`
    );
  }

  const { user_id: userId, job_id: jobId } = application;

  const { data: job, error: jobError } = await supabase
    .from("jobs")
    .select("*")
    .eq("id", jobId)
    .single();

  if (jobError || !job) {
    throw new Error(
      `Job ${jobId} not found for application ${applicationId}: ${jobError?.message ?? "empty"}`
    );
  }

  if (application.run_status === "submitted") {
    console.log(
      `[apply-job] Application ${applicationId} is already submitted. Skipping.`
    );
    return {
      success: true,
      dryRun: application.dry_run ?? false,
      filledFields:
        (application.filled_fields as Record<string, string>) || {},
      screenshotPaths: application.screenshot_paths || [],
      submittedAt: application.submitted_at || undefined,
    };
  }

  // 2. Check company hourly submission limit (max 10 across all users)
  if (job.company_id) {
    const { allowed, currentCount } = await checkCompanySubmissionLimit(
      supabase,
      job.company_id
    );

    if (!allowed) {
      console.log(
        `[apply-job] Company ${job.company_id} reached limit (${currentCount}/10). Run will wait.`
      );
      await logApplyEvent(
        userId,
        "apply_rate_limit_wait",
        {
          application_id: applicationId,
          job_id: jobId,
          company_id: job.company_id,
          current_count: currentCount,
        },
        supabase
      );

      return await recordApplicationResult(supabase, applicationId, userId, jobId, {
        success: false,
        dryRun: false,
        rateLimited: true,
        companyId: job.company_id,
        filledFields: {},
        screenshotPaths: [],
      });
    }
  }

  const runStartedAt = new Date();
  const isDryRun = checkIsDryRun();

  // 3. Load user profile and validate inbox alias
  const { data: profile, error: profError } = await supabase
    .from("profiles")
    .select("*")
    .eq("user_id", userId)
    .single();

  if (profError || !profile) {
    throw new Error(
      `Profile for user ${userId} not found: ${profError?.message ?? "empty"}`
    );
  }

  if (!profile.inbox_alias || !profile.inbox_alias.trim()) {
    return await recordApplicationResult(supabase, applicationId, userId, jobId, {
      success: false,
      dryRun: isDryRun,
      filledFields: {},
      screenshotPaths: [],
      needsUser: true,
      needsUserReason: "Your Qlam inbox address is missing. We will fix this.",
    });
  }

  // 4. Transition to running
  const { error: runningErr } = await supabase
    .from("applications")
    .update({
      run_status: "running",
      attempts: (application.attempts || 0) + 1,
      error: null,
    })
    .eq("id", applicationId);

  if (runningErr) {
    throw new Error(
      `Failed to set application ${applicationId} to running: ${runningErr.message}`
    );
  }

  await logApplyEvent(
    userId,
    "apply_started",
    { application_id: applicationId, job_id: jobId },
    supabase
  );

  let tempPdfPath: string | null = null;

  // Everything after setting run_status = "running" is guaranteed to finalize the row
  try {
    const [{ data: answersData }, { data: resumeData }] = await Promise.all([
      supabase
        .from("answers")
        .select("question_key, question_text, answer, embedding")
        .eq("user_id", userId),
      supabase
        .from("resumes")
        .select("parsed")
        .eq("user_id", userId)
        .eq("is_default", true)
        .maybeSingle(),
    ]);

    const answers = answersData || [];
    const parsedResume = (resumeData?.parsed || {}) as Record<string, unknown>;
    const profileContext = buildProfileContext(profile, parsedResume);
    const inboxDomain = process.env.QLAM_INBOX_DOMAIN || "mail.qlam.app";
    const inboxEmail = `${profile.inbox_alias.trim()}@${inboxDomain}`;

    let result: ApplyResult;
    const atsDetection = detectAtsSystem(job.apply_url);
    if (!atsDetection.isSupported || !atsDetection.ats) {
      result = {
        success: false,
        dryRun: isDryRun,
        filledFields: buildCopyableProfileFields(profileContext, inboxEmail),
        screenshotPaths: [],
        needsUser: true,
        needsUserReason:
          atsDetection.reason ||
          `Unsupported ATS URL or unknown job board domain "${atsDetection.hostname}".`,
      };
    } else {
      tempPdfPath = await downloadPdf(
        supabase,
        userId,
        jobId,
        application.tailored_resume_id
      );

      const prefs = (
        profile.preferences && typeof profile.preferences === "object"
          ? profile.preferences
          : {}
      ) as Record<string, unknown>;

      result = await runAtsBrowserSession({
        supabase,
        launchBrowser,
        ats: atsDetection.ats,
        applicationId,
        userId,
        applyUrl: job.apply_url,
        profileContext,
        answers,
        job: {
          title: job.title,
          companyName: job.company_id || "Company",
          location: job.location,
          descriptionText: job.description_text,
        },
        resumePdfPath: tempPdfPath || "",
        runStartedAt,
        reviewBeforeSubmit: Boolean(prefs.review_before_submit),
        reviewApproved: Boolean(application.review_approved),
      });
    }

    return await recordApplicationResult(
      supabase,
      applicationId,
      userId,
      jobId,
      result
    );
  } catch (err) {
    await markApplicationFailed(supabase, applicationId, userId, err);
    throw err;
  } finally {
    if (tempPdfPath && fs.existsSync(tempPdfPath)) {
      try {
        fs.unlinkSync(tempPdfPath);
      } catch {}
    }
  }
}
