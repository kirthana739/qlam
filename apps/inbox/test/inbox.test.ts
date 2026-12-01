import test, { describe } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@qlam/core";
import {
  MAX_WEBHOOK_BODY_BYTES,
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
  extractInboxAliases,
  extractOtpCode,
  extractPlainText,
  handleInboundWebhookRequest,
  signWebhookPayload,
} from "../src/index.js";
import { pollForOtpCode } from "../../worker/src/apply/verification-code.js";

interface ProfileRecord {
  user_id: string;
  inbox_alias: string;
}

interface StoredEmailRow {
  id: string;
  user_id: string;
  application_id: string | null;
  message_id: string | null;
  from_address: string;
  subject: string;
  text_body: string | null;
  category: string;
  otp_code: string | null;
  read: boolean;
  created_at: string;
}

function makeFakeSupabase(profiles: ProfileRecord[]) {
  const emails: StoredEmailRow[] = [];
  let seq = 1;

  const client = {
    from: (table: string) => {
      if (table === "profiles") {
        let aliasPattern = "";
        const q: any = {
          select: () => q,
          ilike: (_col: string, pattern: string) => {
            aliasPattern = pattern.replace(/\\([%_\\])/g, "$1").toLowerCase();
            return q;
          },
          limit: () => q,
          maybeSingle: async () => {
            const match = profiles.find(
              (p) => p.inbox_alias.toLowerCase() === aliasPattern
            );
            return { data: match || null, error: null };
          },
        };
        return q;
      }

      if (table === "emails") {
        let filterUserId: string | null = null;
        let filterRead: boolean | null = null;
        let filterGteCreatedAt: string | null = null;
        let filterNotNullCol: string | null = null;

        const q: any = {
          select: () => q,
          eq: (col: string, val: unknown) => {
            if (col === "user_id" && typeof val === "string") filterUserId = val;
            if (col === "read" && typeof val === "boolean") filterRead = val;
            return q;
          },
          gte: (col: string, val: string) => {
            if (col === "created_at") filterGteCreatedAt = val;
            return q;
          },
          not: (col: string, op: string, val: unknown) => {
            if (op === "is" && val === null) filterNotNullCol = col;
            return q;
          },
          order: () => q,
          limit: async () => {
            const rows = emails
              .filter((e) => {
                if (filterUserId && e.user_id !== filterUserId) return false;
                if (filterRead !== null && e.read !== filterRead) return false;
                if (
                  filterGteCreatedAt &&
                  new Date(e.created_at).getTime() <
                    new Date(filterGteCreatedAt).getTime()
                ) {
                  return false;
                }
                if (filterNotNullCol === "otp_code" && !e.otp_code) return false;
                return true;
              })
              .sort(
                (a, b) =>
                  new Date(b.created_at).getTime() -
                  new Date(a.created_at).getTime()
              );
            filterUserId = null;
            filterRead = null;
            filterGteCreatedAt = null;
            filterNotNullCol = null;
            return { data: rows.slice(0, 1), error: null };
          },
          upsert: (
            row: Database["public"]["Tables"]["emails"]["Insert"],
            opts?: { onConflict?: string; ignoreDuplicates?: boolean }
          ) => ({
            select: async () => {
              if (
                opts?.onConflict === "message_id" &&
                opts.ignoreDuplicates &&
                row.message_id &&
                emails.some((e) => e.message_id === row.message_id)
              ) {
                return { data: [], error: null };
              }
              const stored: StoredEmailRow = {
                id: `email-${seq++}`,
                user_id: row.user_id,
                application_id: row.application_id ?? null,
                message_id: row.message_id ?? null,
                from_address: row.from_address,
                subject: row.subject,
                text_body: row.text_body ?? null,
                category: row.category ?? "other",
                otp_code: row.otp_code ?? null,
                read: row.read ?? false,
                created_at: row.created_at ?? new Date().toISOString(),
              };
              emails.push(stored);
              return { data: [{ id: stored.id }], error: null };
            },
          }),
          update: (patch: { read?: boolean }) => ({
            eq: async (_col: string, id: string) => {
              const target = emails.find((e) => e.id === id);
              if (target && patch.read !== undefined) target.read = patch.read;
              return { error: null };
            },
          }),
        };
        return q;
      }

      throw new Error(`Unexpected table: ${table}`);
    },
  } as unknown as SupabaseClient<Database>;

  return { client, emails };
}

