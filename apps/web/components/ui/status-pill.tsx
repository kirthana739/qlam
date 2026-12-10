import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  Loader2,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export type StatusPillKind =
  | "interview"
  | "applied"
  | "in_review"
  | "rejected"
  | "queued"
  | "running"
  | "needs_user"
  | "failed";

const STATUS_META: Record<
  StatusPillKind,
  {
    label: string;
    variant: "success" | "neutral" | "warning" | "destructive";
    icon: typeof CheckCircle2;
    spin?: boolean;
  }
> = {
  interview: { label: "Interview", variant: "success", icon: CheckCircle2 },
  applied: { label: "Applied", variant: "neutral", icon: CheckCircle2 },
  in_review: { label: "In Review", variant: "warning", icon: Eye },
  rejected: { label: "Rejected", variant: "destructive", icon: XCircle },
  queued: { label: "Queued", variant: "neutral", icon: Clock },
  running: { label: "Running", variant: "warning", icon: Loader2, spin: true },
  needs_user: { label: "Action Needed", variant: "warning", icon: AlertTriangle },
  failed: { label: "Failed", variant: "destructive", icon: XCircle },
};

export interface StatusPillProps {
  status: StatusPillKind;
  label?: string;
  className?: string;
}

export function StatusPill({ status, label, className }: StatusPillProps) {
  const meta = STATUS_META[status];
  const Icon = meta.icon;

  return (
    <Badge
      variant={meta.variant}
      className={cn("h-6 px-2.5 text-[11px] gap-1 font-medium", className)}
    >
      <Icon className={cn("h-3 w-3 shrink-0", meta.spin && "animate-spin")} />
      <span>{label ?? meta.label}</span>
    </Badge>
  );
}

export interface MatchBadgeProps {
  score: number;
  className?: string;
}

export function MatchBadge({ score, className }: MatchBadgeProps) {
  const variant =
    score >= 80 ? "success" : score >= 60 ? "warning" : "neutral";

  return (
    <Badge
      variant={variant}
      className={cn("px-2.5 py-0.5 text-xs font-semibold", className)}
    >
      {score}% match
    </Badge>
  );
}
