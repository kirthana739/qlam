import type { SupabaseClient } from "@supabase/supabase-js";
import { sanitizeEventData, type Database } from "@qlam/core";
import { getServiceClient } from "../utils/supabase.js";

export { sanitizeEventData };

/**
 * Logs structured events to public.events without exposing PII.
 */
export async function logApplyEvent(
  userId: string,
  type: string,
  data: Record<string, unknown>,
  supabaseClient?: SupabaseClient<Database>
): Promise<void> {
  try {
    const supabase = supabaseClient ?? getServiceClient();
    const cleanData = sanitizeEventData(data);
    await supabase.from("events").insert({
      user_id: userId,
      type,
      data: cleanData,
    });
  } catch (err) {
    console.error(`[apply-job] Failed to log event "${type}":`, err instanceof Error ? err.message : err);
  }
}