function makeSignedRequest(
  payload: unknown,
  secret: string,
  timestampSeconds: number = Math.floor(Date.now() / 1000)
): Request {
  const rawBody = typeof payload === "string" ? payload : JSON.stringify(payload);
  const sig = signWebhookPayload(rawBody, timestampSeconds, secret);
  return new Request("http://127.0.0.1:3000/api/inbox/webhook", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      [TIMESTAMP_HEADER]: String(timestampSeconds),
      [SIGNATURE_HEADER]: sig,
    },
    body: rawBody,
  });
}

describe("Step 8: Qlam Inbox", () => {
  const secret = "test-webhook-secret-123456";

  test("1. Valid verification code email: stores in emails, worker polls OTP, never logs code/body/address", async () => {
    const { client, emails } = makeFakeSupabase([
      { user_id: "user-1", inbox_alias: "ada.lovelace" },
    ]);

    const runStartedAt = new Date(Date.now() - 5000);
    const secretCode = "849201";
    const secretFrom = "security@us.greenhouse-mail.io";
    const secretTo = "Ada.Lovelace+greenhouse@MAIL.QLAM.APP";
    const secretBody = `Your Greenhouse security code is ${secretCode}. Valid for 10 minutes.`;

    const logs: string[] = [];
    const origLog = console.log;
    const origInfo = console.info;
    const origWarn = console.warn;
    const origError = console.error;
    const capture = (...args: unknown[]) => logs.push(args.map(String).join(" "));
    console.log = capture;
    console.info = capture;
    console.warn = capture;
    console.error = capture;

    try {
      const req = makeSignedRequest(
        {
          message_id: "msg-valid-otp-1",
          from: secretFrom,
          to: ["other@example.com", secretTo],
          subject: "Greenhouse application verification",
          html: `<script>alert('xss')</script><p>${secretBody}</p>`,
          attachments: [{ filename: "evil.exe", content: "base64" }],
        },
        secret
      );

      const res = await handleInboundWebhookRequest(req, {
        secret,
        supabase: client,
        inboxDomain: "mail.qlam.app",
      });

      assert.equal(res.status, 200);
      assert.equal(res.body.status, "stored");
      assert.equal(res.body.category, "otp");
      assert.equal(res.body.hasOtpCode, true);
      assert.equal(emails.length, 1);
      assert.equal(emails[0]?.user_id, "user-1");
      assert.equal(emails[0]?.application_id, null);
      assert.equal(emails[0]?.otp_code, secretCode);
      assert.equal(emails[0]?.text_body?.includes("<script>"), false);
      assert.equal(emails[0]?.text_body?.includes("alert"), false);

      // Worker polls emails table and consumes the code
      const polled = await pollForOtpCode({
        supabase: client,
        userId: "user-1",
        runStartedAt,
        pollIntervalMs: 10,
        maxWaitMs: 50,
      });

      assert.equal(polled, secretCode);
      assert.equal(emails[0]?.read, true);

      const allLogs = logs.join("\n");
      assert.equal(allLogs.includes(secretCode), false, "OTP code leaked in logs");
      assert.equal(allLogs.includes(secretBody), false, "Email body leaked in logs");
      assert.equal(allLogs.includes(secretFrom), false, "Sender email leaked in logs");
      assert.equal(
        allLogs.toLowerCase().includes("ada.lovelace"),
        false,
        "Recipient email leaked in logs"
      );
    } finally {
      console.log = origLog;
      console.info = origInfo;
      console.warn = origWarn;
      console.error = origError;
    }
  });

  test("2. Email with no code or ambiguous numbers leaves otp_code null", async () => {
    const { client, emails } = makeFakeSupabase([
      { user_id: "user-1", inbox_alias: "ada.lovelace" },
    ]);

    const res = await handleInboundWebhookRequest(
      makeSignedRequest(
        {
          message_id: "msg-no-code-1",
          from: "jobs@acme.com",
          to: "ada.lovelace@mail.qlam.app",
          subject: "Thank you for applying to Acme",
          text: "We received your application in 2026 at 1234 Market St. Call 555-1234 if needed.",
        },
        secret
      ),
      { secret, supabase: client, inboxDomain: "mail.qlam.app" }
    );

    assert.equal(res.status, 200);
    assert.equal(res.body.status, "stored");
    assert.equal(res.body.category, "confirmation");
    assert.equal(res.body.hasOtpCode, false);
    assert.equal(emails.length, 1);
    assert.equal(emails[0]?.otp_code, null);

    // Ambiguous multiple distinct codes near keywords -> null
    assert.equal(
      extractOtpCode("Codes", "Your code is 123456 or backup code 654321"),
      null
    );
  });

  test("3. Duplicate webhook message_id is idempotent and does not create duplicates", async () => {
    const { client, emails } = makeFakeSupabase([
      { user_id: "user-1", inbox_alias: "ada.lovelace" },
    ]);

    const payload = {
      message_id: "msg-dup-1",
      from: "recruiter@company.com",
      to: "ada.lovelace@mail.qlam.app",
      subject: "Interview invitation",
      text: "We would love to schedule a call for an interview next week.",
    };

    const res1 = await handleInboundWebhookRequest(
      makeSignedRequest(payload, secret),
      { secret, supabase: client, inboxDomain: "mail.qlam.app" }
    );
    const res2 = await handleInboundWebhookRequest(
      makeSignedRequest(payload, secret),
      { secret, supabase: client, inboxDomain: "mail.qlam.app" }
    );

    assert.equal(res1.status, 200);
    assert.equal(res1.body.status, "stored");
    assert.equal(res2.status, 200);
    assert.equal(res2.body.status, "duplicate");
    assert.equal(emails.length, 1);
  });

  test("4. Unknown recipient is dropped and not stored", async () => {
    const { client, emails } = makeFakeSupabase([
      { user_id: "user-1", inbox_alias: "ada.lovelace" },
    ]);

    const res = await handleInboundWebhookRequest(
      makeSignedRequest(
        {
          message_id: "msg-unknown-1",
          from: "noreply@employer.com",
          to: "nobody+tag@mail.qlam.app, someone@otherdomain.com",
          subject: "Your verification code is 112233",
          text: "Verification code: 112233",
        },
        secret
      ),
      { secret, supabase: client, inboxDomain: "mail.qlam.app" }
    );

    assert.equal(res.status, 200);
    assert.equal(res.body.status, "ignored");
    assert.equal(emails.length, 0);
  });

  test("5. Bad or missing signature is rejected (401) before JSON parsing", async () => {
    const { client, emails } = makeFakeSupabase([
      { user_id: "user-1", inbox_alias: "ada.lovelace" },
    ]);

    const badSigReq = new Request("http://127.0.0.1:3000/api/inbox/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [TIMESTAMP_HEADER]: String(Math.floor(Date.now() / 1000)),
        [SIGNATURE_HEADER]: "0".repeat(64),
      },
      // Malformed JSON proves signature check runs before JSON.parse
      body: "{not valid json",
    });

    const resBad = await handleInboundWebhookRequest(badSigReq, {
      secret,
      supabase: client,
    });
    assert.equal(resBad.status, 401);
    assert.equal(emails.length, 0);

    const unsignedReq = new Request("http://127.0.0.1:3000/api/inbox/webhook", {
      method: "POST",
      body: JSON.stringify({ message_id: "m1" }),
    });
    const resUnsigned = await handleInboundWebhookRequest(unsignedReq, {
      secret,
      supabase: client,
    });
    assert.equal(resUnsigned.status, 401);
  });

  test("6. Stale webhook timestamp (> 5 minutes old) is rejected (401)", async () => {
    const { client, emails } = makeFakeSupabase([
      { user_id: "user-1", inbox_alias: "ada.lovelace" },
    ]);

    const nowMs = Date.now();
    const staleTs = Math.floor(nowMs / 1000) - 301;
    const req = makeSignedRequest(
      {
        message_id: "msg-stale-ts",
        from: "noreply@employer.com",
        to: "ada.lovelace@mail.qlam.app",
        subject: "Code",
        text: "Your verification code is 556677",
      },
      secret,
      staleTs
    );

    const res = await handleInboundWebhookRequest(req, {
      secret,
      supabase: client,
      nowMs,
    });
    assert.equal(res.status, 401);
    assert.equal(emails.length, 0);
  });

  test("7. Oversized body is rejected (413) before buffering full body", async () => {
    const { client } = makeFakeSupabase([
      { user_id: "user-1", inbox_alias: "ada.lovelace" },
    ]);

    // 7a: Declared Content-Length over cap
    const declaredBigReq = new Request("http://127.0.0.1:3000/api/inbox/webhook", {
      method: "POST",
      headers: {
        "content-length": String(MAX_WEBHOOK_BODY_BYTES + 100),
      },
      body: "small",
    });
    const resDeclared = await handleInboundWebhookRequest(declaredBigReq, {
      secret,
      supabase: client,
    });
    assert.equal(resDeclared.status, 413);

    // 7b: Streaming body exceeding custom cap without Content-Length header
    let chunksPulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksPulled++;
        controller.enqueue(new Uint8Array(64));
      },
    });
    const streamedBigReq = new Request("http://127.0.0.1:3000/api/inbox/webhook", {
      method: "POST",
      duplex: "half",
      body: stream,
    } as RequestInit);

    const resStreamed = await handleInboundWebhookRequest(streamedBigReq, {
      secret,
      supabase: client,
      maxBodyBytes: 100,
    });
    assert.equal(resStreamed.status, 413);
    assert.ok(chunksPulled <= 3, "Stream must abort promptly once cap is exceeded");
  });

  test("8. Stale OTP email (received before runStartedAt) is ignored by pollForOtpCode", async () => {
    const { client, emails } = makeFakeSupabase([
      { user_id: "user-1", inbox_alias: "ada.lovelace" },
    ]);

    const runStartedAt = new Date();
    const staleReceivedAt = new Date(runStartedAt.getTime() - 60_000).toISOString();

    const res = await handleInboundWebhookRequest(
      makeSignedRequest(
        {
          message_id: "msg-old-otp-1",
          from: "noreply@employer.com",
          to: "ada.lovelace@mail.qlam.app",
          subject: "Old security code",
          text: "Your security code is 998877.",
          received_at: staleReceivedAt,
        },
        secret
      ),
      { secret, supabase: client, inboxDomain: "mail.qlam.app" }
    );

    assert.equal(res.status, 200);
    assert.equal(emails.length, 1);

    const code = await pollForOtpCode({
      supabase: client,
      userId: "user-1",
      runStartedAt,
      pollIntervalMs: 10,
      maxWaitMs: 40,
    });

    assert.equal(code, null);
    assert.equal(emails[0]?.read, false);
  });

  test("9. Recipient parsing & HTML script stripping helpers", () => {
    assert.deepEqual(
      extractInboxAliases(
        'Bob <bob@other.com>, "Ada" <Ada.Love+lever@MAIL.QLAM.APP>, ADA.LOVE+ashby@mail.qlam.app',
        "mail.qlam.app"
      ),
      ["ada.love"]
    );

    const cleaned = extractPlainText(
      undefined,
      "<div>Hello<script>stealSecrets()</script><style>.x{}</style><p>Code: <b>1234</b></p></div>"
    );
    assert.equal(cleaned.includes("stealSecrets"), false);
    assert.equal(cleaned.includes("<script"), false);
    assert.ok(cleaned.includes("Code: 1234"));
  });
});
