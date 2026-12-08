import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { ResumeDataSchema, type ResumeData } from "@qlam/core";
import { handleMatchPost } from "../lib/matching/match";
import { handleMatchPatch } from "../lib/matching/update-match";
import {
  handleApproveTailoredResume,
  handleRestoreTailoredResume,
  handleUpdateTailoredResume,
} from "../lib/tailored-resumes/handlers";
import { handleResumePost } from "../lib/resumes/upload";
import {
  createFakeAuthClient,
  createFakeServiceClient,
  type FakeDbState,
} from "./fake-supabase";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const JOB_1 = "33333333-3333-4333-8333-333333333333";
const MATCH_A = "44444444-4444-4444-8444-444444444444";
const RESUME_A = "55555555-5555-4555-8555-555555555555";
const TAILORED_A = "66666666-6666-4666-8666-666666666666";

const BASE_RESUME: ResumeData = ResumeDataSchema.parse({
  basics: {
    name: "Alice Doe",
    email: "alice@example.com",
    phone: "555-0100",
    location: { city: "Austin", state: "TX", country: "US" },
    links: [{ name: "GitHub", url: "https://github.com/alice" }],
  },
  summary: "TypeScript engineer",
  experience: [
    {
      company: "Acme",
      position: "Software Engineer",
      startDate: "2022-01",
      endDate: "Present",
      highlights: ["Built APIs serving 1000 requests/sec"],
    },
  ],
  education: [{ institution: "UT", degree: "BS CS", startDate: "2018", endDate: "2022" }],
  skills: [{ name: "Languages", keywords: ["TypeScript"] }],
});

function makeJsonReq(body: string, method = "POST"): Request {
  return new Request("http://localhost/api/test", {
    method,
    headers: { "Content-Type": "application/json" },
    body,
  });
}

function makeDb(): FakeDbState {
  return {
    jobs: [{ id: JOB_1 }],
    applications: [],
    matches: [{ id: MATCH_A, user_id: USER_A, job_id: JOB_1, status: "new", reasons: {} }],
    answers: [],
    events: [],
    profiles: [
      {
        id: "77777777-7777-4777-8777-777777777777",
        user_id: USER_A,
        name: "Alice Doe",
        phone: null,
        city: "Austin",
        links: [],
        work_authorization: "Citizen",
        needs_sponsorship: false,
        preferences: { roles: ["Software Engineer"] },
        embedding: null,
      },
    ],
    resumes: [
      {
        id: RESUME_A,
        user_id: USER_A,
        file_path: `${USER_A}/1700-resume.pdf`,
        parsed: BASE_RESUME as unknown as Record<string, unknown>,
        is_default: true,
      },
    ],
    tailoredResumes: [
      {
        id: TAILORED_A,
        user_id: USER_A,
        job_id: JOB_1,
        base_resume_id: RESUME_A,
        content: BASE_RESUME as unknown as Record<string, unknown>,
        pdf_path: `tailored/${USER_A}/${JOB_1}.pdf`,
        approved: false,
        truth_check_ok: true,
      },
    ],
    uploadedPaths: [],
    matchedJobsRpcResult: [
      {
        id: JOB_1,
        company_id: "comp-1",
        company_name: "Beta",
        ats: "greenhouse",
        title: "Senior TypeScript Engineer",
        location: "Remote",
        is_remote: true,
        department: "Eng",
        description_text: "TypeScript role",
        apply_url: "https://boards.greenhouse.io/beta/jobs/1",
        posted_at: "2026-12-01T00:00:00Z",
        similarity: 0.9,
      },
    ],
  };
}

