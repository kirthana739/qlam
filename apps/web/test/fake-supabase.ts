import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@qlam/core";

export interface FakeApplicationRow {
  id: string;
  user_id: string;
  job_id: string;
  tailored_resume_id: string | null;
  run_status: string;
  stage: string;
  mode: string;
  attempts: number;
  error: string | null;
  needs_user_reason: string | null;
  filled_fields: Record<string, string>;
  screenshot_paths: string[];
  confirmation_text: string | null;
  submitted_at: string | null;
  dry_run: boolean;
  review_approved: boolean;
  completed_by_user: boolean;
}

export interface FakeMatchRow {
  id: string;
  user_id: string;
  job_id: string;
  status: string;
  score?: number;
  reasons?: Record<string, unknown>;
}

export interface FakeProfileRow {
  id: string;
  user_id: string;
  name: string | null;
  phone: string | null;
  city: string | null;
  links: unknown;
  work_authorization: string | null;
  needs_sponsorship: boolean;
  preferences: Record<string, unknown>;
  embedding: string | null;
}

export interface FakeResumeRow {
  id: string;
  user_id: string;
  file_path: string;
  parsed: Record<string, unknown>;
  is_default: boolean;
}

export interface FakeTailoredRow {
  id: string;
  user_id: string;
  job_id?: string;
  base_resume_id?: string;
  content?: Record<string, unknown>;
  pdf_path: string | null;
  approved?: boolean;
  truth_check_ok?: boolean;
}

export interface FakeAnswerRow {
  user_id: string;
  question_key: string;
  question_text: string;
  answer: string;
  source: string;
  embedding: string | null;
}

export interface FakeEventRow {
  user_id: string;
  type: string;
  data: Record<string, unknown>;
}

export interface FakeDbState {
  jobs: Array<{ id: string }>;
  applications: FakeApplicationRow[];
  matches: FakeMatchRow[];
  answers: FakeAnswerRow[];
  events: FakeEventRow[];
  tailoredResumes: FakeTailoredRow[];
  profiles?: FakeProfileRow[];
  resumes?: FakeResumeRow[];
  uploadedPaths?: string[];
  matchedJobsRpcResult?: Array<Record<string, unknown>>;
  failApplicationUpdateWith?: string;
  failMatchUpdateWith?: string;
  failEventInsertWith?: string;
  simulateConcurrentStateChangeOnUpdate?: boolean;
  simulateZeroRowUpdateTables?: string[];
}

type Filter =
  | { type: "eq"; col: string; val: unknown }
  | { type: "in"; col: string; vals: unknown[] };

function matchesFilters(row: Record<string, unknown>, filters: Filter[]): boolean {
  return filters.every((f) => {
    if (f.type === "eq") return row[f.col] === f.val;
    return f.vals.includes(row[f.col]);
  });
}

export function createFakeAuthClient(userId: string | null, db: FakeDbState): SupabaseClient<Database> {
  const serviceLike = createFakeServiceClient(db, userId);
  const client = {
    auth: {
      getUser: async () => ({
        data: { user: userId ? { id: userId } : null },
        error: null,
      }),
    },
    from: serviceLike.from,
    storage: {
      from: (bucket: string) => ({
        createSignedUrl: async (path: string) => ({
          data: { signedUrl: `https://signed.example/${bucket}/${path}` },
          error: null,
        }),
        upload: async (path: string) => {
          db.uploadedPaths?.push(path);
          return { data: { path }, error: null };
        },
      }),
    },
  };
  return client as unknown as SupabaseClient<Database>;
}

