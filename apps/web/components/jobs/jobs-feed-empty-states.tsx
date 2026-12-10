"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { AlertCircle, FilterX, Sparkles, Loader2 } from "lucide-react";

interface ProfileIncompleteNoticeProps {
  isMatching: boolean;
  onFindMatches: () => void;
}

export function ProfileIncompleteNotice({
  isMatching,
  onFindMatches,
}: ProfileIncompleteNoticeProps) {
  return (
    <Card className="border-warning/30 bg-warning/10">
      <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <AlertCircle className="h-5 w-5 text-warning shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <h4 className="text-sm font-semibold text-foreground">
              Complete your profile for better matches
            </h4>
            <p className="text-xs text-muted-foreground">
              Add your target roles, salary, or upload a resume to unlock high-accuracy AI matching.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button asChild size="sm" variant="outline" className="text-xs">
            <Link href="/app/onboarding">Edit Preferences</Link>
          </Button>
          <Button
            size="sm"
            onClick={onFindMatches}
            disabled={isMatching}
            className="text-xs gap-1.5"
          >
            {isMatching ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            <span>Find Matches Now</span>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

interface NoMatchesFoundProps {
  onResetFilters: () => void;
}

export function NoMatchesFound({ onResetFilters }: NoMatchesFoundProps) {
  return (
    <div className="rounded-xl border border-dashed border-border p-8 text-center space-y-3 bg-card">
      <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg bg-secondary text-muted-foreground">
        <FilterX className="h-5 w-5" />
      </div>
      <div className="space-y-1">
        <h3 className="text-sm font-semibold text-foreground">
          No jobs match your filters
        </h3>
        <p className="text-xs text-muted-foreground max-w-xs mx-auto">
          Try lowering the minimum match score or clearing the remote/date filters.
        </p>
      </div>
      <Button variant="outline" size="sm" onClick={onResetFilters} className="text-xs">
        Reset Filters
      </Button>
    </div>
  );
}
