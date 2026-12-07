import { z } from "zod";
import {
  parseJsonBody,
  requireAuthenticatedUser,
  type ApplicationRouteDeps,
  type HandlerResponse,
} from "./common";

export const ReviewApproveSchema = z
  .object({
    applicationId: z.string().uuid({ message: "Invalid application ID" }),
  })
  .strict();

export async function handleReviewPost(
  request: Request,
  deps: ApplicationRouteDeps
): Promise<HandlerResponse> {
  const auth = await requireAuthenticatedUser(deps.authClient);
  if (!auth.ok) return auth.response;

  const jsonResult = await parseJsonBody(request);
  if (!jsonResult.ok) return jsonResult.response;

  const parsed = ReviewApproveSchema.safeParse(jsonResult.data);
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
      console.error("[api/applications/review] Failed to fetch application:", appError.message);
      return { status: 500, body: { error: "Failed to load application." } };
    }

    if (!app) {
      return { status: 404, body: { error: "Application not found or unauthorized" } };
    }

    // 2. Verify application is currently needs_user with reason review
    if (app.run_status !== "needs_user" || app.needs_user_reason !== "review") {
      return {
        status: 400,
        body: {
          error: "Application is not in needs_user state with reason review.",
          current_status: app.run_status,
          current_reason: app.needs_user_reason,
        },
      };
    }

    // 3. Re-queue application with review_approved = true and state guard
    const { data: updatedRows, error: updateError } = await serviceClient
      .from("applications")
      .update({
        run_status: "queued",
        review_approved: true,
        needs_user_reason: null,
        error: null,
      })
      .eq("id", applicationId)
      .eq("user_id", userId)
      .eq("run_status", "needs_user")
      .eq("needs_user_reason", "review")
      .select("id");

    if (updateError) {
      console.error("[api/applications/review] Failed to update application:", updateError.message);
      return { status: 500, body: { error: "Failed to approve application." } };
    }

    if (!updatedRows || updatedRows.length === 0) {
      return {
        status: 409,
        body: { error: "Application state changed and could not be approved." },
      };
    }

    // 4. Log review approval event
    const { error: eventError } = await serviceClient.from("events").insert({
      user_id: userId,
      type: "application_review_approved",
      data: {
        application_id: applicationId,
        job_id: app.job_id,
      },
    });

    if (eventError) {
      console.error("[api/applications/review] Failed to insert event:", eventError.message);
    }

    return {
      status: 200,
      body: {
        success: true,
        status: "queued",
        message: "Application approved and queued for submission.",
      },
    };
  } catch (err) {
    console.error("[api/applications/review] Unexpected error:", err);
    return {
      status: 500,
      body: { error: "Internal server error occurred." },
    };
  }
}
