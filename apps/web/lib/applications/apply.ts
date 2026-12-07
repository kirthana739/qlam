import { z } from "zod";
import {
  isDryRunMode,
  parseJsonBody,
  requireAuthenticatedUser,
  type ApplicationRouteDeps,
  type HandlerResponse,
} from "./common";

export const ApplyRequestSchema = z
  .object({
    jobId: z.string().uuid({ message: "Invalid job ID" }),
    matchId: z.string().uuid().optional(),
  })
  .strict();

const REQUEUEABLE_STATUSES = ["queued", "failed", "needs_user"] as const;

export async function handleApplyPost(
  request: Request,
  deps: ApplicationRouteDeps
): Promise<HandlerResponse> {
  const auth = await requireAuthenticatedUser(deps.authClient);
  if (!auth.ok) return auth.response;

  const jsonResult = await parseJsonBody(request);
  if (!jsonResult.ok) return jsonResult.response;

  const parsed = ApplyRequestSchema.safeParse(jsonResult.data);
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: "Invalid request payload." },
    };
  }

  const { jobId, matchId } = parsed.data;
  const { serviceClient } = deps;
  const userId = auth.userId;

  try {
    // 1. Verify job exists
    const { data: jobRow, error: jobError } = await serviceClient
      .from("jobs")
      .select("id")
      .eq("id", jobId)
      .maybeSingle();

    if (jobError) {
      console.error("[api/apply] Failed to verify job:", jobError.message);
      return { status: 500, body: { error: "Failed to queue application." } };
    }

    if (!jobRow) {
      return { status: 404, body: { error: "Job not found." } };
    }

    // 2. Check existing application row owned by caller
    const { data: existing, error: existingError } = await serviceClient
      .from("applications")
      .select("id, run_status, dry_run, submitted_at, error, needs_user_reason")
      .eq("user_id", userId)
      .eq("job_id", jobId)
      .maybeSingle();

    if (existingError) {
      console.error("[api/apply] Failed to check existing application:", existingError.message);
      return { status: 500, body: { error: "Failed to queue application." } };
    }

    if (
      existing &&
      (existing.run_status === "running" || existing.run_status === "submitted")
    ) {
      return {
        status: 200,
        body: {
          application: existing,
          status: existing.run_status,
          message: `Application is already ${existing.run_status}.`,
        },
      };
    }

    // Safety fields are always computed server-side
    const dryRun = isDryRunMode();
    let appRow: Record<string, unknown> | null = null;

    if (existing) {
      const { data: updatedRows, error: updateError } = await serviceClient
        .from("applications")
        .update({
          run_status: "queued",
          mode: "manual",
          stage: "applied",
          error: null,
          needs_user_reason: null,
          dry_run: dryRun,
          review_approved: false,
          completed_by_user: false,
          submitted_at: null,
        })
        .eq("id", existing.id)
        .eq("user_id", userId)
        .in("run_status", [...REQUEUEABLE_STATUSES])
        .select("*");

      if (updateError) {
        console.error("[api/apply] Failed to update application:", updateError.message);
        return { status: 500, body: { error: "Failed to queue application." } };
      }

      if (!updatedRows || updatedRows.length === 0) {
        return {
          status: 409,
          body: { error: "Application state changed and could not be queued." },
        };
      }

      appRow = updatedRows[0] as unknown as Record<string, unknown>;
    } else {
      const { data: insertedRows, error: insertError } = await serviceClient
        .from("applications")
        .insert({
          user_id: userId,
          job_id: jobId,
          run_status: "queued",
          mode: "manual",
          stage: "applied",
          error: null,
          needs_user_reason: null,
          dry_run: dryRun,
          review_approved: false,
          completed_by_user: false,
          submitted_at: null,
        })
        .select("*");

      if (insertError) {
        if (insertError.code === "23505") {
          return {
            status: 409,
            body: { error: "Application already exists." },
          };
        }
        console.error("[api/apply] Failed to insert application:", insertError.message);
        return { status: 500, body: { error: "Failed to queue application." } };
      }

      if (!insertedRows || insertedRows.length === 0) {
        return {
          status: 409,
          body: { error: "Application could not be queued." },
        };
      }

      appRow = insertedRows[0] as unknown as Record<string, unknown>;
    }

    // 3. Update match status to 'queued' (scoped to user_id)
    const matchQuery = matchId
      ? serviceClient
          .from("matches")
          .update({ status: "queued" })
          .eq("id", matchId)
          .eq("user_id", userId)
      : serviceClient
          .from("matches")
          .update({ status: "queued" })
          .eq("user_id", userId)
          .eq("job_id", jobId);

    const { error: matchError } = await matchQuery;
    if (matchError) {
      console.error("[api/apply] Failed to update match status:", matchError.message);
    }

    // 4. Log application_queued event
    const { error: eventError } = await serviceClient.from("events").insert({
      user_id: userId,
      type: "application_queued",
      data: {
        application_id: String(appRow.id ?? ""),
        job_id: jobId,
        match_id: matchId || null,
      },
    });
    if (eventError) {
      console.error("[api/apply] Failed to insert event:", eventError.message);
    }

    return {
      status: 200,
      body: {
        application: appRow,
        status: "queued",
      },
    };
  } catch (err) {
    console.error("[api/apply] Unexpected error:", err);
    return {
      status: 500,
      body: { error: "Internal server error occurred." },
    };
  }
}
