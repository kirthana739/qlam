import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { handleGetApplicationAssets } from "@/lib/applications/assets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const authClient = await createClient();
  const result = await handleGetApplicationAssets(request, { authClient });
  return NextResponse.json(result.body, { status: result.status });
}
