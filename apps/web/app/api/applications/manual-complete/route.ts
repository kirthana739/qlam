import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { handleManualCompletePost } from "@/lib/applications/manual-complete";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const authClient = await createClient();
  const serviceClient = createServiceClient();
  const result = await handleManualCompletePost(request, { authClient, serviceClient });
  return NextResponse.json(result.body, { status: result.status });
}
