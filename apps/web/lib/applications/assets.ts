import { z } from "zod";
import {
  requireAuthenticatedUser,
  type AuthOnlyRouteDeps,
  type HandlerResponse,
} from "./common";

const QuerySchema = z
  .object({
    applicationId: z.string().uuid({ message: "Invalid application ID" }),
  })
  .strict();

export async function handleGetApplicationAssets(
  request: Request,
  deps: AuthOnlyRouteDeps
): Promise<HandlerResponse> {
  const auth = await requireAuthenticatedUser(deps.authClient);
  if (!auth.ok) return auth.response;

  const { authClient } = deps;
  const userId = auth.userId;

  try {
    const { searchParams } = new URL(request.url);
    const parsed = QuerySchema.safeParse({
      applicationId: searchParams.get("applicationId"),
    });

    if (!parsed.success) {
      return {
        status: 400,
        body: { error: "Invalid application ID parameter" },
      };
    }

    const { applicationId } = parsed.data;

    // Fetch application (scoped to user_id and RLS SELECT policy)
    const { data: app, error: appError } = await authClient
      .from("applications")
      .select("id, user_id, screenshot_paths, tailored_resume_id")
      .eq("id", applicationId)
      .eq("user_id", userId)
      .maybeSingle();

    if (appError) {
      console.error("[api/applications/assets] Failed to fetch application:", appError.message);
      return { status: 500, body: { error: "Failed to load application assets." } };
    }

    if (!app) {
      return { status: 404, body: { error: "Application not found or unauthorized" } };
    }

    // Generate short-lived signed URLs for screenshots (3600 seconds)
    const screenshots: Array<{ path: string; signedUrl: string }> = [];
    for (const path of app.screenshot_paths || []) {
      const { data } = await authClient.storage
        .from("screenshots")
        .createSignedUrl(path, 3600);
      if (data?.signedUrl) {
        screenshots.push({ path, signedUrl: data.signedUrl });
      }
    }

    // Generate short-lived signed URL for tailored resume PDF
    let resumePdfUrl: string | null = null;
    if (app.tailored_resume_id) {
      const { data: tailored } = await authClient
        .from("tailored_resumes")
        .select("pdf_path")
        .eq("id", app.tailored_resume_id)
        .eq("user_id", userId)
        .maybeSingle();

      if (tailored?.pdf_path) {
        const { data } = await authClient.storage
          .from("resumes")
          .createSignedUrl(tailored.pdf_path, 3600);
        if (data?.signedUrl) {
          resumePdfUrl = data.signedUrl;
        }
      }
    }

    return {
      status: 200,
      body: {
        applicationId,
        screenshots,
        resumePdfUrl,
      },
    };
  } catch (err) {
    console.error("[api/applications/assets] Unexpected error:", err);
    return {
      status: 500,
      body: { error: "Internal server error occurred." },
    };
  }
}
