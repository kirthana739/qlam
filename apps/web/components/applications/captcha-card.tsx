"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileCheck2,
  Loader2,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { getManualActionDescription } from "@/lib/applications/needs-user-reasons";
import type { ApplicationNeedingUser } from "./needs-user-banner";

interface CaptchaCardProps {
  app: ApplicationNeedingUser;
  onApplicationUpdated: () => void;
}

export function CaptchaCard({ app, onApplicationUpdated }: CaptchaCardProps) {
  const [completing, setCompleting] = useState(false);
  const [resumePdfUrl, setResumePdfUrl] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const companyName = app.job?.company?.name || app.job?.company_name || "Company";
  const jobTitle = app.job?.title || "Position";
  const applyUrl = app.job?.apply_url || "";
  const filledFields = app.filled_fields || {};
  const description = getManualActionDescription(app.needs_user_reason);

  useEffect(() => {
    let isMounted = true;
    async function loadAssets() {
      try {
        const res = await fetch(`/api/applications/assets?applicationId=${app.id}`);
        if (res.ok) {
          const data = await res.json();
          if (isMounted && data.resumePdfUrl) {
            setResumePdfUrl(data.resumePdfUrl);
          }
        }
      } catch {
        // Silently continue
      }
    }
    loadAssets();
    return () => {
      isMounted = false;
    };
  }, [app.id]);

  const handleCopy = (key: string, value: string) => {
    navigator.clipboard.writeText(value);
    setCopiedKey(key);
    toast.success(`Copied "${key}" to clipboard!`);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleManualComplete = async () => {
    setCompleting(true);
    try {
      const res = await fetch("/api/applications/manual-complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ applicationId: app.id }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to mark as applied");
      }
      toast.success("Application marked as submitted!");
      onApplicationUpdated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update application");
    } finally {
      setCompleting(false);
    }
  };

  return (
    <Card className="border-warning/40 bg-warning/10">
      <CardHeader className="pb-3">
        <div className="flex items-center gap-2">
          <AlertTriangle className="h-5 w-5 text-warning shrink-0" />
          <CardTitle className="text-base font-semibold text-foreground">
            Manual Action: {jobTitle} at {companyName}
          </CardTitle>
        </div>
        <CardDescription className="text-xs text-muted-foreground mt-1">
          {description}
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-2.5">
          {applyUrl && (
            <Button asChild size="sm" variant="outline" className="gap-1.5 text-xs font-medium">
              <a href={applyUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="h-3.5 w-3.5 text-warning" />
                <span>Open Application Page</span>
              </a>
            </Button>
          )}

          {resumePdfUrl && (
            <Button asChild size="sm" variant="outline" className="gap-1.5 text-xs font-medium">
              <a href={resumePdfUrl} download={`${jobTitle.replace(/[^a-z0-9]/gi, "_")}_Resume.pdf`}>
                <Download className="h-3.5 w-3.5 text-warning" />
                <span>Download Tailored PDF</span>
              </a>
            </Button>
          )}
        </div>

        {Object.keys(filledFields).length > 0 && (
          <div className="space-y-2">
            <h4 className="text-xs font-semibold text-foreground">Answers to Copy</h4>
            <div className="grid gap-2 sm:grid-cols-2 max-h-52 overflow-y-auto p-2 rounded-lg bg-card border border-border">
              {Object.entries(filledFields).map(([label, value]) => (
                <div
                  key={label}
                  className="flex items-center justify-between p-2 rounded-md bg-secondary/60 border border-border text-xs gap-2"
                >
                  <div className="min-w-0 flex-1">
                    <span className="font-medium text-foreground block truncate">{label}</span>
                    <span className="text-muted-foreground block truncate">
                      {value || "(empty)"}
                    </span>
                  </div>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="shrink-0 text-muted-foreground hover:text-foreground"
                    onClick={() => handleCopy(label, value)}
                    aria-label={`Copy ${label}`}
                    title={`Copy ${label}`}
                  >
                    {copiedKey === label ? (
                      <Check className="h-3.5 w-3.5 text-success" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex justify-end pt-1">
          <Button
            size="sm"
            onClick={handleManualComplete}
            disabled={completing}
            className="gap-1.5 text-xs font-medium"
          >
            {completing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FileCheck2 className="h-3.5 w-3.5" />
            )}
            <span>I Applied Myself</span>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
