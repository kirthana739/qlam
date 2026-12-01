import test, { describe, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser } from "playwright";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@qlam/core";
import { applyGreenhouse } from "../src/apply/handlers/greenhouse.js";
import { applyLever } from "../src/apply/handlers/lever.js";
import { applyAshby } from "../src/apply/handlers/ashby.js";
import { checkCompanySubmissionLimit } from "../src/apply/rate-limiter.js";
import { pollForOtpCode } from "../src/apply/verification-code.js";
import { sanitizeEventData } from "../src/apply/logger.js";
import { recordApplicationResult } from "../src/apply/result-recorder.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface MockEmailRow {
  id: string;
  user_id?: string;
  otp_code: string;
  text_body?: string;
  read: boolean;
  created_at?: string;
}

function makeEmailSupabase(emails: MockEmailRow[]) {
  let filterUserId: string | null = null;
  let filterRead: boolean | null = null;
  let filterGteCreatedAt: string | null = null;

  const queryObj: any = {
    select: () => queryObj,
    eq: (col: string, val: unknown) => {
      if (col === "user_id" && typeof val === "string") filterUserId = val;
      if (col === "read" && typeof val === "boolean") filterRead = val;
      return queryObj;
    },
    gte: (col: string, val: string) => {
      if (col === "created_at") filterGteCreatedAt = val;
      return queryObj;
    },
    not: () => queryObj,
    order: () => queryObj,
    limit: async () => {
      const filtered = emails.filter((e) => {
        if (filterRead !== null && e.read !== filterRead) return false;
        if (filterUserId !== null && e.user_id && e.user_id !== filterUserId) return false;
        if (filterGteCreatedAt !== null && e.created_at) {
          if (new Date(e.created_at).getTime() < new Date(filterGteCreatedAt).getTime()) {
            return false;
          }
        }
        return Boolean(e.otp_code);
      });
      // Reset per-query filters for subsequent poll iterations
      filterUserId = null;
      filterRead = null;
      filterGteCreatedAt = null;
      return { data: filtered.slice(0, 1), error: null };
    },
  };
  return {
    from: () => ({
      ...queryObj,
      update: (patch: { read?: boolean }) => ({
        eq: async (_col: string, id: string) => {
          const target = emails.find((e) => e.id === id);
          if (target && patch.read !== undefined) target.read = patch.read;
          return { error: null };
        },
      }),
    }),
  } as unknown as SupabaseClient<Database>;
}

