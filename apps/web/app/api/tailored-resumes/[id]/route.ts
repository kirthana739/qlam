import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { handleUpdateTailoredResume } from "@/lib/tailored-resumes/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const authClient = await createClient();
  const serviceClient = createServiceClient();
  const result = await handleUpdateTailoredResume(request, id, {
    authClient,
    serviceClient,
  });
  return NextResponse.json(result.body, { status: result.status });
}
