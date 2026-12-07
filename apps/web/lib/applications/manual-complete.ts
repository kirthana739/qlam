import { z } from "zod";
import {
  parseJsonBody,
  requireAuthenticatedUser,
  type ApplicationRouteDeps,
  type HandlerResponse,
} from "./common";

export const ManualCompleteSchema = z
  .object({
    applicationId: z.string().uuid({ message: "Invalid application ID" }),
  })
  .strict();

export async function handleManualCompletePost(
  request: Request,
  deps: ApplicationRouteDeps
): Promise<HandlerResponse> {
  const auth = await requireAuthenticatedUser(deps.authClient);
  if (!auth.ok) return auth.response;

  const jsonResult = await parseJsonBody(request);
  if (!jsonResult.ok) return jsonResult.response;

  const parsed = ManualCompleteSchema.safeParse(jsonResult.data);
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: "Invalid request payload." },
    };
  }

  const { applicationId } = parsed.data;
  const { serviceClient } = deps;
  const userId = auth.userId;

  try {
    // 1. Fetch application record and verify ownership
    const { data: app, error: appError } = await serviceClient
      .from("applications")
      .select("id, user_id, job_id, run_status, needs_user_reason")
      .eq("id", applicationId)
      .eq("user_id", userId)
      .maybeSingle();

    if (appError) {
      console.error(
        "[api/applications/manual-complete] Failed to fetch application:",
        appError.message
      );
      return { status: 500, body: { error: "Failed to load application." } };
    }

    if (!app) {
      return { status: 404, body: { error: "Application not found or unauthorized" } };
    }

    // 2. Must be in needs_user state
    if (app.run_status !== "needs_user") {
      return {
        status: 400,
        body: {
          error: "Application is not in needs_user state.",
          current_status: app.run_status,
        },
      };
    }

    // 3. Set run_status = submitted, completed_by_user = true with state guard
    // (Must NOT increment subscriptions.used_this_period, and must NOT count toward company limit)
    const nowIso = new Date().toISOString();
    const { data: updatedRows, error: updateError } = await serviceClient
      .from("applications")
      .update({
        run_status: "submitted",
        stage: "applied",
        completed_by_user: true,
        needs_user_reason: null,
        submitted_at: nowIso,
        confirmation_text: "Applied manually by user.",
        error: null,
      })
      .eq("id", applicationId)
      .eq("user_id", userId)
      .eq("run_status", "needs_user")
      .select("id");

    if (updateError) {
      console.error(
        "[api/applications/manual-complete] Failed to update application:",
        updateError.message
      );
      return { status: 500, body: { error: "Failed to update application." } };
    }

    if (!updatedRows || updatedRows.length === 0) {
      return {
        status: 409,
        body: { error: "Application state changed and could not be completed." },
      };
    }

    // 4. Update match status to 'applied'
    const { error: matchError } = await serviceClient
      .from("matches")
      .update({ status: "applied" })
      .eq("user_id", userId)
      .eq("job_id", app.job_id);

    if (matchError) {
      console.error(
        "[api/applications/manual-complete] Failed to update match status:",
        matchError.message
      );
    }

    // 5. Log manual completion event
    const { error: eventError } = await serviceClient.from("events").insert({
      user_id: userId,
      type: "application_completed_by_user",
      data: {
        application_id: applicationId,
        job_id: app.job_id,
      },
    });

    if (eventError) {
      console.error(
        "[api/applications/manual-complete] Failed to insert event:",
        eventError.message
      );
    }

    return {
      status: 200,
      body: {
        success: true,
        status: "submitted",
        completed_by_user: true,
        message: "Application marked as manually completed.",
      },
    };
  } catch (err) {
    console.error("[api/applications/manual-complete] Unexpected error:", err);
    return {
      status: 500,
      body: { error: "Internal server error occurred." },
    };
  }
}
