import { InboxClient } from "@/components/inbox/inbox-client";

export const dynamic = "force-dynamic";

export default function InboxPage() {
  const inboxDomain = process.env.QLAM_INBOX_DOMAIN || "mail.qlam.app";
  return <InboxClient inboxDomain={inboxDomain} />;
}
