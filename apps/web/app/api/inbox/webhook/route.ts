import { NextResponse, type NextRequest } from "next/server";
import { handleInboundWebhookRequest } from "@qlam/inbox";
import { createServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const secret = process.env.INBOUND_WEBHOOK_SECRET;
  if (!secret || !secret.trim()) {
    return NextResponse.json(
      { error: "Inbound webhook secret is not configured." },
      { status: 500 }
    );
  }

  const supabase = createServiceClient();
  const result = await handleInboundWebhookRequest(request, {
    secret,
    supabase,
    inboxDomain: process.env.QLAM_INBOX_DOMAIN,
  });

  return NextResponse.json(result.body, { status: result.status });
}
