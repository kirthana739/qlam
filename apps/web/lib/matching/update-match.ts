import { z } from "zod";
import { UpdateMatchSchema, type MatchReasons } from "@qlam/core";
import {
  parseJsonBody,
  requireAuthenticatedUser,
  type ApplicationRouteDeps,
  type HandlerResponse,
} from "../applications/common";

const MatchIdSchema = z.string().uuid({ message: "Invalid match ID" });

export async function handleMatchPatch(
  request: Request,
  matchId: string,
  deps: ApplicationRouteDeps
): Promise<HandlerResponse> {
  const auth = await requireAuthenticatedUser(deps.authClient);
  if (!auth.ok) return auth.response;

  const idCheck = MatchIdSchema.safeParse(matchId);
  if (!idCheck.success) {
    return { status: 400, body: { error: "Invalid match ID" } };
  }

  const jsonResult = await parseJsonBody(request);
  if (!jsonResult.ok) return jsonResult.response;

  const parsed = UpdateMatchSchema.safeParse(jsonResult.data);
  if (!parsed.success) {
    return { status: 400, body: { error: "Invalid request payload." } };
  }

  const { status, skip_reason } = parsed.data;
  const { serviceClient } = deps;
  const userId = auth.userId;

  try {
    // 1. Fetch existing match owned by caller
    const { data: existingMatch, error: fetchError } = await serviceClient
      .from("matches")
      .select("id, user_id, reasons, status")
      .eq("id", idCheck.data)
      .eq("user_id", userId)
      .maybeSingle();

    if (fetchError) {
      console.error("[api/match/[id]] Failed to load match:", fetchError.message);
      return { status: 500, body: { error: "Failed to load match." } };
    }

    if (!existingMatch) {
      return { status: 404, body: { error: "Match not found" } };
    }

    const currentReasons = (existingMatch.reasons || {}) as MatchReasons;
    const normalizedSkipReason =
      skip_reason && skip_reason.length > 0 ? skip_reason : undefined;
    const updatedReasons: MatchReasons = {
      ...currentReasons,
      ...(normalizedSkipReason ? { skip_reason: normalizedSkipReason } : {}),
    };

    // 2. Update match status and reasons via service-role client
    const { data: updatedRows, error: updateError } = await serviceClient
      .from("matches")
      .update({
        status,
        reasons: updatedReasons,
      })
      .eq("id", idCheck.data)
      .eq("user_id", userId)
      .select("*");

    if (updateError) {
      console.error("[api/match/[id]] Failed to update match:", updateError.message);
      return { status: 500, body: { error: "Failed to update match." } };
    }

    if (!updatedRows || updatedRows.length === 0) {
      return { status: 409, body: { error: "Match could not be updated." } };
    }

    return {
      status: 200,
      body: {
        success: true,
        match: updatedRows[0],
      },
    };
  } catch (err) {
    console.error("[api/match/[id]] Unexpected error:", err);
    return { status: 500, body: { error: "Failed to update match." } };
  }
}