export function createFakeServiceClient(
  db: FakeDbState,
  enforceUserId?: string | null
): SupabaseClient<Database> {
  let seq = 100;

  function getTableRows(table: string): Array<Record<string, unknown>> {
    if (table === "jobs") return db.jobs as unknown as Array<Record<string, unknown>>;
    if (table === "applications") return db.applications as unknown as Array<Record<string, unknown>>;
    if (table === "matches") return db.matches as unknown as Array<Record<string, unknown>>;
    if (table === "answers") return db.answers as unknown as Array<Record<string, unknown>>;
    if (table === "events") return db.events as unknown as Array<Record<string, unknown>>;
    if (table === "tailored_resumes") return db.tailoredResumes as unknown as Array<Record<string, unknown>>;
    if (table === "profiles") return (db.profiles ?? []) as unknown as Array<Record<string, unknown>>;
    if (table === "resumes") return (db.resumes ?? []) as unknown as Array<Record<string, unknown>>;
    return [];
  }

  function makeQuery(table: string) {
    const filters: Filter[] = [];
    let mode: "select" | "insert" | "update" | "upsert" = "select";
    let payload: Record<string, unknown> | null = null;
    let shouldSelectAfterWrite = false;

    const execute = async (): Promise<{
      data: Array<Record<string, unknown>> | null;
      error: { message: string; code?: string } | null;
    }> => {
      if (enforceUserId !== undefined && !enforceUserId) {
        return { data: null, error: { message: "RLS denied" } };
      }

      if (mode === "select") {
        const effective =
          enforceUserId && table !== "jobs"
            ? [...filters, { type: "eq" as const, col: "user_id", val: enforceUserId }]
            : filters;
        const rows = getTableRows(table).filter((r) => matchesFilters(r, effective));
        return { data: rows.map((r) => ({ ...r })), error: null };
      }

      if (mode === "insert" && payload) {
        if (table === "events" && db.failEventInsertWith) {
          return { data: null, error: { message: db.failEventInsertWith } };
        }
        const row: Record<string, unknown> = {
          id: payload.id ?? `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`,
          attempts: 0,
          filled_fields: {},
          screenshot_paths: [],
          confirmation_text: null,
          tailored_resume_id: null,
          ...payload,
        };
        if (table === "applications") {
          const dup = db.applications.find((a) => a.user_id === row.user_id && a.job_id === row.job_id);
          if (dup) return { data: null, error: { message: "duplicate key", code: "23505" } };
          db.applications.push(row as unknown as FakeApplicationRow);
        } else if (table === "events") {
          db.events.push(row as unknown as FakeEventRow);
        } else if (table === "resumes") {
          db.resumes?.push(row as unknown as FakeResumeRow);
        }
        return { data: shouldSelectAfterWrite ? [{ ...row }] : null, error: null };
      }

      if (mode === "upsert" && payload) {
        if (table === "answers") {
          const existing = db.answers.find(
            (a) => a.user_id === payload?.user_id && a.question_key === payload?.question_key
          );
          if (existing) {
            Object.assign(existing, payload);
            return { data: [{ ...existing }], error: null };
          }
          db.answers.push(payload as unknown as FakeAnswerRow);
          return { data: [{ ...payload }], error: null };
        }
        if (table === "matches") {
          const existing = db.matches.find(
            (m) => m.user_id === payload?.user_id && m.job_id === payload?.job_id
          );
          if (existing) {
            Object.assign(existing, payload);
            return { data: shouldSelectAfterWrite ? [{ ...existing }] : null, error: null };
          }
          const created = {
            id: `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`,
            ...payload,
          } as unknown as FakeMatchRow;
          db.matches.push(created);
          return { data: shouldSelectAfterWrite ? [{ ...created }] : null, error: null };
        }
        return { data: null, error: null };
      }

      if (mode === "update" && payload) {
        if (table === "applications" && db.failApplicationUpdateWith) {
          return { data: null, error: { message: db.failApplicationUpdateWith } };
        }
        if (table === "matches" && db.failMatchUpdateWith) {
          return { data: null, error: { message: db.failMatchUpdateWith } };
        }
        if (
          (table === "applications" && db.simulateConcurrentStateChangeOnUpdate) ||
          db.simulateZeroRowUpdateTables?.includes(table)
        ) {
          return { data: [], error: null };
        }
        const rows = getTableRows(table).filter((r) => matchesFilters(r, filters));
        for (const r of rows) {
          Object.assign(r, payload);
        }
        return { data: shouldSelectAfterWrite ? rows.map((r) => ({ ...r })) : null, error: null };
      }

      return { data: null, error: null };
    };

    const builder = {
      select: () => {
        if (mode !== "select") shouldSelectAfterWrite = true;
        return builder;
      },
      insert: (row: Record<string, unknown>) => {
        mode = "insert";
        payload = row;
        return builder;
      },
      update: (patch: Record<string, unknown>) => {
        mode = "update";
        payload = patch;
        return builder;
      },
      upsert: (row: Record<string, unknown>) => {
        mode = "upsert";
        payload = row;
        return builder;
      },
      eq: (col: string, val: unknown) => {
        filters.push({ type: "eq", col, val });
        return builder;
      },
      in: (col: string, vals: unknown[]) => {
        filters.push({ type: "in", col, vals });
        return builder;
      },
      order: () => builder,
      limit: () => builder,
      maybeSingle: async () => {
        const res = await execute();
        return { data: res.data?.[0] ?? null, error: res.error };
      },
      single: async () => {
        const res = await execute();
        const first = res.data?.[0] ?? null;
        return { data: first, error: res.error ?? (first ? null : { message: "No rows" }) };
      },
      then: (
        onFulfilled?: (val: {
          data: Array<Record<string, unknown>> | null;
          error: { message: string; code?: string } | null;
        }) => unknown,
        onRejected?: (err: unknown) => unknown
      ) => execute().then(onFulfilled, onRejected),
    };
    return builder;
  }

  return {
    from: (table: string) => makeQuery(table),
    rpc: async (fn: string) => {
      if (fn === "match_jobs") return { data: db.matchedJobsRpcResult ?? [], error: null };
      if (fn === "get_daily_scoring_count") return { data: 0, error: null };
      if (fn === "increment_daily_scoring") return { data: 1, error: null };
      return { data: null, error: null };
    },
  } as unknown as SupabaseClient<Database>;
}
