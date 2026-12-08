import { z } from "zod";
import { ResumeDataSchema, truthCheck, type Json } from "@qlam/core";
import {
  parseJsonBody,
  parseOptionalEmptyBody,
  requireAuthenticatedUser,
  type ApplicationRouteDeps,
  type HandlerResponse,
} from "../applications/common";

const TailoredIdSchema = z.string().uuid({ message: "Invalid tailored resume ID" });

export const UpdateTailoredResumeSchema = z
  .object({
    content: ResumeDataSchema,
  })
  .strict();

export async function handleApproveTailoredResume(
  request: Request,
  tailoredId: string,
  deps: ApplicationRouteDeps
): Promise<HandlerResponse> {
  const auth = await requireAuthenticatedUser(deps.authClient);
  if (!auth.ok) return auth.response;

  const idCheck = TailoredIdSchema.safeParse(tailoredId);
  if (!idCheck.success) {
    return { status: 400, body: { error: "Invalid tailored resume ID." } };
  }

  const bodyCheck = await parseOptionalEmptyBody(request);
  if (!bodyCheck.ok) return bodyCheck.response;

  const { serviceClient } = deps;
  const userId = auth.userId;

  try {
    const { data: row, error: fetchError } = await serviceClient
      .from("tailored_resumes")
      .select("id, user_id, truth_check_ok, approved")
      .eq("id", idCheck.data)
      .eq("user_id", userId)
      .maybeSingle();

    if (fetchError) {
      console.error("[api/tailored-resumes/approve] Failed to load row:", fetchError.message);
      return { status: 500, body: { error: "Failed to load tailored resume." } };
    }

    if (!row) {
      return { status: 404, body: { error: "Tailored resume not found or unauthorized." } };
    }

    if (row.truth_check_ok !== true) {
      return {
        status: 400,
        body: { error: "Cannot approve a tailored resume that failed the truth check." },
      };
    }

    const { data: updatedRows, error: updateError } = await serviceClient
      .from("tailored_resumes")
      .update({ approved: true })
      .eq("id", idCheck.data)
      .eq("user_id", userId)
      .eq("truth_check_ok", true)
      .select("id");

    if (updateError) {
      console.error("[api/tailored-resumes/approve] Failed to update row:", updateError.message);
      return { status: 500, body: { error: "Failed to approve tailored resume." } };
    }

    if (!updatedRows || updatedRows.length === 0) {
      return { status: 409, body: { error: "Tailored resume could not be approved." } };
    }

    return { status: 200, body: { success: true, approved: true } };
  } catch (err) {
    console.error("[api/tailored-resumes/approve] Unexpected error:", err);
    return { status: 500, body: { error: "Failed to approve tailored resume." } };
  }
}

export async function handleRestoreTailoredResume(
  request: Request,
  tailoredId: string,
  deps: ApplicationRouteDeps
): Promise<HandlerResponse> {
  const auth = await requireAuthenticatedUser(deps.authClient);
  if (!auth.ok) return auth.response;

  const idCheck = TailoredIdSchema.safeParse(tailoredId);
  if (!idCheck.success) {
    return { status: 400, body: { error: "Invalid tailored resume ID." } };
  }

  const bodyCheck = await parseOptionalEmptyBody(request);
  if (!bodyCheck.ok) return bodyCheck.response;

  const { serviceClient } = deps;
  const userId = auth.userId;

  try {
    const { data: row, error: fetchError } = await serviceClient
      .from("tailored_resumes")
      .select("id, user_id, base_resume_id")
      .eq("id", idCheck.data)
      .eq("user_id", userId)
      .maybeSingle();

    if (fetchError) {
      console.error("[api/tailored-resumes/restore] Failed to load row:", fetchError.message);
      return { status: 500, body: { error: "Failed to load tailored resume." } };
    }

    if (!row) {
      return { status: 404, body: { error: "Tailored resume not found or unauthorized." } };
    }

    const { data: base, error: baseError } = await serviceClient
      .from("resumes")
      .select("id, parsed")
      .eq("id", row.base_resume_id)
      .eq("user_id", userId)
      .maybeSingle();

    if (baseError) {
      console.error("[api/tailored-resumes/restore] Failed to load base resume:", baseError.message);
      return { status: 500, body: { error: "Failed to load base resume." } };
    }

    if (!base) {
      return { status: 404, body: { error: "Base resume not found." } };
    }

    const { data: updatedRows, error: updateError } = await serviceClient
      .from("tailored_resumes")
      .update({
        content: base.parsed,
        approved: true,
        truth_check_ok: true,
        pdf_path: null,
      })
      .eq("id", idCheck.data)
      .eq("user_id", userId)
      .select("id");

    if (updateError) {
      console.error("[api/tailored-resumes/restore] Failed to update row:", updateError.message);
      return { status: 500, body: { error: "Failed to restore original resume." } };
    }

    if (!updatedRows || updatedRows.length === 0) {
      return { status: 409, body: { error: "Tailored resume could not be restored." } };
    }

    return {
      status: 200,
      body: {
        success: true,
        content: base.parsed,
        approved: true,
        truth_check_ok: true,
      },
    };
  } catch (err) {
    console.error("[api/tailored-resumes/restore] Unexpected error:", err);
    return { status: 500, body: { error: "Failed to restore original resume." } };
  }
}

