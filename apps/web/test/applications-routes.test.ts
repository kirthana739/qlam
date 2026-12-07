import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { handleApplyPost } from "../lib/applications/apply";
import { handleAnswerPost } from "../lib/applications/answer";
import { handleReviewPost } from "../lib/applications/review";
import { handleManualCompletePost } from "../lib/applications/manual-complete";
import { handleGetApplicationAssets } from "../lib/applications/assets";
import {
  createFakeAuthClient,
  createFakeServiceClient,
  type FakeDbState,
} from "./fake-supabase";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const JOB_1 = "33333333-3333-4333-8333-333333333333";
const MATCH_A = "44444444-4444-4444-8444-444444444444";
const APP_A = "55555555-5555-4555-8555-555555555555";
const TAILORED_A = "66666666-6666-4666-8666-666666666666";

function makeRequest(body: string, method = "POST", url = "http://localhost/api/test"): Request {
  return new Request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: method === "GET" ? undefined : body,
  });
}

function makeBaseDb(): FakeDbState {
  return {
    jobs: [{ id: JOB_1 }],
    applications: [],
    matches: [{ id: MATCH_A, user_id: USER_A, job_id: JOB_1, status: "new" }],
    answers: [],
    events: [],
    tailoredResumes: [{ id: TAILORED_A, user_id: USER_A, pdf_path: `${USER_A}/resume.pdf` }],
  };
}

