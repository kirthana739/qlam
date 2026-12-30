import test, { describe } from "node:test";
import assert from "node:assert/strict";
import type { PgBoss } from "pg-boss";
import {
  checkQueuedApplications,
  recoverStaleRunningApplications,
  STALE_RUNNING_ERROR,
} from "../src/apply/dispatcher.js";
import {
  createFakeLifecycleSupabase,
  makeLifecycleState,
} from "./helpers/fake-lifecycle-supabase.js";

describe("Dispatcher stale running recovery", () => {
  test("recoverStaleRunningApplications marks Dec 3 stale running rows failed and leaves active/queued untouched", async () => {
    const state = makeLifecycleState("https://stripe.com/jobs/listing/software-engineer/12345");
    state.applications = [
      {
        ...state.applications[0]!,
        id: "app-stale-dec3",
        run_status: "running",
        updated_at: "2026-12-03T10:00:00.000Z",
      },
      {
        ...state.applications[0]!,
        id: "app-fresh-running",
        run_status: "running",
        updated_at: "2026-12-30T08:58:00.000Z",
      },
      {
        ...state.applications[0]!,
        id: "app-queued",
        run_status: "queued",
        updated_at: "2026-12-30T08:59:00.000Z",
      },
    ];
    const supabase = createFakeLifecycleSupabase(state);
    const now = new Date("2026-12-30T09:00:00.000Z");

    const recoveredCount = await recoverStaleRunningApplications(supabase, { now });

    assert.equal(recoveredCount, 1);
    assert.equal(state.applications[0]?.run_status, "failed");
    assert.equal(state.applications[0]?.error, STALE_RUNNING_ERROR);
    assert.equal(state.applications[1]?.run_status, "running");
    assert.equal(state.applications[2]?.run_status, "queued");
    assert.equal(state.events.length, 1);
    assert.equal(state.events[0]?.type, "apply_failed");
    assert.equal(state.events[0]?.data.reason, "stale_running_recovered");
  });

  test("checkQueuedApplications recovers stale running rows without auto-requeueing them and enqueues queued rows", async () => {
    const state = makeLifecycleState("https://boards.greenhouse.io/figma/jobs/999");
    state.applications = [
      {
        ...state.applications[0]!,
        id: "app-stale",
        run_status: "running",
        updated_at: "2026-12-03T10:00:00.000Z",
      },
      {
        ...state.applications[0]!,
        id: "app-queued",
        run_status: "queued",
        updated_at: "2026-12-30T08:59:30.000Z",
      },
    ];
    const supabase = createFakeLifecycleSupabase(state);
    const sentJobs: Array<{ queue: string; data: Record<string, unknown> }> = [];
    const fakeBoss = {
      send: async (queue: string, data: Record<string, unknown>) => {
        sentJobs.push({ queue, data });
        return "boss-job-1";
      },
    } as unknown as PgBoss;

    await checkQueuedApplications(fakeBoss, {
      supabaseClient: supabase,
      now: new Date("2026-12-30T09:00:00.000Z"),
    });

    assert.equal(state.applications[0]?.run_status, "failed");
    assert.equal(sentJobs.length, 1);
    assert.equal(sentJobs[0]?.queue, "apply");
    assert.equal(sentJobs[0]?.data.applicationId, "app-queued");
  });
});
