import {
  embed,
  generateJSON,
  AI_BUSY_MESSAGE,
  MatchScoreResultSchema,
  SCORE_MATCH_SYSTEM_PROMPT,
  buildScoreMatchPrompt,
  type CandidateMatchProfile,
  type MatchScoreResult,
  type MatchedJobRow,
  type ResumeData,
  type Preferences,
} from "@qlam/core";
import {
  parseOptionalEmptyBody,
  requireAuthenticatedUser,
  type ApplicationRouteDeps,
  type HandlerResponse,
} from "../applications/common";

export interface MatchRouteDeps extends ApplicationRouteDeps {
  embedFn?: typeof embed;
  generateJsonFn?: (opts: {
    system?: string;
    prompt: string;
    schema: typeof MatchScoreResultSchema;
  }) => Promise<MatchScoreResult>;
}

export async function handleMatchPost(
  request: Request,
  deps: MatchRouteDeps
): Promise<HandlerResponse> {
  const auth = await requireAuthenticatedUser(deps.authClient);
  if (!auth.ok) return auth.response;

  const bodyCheck = await parseOptionalEmptyBody(request);
  if (!bodyCheck.ok) return bodyCheck.response;

  const { serviceClient } = deps;
  const userId = auth.userId;
  const embedFn = deps.embedFn ?? embed;
  const generateJsonFn = deps.generateJsonFn ?? generateJSON;

  try {
    // 1. Fetch user profile
    const { data: profile, error: profileError } = await serviceClient
      .from("profiles")
      .select("*")
      .eq("user_id", userId)
      .maybeSingle();

    if (profileError) {
      console.error("[api/match] Failed to load profile:", profileError.message);
      return { status: 500, body: { error: "Failed to load profile." } };
    }

    if (!profile) {
      return { status: 404, body: { error: "Profile not found" } };
    }

    // 2. Fetch latest/default resume
    const { data: resumes } = await serviceClient
      .from("resumes")
      .select("*")
      .eq("user_id", userId)
      .order("is_default", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(1);

    const defaultResume = resumes?.[0];
    const parsedResume = (defaultResume?.parsed as unknown as ResumeData) || null;

    // 3. Extract preferences and resume details
    const prefs = (profile.preferences || {}) as Partial<Preferences>;
    const targetRoles = Array.isArray(prefs.roles) ? prefs.roles : [];

    const skillsList: string[] = [];
    if (parsedResume?.skills && Array.isArray(parsedResume.skills)) {
      for (const skill of parsedResume.skills) {
        if (skill.name) skillsList.push(skill.name);
        if (Array.isArray(skill.keywords)) skillsList.push(...skill.keywords);
      }
    }

    const recentExperiences = parsedResume?.experience || [];
    const recentTitles = recentExperiences
      .slice(0, 3)
      .map((e) => `${e.position} at ${e.company}`)
      .filter(Boolean);

    const summary = parsedResume?.summary || "";

    if (targetRoles.length === 0 && skillsList.length === 0 && !summary) {
      return {
        status: 400,
        body: {
          error:
            "Profile incomplete. Please add target roles in preferences or upload a resume before matching jobs.",
        },
      };
    }

    // 4. Build candidate embedding text and generate 768-dim vector
    const embeddingTextParts: string[] = [];
    if (targetRoles.length > 0) {
      embeddingTextParts.push(`Target Roles: ${targetRoles.join(", ")}`);
    }
    if (skillsList.length > 0) {
      embeddingTextParts.push(
        `Skills: ${Array.from(new Set(skillsList)).slice(0, 30).join(", ")}`
      );
    }
    if (recentTitles.length > 0) {
      embeddingTextParts.push(`Recent Job Titles: ${recentTitles.join(", ")}`);
    }
    if (summary) {
      embeddingTextParts.push(`Professional Summary: ${summary}`);
    }

    const candidateEmbeddingText = embeddingTextParts.join("\n\n");
    const [candidateVector] = await embedFn([candidateEmbeddingText]);

    if (!candidateVector || candidateVector.length !== 768) {
      return {
        status: 500,
        body: { error: "Failed to generate valid 768-dimensional embedding." },
      };
    }

    // 5. Save embedding to profiles.embedding via service-role client
    const { data: updatedProfileRows, error: updateProfileError } = await serviceClient
      .from("profiles")
      .update({ embedding: JSON.stringify(candidateVector) })
      .eq("user_id", userId)
      .select("id");

    if (updateProfileError) {
      console.error(
        "[api/match] Failed to save profile embedding:",
        updateProfileError.message
      );
      return { status: 500, body: { error: "Failed to save profile embedding." } };
    }

    if (!updatedProfileRows || updatedProfileRows.length === 0) {
      return { status: 409, body: { error: "Profile could not be updated." } };
    }

    // 6. Call match_jobs RPC
    const { data: matchedJobs, error: matchRpcError } = await serviceClient.rpc(
      "match_jobs",
      { p_user_id: userId, p_limit: 30 }
    );

    if (matchRpcError) {
      console.error("[api/match] Matching RPC error:", matchRpcError.message);
      return { status: 500, body: { error: "Failed to run matching engine." } };
    }

    if (!matchedJobs || matchedJobs.length === 0) {
      return {
        status: 200,
        body: {
          success: true,
          message: "No open matching jobs found at this time.",
          scoredCount: 0,
        },
      };
    }

    // 7. Check daily AI scoring usage limit (max 50 scoring calls per user per day)
    const DAILY_SCORING_LIMIT = 50;
    const { data: currentScoringCount, error: countError } = await serviceClient.rpc(
      "get_daily_scoring_count",
      { p_user_id: userId }
    );

    if (countError) {
      console.warn("[api/match] Could not retrieve daily scoring count:", countError.message);
    }

    const usedToday = typeof currentScoringCount === "number" ? currentScoringCount : 0;
    const remainingQuota = Math.max(0, DAILY_SCORING_LIMIT - usedToday);

    if (remainingQuota <= 0) {
      return {
        status: 429,
        body: {
          error: "Daily AI scoring limit reached (50/50). Try again tomorrow.",
          limitReached: true,
          scoredCount: 0,
        },
      };
    }

    // 8. Filter out already-scored jobs BEFORE taking top N
    const { data: existingMatches } = await serviceClient
      .from("matches")
      .select("job_id")
      .eq("user_id", userId);

    const existingJobIds = new Set(
      (existingMatches || []).map((m: { job_id: string }) => m.job_id)
    );
    const candidateList = (matchedJobs as MatchedJobRow[] | null) || [];
    const unscoredJobs = candidateList.filter(
      (job: MatchedJobRow) => !existingJobIds.has(job.id)
    );
    const batchLimit = Math.min(remainingQuota, 10);
    const jobsToScore = unscoredJobs.slice(0, batchLimit);

    if (jobsToScore.length === 0) {
      return {
        status: 200,
        body: {
          success: true,
          message: "All candidate jobs are already scored.",
          scoredCount: 0,
        },
      };
    }

    // 9. Prepare candidate profile object for scoring
    const candidateProfile: CandidateMatchProfile = {
      name: profile.name || parsedResume?.basics?.name || undefined,
      targetRoles,
      skills: Array.from(new Set(skillsList)),
      experience: recentExperiences.map((e) => ({
        position: e.position,
        company: e.company,
        startDate: e.startDate,
        endDate: e.endDate,
        description: e.description,
      })),
      summary: summary || undefined,
      location: profile.city || parsedResume?.basics?.location?.city || undefined,
      workAuthorization: profile.work_authorization,
      needsSponsorship: profile.needs_sponsorship,
    };

    // 10. Score jobs sequentially with 45s time budget and 1-second pause
    const startTime = Date.now();
    const MAX_ELAPSED_MS = 45000;
    let scoredCount = 0;

    for (let i = 0; i < jobsToScore.length; i++) {
      if (Date.now() - startTime >= MAX_ELAPSED_MS) {
        break;
      }

      const job = jobsToScore[i];
      if (!job) continue;

      try {
        const prompt = buildScoreMatchPrompt(candidateProfile, {
          title: job.title,
          companyName: job.company_name,
          location: job.location,
          isRemote: job.is_remote,
          department: job.department,
          descriptionText: job.description_text,
        });

        const scoreResult = await generateJsonFn({
          system: SCORE_MATCH_SYSTEM_PROMPT,
          prompt,
          schema: MatchScoreResultSchema,
        });

        let finalScore = Math.max(0, Math.min(100, Math.round(scoreResult.score)));
        if (
          scoreResult.dealbreakers &&
          scoreResult.dealbreakers.length > 0 &&
          finalScore > 30
        ) {
          finalScore = 30;
        }

        const { data: upsertedRows, error: upsertError } = await serviceClient
          .from("matches")
          .upsert(
            {
              user_id: userId,
              job_id: job.id,
              score: finalScore,
              reasons: {
                fits: scoreResult.fits,
                gaps: scoreResult.gaps,
                dealbreakers: scoreResult.dealbreakers,
              },
              status: "new",
            },
            { onConflict: "user_id,job_id" }
          )
          .select("id");

        if (upsertError) {
          console.error(`[api/match] Failed to upsert match for job ${job.id}:`, upsertError.message);
        } else if (upsertedRows && upsertedRows.length > 0) {
          scoredCount++;
          await serviceClient.rpc("increment_daily_scoring", {
            p_user_id: userId,
            p_increment: 1,
          });
        }
      } catch (err) {
        console.error(`[api/match] Failed to score job ${job.id}:`, err);
      }

      if (i < jobsToScore.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }

    return {
      status: 200,
      body: {
        success: true,
        scoredCount,
        remainingUnscored: Math.max(0, unscoredJobs.length - scoredCount),
        dailyScoringUsed: usedToday + scoredCount,
        dailyScoringLimit: DAILY_SCORING_LIMIT,
      },
    };
  } catch (error) {
    const rawMessage = error instanceof Error ? error.message : "unknown";
    const isBusy =
      rawMessage === AI_BUSY_MESSAGE ||
      rawMessage.toLowerCase().includes("ai is busy") ||
      rawMessage.includes("503") ||
      rawMessage.includes("429");
    if (!isBusy) {
      console.error("[api/match] Unexpected error:", rawMessage);
    }
    return {
      status: isBusy ? 503 : 500,
      body: { error: isBusy ? "AI is busy, try again" : "Failed to run matching engine." },
    };
  }
}
