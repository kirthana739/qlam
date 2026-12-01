import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ManualCompleteSchema = z.object({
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
    const parsed = ManualCompleteSchema.safeParse(rawBody);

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

    // Must be in needs_user state
    if (app.run_status !== "needs_user") {
      return NextResponse.json(
        {
          error: "Application is not in needs_user state.",
          current_status: app.run_status,
        },
        { status: 400 }
      );
    }

    // Set run_status = submitted, completed_by_user = true
    // (Must NOT increment subscriptions.used_this_period, and must NOT count toward company limit)
    const nowIso = new Date().toISOString();
    const { error: updateError } = await supabase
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
      .eq("user_id", user.id);

    if (updateError) {
      return NextResponse.json(
        { error: `Failed to update application: ${updateError.message}` },
        { status: 500 }
      );
    }

    // Update match status to 'applied'
    await supabase
      .from("matches")
      .update({ status: "applied" })
      .eq("user_id", user.id)
      .eq("job_id", app.job_id);

    // Log manual completion event
    await supabase.from("events").insert({
      user_id: user.id,
      type: "application_completed_by_user",
      data: {
        application_id: applicationId,
        job_id: app.job_id,
      },
    });

    return NextResponse.json({
      success: true,
      status: "submitted",
      completed_by_user: true,
      message: "Application marked as manually completed.",
    });
  } catch (err) {
    console.error("[api/applications/manual-complete] Unexpected error:", err);
    return NextResponse.json(
      { error: "Internal server error occurred." },
      { status: 500 }
    );
  }
}
