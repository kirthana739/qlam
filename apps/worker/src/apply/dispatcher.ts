import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@qlam/core";
import type { PgBoss } from "pg-boss";
import { getServiceClient } from "../utils/supabase.js";
import { logApplyEvent } from "./logger.js";
import { checkCompanySubmissionLimit } from "./rate-limiter.js";

export const STALE_RUNNING_THRESHOLD_MS = 15 * 60 * 1000;
export const STALE_RUNNING_ERROR =
  "Application run timed out or was interrupted before finishing.";

export interface DispatcherDeps {
  supabaseClient?: SupabaseClient<Database>;
  staleThresholdMs?: number;
  now?: Date;
}

/**
 * Transitions applications stuck in run_status = 'running' past the stale threshold
 * to 'failed' so interrupted or orphaned runs do not remain active indefinitely.
 * Never auto-submits or re-queues automatically.
 */
export async function recoverStaleRunningApplications(
  supabase: SupabaseClient<Database> = getServiceClient(),
  options: { staleThresholdMs?: number; now?: Date } = {}
): Promise<number> {
  const staleThresholdMs = options.staleThresholdMs ?? STALE_RUNNING_THRESHOLD_MS;
  const now = options.now ?? new Date();
  const cutoffIso = new Date(now.getTime() - staleThresholdMs).toISOString();

  const { data: staleApps, error: selectError } = await supabase
    .from("applications")
    .select("id, user_id, job_id, updated_at")
    .eq("run_status", "running")
    .lt("updated_at", cutoffIso)
    .limit(50);

  if (selectError || !staleApps || staleApps.length === 0) {
    if (selectError) {
      console.error(
        "[dispatcher] Failed to query stale running applications:",
        selectError.message
      );
    }
    return 0;
  }

  let recoveredCount = 0;
  for (const app of staleApps) {
    const { data: updatedRows, error: updateError } = await supabase
      .from("applications")
      .update({
        run_status: "failed",
        error: STALE_RUNNING_ERROR,
      })
      .eq("id", app.id)
      .eq("run_status", "running")
      .lt("updated_at", cutoffIso)
      .select("id");

    if (updateError) {
      console.error(
        `[dispatcher] Failed to recover stale application ${app.id}:`,
        updateError.message
      );
      continue;
    }

    if (updatedRows && updatedRows.length > 0) {
      recoveredCount++;
      await logApplyEvent(
        app.user_id,
        "apply_failed",
        {
          application_id: app.id,
          job_id: app.job_id,
          reason: "stale_running_recovered",
          error: STALE_RUNNING_ERROR,
        },
        supabase
      );
    }
  }

  return recoveredCount;
}

/**
 * Polls for applications with run_status = 'queued' and enqueues
 * them to pg-boss. If no tailored resume PDF exists yet, enqueues
 * 'tailor-job' first. Once tailored, enqueues 'apply'.
 * Respects per-company hourly limits (max 10 submissions/hr across all users).
 */
export async function checkQueuedApplications(
  boss: PgBoss,
  deps: DispatcherDeps = {}
): Promise<void> {
  try {
    const supabase = deps.supabaseClient ?? getServiceClient();

    const recovered = await recoverStaleRunningApplications(supabase, {
      staleThresholdMs: deps.staleThresholdMs,
      now: deps.now,
    });
    if (recovered > 0) {
      console.warn(
        `[dispatcher] Recovered ${recovered} stale running application(s) to failed.`
      );
    }

    // Fetch queued applications with associated job's company_id
    const { data: queuedApps, error } = await supabase
      .from("applications")
      .select("id, user_id, job_id, tailored_resume_id, jobs(company_id)")
      .eq("run_status", "queued")
      .order("created_at", { ascending: true })
      .limit(20);

    if (error || !queuedApps || queuedApps.length === 0) {
      return;
    }

    const rateLimitedCompanies = new Set<string>();

    for (const app of queuedApps) {
      // 1. Check if tailored resume exists with pdf_path before applying or rate-limiting apply
      const { data: tailored } = await supabase
        .from("tailored_resumes")
        .select("id, pdf_path")
        .eq("user_id", app.user_id)
        .eq("job_id", app.job_id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!tailored || !tailored.pdf_path) {
        await boss.send(
          "tailor-job",
          {
            userId: app.user_id,
            jobId: app.job_id,
            applicationId: app.id,
          },
          { singletonKey: `tailor-${app.id}` }
        );
        continue;
      }

      // Link tailored_resume_id if not yet linked
      if (!app.tailored_resume_id) {
        await supabase
          .from("applications")
          .update({ tailored_resume_id: tailored.id })
          .eq("id", app.id);
      }

      const jobData = Array.isArray(app.jobs) ? app.jobs[0] : app.jobs;
      const companyId = jobData?.company_id;

      // 2. Check per-company hourly submission limit
      if (companyId) {
        let allowed = !rateLimitedCompanies.has(companyId);
        if (allowed) {
          const limitCheck = await checkCompanySubmissionLimit(supabase, companyId);
          allowed = limitCheck.allowed;
          if (!allowed) {
            rateLimitedCompanies.add(companyId);
          }
        }

        if (!allowed) {
          // Company is at its limit (or limit check errored): defer this run and continue others
          await boss.send(
            "apply",
            {
              applicationId: app.id,
              userId: app.user_id,
              jobId: app.job_id,
            },
            {
              startAfter: 300,
              singletonKey: `apply-${app.id}`,
            }
          );
          continue;
        }
      }

      // 3. Enqueue apply job with singletonKey per application
      await boss.send(
        "apply",
        {
          applicationId: app.id,
          userId: app.user_id,
          jobId: app.job_id,
        },
        { singletonKey: `apply-${app.id}` }
      );
    }
  } catch (err) {
    console.error("[dispatcher] Error checking queued applications:", err instanceof Error ? err.message : err);
  }
}
