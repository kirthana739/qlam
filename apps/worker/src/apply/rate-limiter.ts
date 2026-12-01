import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@qlam/core";

export const COMPANY_SUBMISSION_HOURLY_LIMIT = 10;

/**
 * Checks whether submissions for a company in the last rolling hour have reached the limit.
 * Counts only dry_run = false, submitted_at not null, completed_by_user = false.
 */
export async function checkCompanySubmissionLimit(
  supabase: SupabaseClient<Database>,
  companyId: string,
  limit: number = COMPANY_SUBMISSION_HOURLY_LIMIT
): Promise<{ allowed: boolean; currentCount: number }> {
  if (!companyId) {
    return { allowed: true, currentCount: 0 };
  }

  // 1. Try RPC function
  try {
    const { data, error } = await supabase.rpc(
      "get_company_submission_count_last_hour",
      { p_company_id: companyId }
    );

    if (!error && typeof data === "number") {
      return {
        allowed: data < limit,
        currentCount: data,
      };
    }
  } catch {
    // Fallback to table query if RPC is unavailable in current client/test
  }

  // 2. Fallback query with inner join
  try {
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const { count, error } = await supabase
      .from("applications")
      .select("id, jobs!inner(company_id)", { count: "exact", head: true })
      .eq("jobs.company_id", companyId)
      .eq("run_status", "submitted")
      .eq("dry_run", false)
      .eq("completed_by_user", false)
      .not("submitted_at", "is", null)
      .gte("submitted_at", oneHourAgo);

    if (error || typeof count !== "number") {
      console.warn(
        `[rate-limiter] Could not query submissions for company ${companyId}; failing safe (wait).`,
        error?.message || "invalid count"
      );
      return { allowed: false, currentCount: limit };
    }

    return {
      allowed: count < limit,
      currentCount: count,
    };
  } catch (err) {
    console.warn(
      `[rate-limiter] Error checking rate limit; failing safe (wait):`,
      err instanceof Error ? err.message : err
    );
    return { allowed: false, currentCount: limit };
  }
}
