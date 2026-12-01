import type { Page } from "playwright";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@qlam/core";
import type { BankAnswer } from "../answerEngine.js";

export { fillIfPresent, selectIfPresent } from "./common.js";

export interface GreenhouseProfileData {
  name?: string | null;
  phone?: string | null;
  city?: string | null;
  links?: Record<string, string> | null;
  work_authorization?: string | null;
  needs_sponsorship?: boolean;
  notice_period_days?: number | null;
  expected_salary?: string | null;
  preferences?: Record<string, unknown> | null;
  skills?: string[];
  experience?: Array<{
    position?: string;
    company?: string;
    startDate?: string;
    endDate?: string;
    description?: string;
  }>;
  education?: Array<{
    institution?: string;
    degree?: string;
    fieldOfStudy?: string;
    graduationDate?: string;
  }>;
  summary?: string;
  inbox_alias: string;
}

export type UserAnswerData = BankAnswer;

export interface ApplyGreenhouseOptions {
  page: Page;
  url: string;
  profile: GreenhouseProfileData;
  answers: UserAnswerData[];
  job?: {
    title: string;
    companyName: string;
    location?: string | null;
    descriptionText?: string | null;
  };
  resumePdfPath: string;
  captureScreenshot: (name: "filled" | "submitted") => Promise<string>;
  embedFn?: (text: string) => Promise<number[]>;
  aiGenerateFn?: (
    prompt: string,
    system?: string
  ) => Promise<{ answer: string; confidence: number; usedFacts: string[] }>;
  userId?: string;
  runStartedAt?: string | Date;
  reviewBeforeSubmit?: boolean;
  reviewApproved?: boolean;
  supabaseClient?: SupabaseClient<Database>;
  otpPollIntervalMs?: number;
  otpMaxWaitMs?: number;
}