describe("Extended service-role routes security and flows", () => {
  test("PATCH /api/match/[id]: malformed JSON, capped skip_reason, cross-user isolation, and 409", async () => {
    const db = makeDb();
    const depsA = {
      authClient: createFakeAuthClient(USER_A, db),
      serviceClient: createFakeServiceClient(db),
    };
    const depsB = {
      authClient: createFakeAuthClient(USER_B, db),
      serviceClient: createFakeServiceClient(db),
    };

    assert.equal((await handleMatchPatch(makeJsonReq("{bad", "PATCH"), MATCH_A, depsA)).status, 400);
    assert.equal(
      (
        await handleMatchPatch(
          makeJsonReq(JSON.stringify({ status: "saved", user_id: USER_B }), "PATCH"),
          MATCH_A,
          depsA
        )
      ).status,
      400
    );
    assert.equal(
      (
        await handleMatchPatch(
          makeJsonReq(
            JSON.stringify({ status: "skipped", skip_reason: "x".repeat(201) }),
            "PATCH"
          ),
          MATCH_A,
          depsA
        )
      ).status,
      400
    );

    // Cross-user isolation
    assert.equal(
      (
        await handleMatchPatch(
          makeJsonReq(JSON.stringify({ status: "saved" }), "PATCH"),
          MATCH_A,
          depsB
        )
      ).status,
      404
    );
    assert.equal(db.matches[0]?.status, "new");

    // 409 on 0-row update
    db.simulateZeroRowUpdateTables = ["matches"];
    assert.equal(
      (
        await handleMatchPatch(
          makeJsonReq(JSON.stringify({ status: "skipped", skip_reason: "Location" }), "PATCH"),
          MATCH_A,
          depsA
        )
      ).status,
      409
    );
    db.simulateZeroRowUpdateTables = [];

    const ok = await handleMatchPatch(
      makeJsonReq(JSON.stringify({ status: "skipped", skip_reason: "Location" }), "PATCH"),
      MATCH_A,
      depsA
    );
    assert.equal(ok.status, 200);
    assert.equal(db.matches[0]?.status, "skipped");
    assert.equal(db.matches[0]?.reasons?.skip_reason, "Location");
  });

  test("POST /api/match: rejects malformed JSON and extra keys, saves embedding and matches via service role", async () => {
    const db = makeDb();
    const deps = {
      authClient: createFakeAuthClient(USER_A, db),
      serviceClient: createFakeServiceClient(db),
      embedFn: async () => [Array.from({ length: 768 }, () => 0.1)],
      generateJsonFn: async () => ({
        score: 88,
        fits: ["TypeScript"],
        gaps: [],
        dealbreakers: [],
      }),
    };

    assert.equal((await handleMatchPost(makeJsonReq("{bad"), deps)).status, 400);
    assert.equal(
      (await handleMatchPost(makeJsonReq(JSON.stringify({ user_id: USER_B })), deps)).status,
      400
    );

    db.matches = [];
    const ok = await handleMatchPost(new Request("http://localhost/api/match", { method: "POST" }), deps);
    assert.equal(ok.status, 200);
    assert.equal(ok.body.scoredCount, 1);
    assert.ok(db.profiles?.[0]?.embedding);
    assert.equal(db.matches.length, 1);
    assert.equal(db.matches[0]?.score, 88);
  });

  test("tailored_resumes routes: cross-user isolation, malformed JSON, server truthCheck, approve gate, and restore", async () => {
    const db = makeDb();
    const depsA = {
      authClient: createFakeAuthClient(USER_A, db),
      serviceClient: createFakeServiceClient(db),
    };
    const depsB = {
      authClient: createFakeAuthClient(USER_B, db),
      serviceClient: createFakeServiceClient(db),
    };

    // Malformed JSON
    assert.equal(
      (await handleUpdateTailoredResume(makeJsonReq("{bad", "PATCH"), TAILORED_A, depsA)).status,
      400
    );
    assert.equal(
      (await handleApproveTailoredResume(makeJsonReq("{bad"), TAILORED_A, depsA)).status,
      400
    );

    // Cross-user isolation
    assert.equal(
      (
        await handleApproveTailoredResume(
          new Request("http://localhost/api/test", { method: "POST" }),
          TAILORED_A,
          depsB
        )
      ).status,
      404
    );
    assert.equal(
      (
        await handleRestoreTailoredResume(
          new Request("http://localhost/api/test", { method: "POST" }),
          TAILORED_A,
          depsB
        )
      ).status,
      404
    );
    assert.equal(
      (
        await handleUpdateTailoredResume(
          makeJsonReq(JSON.stringify({ content: BASE_RESUME }), "PATCH"),
          TAILORED_A,
          depsB
        )
      ).status,
      404
    );

    // Edit with fabricated skill -> server computes truth_check_ok=false, approved=false, pdf_path=null
    const editedBad: ResumeData = {
      ...BASE_RESUME,
      skills: [{ name: "Languages", category: "", level: "", keywords: ["TypeScript", "Rust"] }],
    };
    const editRes = await handleUpdateTailoredResume(
      makeJsonReq(JSON.stringify({ content: editedBad }), "PATCH"),
      TAILORED_A,
      depsA
    );
    assert.equal(editRes.status, 200);
    assert.equal(editRes.body.truth_check_ok, false);
    assert.equal(db.tailoredResumes[0]?.truth_check_ok, false);
    assert.equal(db.tailoredResumes[0]?.approved, false);
    assert.equal(db.tailoredResumes[0]?.pdf_path, null);

    // Approve refuses when truth_check_ok is false
    const refusedApprove = await handleApproveTailoredResume(
      new Request("http://localhost/api/test", { method: "POST" }),
      TAILORED_A,
      depsA
    );
    assert.equal(refusedApprove.status, 400);
    assert.equal(db.tailoredResumes[0]?.approved, false);

    // Restore sets base content, truth_check_ok=true, approved=true, pdf_path=null
    const restoreRes = await handleRestoreTailoredResume(
      new Request("http://localhost/api/test", { method: "POST" }),
      TAILORED_A,
      depsA
    );
    assert.equal(restoreRes.status, 200);
    assert.equal(db.tailoredResumes[0]?.truth_check_ok, true);
    assert.equal(db.tailoredResumes[0]?.approved, true);
    assert.equal(db.tailoredResumes[0]?.pdf_path, null);

    // Approve succeeds when truth_check_ok is true
    db.tailoredResumes[0]!.approved = false;
    const okApprove = await handleApproveTailoredResume(
      new Request("http://localhost/api/test", { method: "POST" }),
      TAILORED_A,
      depsA
    );
    assert.equal(okApprove.status, 200);
    assert.equal(db.tailoredResumes[0]?.approved, true);
  });

  test("POST /api/resume: uploads under caller user_id folder and writes resumes/profiles via service role", async () => {
    const db = makeDb();
    const deps = {
      authClient: createFakeAuthClient(USER_A, db),
      serviceClient: createFakeServiceClient(db),
      extractTextFn: async () => "Alice Doe resume text",
      generateJsonFn: async () => BASE_RESUME,
    };

    const form = new FormData();
    form.append("file", new File([new Uint8Array([1, 2, 3])], "my resume.pdf", { type: "application/pdf" }));
    const req = new Request("http://localhost/api/resume", { method: "POST", body: form });

    const res = await handleResumePost(req, deps);
    assert.equal(res.status, 200);
    assert.equal(db.uploadedPaths?.length, 1);
    assert.ok(db.uploadedPaths?.[0]?.startsWith(`${USER_A}/`));
    assert.equal(db.resumes?.length, 2);
    assert.equal(db.resumes?.[0]?.is_default, false);
    assert.equal(db.resumes?.[1]?.is_default, true);
    assert.equal(db.resumes?.[1]?.user_id, USER_A);
  });
});
