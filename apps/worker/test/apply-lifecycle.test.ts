import test, { describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runApplyJob } from "../src/apply/apply-job.js";
import {
  createFakeLifecycleSupabase,
  makeLifecycleState,
} from "./helpers/fake-lifecycle-supabase.js";

describe("Apply job lifecycle finalization and error handling", () => {
  test("unsupported custom domain URL (e.g. stripe.com) transitions to needs_user instead of staying running", async () => {
    const prevDryRun = process.env.DRY_RUN;
    const prevAllowLive = process.env.ALLOW_LIVE_SUBMIT;
    delete process.env.DRY_RUN;
    delete process.env.ALLOW_LIVE_SUBMIT;

    try {
      const state = makeLifecycleState("https://stripe.com/jobs/listing/software-engineer/12345");
      const supabase = createFakeLifecycleSupabase(state);
      let browserLaunched = false;
      let pdfDownloaded = false;

      const result = await runApplyJob(
        { applicationId: "app-stripe-1" },
        {
          supabaseClient: supabase,
          launchBrowser: async () => {
            browserLaunched = true;
            throw new Error("Should not launch browser for unsupported URL");
          },
          downloadPdf: async () => {
            pdfDownloaded = true;
            return null;
          },
        }
      );

      assert.equal(browserLaunched, false);
      assert.equal(pdfDownloaded, false);
      assert.equal(result.needsUser, true);
      assert.equal(result.dryRun, true);
      assert.ok(result.needsUserReason?.includes("Unsupported ATS URL"));

      const updatedApp = state.applications[0]!;
      assert.equal(updatedApp.run_status, "needs_user");
      assert.equal(updatedApp.attempts, 1);
      assert.equal(updatedApp.error, null);
      assert.ok(updatedApp.needs_user_reason?.includes("stripe.com"));
      assert.equal(updatedApp.filled_fields["Full Name"], "Ada Lovelace");
      assert.equal(updatedApp.filled_fields["Email"], "ada12345@mail.qlam.app");
      assert.ok(state.events.some((e) => e.type === "apply_started"));
      assert.ok(state.events.some((e) => e.type === "apply_needs_user"));
    } finally {
      if (prevDryRun !== undefined) process.env.DRY_RUN = prevDryRun;
      if (prevAllowLive !== undefined) process.env.ALLOW_LIVE_SUBMIT = prevAllowLive;
    }
  });

  test("pre-loop downloadPdf error after setting running transitions application to failed", async () => {
    const state = makeLifecycleState("https://boards.greenhouse.io/stripe/jobs/12345");
    const supabase = createFakeLifecycleSupabase(state);

    await assert.rejects(
      () =>
        runApplyJob(
          { applicationId: "app-stripe-1" },
          {
            supabaseClient: supabase,
            downloadPdf: async () => {
              throw new Error("Storage download failure");
            },
          }
        ),
      /Storage download failure/
    );

    const updatedApp = state.applications[0]!;
    assert.equal(updatedApp.run_status, "failed");
    assert.equal(updatedApp.error, "Storage download failure");
    assert.ok(state.events.some((e) => e.type === "apply_failed"));
  });

  test("interrupted browser launch transitions application to failed and cleans up temp PDF", async () => {
    const state = makeLifecycleState("https://boards.greenhouse.io/stripe/jobs/12345");
    const supabase = createFakeLifecycleSupabase(state);
    const tempPdf = path.join(os.tmpdir(), `qlam-test-cleanup-${Date.now()}.pdf`);
    fs.writeFileSync(tempPdf, "%PDF-1.4\n%EOF");

    await assert.rejects(
      () =>
        runApplyJob(
          { applicationId: "app-stripe-1" },
          {
            supabaseClient: supabase,
            downloadPdf: async () => tempPdf,
            launchBrowser: async () => {
              throw new Error("Chromium crashed on launch");
            },
          }
        ),
      /Chromium crashed on launch/
    );

    assert.equal(fs.existsSync(tempPdf), false, "Temp PDF must be cleaned up on failure");
    assert.equal(state.applications[0]?.run_status, "failed");
    assert.equal(state.applications[0]?.error, "Chromium crashed on launch");
  });
});
