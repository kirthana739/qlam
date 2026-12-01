import type { PgBoss } from "pg-boss";
import { getServiceClient } from "../utils/supabase.js";
import { checkCompanySubmissionLimit } from "./rate-limiter.js";

/**
 * Polls for applications with run_status = 'queued' and enqueues
 * them to pg-boss. If no tailored resume PDF exists yet, enqueues
 * 'tailor-job' first. Once tailored, enqueues 'apply'.
 * Respects per-company hourly limits (max 10 submissions/hr across all users).
 */
export async function checkQueuedApplications(boss: PgBoss): Promise<void> {
  try {
    const supabase = getServiceClient();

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