describe("Application API route handlers security and flows", () => {
  test("rejects unauthenticated requests with 401 across all routes", async () => {
    const db = makeBaseDb();
    const deps = {
      authClient: createFakeAuthClient(null, db),
      serviceClient: createFakeServiceClient(db),
    };

    const r1 = await handleApplyPost(makeRequest(JSON.stringify({ jobId: JOB_1 })), deps);
    const r2 = await handleReviewPost(makeRequest(JSON.stringify({ applicationId: APP_A })), deps);
    const r3 = await handleAnswerPost(
      makeRequest(
        JSON.stringify({
          applicationId: APP_A,
          answers: [{ question_key: "q1", question_text: "Q1?", answer: "Yes" }],
        })
      ),
      deps
    );
    const r4 = await handleManualCompletePost(
      makeRequest(JSON.stringify({ applicationId: APP_A })),
      deps
    );
    const r5 = await handleGetApplicationAssets(
      makeRequest("", "GET", `http://localhost/api/applications/assets?applicationId=${APP_A}`),
      { authClient: deps.authClient }
    );

    for (const res of [r1, r2, r3, r4, r5]) {
      assert.equal(res.status, 401);
    }
  });

  test("returns 400 on malformed JSON instead of 500", async () => {
    const db = makeBaseDb();
    const deps = {
      authClient: createFakeAuthClient(USER_A, db),
      serviceClient: createFakeServiceClient(db),
    };

    const r1 = await handleApplyPost(makeRequest("{broken"), deps);
    const r2 = await handleReviewPost(makeRequest("{broken"), deps);
    const r3 = await handleAnswerPost(makeRequest("{broken"), deps);
    const r4 = await handleManualCompletePost(makeRequest("{broken"), deps);

    for (const res of [r1, r2, r3, r4]) {
      assert.equal(res.status, 400);
    }
  });

  test("rejects safety fields in request payloads via Zod .strict()", async () => {
    const db = makeBaseDb();
    const deps = {
      authClient: createFakeAuthClient(USER_A, db),
      serviceClient: createFakeServiceClient(db),
    };

    const rApply = await handleApplyPost(
      makeRequest(JSON.stringify({ jobId: JOB_1, dry_run: false, run_status: "submitted" })),
      deps
    );
    const rReview = await handleReviewPost(
      makeRequest(JSON.stringify({ applicationId: APP_A, review_approved: true })),
      deps
    );
    const rAnswer = await handleAnswerPost(
      makeRequest(
        JSON.stringify({
          applicationId: APP_A,
          submitted_at: "2026-01-01T00:00:00Z",
          answers: [{ question_key: "q1", question_text: "Q1?", answer: "Yes" }],
        })
      ),
      deps
    );
    const rManual = await handleManualCompletePost(
      makeRequest(JSON.stringify({ applicationId: APP_A, completed_by_user: true, attempts: 0 })),
      deps
    );

    for (const res of [rApply, rReview, rAnswer, rManual]) {
      assert.equal(res.status, 400);
    }
  });

  test("cross-user isolation: User B cannot read or mutate User A's application", async () => {
    const db = makeBaseDb();
    db.applications.push({
      id: APP_A,
      user_id: USER_A,
      job_id: JOB_1,
      tailored_resume_id: TAILORED_A,
      run_status: "needs_user",
      stage: "applied",
      mode: "manual",
      attempts: 1,
      error: null,
      needs_user_reason: "review",
      filled_fields: { Name: "Alice" },
      screenshot_paths: [`${USER_A}/${APP_A}/filled.png`],
      confirmation_text: null,
      submitted_at: null,
      dry_run: true,
      review_approved: false,
      completed_by_user: false,
    });

    const userBDeps = {
      authClient: createFakeAuthClient(USER_B, db),
      serviceClient: createFakeServiceClient(db),
    };

    const readAssets = await handleGetApplicationAssets(
      makeRequest("", "GET", `http://localhost/api/applications/assets?applicationId=${APP_A}`),
      { authClient: userBDeps.authClient }
    );
    assert.equal(readAssets.status, 404);

    const reviewRes = await handleReviewPost(
      makeRequest(JSON.stringify({ applicationId: APP_A })),
      userBDeps
    );
    assert.equal(reviewRes.status, 404);

    const answerRes = await handleAnswerPost(
      makeRequest(
        JSON.stringify({
          applicationId: APP_A,
          answers: [{ question_key: "q1", question_text: "Q1?", answer: "Hack" }],
        })
      ),
      userBDeps
    );
    assert.equal(answerRes.status, 404);

    const manualRes = await handleManualCompletePost(
      makeRequest(JSON.stringify({ applicationId: APP_A })),
      userBDeps
    );
    assert.equal(manualRes.status, 404);

    // Verify User A's application was untouched
    assert.equal(db.applications[0]?.run_status, "needs_user");
    assert.equal(db.applications[0]?.review_approved, false);
    assert.equal(db.applications[0]?.completed_by_user, false);
    assert.equal(db.answers.length, 0);

    // User A can still read their own assets
    const userAAssets = await handleGetApplicationAssets(
      makeRequest("", "GET", `http://localhost/api/applications/assets?applicationId=${APP_A}`),
      { authClient: createFakeAuthClient(USER_A, db) }
    );
    assert.equal(userAAssets.status, 200);
    assert.equal((userAAssets.body.screenshots as unknown[]).length, 1);
  });

  test("apply flow sets dry_run from server env, updates match, and logs event", async () => {
    const prevDryRun = process.env.DRY_RUN;
    const prevAllowLive = process.env.ALLOW_LIVE_SUBMIT;
    delete process.env.DRY_RUN;
    delete process.env.ALLOW_LIVE_SUBMIT;

    try {
      const db = makeBaseDb();
      const deps = {
        authClient: createFakeAuthClient(USER_A, db),
        serviceClient: createFakeServiceClient(db),
      };

      const res = await handleApplyPost(
        makeRequest(JSON.stringify({ jobId: JOB_1, matchId: MATCH_A })),
        deps
      );
      assert.equal(res.status, 200);
      assert.equal(res.body.status, "queued");
      assert.equal(db.applications.length, 1);
      assert.equal(db.applications[0]?.dry_run, true);
      assert.equal(db.applications[0]?.review_approved, false);
      assert.equal(db.applications[0]?.completed_by_user, false);
      assert.equal(db.matches[0]?.status, "queued");
      assert.equal(db.events[0]?.type, "application_queued");

      // Live mode only when DRY_RUN=false AND ALLOW_LIVE_SUBMIT=true
      process.env.DRY_RUN = "false";
      process.env.ALLOW_LIVE_SUBMIT = "true";
      db.applications[0]!.run_status = "failed";
      const resLive = await handleApplyPost(
        makeRequest(JSON.stringify({ jobId: JOB_1 })),
        deps
      );
      assert.equal(resLive.status, 200);
      assert.equal(db.applications[0]?.dry_run, false);
      assert.equal(db.applications[0]?.run_status, "queued");
    } finally {
      if (prevDryRun === undefined) delete process.env.DRY_RUN;
      else process.env.DRY_RUN = prevDryRun;
      if (prevAllowLive === undefined) delete process.env.ALLOW_LIVE_SUBMIT;
      else process.env.ALLOW_LIVE_SUBMIT = prevAllowLive;
    }
  });

  test("review flow approves needs_user/review and enforces state + 409 on 0-row update", async () => {
    const db = makeBaseDb();
    db.applications.push({
      id: APP_A,
      user_id: USER_A,
      job_id: JOB_1,
      tailored_resume_id: null,
      run_status: "needs_user",
      stage: "applied",
      mode: "manual",
      attempts: 1,
      error: null,
      needs_user_reason: "review",
      filled_fields: {},
      screenshot_paths: [],
      confirmation_text: null,
      submitted_at: null,
      dry_run: true,
      review_approved: false,
      completed_by_user: false,
    });
    const deps = {
      authClient: createFakeAuthClient(USER_A, db),
      serviceClient: createFakeServiceClient(db),
    };

    // Concurrent state change -> 409
    db.simulateConcurrentStateChangeOnUpdate = true;
    const raceRes = await handleReviewPost(
      makeRequest(JSON.stringify({ applicationId: APP_A })),
      deps
    );
    assert.equal(raceRes.status, 409);
    db.simulateConcurrentStateChangeOnUpdate = false;

    // Happy path
    const okRes = await handleReviewPost(
      makeRequest(JSON.stringify({ applicationId: APP_A })),
      deps
    );
    assert.equal(okRes.status, 200);
    assert.equal(db.applications[0]?.run_status, "queued");
    assert.equal(db.applications[0]?.review_approved, true);
    assert.equal(db.applications[0]?.needs_user_reason, null);
    assert.equal(db.events[0]?.type, "application_review_approved");

    // Re-calling review now that run_status is queued -> 400
    const badStateRes = await handleReviewPost(
      makeRequest(JSON.stringify({ applicationId: APP_A })),
      deps
    );
    assert.equal(badStateRes.status, 400);
  });

  test("answer flow saves answers, re-queues needs_user, and handles 409 on 0-row update", async () => {
    const db = makeBaseDb();
    db.applications.push({
      id: APP_A,
      user_id: USER_A,
      job_id: JOB_1,
      tailored_resume_id: null,
      run_status: "needs_user",
      stage: "applied",
      mode: "manual",
      attempts: 1,
      error: null,
      needs_user_reason: "Missing required questions: Years of TS?",
      filled_fields: {},
      screenshot_paths: [],
      confirmation_text: null,
      submitted_at: null,
      dry_run: true,
      review_approved: false,
      completed_by_user: false,
    });
    const deps = {
      authClient: createFakeAuthClient(USER_A, db),
      serviceClient: createFakeServiceClient(db),
      embedFn: async () => [[0.1, 0.2]],
    };

    const payload = JSON.stringify({
      applicationId: APP_A,
      answers: [{ question_key: "years_ts", question_text: "Years of TS?", answer: "5" }],
    });

    db.simulateConcurrentStateChangeOnUpdate = true;
    const raceRes = await handleAnswerPost(makeRequest(payload), deps);
    assert.equal(raceRes.status, 409);
    db.simulateConcurrentStateChangeOnUpdate = false;

    const okRes = await handleAnswerPost(makeRequest(payload), deps);
    assert.equal(okRes.status, 200);
    assert.equal(db.answers.length, 1);
    assert.equal(db.answers[0]?.answer, "5");
    assert.equal(db.applications[0]?.run_status, "queued");
    assert.equal(db.applications[0]?.needs_user_reason, null);
    assert.equal(db.matches[0]?.status, "queued");
    assert.equal(db.events[0]?.type, "application_requeued");
  });

  test("manual-complete flow marks submitted, handles 409, hides raw DB errors, and logs non-fatal failures", async () => {
    const db = makeBaseDb();
    db.applications.push({
      id: APP_A,
      user_id: USER_A,
      job_id: JOB_1,
      tailored_resume_id: null,
      run_status: "needs_user",
      stage: "applied",
      mode: "manual",
      attempts: 1,
      error: null,
      needs_user_reason: "captcha",
      filled_fields: {},
      screenshot_paths: [],
      confirmation_text: null,
      submitted_at: null,
      dry_run: true,
      review_approved: false,
      completed_by_user: false,
    });
    const deps = {
      authClient: createFakeAuthClient(USER_A, db),
      serviceClient: createFakeServiceClient(db),
    };

    // Raw DB error must not leak
    db.failApplicationUpdateWith = "FATAL: relation public.applications secret detail";
    const errRes = await handleManualCompletePost(
      makeRequest(JSON.stringify({ applicationId: APP_A })),
      deps
    );
    assert.equal(errRes.status, 500);
    assert.equal(String(errRes.body.error).includes("secret detail"), false);
    db.failApplicationUpdateWith = undefined;

    // 0-row update -> 409
    db.simulateConcurrentStateChangeOnUpdate = true;
    const raceRes = await handleManualCompletePost(
      makeRequest(JSON.stringify({ applicationId: APP_A })),
      deps
    );
    assert.equal(raceRes.status, 409);
    db.simulateConcurrentStateChangeOnUpdate = false;

    // Non-fatal match/event errors should be logged and not break 200 response
    db.failMatchUpdateWith = "match update failed";
    db.failEventInsertWith = "event insert failed";
    const loggedErrors: string[] = [];
    const origError = console.error;
    console.error = (...args: unknown[]) => {
      loggedErrors.push(args.map(String).join(" "));
    };
    try {
      const okRes = await handleManualCompletePost(
        makeRequest(JSON.stringify({ applicationId: APP_A })),
        deps
      );
      assert.equal(okRes.status, 200);
      assert.equal(db.applications[0]?.run_status, "submitted");
      assert.equal(db.applications[0]?.completed_by_user, true);
      assert.ok(db.applications[0]?.submitted_at);
      assert.ok(loggedErrors.some((l) => l.includes("match update failed")));
      assert.ok(loggedErrors.some((l) => l.includes("event insert failed")));
    } finally {
      console.error = origError;
    }
  });
});
