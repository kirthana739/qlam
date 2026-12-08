import { PDFParse } from "pdf-parse";
import {
  generateJSON,
  ResumeDataSchema,
  PARSE_RESUME_SYSTEM_PROMPT,
  buildParseResumePrompt,
  type Json,
  type ResumeData,
} from "@qlam/core";
import {
  requireAuthenticatedUser,
  type ApplicationRouteDeps,
  type HandlerResponse,
} from "../applications/common";

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB

export interface ResumeUploadDeps extends ApplicationRouteDeps {
  extractTextFn?: (buffer: Buffer) => Promise<string>;
  generateJsonFn?: (opts: {
    system?: string;
    prompt: string;
    schema: typeof ResumeDataSchema;
  }) => Promise<ResumeData>;
}

async function defaultExtractPdfText(buffer: Buffer): Promise<string> {
  const parser = new PDFParse({ data: buffer });
  try {
    const textResult = await parser.getText();
    return textResult.text.trim();
  } finally {
    await parser.destroy();
  }
}

export async function handleResumePost(
  request: Request,
  deps: ResumeUploadDeps
): Promise<HandlerResponse> {
  const auth = await requireAuthenticatedUser(deps.authClient);
  if (!auth.ok) return auth.response;

  const userId = auth.userId;
  const { authClient, serviceClient } = deps;
  const extractText = deps.extractTextFn ?? defaultExtractPdfText;
  const generateJsonFn = deps.generateJsonFn ?? generateJSON;

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return { status: 400, body: { error: "Invalid multipart form payload." } };
  }

  try {
    const file = formData.get("file");
    if (!file || !(file instanceof File)) {
      return { status: 400, body: { error: "A valid PDF file is required" } };
    }

    const isPdf =
      file.type === "application/pdf" ||
      file.name.toLowerCase().endsWith(".pdf");

    if (!isPdf) {
      return { status: 400, body: { error: "Only PDF files are supported" } };
    }

    if (file.size > MAX_FILE_SIZE) {
      return { status: 400, body: { error: "File exceeds 10 MB limit" } };
    }

    // Upload to private resumes bucket strictly under <user_id>/
    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const sanitizedName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_") || "resume.pdf";
    const filePath = `${userId}/${Date.now()}-${sanitizedName}`;

    const { error: uploadError } = await authClient.storage
      .from("resumes")
      .upload(filePath, buffer, {
        contentType: "application/pdf",
        upsert: false,
      });

    if (uploadError) {
      console.error("[api/resume] Storage upload failed:", uploadError.message);
      return { status: 500, body: { error: "Storage upload failed." } };
    }

    const extractedText = await extractText(buffer);
    if (!extractedText) {
      return {
        status: 400,
        body: {
          error:
            "Could not extract text from PDF. Please make sure the resume contains readable text rather than only scanned images.",
        },
      };
    }

    const prompt = buildParseResumePrompt(extractedText);
    const parsedResume = await generateJsonFn({
      system: PARSE_RESUME_SYSTEM_PROMPT,
      prompt,
      schema: ResumeDataSchema,
    });

    // Clear previous default flags for this user
    const { error: resetError } = await serviceClient
      .from("resumes")
      .update({ is_default: false })
      .eq("user_id", userId)
      .eq("is_default", true);

    if (resetError) {
      console.error("[api/resume] Failed to reset previous default resume:", resetError.message);
      return { status: 500, body: { error: "Failed to save resume." } };
    }

    // Insert new resume row using service-role client
    const { data: insertedRows, error: insertError } = await serviceClient
      .from("resumes")
      .insert({
        user_id: userId,
        file_path: filePath,
        parsed: parsedResume as unknown as Json,
        is_default: true,
      })
      .select("*");

    if (insertError || !insertedRows || insertedRows.length === 0) {
      console.error("[api/resume] Database insert failed:", insertError?.message ?? "empty");
      return { status: 500, body: { error: "Failed to save resume." } };
    }

    const resumeRow = insertedRows[0];

    // Prefill editable profile fields using service-role client
    const profileUpdates: {
      name?: string | null;
      phone?: string | null;
      city?: string | null;
      links?: Json;
    } = {};

    if (parsedResume.basics.name) profileUpdates.name = parsedResume.basics.name;
    if (parsedResume.basics.phone) profileUpdates.phone = parsedResume.basics.phone;
    if (parsedResume.basics.location?.city) {
      profileUpdates.city = parsedResume.basics.location.city;
    }
    if (parsedResume.basics.links && parsedResume.basics.links.length > 0) {
      profileUpdates.links = parsedResume.basics.links as unknown as Json;
    }

    if (Object.keys(profileUpdates).length > 0) {
      const { data: updatedProfiles, error: profileError } = await serviceClient
        .from("profiles")
        .update(profileUpdates)
        .eq("user_id", userId)
        .select("id");

      if (profileError) {
        console.error("[api/resume] Failed to prefill profile:", profileError.message);
        return { status: 500, body: { error: "Failed to update profile." } };
      }

      if (!updatedProfiles || updatedProfiles.length === 0) {
        return { status: 409, body: { error: "Profile could not be updated." } };
      }
    }

    return {
      status: 200,
      body: {
        success: true,
        resume: resumeRow,
        parsed: parsedResume,
      },
    };
  } catch (error) {
    console.error(
      "[api/resume] Unexpected error:",
      error instanceof Error ? error.message : error
    );
    return { status: 500, body: { error: "Failed to process resume." } };
  }
}
