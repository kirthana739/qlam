"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { MatchBadge } from "@/components/ui/status-pill";
import {
  MapPin,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  CheckCircle2,
  Bookmark,
  BookmarkCheck,
  EyeOff,
  Loader2,
} from "lucide-react";
import { SkipReasonDialog } from "./skip-reason-dialog";
import { ApplyStatusBadge, type ApplicationStatusInfo } from "./apply-status-badge";

export interface JobMatchItem {
  id: string;
  job_id: string;
  score: number;
  status: string;
  reasons: {
    fits?: string[];
    gaps?: string[];
    dealbreakers?: string[];
    skip_reason?: string;
  };
  created_at: string;
  jobs: {
    id: string;
    title: string;
    location: string | null;
    is_remote: boolean;
    apply_url: string;
    description_text: string | null;
    posted_at: string | null;
    companies: {
      name: string;
    } | null;
  } | null;
}

interface JobCardProps {
  match: JobMatchItem;
  application?: ApplicationStatusInfo | null;
  onApply?: (jobId: string, matchId: string) => Promise<void> | void;
  onSave?: (matchId: string) => Promise<void> | void;
  onSkip?: (matchId: string, reason?: string) => Promise<void> | void;
  isApplying?: boolean;
  isSaving?: boolean;
  isSkipping?: boolean;
}