describe("Step 7d: Codes, Review, and Safety", () => {
  let server: http.Server;
  let serverUrl: string;
  let browser: Browser;
  let dummyPdfPath: string;

  before(async () => {
    dummyPdfPath = path.join(os.tmpdir(), `test-resume-7d-${Date.now()}.pdf`);
    fs.writeFileSync(dummyPdfPath, "%PDF-1.4\n%EOF");

    server = http.createServer((req, res) => {
      const parsedUrl = new URL(req.url || "/", "http://localhost");
      let fixtureFile = "greenhouse.html";

      if (parsedUrl.pathname.includes("code-post-submit")) {
        fixtureFile = "code-verification-post-submit.html";
      } else if (parsedUrl.pathname.includes("code")) {
        fixtureFile = "code-verification.html";
      } else if (parsedUrl.pathname.includes("review")) {
        fixtureFile = "review-form.html";
      } else if (parsedUrl.pathname.includes("captcha")) {
        fixtureFile = "greenhouse-captcha.html";
      }

      const filePath = path.join(__dirname, "fixtures", fixtureFile);
      if (fs.existsSync(filePath)) {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(fs.readFileSync(filePath));
      } else {
        res.writeHead(404);
        res.end("Not Found");
      }
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address() as { port: number };
        serverUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    browser = await chromium.launch({ headless: true });
  });

  after(async () => {
    if (browser) await browser.close();
    if (server) server.close();
    if (fs.existsSync(dummyPdfPath)) {
      try {
        fs.unlinkSync(dummyPdfPath);
      } catch {}
    }
  });

  test("1. Verification code: polls emails table, receives OTP, types it and continues; never logs code, body, or phone", async () => {
    const page = await browser.newPage();
    const runStartedAt = new Date();
    const secretCode = "849201";
    const secretBody = "Your one-time security code is 849201. Do not share.";
    const secretPhone = "+15550199999";

    // Intercept console logs to verify secret code, body, and phone are never logged
    const logs: string[] = [];
    const origLog = console.log;
    const origInfo = console.info;
    const origWarn = console.warn;
    const origError = console.error;

    const capture = (...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    };

    console.log = capture;
    console.info = capture;
    console.warn = capture;
    console.error = capture;

    try {
      const mockEmails: MockEmailRow[] = [
        {
          id: "e-1",
          user_id: "user-123",
          otp_code: secretCode,
          text_body: secretBody,
          read: false,
          created_at: new Date(runStartedAt.getTime() + 1000).toISOString(),
        },
      ];
      const mockSupabase = makeEmailSupabase(mockEmails);

      const result = await applyGreenhouse({
        page,
        url: `${serverUrl}/code-verification.html`,
        profile: { inbox_alias: "ada.lovelace", name: "Ada Lovelace", phone: secretPhone },
        answers: [],
        resumePdfPath: dummyPdfPath,
        captureScreenshot: async () => "screenshots/proof.png",
        userId: "user-123",
        runStartedAt,
        supabaseClient: mockSupabase,
        otpPollIntervalMs: 20,
        otpMaxWaitMs: 500,
      });

      assert.equal(result.success, true);
      assert.equal(result.needsUser, undefined);
      assert.equal(mockEmails[0].read, true, "Used email must be marked as read");

      const fullLogOutput = logs.join("\n");
      assert.equal(fullLogOutput.includes(secretCode), false, "Secret OTP code leaked!");
      assert.equal(fullLogOutput.includes(secretBody), false, "Secret email body leaked!");
      assert.equal(fullLogOutput.includes(secretPhone), false, "Secret phone number leaked!");

      // Verify event sanitizer also redacts codes, bodies, emails, and phones
      const sanitized = sanitizeEventData({
        otp_code: secretCode,
        text_body: secretBody,
        phone: secretPhone,
        email: "ada.lovelace@mail.qlam.app",
      }) as Record<string, string>;
      assert.equal(sanitized.otp_code, "[REDACTED_CODE]");
      assert.equal(sanitized.text_body, "[REDACTED_BODY]");
      assert.equal(sanitized.phone, "[REDACTED_PHONE]");
      assert.equal(sanitized.email, "[REDACTED_EMAIL]");
    } finally {
      console.log = origLog;
      console.info = origInfo;
      console.warn = origWarn;
      console.error = origError;
      await page.close();
    }
  });

  test("2. Verification code timeout: stops as needs_user with reason verification_code when no OTP arrives", async () => {
    const page = await browser.newPage();
    const runStartedAt = new Date();
    const mockSupabase = makeEmailSupabase([]);

    try {
      const result = await applyGreenhouse({
        page,
        url: `${serverUrl}/code-verification.html`,
        profile: { inbox_alias: "ada.lovelace", name: "Ada Lovelace" },
        answers: [],
        resumePdfPath: dummyPdfPath,
        captureScreenshot: async () => "screenshots/proof.png",
        userId: "user-123",
        runStartedAt,
        supabaseClient: mockSupabase,
        otpPollIntervalMs: 15,
        otpMaxWaitMs: 60,
      });

      assert.equal(result.success, false);
      assert.equal(result.needsUser, true);
      assert.equal(result.needsUserReason, "verification_code");
    } finally {
      await page.close();
    }
  });

  test("3. Review before submit: pauses as needs_user with reason review; approve re-run submits", async () => {
    const page = await browser.newPage();
    try {
      // Run 1: review_before_submit is ON, reviewApproved is false -> pauses as needs_user (review)
      const run1 = await applyGreenhouse({
        page,
        url: `${serverUrl}/review-form.html`,
        profile: { inbox_alias: "ada.lovelace", name: "Ada Lovelace" },
        answers: [],
        resumePdfPath: dummyPdfPath,
        captureScreenshot: async () => "screenshots/filled-proof.png",
        reviewBeforeSubmit: true,
        reviewApproved: false,
      });

      assert.equal(run1.success, false);
      assert.equal(run1.needsUser, true);
      assert.equal(run1.needsUserReason, "review");
      assert.ok(run1.screenshotPaths.length > 0, "Must capture filled form screenshot proof");
      assert.ok(Object.keys(run1.filledFields).length > 0, "Must record filled fields");

      // Run 2: User approves -> reviewApproved is true -> completes cleanly without pausing
      const run2 = await applyGreenhouse({
        page,
        url: `${serverUrl}/review-form.html`,
        profile: { inbox_alias: "ada.lovelace", name: "Ada Lovelace" },
        answers: [],
        resumePdfPath: dummyPdfPath,
        captureScreenshot: async () => "screenshots/filled-proof.png",
        reviewBeforeSubmit: true,
        reviewApproved: true,
      });

      assert.equal(run2.success, true);
      assert.equal(run2.needsUser, undefined);
    } finally {
      await page.close();
    }
  });

  test("4. CAPTCHA detection: stops as needs_user with reason captcha without attempting bypass", async () => {
    const page = await browser.newPage();
    try {
      const result = await applyGreenhouse({
        page,
        url: `${serverUrl}/greenhouse-captcha.html`,
        profile: {
          inbox_alias: "ada.lovelace",
          name: "Ada Lovelace",
          phone: "+15550109988",
        },
        answers: [],
        resumePdfPath: dummyPdfPath,
        captureScreenshot: async () => "screenshots/captcha.png",
      });

      assert.equal(result.success, false);
      assert.equal(result.needsUser, true);
      assert.equal(result.needsUserReason, "captcha");
      assert.equal(result.filledFields["Full Name"], "Ada Lovelace");
      assert.equal(result.filledFields["Email"], "ada.lovelace@mail.qlam.app");
      assert.equal(result.filledFields["Phone"], "+15550109988");
    } finally {
      await page.close();
    }
  });

  test("5. Per-company limit: max 10 submissions per company per hour; extra runs wait and errors fail safe", async () => {
    const companyId = "c0000000-0000-0000-0000-000000000001";

    // Mock Supabase returning currentCount = 10 (limit reached)
    const mockSupabaseAtLimit = {
      rpc: async (_fn: string, _args: { p_company_id: string }) => ({
        data: 10,
        error: null,
      }),
    } as unknown as SupabaseClient<Database>;

    const limitCheck1 = await checkCompanySubmissionLimit(mockSupabaseAtLimit, companyId);
    assert.equal(limitCheck1.allowed, false, "10 submissions should block additional runs");
    assert.equal(limitCheck1.currentCount, 10);

    // Mock Supabase returning currentCount = 9 (under limit)
    const mockSupabaseUnderLimit = {
      rpc: async (_fn: string, _args: { p_company_id: string }) => ({
        data: 9,
        error: null,
      }),
    } as unknown as SupabaseClient<Database>;

    const limitCheck2 = await checkCompanySubmissionLimit(mockSupabaseUnderLimit, companyId);
    assert.equal(limitCheck2.allowed, true, "9 submissions should allow run to proceed");
    assert.equal(limitCheck2.currentCount, 9);

    // Fail-safe check: if RPC and fallback query error, run MUST wait (allowed: false)
    const mockSupabaseError = {
      rpc: async () => ({ data: null, error: { message: "db error" } }),
      from: () => {
        const q: any = {
          select: () => q,
          eq: () => q,
          not: () => q,
          gte: async () => ({ count: null, error: { message: "query error" } }),
        };
        return q;
      },
    } as unknown as SupabaseClient<Database>;

    const limitCheckErr = await checkCompanySubmissionLimit(mockSupabaseError, companyId);
    assert.equal(limitCheckErr.allowed, false, "Limit check errors must fail safe (wait)");

    // Verify recordApplicationResult keeps application in queued state when rateLimited
    let recordedStatus: string | undefined;
    const mockRecorderSupabase = {
      from: () => ({
        update: (patch: { run_status?: string }) => {
          recordedStatus = patch.run_status;
          return { eq: async () => ({ error: null }) };
        },
      }),
    } as unknown as SupabaseClient<Database>;

    await recordApplicationResult(mockRecorderSupabase, "app-1", "user-1", "job-1", {
      success: false,
      dryRun: false,
      rateLimited: true,
      companyId,
      filledFields: {},
      screenshotPaths: [],
    });
    assert.equal(recordedStatus, "queued");
  });

  test("6. Missing inbox_alias: ends run as needs_user with exact message and never puts blank email", async () => {
    const page = await browser.newPage();
    try {
      const result = await applyGreenhouse({
        page,
        url: `${serverUrl}/greenhouse.html`,
        profile: { inbox_alias: "", name: "No Alias Candidate" },
        answers: [],
        resumePdfPath: dummyPdfPath,
        captureScreenshot: async () => "screenshots/proof.png",
      });

      assert.equal(result.success, false);
      assert.equal(result.needsUser, true);
      assert.equal(
        result.needsUserReason,
        "Your Qlam inbox address is missing. We will fix this."
      );
      assert.equal(Object.keys(result.filledFields).length, 0);
    } finally {
      await page.close();
    }
  });

  test("7. Stale or already-read OTP codes are ignored; only unread codes received after runStartedAt are used", async () => {
    const runStartedAt = new Date();
    const oldTime = new Date(runStartedAt.getTime() - 60_000).toISOString();
    const newTime = new Date(runStartedAt.getTime() + 5_000).toISOString();

    const staleAndReadEmails: MockEmailRow[] = [
      {
        id: "e-old",
        user_id: "user-123",
        otp_code: "111111",
        read: false,
        created_at: oldTime,
      },
      {
        id: "e-already-read",
        user_id: "user-123",
        otp_code: "222222",
        read: true,
        created_at: newTime,
      },
    ];

    const supabaseOnlyStale = makeEmailSupabase(staleAndReadEmails);
    const ignoredResult = await pollForOtpCode({
      supabase: supabaseOnlyStale,
      userId: "user-123",
      runStartedAt,
      pollIntervalMs: 15,
      maxWaitMs: 60,
    });
    assert.equal(ignoredResult, null, "Old and already-read OTP codes must be ignored");
    assert.equal(staleAndReadEmails[0].read, false, "Ignored stale email must remain untouched");

    // When a newer unread code is also present, only the new unread code is returned
    const mixedEmails: MockEmailRow[] = [
      ...staleAndReadEmails,
      {
        id: "e-fresh",
        user_id: "user-123",
        otp_code: "999888",
        read: false,
        created_at: newTime,
      },
    ];
    const supabaseMixed = makeEmailSupabase(mixedEmails);
    const freshCode = await pollForOtpCode({
      supabase: supabaseMixed,
      userId: "user-123",
      runStartedAt,
      pollIntervalMs: 15,
      maxWaitMs: 60,
    });
    assert.equal(freshCode, "999888");
    assert.equal(mixedEmails[2].read, true);
  });

  test("8. Post-submit verification code in LIVE mode (DRY_RUN=false AND ALLOW_LIVE_SUBMIT=true) + Lever/Ashby review pause", async () => {
    const page = await browser.newPage();
    const prevDryRun = process.env.DRY_RUN;
    const prevAllowLive = process.env.ALLOW_LIVE_SUBMIT;
    process.env.DRY_RUN = "false";
    process.env.ALLOW_LIVE_SUBMIT = "true";

    try {
      const runStartedAt = new Date();
      const mockEmails: MockEmailRow[] = [
        {
          id: "e-post-1",
          user_id: "user-123",
          otp_code: "731952",
          text_body: "Your verification code is 731952",
          read: false,
          created_at: new Date(runStartedAt.getTime() + 500).toISOString(),
        },
      ];

      const result = await applyGreenhouse({
        page,
        url: `${serverUrl}/code-post-submit.html`,
        profile: { inbox_alias: "ada.lovelace", name: "Ada Lovelace" },
        answers: [],
        resumePdfPath: dummyPdfPath,
        captureScreenshot: async () => "screenshots/proof.png",
        userId: "user-123",
        runStartedAt,
        supabaseClient: makeEmailSupabase(mockEmails),
        otpPollIntervalMs: 20,
        otpMaxWaitMs: 500,
      });

      assert.equal(result.success, true);
      assert.equal(result.dryRun, false);
      assert.equal(mockEmails[0].read, true);
      assert.ok(result.confirmationText?.includes("submitted successfully"));

      // Verify review pause on Lever & Ashby via shared gate helper
      process.env.DRY_RUN = "true";
      delete process.env.ALLOW_LIVE_SUBMIT;

      const leverReview = await applyLever({
        page,
        url: `${serverUrl}/review-form.html`,
        profile: { inbox_alias: "ada.lovelace", name: "Ada Lovelace" },
        answers: [],
        resumePdfPath: dummyPdfPath,
        captureScreenshot: async () => "screenshots/lever-review.png",
        reviewBeforeSubmit: true,
        reviewApproved: false,
      });
      assert.equal(leverReview.needsUser, true);
      assert.equal(leverReview.needsUserReason, "review");

      const ashbyReview = await applyAshby({
        page,
        url: `${serverUrl}/review-form.html`,
        profile: { inbox_alias: "ada.lovelace", name: "Ada Lovelace" },
        answers: [],
        resumePdfPath: dummyPdfPath,
        captureScreenshot: async () => "screenshots/ashby-review.png",
        reviewBeforeSubmit: true,
        reviewApproved: false,
      });
      assert.equal(ashbyReview.needsUser, true);
      assert.equal(ashbyReview.needsUserReason, "review");
    } finally {
      if (prevDryRun !== undefined) process.env.DRY_RUN = prevDryRun;
      else process.env.DRY_RUN = "true";
      if (prevAllowLive !== undefined) process.env.ALLOW_LIVE_SUBMIT = prevAllowLive;
      else delete process.env.ALLOW_LIVE_SUBMIT;
      await page.close();
    }
  });
});
