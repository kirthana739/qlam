"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, Eye, FileText, ImageIcon, Loader2 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import type { ApplicationNeedingUser } from "./needs-user-banner";

interface ReviewCardProps {
  app: ApplicationNeedingUser;
  onApplicationUpdated: () => void;
}

export function ReviewCard({ app, onApplicationUpdated }: ReviewCardProps) {
  const [approving, setApproving] = useState(false);
  const [screenshotUrl, setScreenshotUrl] = useState<string | null>(null);
  const [loadingAssets, setLoadingAssets] = useState(true);

  const companyName = app.job?.company?.name || app.job?.company_name || "Company";
  const jobTitle = app.job?.title || "Position";
  const filledFields = app.filled_fields || {};

  useEffect(() => {
    let isMounted = true;
    async function loadAssets() {
      try {
        const res = await fetch(`/api/applications/assets?applicationId=${app.id}`);
        if (res.ok) {
          const data = await res.json();
          if (isMounted && data.screenshots?.length > 0) {
            setScreenshotUrl(data.screenshots[0].signedUrl);
          }
        }
      } catch {
        // Silently continue if assets cannot be loaded
      } finally {
        if (isMounted) setLoadingAssets(false);
      }
    }
    loadAssets();
    return () => {
      isMounted = false;
    };
  }, [app.id]);

  const handleApprove = async () => {
    setApproving(true);
    try {
      const res = await fetch("/api/applications/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ applicationId: app.id }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to approve application");
      }
      toast.success("Application approved! Re-queued for submission.");
      onApplicationUpdated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to approve application");
    } finally {
      setApproving(false);
    }
  };

  return (
    <Card className="border-blue-500/40 bg-blue-500/5 dark:bg-blue-950/20 shadow-sm">
      <CardHeader className="pb-3">
        <div className="flex items-center gap-2">
          <Eye className="h-5 w-5 text-blue-500 shrink-0" />
          <CardTitle className="text-base font-semibold text-foreground">
            Review Before Submit: {jobTitle} at {companyName}
          </CardTitle>
        </div>
        <CardDescription className="text-xs text-muted-foreground mt-1">
          The apply agent filled the application form. Please review the filled fields and screenshot proof below before approving the final submission.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        {/* Filled fields preview */}
        <div className="space-y-2">
          <h4 className="text-xs font-semibold text-foreground flex items-center gap-1.5">
            <FileText className="h-3.5 w-3.5 text-muted-foreground" />
            <span>Filled Form Fields ({Object.keys(filledFields).length})</span>
          </h4>
          <div className="grid gap-2 sm:grid-cols-2 max-h-56 overflow-y-auto p-2 rounded-md bg-background/80 border border-border/60">
            {Object.entries(filledFields).map(([label, value]) => (
              <div key={label} className="text-xs p-2 rounded bg-muted/30 border border-border/40">
                <span className="font-medium text-foreground block truncate">{label}</span>
                <span className="text-muted-foreground block truncate">{value || "(empty)"}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Screenshot proof */}
        {loadingAssets ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground py-2">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span>Loading form screenshot proof...</span>
          </div>
        ) : screenshotUrl ? (
          <div className="space-y-1.5">
            <h4 className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <ImageIcon className="h-3.5 w-3.5 text-muted-foreground" />
              <span>Form Screenshot Proof</span>
            </h4>
            <div className="rounded-md border border-border/60 overflow-hidden max-h-64 overflow-y-auto bg-muted/20">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={screenshotUrl}
                alt={`Filled form screenshot for ${jobTitle} at ${companyName}`}
                className="w-full object-top object-contain"
              />
            </div>
          </div>
        ) : null}

        {/* Action Button */}
        <div className="flex justify-end pt-1">
          <Button
            size="sm"
            onClick={handleApprove}
            disabled={approving}
            className="gap-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white"
          >
            {approving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <CheckCircle2 className="h-3.5 w-3.5" />
            )}
            <span>Approve &amp; Submit Application</span>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