export function JobCard({
  match,
  application,
  onApply,
  onSave,
  onSkip,
  isApplying = false,
  isSaving = false,
  isSkipping = false,
}: JobCardProps) {
  const [showGaps, setShowGaps] = useState(false);
  const [skipDialogOpen, setSkipDialogOpen] = useState(false);

  const job = match.jobs;
  const companyName = job?.companies?.name || "Company";
  const companyInitial = companyName.trim().charAt(0).toUpperCase() || "C";
  const title = job?.title || "Job Listing";
  const location = job?.location || "Not specified";
  const isRemote = job?.is_remote ?? false;
  const applyUrl = job?.apply_url || "#";
  const postedAt = job?.posted_at;

  const fits = match.reasons?.fits || [];
  const gaps = match.reasons?.gaps || [];
  const dealbreakers = match.reasons?.dealbreakers || [];
  const firstFit = fits[0] || "Profile matches key role requirements.";
  const hasGaps = gaps.length > 0 || dealbreakers.length > 0;
  const isSaved = match.status === "saved";

  const handleSkipConfirm = async (reason?: string) => {
    if (onSkip) await onSkip(match.id, reason);
    setSkipDialogOpen(false);
  };

  const formatPostedDate = (dateStr: string | null) => {
    if (!dateStr) return null;
    const diffDays = Math.floor(
      (Date.now() - new Date(dateStr).getTime()) / (1000 * 60 * 60 * 24)
    );
    if (diffDays <= 0) return "Posted today";
    if (diffDays === 1) return "Posted yesterday";
    return `Posted ${diffDays}d ago`;
  };

  return (
    <>
      <Card className="overflow-hidden transition-colors hover:border-foreground/30">
        <CardContent className="p-4 sm:p-5 space-y-4">
          {/* Header row: Letter Avatar, Title, Company, Match Badge */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 flex-1 min-w-0">
              <div
                aria-hidden="true"
                className="h-10 w-10 shrink-0 rounded-lg bg-secondary border border-border flex items-center justify-center text-sm font-semibold text-foreground"
              >
                {companyInitial}
              </div>

              <div className="space-y-1 min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="font-semibold text-base text-foreground tracking-tight truncate">
                    {title}
                  </h3>
                  {isRemote && (
                    <Badge variant="outline" className="text-[11px] font-medium">
                      Remote
                    </Badge>
                  )}
                  {isSaved && (
                    <Badge variant="secondary" className="text-[11px] font-medium gap-1">
                      <BookmarkCheck className="h-3 w-3" /> Saved
                    </Badge>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <span className="font-medium text-foreground/90">{companyName}</span>
                  <span className="flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5 text-muted-foreground" />
                    {location}
                  </span>
                  {postedAt && (
                    <span className="text-[11px] text-muted-foreground">
                      {formatPostedDate(postedAt)}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="shrink-0">
              <MatchBadge score={match.score} />
            </div>
          </div>

          {/* First Fit: One-line reason */}
          <div className="rounded-lg bg-secondary/60 p-3 border border-border">
            <div className="flex items-start gap-2">
              <CheckCircle2 className="h-4 w-4 text-success shrink-0 mt-0.5" />
              <p className="text-xs sm:text-sm text-foreground font-normal line-clamp-2">
                {firstFit}
              </p>
            </div>
          </div>

          {/* Expandable Gaps Section */}
          {hasGaps && (
            <div className="space-y-2 pt-1 border-t border-border">
              <button
                type="button"
                onClick={() => setShowGaps(!showGaps)}
                className="flex items-center gap-1.5 min-h-[36px] text-xs text-muted-foreground hover:text-foreground transition-colors font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md px-1"
              >
                {showGaps ? (
                  <>
                    <ChevronUp className="h-3.5 w-3.5" /> Hide considerations &amp; gaps
                  </>
                ) : (
                  <>
                    <ChevronDown className="h-3.5 w-3.5" />
                    View considerations ({gaps.length + dealbreakers.length})
                  </>
                )}
              </button>

              {showGaps && (
                <div className="space-y-2 pt-1">
                  {dealbreakers.length > 0 && (
                    <div className="space-y-1">
                      <span className="text-[11px] font-semibold text-destructive uppercase tracking-wider flex items-center gap-1">
                        <AlertTriangle className="h-3 w-3" /> Dealbreakers
                      </span>
                      <ul className="list-disc list-inside text-xs text-destructive space-y-0.5 pl-1">
                        {dealbreakers.map((db, idx) => (
                          <li key={idx}>{db}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {gaps.length > 0 && (
                    <div className="space-y-1">
                      <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                        Potential Gaps
                      </span>
                      <ul className="list-disc list-inside text-xs text-muted-foreground space-y-0.5 pl-1">
                        {gaps.map((gap, idx) => (
                          <li key={idx}>{gap}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Card Footer: Metadata and Action Buttons */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-border">
            <span className="text-[11px] text-muted-foreground">
              Matched {new Date(match.created_at).toLocaleDateString()}
            </span>

            <div className="flex items-center gap-2 self-end sm:self-auto flex-wrap">
              {onSkip && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setSkipDialogOpen(true)}
                  disabled={isSkipping}
                  className="text-xs gap-1 text-muted-foreground hover:text-destructive"
                >
                  {isSkipping ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <EyeOff className="h-3.5 w-3.5" />
                  )}
                  <span>Skip</span>
                </Button>
              )}

              {onSave && (
                <Button
                  type="button"
                  variant={isSaved ? "secondary" : "outline"}
                  size="sm"
                  onClick={() => onSave(match.id)}
                  disabled={isSaving}
                  className="text-xs gap-1.5"
                >
                  {isSaving ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : isSaved ? (
                    <BookmarkCheck className="h-3.5 w-3.5 text-success" />
                  ) : (
                    <Bookmark className="h-3.5 w-3.5" />
                  )}
                  <span>{isSaved ? "Saved" : "Save"}</span>
                </Button>
              )}

              <Button asChild size="sm" variant="outline" className="text-xs gap-1.5">
                <a href={applyUrl} target="_blank" rel="noopener noreferrer">
                  <span>View Job</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </Button>

              <ApplyStatusBadge
                application={application}
                matchStatus={match.status}
                isApplying={isApplying}
                onApply={() => onApply?.(match.job_id, match.id)}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <SkipReasonDialog
        open={skipDialogOpen}
        onOpenChange={setSkipDialogOpen}
        jobTitle={title}
        companyName={companyName}
        isSubmitting={isSkipping}
        onConfirmSkip={handleSkipConfirm}
      />
    </>
  );
}
