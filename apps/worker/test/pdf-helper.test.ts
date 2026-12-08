import test, { describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@qlam/core";
import {
  downloadTailoredPdf,
  downloadUserResumeFile,
  isOwnerResumeFilePath,
  isOwnerTailoredPdfPath,
} from "../src/apply/pdf-helper.js";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const JOB_1 = "33333333-3333-4333-8333-333333333333";

function makePdfSupabase(opts: {
  pdfPath: string | null;
  onDownload?: (path: string) => void;
}): SupabaseClient<Database> {
  const filters: Array<[string, unknown]> = [];
  const query = {
    select: () => query,
    eq: (col: string, val: unknown) => {
      filters.push([col, val]);
      return query;
    },
    order: () => query,
    limit: () => query,
    maybeSingle: async () => {
      const userFilter = filters.find(([col]) => col === "user_id");
      if (!userFilter || userFilter[1] !== USER_A) {
        return { data: null, error: null };
      }
      return {
        data: opts.pdfPath ? { pdf_path: opts.pdfPath } : null,
        error: null,
      };
    },
  };

  return {
    from: () => query,
    storage: {
      from: () => ({
        download: async (filePath: string) => {
          opts.onDownload?.(filePath);
          return {
            data: new Blob(["%PDF-1.4 mock"], { type: "application/pdf" }),
            error: null,
          };
        },
      }),
    },
  } as unknown as SupabaseClient<Database>;
}

describe("pdf-helper owner folder verification", () => {
  test("isOwnerResumeFilePath allows only owner's <user_id>/... paths", () => {
    assert.equal(isOwnerResumeFilePath(`${USER_A}/1700-resume.pdf`, USER_A), true);
    assert.equal(isOwnerResumeFilePath(`${USER_B}/1700-resume.pdf`, USER_A), false);
    assert.equal(isOwnerResumeFilePath(`${USER_A}-evil/resume.pdf`, USER_A), false);
    assert.equal(isOwnerResumeFilePath(`${USER_A}/../${USER_B}/resume.pdf`, USER_A), false);
    assert.equal(isOwnerResumeFilePath(`/${USER_A}/resume.pdf`, USER_A), false);
    assert.equal(isOwnerResumeFilePath(`${USER_A}\\resume.pdf`, USER_A), false);
    assert.equal(isOwnerResumeFilePath(`${USER_A}/`, USER_A), false);
    assert.equal(isOwnerResumeFilePath("", USER_A), false);
  });

  test("isOwnerTailoredPdfPath allows tailored/<user_id>/... and <user_id>/... only", () => {
    assert.equal(isOwnerTailoredPdfPath(`tailored/${USER_A}/${JOB_1}.pdf`, USER_A), true);
    assert.equal(isOwnerTailoredPdfPath(`${USER_A}/resume.pdf`, USER_A), true);
    assert.equal(isOwnerTailoredPdfPath(`tailored/${USER_B}/${JOB_1}.pdf`, USER_A), false);
    assert.equal(
      isOwnerTailoredPdfPath(`tailored/${USER_A}/../${USER_B}/${JOB_1}.pdf`, USER_A),
      false
    );
  });

  test("downloadUserResumeFile refuses paths outside owner's user_id folder without calling storage.download", async () => {
    let downloadCalled = false;
    const supabase = makePdfSupabase({
      pdfPath: null,
      onDownload: () => {
        downloadCalled = true;
      },
    });

    await assert.rejects(
      () => downloadUserResumeFile(supabase, USER_A, `${USER_B}/secret.pdf`),
      /Refusing to download resume file outside owner folder/
    );
    await assert.rejects(
      () => downloadUserResumeFile(supabase, USER_A, `${USER_A}/../${USER_B}/secret.pdf`),
      /Refusing to download resume file outside owner folder/
    );
    assert.equal(downloadCalled, false);

    const tempPath = await downloadUserResumeFile(
      supabase,
      USER_A,
      `${USER_A}/1700-my-resume.pdf`
    );
    assert.equal(downloadCalled, true);
    assert.ok(tempPath);
    if (tempPath && fs.existsSync(tempPath)) {
      fs.unlinkSync(tempPath);
    }
  });

  test("downloadTailoredPdf refuses pdf_path outside owner's folder and downloads valid owner path", async () => {
    let downloadCalledWith: string | null = null;
    const maliciousSupabase = makePdfSupabase({
      pdfPath: `tailored/${USER_B}/${JOB_1}.pdf`,
      onDownload: (p) => {
        downloadCalledWith = p;
      },
    });

    await assert.rejects(
      () => downloadTailoredPdf(maliciousSupabase, USER_A, JOB_1, "tr-1"),
      /Refusing to download tailored PDF outside owner folder/
    );
    assert.equal(downloadCalledWith, null);

    const validSupabase = makePdfSupabase({
      pdfPath: `tailored/${USER_A}/${JOB_1}.pdf`,
      onDownload: (p) => {
        downloadCalledWith = p;
      },
    });
    const tempPath = await downloadTailoredPdf(validSupabase, USER_A, JOB_1, "tr-1");
    assert.equal(downloadCalledWith, `tailored/${USER_A}/${JOB_1}.pdf`);
    assert.ok(tempPath);
    if (tempPath && fs.existsSync(tempPath)) {
      fs.unlinkSync(tempPath);
    }
  });
});
