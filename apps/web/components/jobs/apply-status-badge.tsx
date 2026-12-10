"use client";

import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import { Loader2, Send } from "lucide-react";

export interface ApplicationStatusInfo {
  id: string;
  run_status: string;
  dry_run?: boolean;
  needs_user_reason?: string | null;
  error?: string | null;
}

interface ApplyStatusBadgeProps {
  application?: ApplicationStatusInfo | null;
  matchStatus: string;
  isApplying?: boolean;
  onApply?: () => void;
}

export function ApplyStatusBadge({
  application,
  matchStatus,
  isApplying = false,
  onApply,
}: ApplyStatusBadgeProps) {
  const status =
    application?.run_status ||
    (matchStatus === "queued"
      ? "queued"
      : matchStatus === "applied"
      ? "submitted"
      : null);

  if (status === "submitted" || matchStatus === "applied") {
    return (
      <StatusPill
        status={application?.dry_run ? "in_review" : "applied"}
        label={application?.dry_run ? "Proof Ready (Practice)" : "Applied"}
      />
    );
  }

  if (status === "running") {
    return <StatusPill status="running" label="Running..." />;
  }

  if (status === "queued") {
    return <StatusPill status="queued" label="Queued" />;
  }

  if (status === "needs_user") {
    return (
      <span title={application?.needs_user_reason || undefined}>
        <StatusPill status="needs_user" />
      </span>
    );
  }

  return (
    <Button
      type="button"
      size="sm"
      onClick={onApply}
      disabled={isApplying}
      className="text-xs gap-1.5 font-medium"
    >
      {isApplying ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : (
        <Send className="h-3.5 w-3.5" />
      )}
      <span>{status === "failed" ? "Retry Apply" : "Apply"}</span>
    </Button>
  );
}
