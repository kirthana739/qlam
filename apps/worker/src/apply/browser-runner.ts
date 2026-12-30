import type { SupabaseClient } from "@supabase/supabase-js";
import type { AtsType, Database } from "@qlam/core";
import type { Browser } from "playwright";
import type { BankAnswer, CandidateProfileContext } from "./answerEngine.js";
import { applyGreenhouse, applyLever, applyAshby } from "./handlers/index.js";
import { logApplyEvent } from "./logger.js";
import type { ApplyResult } from "./types.js";

export interface BrowserRunParams {
  supabase: SupabaseClient<Database>;
  launchBrowser: () => Promise<Browser>;
  ats: AtsType;
  applicationId: string;
  userId: string;
  applyUrl: string;
  profileContext: CandidateProfileContext;
  answers: BankAnswer[];
  job: {
    title: string;
    companyName: string;
    location: string | null;
    descriptionText: string | null;
  };
  resumePdfPath: string;
  runStartedAt: Date;
  reviewBeforeSubmit: boolean;
  reviewApproved: boolean;
}

/**
 * Executes an ATS apply handler inside a headless browser with a 5-minute overall limit
 * and one automatic retry on Playwright action timeouts.
 */
export async function runAtsBrowserSession(
  params: BrowserRunParams
): Promise<ApplyResult> {
  const {
    supabase,
    launchBrowser,
    ats,
    applicationId,
    userId,
    applyUrl,
    profileContext,
    answers,
    job,
    resumePdfPath,
    runStartedAt,
    reviewBeforeSubmit,
    reviewApproved,
  } = params;

  let attemptsRemaining = 2;
  let lastError: unknown = null;

  while (attemptsRemaining > 0) {
    attemptsRemaining--;
    let browser: Browser | null = null;
    let overallTimeoutTimer: NodeJS.Timeout | null = null;

    try {
      browser = await launchBrowser();
      const context = await browser.newContext();
      context.setDefaultTimeout(30_000);
      context.setDefaultNavigationTimeout(30_000);

      const timeoutPromise = new Promise<never>((_, reject) => {
        overallTimeoutTimer = setTimeout(async () => {
          try {
            await browser?.close();
          } catch {}
          reject(new Error("Overall 5-minute limit exceeded for apply job."));
        }, 300_000);
      });

      const page = await context.newPage();
      const captureScreenshot = async (
        stepName: "filled" | "submitted"
      ): Promise<string> => {
        const screenshotBuf = await page.screenshot({ fullPage: true });
        const storagePath = `${userId}/${applicationId}/${stepName}.png`;
        await supabase.storage
          .from("screenshots")
          .upload(storagePath, screenshotBuf, {
            contentType: "image/png",
            upsert: true,
          });
        return storagePath;
      };

      const handlerOptions = {
        page,
        url: applyUrl,
        profile: {
          ...profileContext,
          inbox_alias: profileContext.inbox_alias ?? "",
        },
        answers,
        job,
        resumePdfPath,
        captureScreenshot,
        userId,
        runStartedAt,
        reviewBeforeSubmit,
        reviewApproved,
        supabaseClient: supabase,
      };

      const runPromise =
        ats === "greenhouse"
          ? applyGreenhouse(handlerOptions)
          : ats === "lever"
            ? applyLever(handlerOptions)
            : applyAshby(handlerOptions);

      return await Promise.race([runPromise, timeoutPromise]);
    } catch (err) {
      lastError = err;
      const errMsg = err instanceof Error ? err.message : String(err);
      const isTimeout =
        errMsg.toLowerCase().includes("timeout") ||
        errMsg.toLowerCase().includes("timed out");

      if (isTimeout && attemptsRemaining > 0) {
        console.warn("[apply-job] Action timeout encountered. Retrying once...");
        await logApplyEvent(
          userId,
          "apply_timeout_retry",
          {
            application_id: applicationId,
            error: errMsg,
          },
          supabase
        );
        continue;
      }
      break;
    } finally {
      if (overallTimeoutTimer) {
        clearTimeout(overallTimeoutTimer);
      }
      if (browser) {
        try {
          await browser.close();
        } catch {}
      }
    }
  }

  throw lastError ?? new Error("Apply job failed without result");
}
