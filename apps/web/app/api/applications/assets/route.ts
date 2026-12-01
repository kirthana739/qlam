import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const QuerySchema = z.object({
  applicationId: z.string().uuid({ message: "Invalid application ID" }),
});

export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const parsed = QuerySchema.safeParse({
      applicationId: searchParams.get("applicationId"),
    });

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid application ID parameter" },
        { status: 400 }
      );
    }

    const { applicationId } = parsed.data;

    // Fetch application
    const { data: app, error: appError } = await supabase
      .from("applications")
      .select("id, user_id, screenshot_paths, tailored_resume_id")
      .eq("id", applicationId)
      .eq("user_id", user.id)
      .single();

    if (appError || !app) {
      return NextResponse.json(
        { error: "Application not found or unauthorized" },
        { status: 404 }
      );
    }

    // Generate short-lived signed URLs for screenshots (3600 seconds)
    const screenshots: Array<{ path: string; signedUrl: string }> = [];
    for (const path of app.screenshot_paths || []) {
      const { data } = await supabase.storage
        .from("screenshots")
        .createSignedUrl(path, 3600);
      if (data?.signedUrl) {
        screenshots.push({ path, signedUrl: data.signedUrl });
      }
    }

    // Generate short-lived signed URL for tailored resume PDF
    let resumePdfUrl: string | null = null;
    if (app.tailored_resume_id) {
      const { data: tailored } = await supabase
        .from("tailored_resumes")
        .select("pdf_path")
        .eq("id", app.tailored_resume_id)
        .eq("user_id", user.id)
        .maybeSingle();

      if (tailored?.pdf_path) {
        const { data } = await supabase.storage
          .from("resumes")
          .createSignedUrl(tailored.pdf_path, 3600);
        if (data?.signedUrl) {
          resumePdfUrl = data.signedUrl;
        }
      }
    }

    return NextResponse.json({
      applicationId,
      screenshots,
      resumePdfUrl,
    });
  } catch (err) {
    console.error("[api/applications/assets] Unexpected error:", err);
    return NextResponse.json(
      { error: "Internal server error occurred." },
      { status: 500 }
    );
  }
}
