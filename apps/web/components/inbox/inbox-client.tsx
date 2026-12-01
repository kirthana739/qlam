"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Check,
  Copy,
  Inbox,
  Loader2,
  Mail,
  RefreshCw,
} from "lucide-react";
import type { EmailCategory } from "@qlam/core";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/app-shell/empty-state";
import { createClient } from "@/lib/supabase/client";

interface InboxEmailRow {
  id: string;
  from_address: string;
  subject: string;
  category: EmailCategory;
  created_at: string;
  read: boolean;
}

interface InboxClientProps {
  inboxDomain: string;
}

const CATEGORY_STYLES: Record<EmailCategory, { label: string; className: string }> = {
  otp: {
    label: "Verification",
    className: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30",
  },
  confirmation: {
    label: "Confirmation",
    className: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30",
  },
  interview: {
    label: "Interview",
    className: "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/30",
  },
  rejection: {
    label: "Rejection",
    className: "bg-destructive/10 text-destructive border-destructive/30",
  },
  other: {
    label: "Update",
    className: "bg-muted text-muted-foreground border-border",
  },
};

export function InboxClient({ inboxDomain }: InboxClientProps) {
  const supabase = createClient();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [inboxAddress, setInboxAddress] = useState<string | null>(null);
  const [emails, setEmails] = useState<InboxEmailRow[]>([]);
  const [copied, setCopied] = useState(false);

  const loadInbox = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();

        if (!user) {
          setLoading(false);
          setRefreshing(false);
          return;
        }

        const [profileRes, emailsRes] = await Promise.all([
          supabase
            .from("profiles")
            .select("inbox_alias")
            .eq("user_id", user.id)
            .maybeSingle(),
          supabase
            .from("emails")
            .select("id, from_address, subject, category, created_at, read")
            .eq("user_id", user.id)
            .order("created_at", { ascending: false })
            .limit(50),
        ]);

        if (profileRes.data?.inbox_alias) {
          setInboxAddress(`${profileRes.data.inbox_alias}@${inboxDomain}`);
        }

        if (emailsRes.error) {
          throw emailsRes.error;
        }

        setEmails((emailsRes.data as InboxEmailRow[]) || []);
      } catch (err) {
        console.error("[Inbox] Failed to load inbox:", err instanceof Error ? err.message : err);
        toast.error("Could not load inbox emails.");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [supabase, inboxDomain]
  );

  useEffect(() => {
    loadInbox();
  }, [loadInbox]);

  const handleCopyAddress = async () => {
    if (!inboxAddress) return;
    await navigator.clipboard.writeText(inboxAddress);
    setCopied(true);
    toast.success("Qlam email address copied!");
    setTimeout(() => setCopied(false), 2000);
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-20 gap-3 text-muted-foreground">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
        <p className="text-xs">Loading inbox...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-border/60 pb-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <Inbox className="h-6 w-6 text-primary" /> Qlam Inbox
          </h1>
          <p className="text-xs text-muted-foreground mt-0.5">
            Verification codes and employer updates sent to your Qlam address appear here.
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={() => loadInbox(true)}
          disabled={refreshing}
          className="h-8 text-xs gap-1.5 self-start sm:self-auto"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
          <span>Refresh</span>
        </Button>
      </div>

      {/* User's Qlam Inbox Address */}
      <Card className="border-primary/20 bg-primary/5">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <Mail className="h-4 w-4 text-primary" />
            <span>Your Qlam Email Address</span>
          </CardTitle>
          <CardDescription className="text-xs">
            Qlam uses this address on job applications so verification codes and replies route automatically.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {inboxAddress ? (
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <code className="px-3 py-2 rounded-md bg-background border border-border text-xs font-mono text-foreground break-all flex-1">
                {inboxAddress}
              </code>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleCopyAddress}
                className="h-8 text-xs gap-1.5 shrink-0"
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>{copied ? "Copied" : "Copy"}</span>
              </Button>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              No Qlam inbox alias found for your profile yet.
            </p>
          )}
        </CardContent>
      </Card>

      {/* Emails List */}
      {emails.length === 0 ? (
        <EmptyState
          icon={Inbox}
          title="No emails yet"
          description="Verification emails and recruiter responses sent to your Qlam address will show up here."
        />
      ) : (
        <div className="space-y-2.5">
          {emails.map((email) => {
            const cat = CATEGORY_STYLES[email.category] || CATEGORY_STYLES.other;
            return (
              <Card
                key={email.id}
                className={`border-border/60 transition-colors ${
                  email.read ? "bg-card" : "border-primary/30 bg-primary/[0.02]"
                }`}
              >
                <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      {!email.read && (
                        <span
                          className="h-2 w-2 rounded-full bg-primary shrink-0"
                          title="Unread"
                        />
                      )}
                      <h3 className="text-sm font-semibold text-foreground truncate">
                        {email.subject || "(No subject)"}
                      </h3>
                      <Badge
                        variant="outline"
                        className={`h-5 px-1.5 text-[10px] font-medium ${cat.className}`}
                      >
                        {cat.label}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground truncate">
                      From: {email.from_address}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 text-[11px] text-muted-foreground shrink-0">
                    <span>{new Date(email.created_at).toLocaleString()}</span>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
