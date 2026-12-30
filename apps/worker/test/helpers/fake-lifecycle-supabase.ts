import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@qlam/core";

export interface FakeAppRow {
  id: string;
  user_id: string;
  job_id: string;
  tailored_resume_id: string | null;
  run_status: "queued" | "running" | "needs_user" | "submitted" | "failed";
  dry_run: boolean;
  attempts: number;
  error: string | null;
  needs_user_reason: string | null;
  filled_fields: Record<string, string>;
  screenshot_paths: string[];
  submitted_at: string | null;
  review_approved: boolean;
  updated_at: string;
  jobs?: { company_id: string | null };
}

export interface FakeLifecycleState {
  applications: FakeAppRow[];
  jobs: Array<{
    id: string;
    company_id: string | null;
    title: string;
    location: string | null;
    description_text: string | null;
    apply_url: string;
  }>;
  profiles: Array<{
    user_id: string;
    name: string | null;
    phone: string | null;
    city: string | null;
    links: Record<string, string> | null;
    work_authorization: string | null;
    needs_sponsorship: boolean;
    notice_period_days: number | null;
    expected_salary: string | null;
    preferences: Record<string, unknown> | null;
    inbox_alias: string;
  }>;
  tailored_resumes: Array<{
    id: string;
    user_id: string;
    job_id: string;
    pdf_path: string | null;
    created_at: string;
  }>;
  events: Array<{
    user_id: string;
    type: string;
    data: Record<string, unknown>;
  }>;
}

type RowRecord = Record<string, unknown>;

export function createFakeLifecycleSupabase(
  state: FakeLifecycleState
): SupabaseClient<Database> {
  const getTable = (name: string): RowRecord[] => {
    if (name === "applications") return state.applications as unknown as RowRecord[];
    if (name === "jobs") return state.jobs as unknown as RowRecord[];
    if (name === "profiles") return state.profiles as unknown as RowRecord[];
    if (name === "tailored_resumes") return state.tailored_resumes as unknown as RowRecord[];
    if (name === "events") return state.events as unknown as RowRecord[];
    return [];
  };

  const makeQuery = (tableName: string, mode: "select" | "update", patch?: RowRecord) => {
    const eqFilters: Array<[string, unknown]> = [];
    const ltFilters: Array<[string, string]> = [];
    let rowLimit: number | null = null;

    const execute = async (): Promise<{ data: RowRecord[] | null; error: null }> => {
      const matched = getTable(tableName).filter((row) => {
        for (const [col, val] of eqFilters) {
          if (row[col] !== val) return false;
        }
        for (const [col, val] of ltFilters) {
          const current = String(row[col] ?? "");
          if (!(new Date(current).getTime() < new Date(val).getTime())) return false;
        }
        return true;
      });
      const limited = rowLimit !== null ? matched.slice(0, rowLimit) : matched;
      if (mode === "update" && patch) {
        for (const row of limited) {
          Object.assign(row, patch);
        }
      }
      return { data: limited, error: null };
    };

    const builder = {
      select: (_cols?: string) => builder,
      eq: (col: string, val: unknown) => {
        eqFilters.push([col, val]);
        return builder;
      },
      lt: (col: string, val: string) => {
        ltFilters.push([col, val]);
        return builder;
      },
      order: () => builder,
      limit: (n: number) => {
        rowLimit = n;
        return builder;
      },
      async single() {
        const res = await execute();
        return { data: res.data?.[0] ?? null, error: null };
      },
      async maybeSingle() {
        const res = await execute();
        return { data: res.data?.[0] ?? null, error: null };
      },
      then<TResult1 = { data: RowRecord[] | null; error: null }>(
        onfulfilled?: ((value: { data: RowRecord[] | null; error: null }) => TResult1 | PromiseLike<TResult1>) | null
      ) {
        return execute().then(onfulfilled ?? undefined);
      },
    };
    return builder;
  };

  return {
    rpc: async () => ({ data: 0, error: null }),
    from: (tableName: string) => ({
      select: (_cols?: string) => makeQuery(tableName, "select"),
      update: (patch: RowRecord) => makeQuery(tableName, "update", patch),
      insert: async (row: RowRecord) => {
        getTable(tableName).push(row);
        return { data: [row], error: null };
      },
    }),
  } as unknown as SupabaseClient<Database>;
}

export function makeLifecycleState(applyUrl: string): FakeLifecycleState {
  return {
    applications: [
      {
        id: "app-stripe-1",
        user_id: "user-1",
        job_id: "job-stripe-1",
        tailored_resume_id: "tr-1",
        run_status: "queued",
        dry_run: true,
        attempts: 0,
        error: null,
        needs_user_reason: null,
        filled_fields: {},
        screenshot_paths: [],
        submitted_at: null,
        review_approved: false,
        updated_at: "2026-12-03T12:00:00.000Z",
        jobs: { company_id: null },
      },
    ],
    jobs: [
      {
        id: "job-stripe-1",
        company_id: null,
        title: "Software Engineer",
        location: "San Francisco, CA",
        description_text: "Build payments infrastructure.",
        apply_url: applyUrl,
      },
    ],
    profiles: [
      {
        user_id: "user-1",
        name: "Ada Lovelace",
        phone: "+1-555-0100",
        city: "San Francisco, CA",
        links: { linkedin: "https://linkedin.com/in/ada" },
        work_authorization: "Yes",
        needs_sponsorship: false,
        notice_period_days: 14,
        expected_salary: null,
        preferences: {},
        inbox_alias: "ada12345",
      },
    ],
    tailored_resumes: [
      {
        id: "tr-1",
        user_id: "user-1",
        job_id: "job-stripe-1",
        pdf_path: "tailored/user-1/job-stripe-1.pdf",
        created_at: "2026-12-03T11:59:00.000Z",
      },
    ],
    events: [],
  };
}
