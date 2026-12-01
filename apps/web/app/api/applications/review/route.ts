import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ReviewApproveSchema = z.object({
  applicationId: z.string().uuid({ message: "Invalid application ID" }),
});

export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const rawBody = await request.json();
    const parsed = ReviewApproveSchema.safeParse(rawBody);

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request payload", details: parsed.error.format() },
        { status: 400 }
      );
    }

    const { applicationId } = parsed.data;

    // Fetch application record (RLS ensures user can only see their own rows)
    const { data: app, error: appError } = await supabase
      .from("applications")
      .select("id, user_id, job_id, run_status, needs_user_reason")
      .eq("id", applicationId)
      .eq("user_id", user.id)
      .single();

    if (appError || !app) {
      return NextResponse.json(
        { error: "Application not found or unauthorized" },
        { status: 404 }
      );
    }

    // Verify application is currently needs_user with reason review
    if (app.run_status !== "needs_user" || app.needs_user_reason !== "review") {
      return NextResponse.json(
        {
          error:
            "Application is not in needs_user state with reason review.",
          current_status: app.run_status,
          current_reason: app.needs_user_reason,
        },
        { status: 400 }
      );
    }

    // Re-queue application with review_approved = true
    const { error: updateError } = await supabase
      .from("applications")
      .update({
        run_status: "queued",
        review_approved: true,
        needs_user_reason: null,
        error: null,
      })
      .eq("id", applicationId)
      .eq("user_id", user.id);

    if (updateError) {
      return NextResponse.json(
        { error: `Failed to update application: ${updateError.message}` },
        { status: 500 }
      );
    }

    // Log review approval event
    await supabase.from("events").insert({
      user_id: user.id,
      type: "application_review_approved",
      data: {
        application_id: applicationId,
        job_id: app.job_id,
      },
    });

    return NextResponse.json({
      success: true,
      status: "queued",
      message: "Application approved and queued for submission.",
    });
  } catch (err) {
    console.error("[api/applications/review] Unexpected error:", err);
    return NextResponse.json(
      { error: "Internal server error occurred." },
      { status: 500 }
    );
  }
}
