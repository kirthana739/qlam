"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  FileCheck,
  MapPin,
  Calendar,
  ExternalLink,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { StatusPill, type StatusPillKind } from "@/components/ui/status-pill";
import { EmptyState } from "@/components/app-shell/empty-state";
import { createClient } from "@/lib/supabase/client";
import { NeedsUserBanner, type ApplicationNeedingUser } from "./needs-user-banner";

interface ApplicationRecord {
  id: string;
  user_id: string;
  job_id: string;
  run_status: string;
  dry_run: boolean;
  needs_user_reason: string | null;
  error: string | null;
  submitted_at: string | null;
  created_at: string;
  updated_at: string;
  screenshot_paths: string[];
  filled_fields?: Record<string, string>;
  tailored_resume_id?: string | null;
  job: {
    id: string;
    title: string;
    location: string | null;
    apply_url: string;
    company: {
      name: string;
    } | null;
  } | null;
}

type FilterKey = "all" | "active" | "needs_user" | "submitted" | "failed";

function getStatusPillProps(app: ApplicationRecord): {
  status: StatusPillKind;
  label?: string;
} {
  if (app.run_status === "submitted") {
    return app.dry_run
      ? { status: "in_review", label: "Proof Ready (Practice)" }
      : { status: "applied", label: "Applied" };
  }
  if (app.run_status === "running") {
    return { status: "running", label: "Running" };
  }
  if (app.run_status === "queued") {
    return { status: "queued", label: "Queued" };
  }
  if (app.run_status === "needs_user") {
    return app.needs_user_reason === "review"
      ? { status: "in_review", label: "In Review" }
      : { status: "needs_user", label: "Action Needed" };
  }
  return { status: "failed", label: "Failed" };
}

export function ApplicationsListClient() {
  const [applications, setApplications] = useState<ApplicationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<FilterKey>("all");
  const supabase = createClient();

  const loadApplications = useCallback(async () => {
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        setLoading(false);
        return;
      }

      const { data, error } = await supabase
        .from("applications")
        .select(`
          id,
          user_id,
          job_id,
          run_status,
          dry_run,
          needs_user_reason,
          error,
          submitted_at,
          created_at,
          updated_at,
          screenshot_paths,
          filled_fields,
          tailored_resume_id,
          job:jobs(
            id,
            title,
            location,
            apply_url,
            company:companies(name)
          )
        `)
        .eq("user_id", user.id)
        .order("updated_at", { ascending: false });

      if (error) {
        throw error;
      }

      setApplications((data as unknown as ApplicationRecord[]) || []);
    } catch (err) {
      console.error("[Applications] Failed to load applications:", err);
      toast.error("Could not load applications.");
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    loadApplications();
  }, [loadApplications]);

  useEffect(() => {
    const hasActive = applications.some(
      (a) => a.run_status === "queued" || a.run_status === "running"
    );
    if (!hasActive) return;

    const interval = setInterval(() => {
      loadApplications();
    }, 4000);

    return () => clearInterval(interval);
  }, [applications, loadApplications]);

  const needsUserApps: ApplicationNeedingUser[] = applications
    .filter((a) => a.run_status === "needs_user")
    .map((a) => ({
      id: a.id,
      job_id: a.job_id,
      run_status: a.run_status,
      needs_user_reason: a.needs_user_reason,
      filled_fields: (a.filled_fields as Record<string, string>) || {},
      screenshot_paths: a.screenshot_paths || [],
      tailored_resume_id: a.tailored_resume_id || null,
      job: a.job
        ? {
            title: a.job.title,
            apply_url: a.job.apply_url,
            company: a.job.company ? { name: a.job.company.name } : undefined,
          }
        : null,
    }));

  const counts = {
    all: applications.length,
    active: applications.filter(
      (a) => a.run_status === "queued" || a.run_status === "running"
    ).length,
    needs_user: needsUserApps.length,
    submitted: applications.filter((a) => a.run_status === "submitted").length,
    failed: applications.filter((a) => a.run_status === "failed").length,
  };

  const filteredApplications = applications.filter((app) => {
    if (filter === "all") return true;
    if (filter === "active") {
      return app.run_status === "queued" || app.run_status === "running";
    }
    return app.run_status === filter;
  });

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-20 gap-3 text-muted-foreground">
        <Loader2 className="h-6 w-6 animate-spin text-accent" />
        <p className="text-xs">Loading applications...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {needsUserApps.length > 0 && (
        <NeedsUserBanner
          applications={needsUserApps}
          onApplicationUpdated={loadApplications}
        />
      )}

      {applications.length === 0 ? (
        <EmptyState
          icon={FileCheck}
          title="No applications yet"
          description="Find matching positions on the Jobs feed and click Apply to queue applications."
        />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { key: "all", label: `All (${counts.all})` },
                  { key: "needs_user", label: `In Review (${counts.needs_user})` },
                  { key: "active", label: `Running (${counts.active})` },
                  { key: "submitted", label: `Applied (${counts.submitted})` },
                  { key: "failed", label: `Failed (${counts.failed})` },
                ] as const
              ).map((item) => (
                <Chip
                  key={item.key}
                  active={filter === item.key}
                  onClick={() => setFilter(item.key)}
                >
                  {item.label}
                </Chip>
              ))}
            </div>

            <Button
              variant="ghost"
              size="sm"
              onClick={loadApplications}
              className="text-xs gap-1.5 text-muted-foreground"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Refresh</span>
            </Button>
          </div>

          {filteredApplications.map((app) => {
            const companyName = app.job?.company?.name || "Company";
            const companyInitial = companyName.trim().charAt(0).toUpperCase() || "C";
            const jobTitle = app.job?.title || "Position";
            const pill = getStatusPillProps(app);

            return (
              <Card key={app.id} className="transition-colors hover:border-foreground/30">
                <CardContent className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      aria-hidden="true"
                      className="h-10 w-10 shrink-0 rounded-lg bg-secondary border border-border flex items-center justify-center text-sm font-semibold text-foreground"
                    >
                      {companyInitial}
                    </div>

                    <div className="space-y-1.5 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="font-semibold text-sm sm:text-base text-foreground truncate">
                          {jobTitle}
                        </h3>
                        <StatusPill status={pill.status} label={pill.label} />
                      </div>

                      <div className="flex items-center gap-3 text-xs text-muted-foreground flex-wrap">
                        <span className="font-medium text-foreground/90">
                          {companyName}
                        </span>
                        {app.job?.location && (
                          <span className="flex items-center gap-1">
                            <MapPin className="h-3.5 w-3.5" />
                            {app.job.location}
                          </span>
                        )}
                        <span className="flex items-center gap-1">
                          <Calendar className="h-3.5 w-3.5" />
                          {new Date(app.updated_at).toLocaleDateString()}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 self-start sm:self-center shrink-0">
                    {app.job?.apply_url && (
                      <Button
                        variant="outline"
                        size="sm"
                        asChild
                        className="text-xs gap-1.5 font-medium"
                      >
                        <a
                          href={app.job.apply_url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <span>Listing</span>
                          <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" />
                        </a>
                      </Button>
                    )}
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