export async function handleUpdateTailoredResume(
  request: Request,
  tailoredId: string,
  deps: ApplicationRouteDeps
): Promise<HandlerResponse> {
  const auth = await requireAuthenticatedUser(deps.authClient);
  if (!auth.ok) return auth.response;

  const idCheck = TailoredIdSchema.safeParse(tailoredId);
  if (!idCheck.success) {
    return { status: 400, body: { error: "Invalid tailored resume ID." } };
  }

  const jsonResult = await parseJsonBody(request);
  if (!jsonResult.ok) return jsonResult.response;

  const parsed = UpdateTailoredResumeSchema.safeParse(jsonResult.data);
  if (!parsed.success) {
    return { status: 400, body: { error: "Invalid resume payload." } };
  }

  const { serviceClient } = deps;
  const userId = auth.userId;

  try {
    const { data: row, error: fetchError } = await serviceClient
      .from("tailored_resumes")
      .select("id, user_id, base_resume_id")
      .eq("id", idCheck.data)
      .eq("user_id", userId)
      .maybeSingle();

    if (fetchError) {
      console.error("[api/tailored-resumes/update] Failed to load row:", fetchError.message);
      return { status: 500, body: { error: "Failed to load tailored resume." } };
    }

    if (!row) {
      return { status: 404, body: { error: "Tailored resume not found or unauthorized." } };
    }

    const { data: base, error: baseError } = await serviceClient
      .from("resumes")
      .select("id, parsed")
      .eq("id", row.base_resume_id)
      .eq("user_id", userId)
      .maybeSingle();

    if (baseError) {
      console.error("[api/tailored-resumes/update] Failed to load base resume:", baseError.message);
      return { status: 500, body: { error: "Failed to load base resume." } };
    }

    if (!base) {
      return { status: 404, body: { error: "Base resume not found." } };
    }

    const baseParsed = ResumeDataSchema.safeParse(base.parsed);
    const truthResult = baseParsed.success
      ? truthCheck(baseParsed.data, parsed.data.content)
      : { ok: false, violations: ["Base resume format is invalid."] };

    const { data: updatedRows, error: updateError } = await serviceClient
      .from("tailored_resumes")
      .update({
        content: parsed.data.content as unknown as Json,
        truth_check_ok: truthResult.ok,
        approved: false,
        pdf_path: null,
      })
      .eq("id", idCheck.data)
      .eq("user_id", userId)
      .select("id");

    if (updateError) {
      console.error("[api/tailored-resumes/update] Failed to update row:", updateError.message);
      return { status: 500, body: { error: "Failed to update tailored resume." } };
    }

    if (!updatedRows || updatedRows.length === 0) {
      return { status: 409, body: { error: "Tailored resume could not be updated." } };
    }

    return {
      status: 200,
      body: {
        success: true,
        truth_check_ok: truthResult.ok,
        violations: truthResult.violations,
        approved: false,
      },
    };
  } catch (err) {
    console.error("[api/tailored-resumes/update] Unexpected error:", err);
    return { status: 500, body: { error: "Failed to update tailored resume." } };
  }
}
