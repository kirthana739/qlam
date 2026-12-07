import { z } from "zod";
import { embed } from "@qlam/core";
import {
  parseJsonBody,
  requireAuthenticatedUser,
  type ApplicationRouteDeps,
  type HandlerResponse,
} from "./common";

export const SubmitAnswersSchema = z
  .object({
    applicationId: z.string().uuid({ message: "Invalid application ID" }),
    answers: z
      .array(
        z
          .object({
            question_key: z.string().min(1),
            question_text: z.string().min(1),
            answer: z.string().min(1),
          })
          .strict()
      )
      .min(1, "At least one answer must be submitted"),
  })
  .strict();

export interface AnswerRouteDeps extends ApplicationRouteDeps {
  embedFn?: (texts: string[]) => Promise<number[][]>;
}

export async function handleAnswerPost(
  request: Request,
  deps: AnswerRouteDeps
): Promise<HandlerResponse> {
  const auth = await requireAuthenticatedUser(deps.authClient);
  if (!auth.ok) return auth.response;

  const jsonResult = await parseJsonBody(request);
  if (!jsonResult.ok) return jsonResult.response;

  const parsed = SubmitAnswersSchema.safeParse(jsonResult.data);
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: "Invalid request payload." },
    };
  }

  const { applicationId, answers } = parsed.data;
  const { serviceClient } = deps;
  const embedTexts = deps.embedFn ?? embed;
  const userId = auth.userId;

  try {
    // 1. Verify application exists and belongs to user
    const { data: application, error: appError } = await serviceClient
      .from("applications")
      .select("id, user_id, job_id, run_status")
      .eq("id", applicationId)
      .eq("user_id", userId)
      .maybeSingle();

    if (appError) {
      console.error("[api/applications/answer] Failed to fetch application:", appError.message);
      return { status: 500, body: { error: "Failed to load application." } };
    }

    if (!application) {
      return { status: 404, body: { error: "Application not found or unauthorized" } };
    }

    if (application.run_status !== "needs_user") {
      return {
        status: 400,
        body: {
          error: "Application is not in needs_user state.",
          current_status: application.run_status,
        },
      };
    }

    // 2. Save answers to bank with embeddings (if configured)
    for (const item of answers) {
      let embeddingStr: string | null = null;

      if (process.env.GEMINI_API_KEY && process.env.GEMINI_EMBED_MODEL) {
        try {
          const [vec] = await embedTexts([item.question_text]);
          if (vec && vec.length > 0) {
            embeddingStr = JSON.stringify(vec);
          }
        } catch {
          // Non-blocking embedding generation
        }
      }

      const { error: answerError } = await serviceClient.from("answers").upsert(
        {
          user_id: userId,
          question_key: item.question_key,
          question_text: item.question_text,
          answer: item.answer,
          source: "user",
          embedding: embeddingStr,
        },
        { onConflict: "user_id,question_key" }
      );

      if (answerError) {
        console.error("[api/applications/answer] Failed to upsert answer:", answerError.message);
        return { status: 500, body: { error: "Failed to save answers." } };
      }
    }

    // 3. Re-queue application with state guard
    const { data: updatedRows, error: updateError } = await serviceClient
      .from("applications")
      .update({
        run_status: "queued",
        needs_user_reason: null,
        error: null,
      })
      .eq("id", applicationId)
      .eq("user_id", userId)
      .eq("run_status", "needs_user")
      .select("*");

    if (updateError) {
      console.error("[api/applications/answer] Failed to update application:", updateError.message);
      return { status: 500, body: { error: "Failed to re-queue application." } };
    }

    if (!updatedRows || updatedRows.length === 0) {
      return {
        status: 409,
        body: { error: "Application state changed and could not be re-queued." },
      };
    }

    const updatedApp = updatedRows[0];

    // 4. Update match status
    const { error: matchError } = await serviceClient
      .from("matches")
      .update({ status: "queued" })
      .eq("user_id", userId)
      .eq("job_id", application.job_id);

    if (matchError) {
      console.error("[api/applications/answer] Failed to update match status:", matchError.message);
    }

    // 5. Log event
    const { error: eventError } = await serviceClient.from("events").insert({
      user_id: userId,
      type: "application_requeued",
      data: {
        application_id: applicationId,
        job_id: application.job_id,
        answers_count: answers.length,
      },
    });

    if (eventError) {
      console.error("[api/applications/answer] Failed to insert event:", eventError.message);
    }

    return {
      status: 200,
      body: {
        success: true,
        application: updatedApp,
        message: "Answers saved to bank and application re-queued successfully.",
      },
    };
  } catch (err) {
    console.error("[api/applications/answer] Unexpected error:", err);
    return {
      status: 500,
      body: { error: "Internal server error occurred." },
    };
  }
}
