import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { handleMatchPost } from "@/lib/matching/match";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const authClient = await createClient();
  const serviceClient = createServiceClient();
  const result = await handleMatchPost(request, { authClient, serviceClient });
  return NextResponse.json(result.body, { status: result.status });
}
