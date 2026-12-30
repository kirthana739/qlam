"use client";

import { useState } from "react";
import { toast } from "sonner";
import { AlertCircle, ArrowRight, HelpCircle, Loader2 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { QuestionToAsk } from "@qlam/core";
import { isManualActionReason } from "@/lib/applications/needs-user-reasons";
import { ReviewCard } from "./review-card";
import { CaptchaCard } from "./captcha-card";

export interface ApplicationNeedingUser {
  id: string;
  job_id: string;
  run_status: string;
  needs_user_reason: string | null;
  filled_fields?: Record<string, string>;
  screenshot_paths?: string[];
  tailored_resume_id?: string | null;
  job?: {
    title: string;
    apply_url?: string;
    company_name?: string;
    company?: {
      name: string;
    };
  } | null;
}

interface NeedsUserBannerProps {
  applications: ApplicationNeedingUser[];
  onApplicationUpdated: () => void;
}

export function parseQuestionsFromReason(reason?: string | null): QuestionToAsk[] {
  if (!reason) return [];
  const raw = reason.trim();
  const prefix = "Missing required questions:";
  const clean = raw.startsWith(prefix) ? raw.slice(prefix.length).trim() : raw;

  if (clean.startsWith("[") && clean.endsWith("]")) {
    try {
      const parsed = JSON.parse(clean);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => ({
          key: item.key || item.text.toLowerCase().replace(/[^a-z0-9_]/g, "_"),
          text: item.text || item.label || "Custom Question",
          type: item.type || "text",
          options: item.options || undefined,
          required: item.required ?? true,
          selector: item.selector,
        }));
      }
    } catch {}
  }

  return clean
    .split(/[;\n]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map((q) => ({
      key: q.toLowerCase().replace(/[^a-z0-9_]/g, "_"),
      text: q,
      type: "text",
      required: true,
    }));
}

export function NeedsUserBanner({
  applications,
  onApplicationUpdated,
}: NeedsUserBannerProps) {
  const [answersByApp, setAnswersByApp] = useState<Record<string, Record<string, string>>>({});
  const [submittingAppId, setSubmittingAppId] = useState<string | null>(null);

  if (applications.length === 0) return null;

  const handleInputChange = (appId: string, questionKey: string, value: string) => {
    setAnswersByApp((prev) => ({
      ...prev,
      [appId]: {
        ...(prev[appId] || {}),
        [questionKey]: value,
      },
    }));
  };

  const handleSubmit = async (app: ApplicationNeedingUser, questions: QuestionToAsk[]) => {
    const currentAnswers = answersByApp[app.id] || {};

    const payloadAnswers: Array<{ question_key: string; question_text: string; answer: string }> = [];
    for (const q of questions) {
      const ans = (currentAnswers[q.key] || "").trim();
      if (!ans && q.required) {
        toast.error(`Please provide an answer for: "${q.text}"`);
        return;
      }
      if (ans) {
        payloadAnswers.push({
          question_key: q.key,
          question_text: q.text,
          answer: ans,
        });
      }
    }

    if (payloadAnswers.length === 0) {
      toast.error("Please answer at least one question.");
      return;
    }

    setSubmittingAppId(app.id);
    try {
      const res = await fetch("/api/applications/answer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          applicationId: app.id,
          answers: payloadAnswers,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to submit answers");
      }

      toast.success("Answers saved to your bank! Application re-queued.");
      onApplicationUpdated();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(msg);
    } finally {
      setSubmittingAppId(null);
    }
  };

  return (
    <div className="space-y-4">
      {applications.map((app) => {
        const companyName =
          app.job?.company?.name || app.job?.company_name || "Company";
        const jobTitle = app.job?.title || "Position";
        const reason = app.needs_user_reason || "";

        if (reason === "review") {
          return (
            <ReviewCard
              key={app.id}
              app={app}
              onApplicationUpdated={onApplicationUpdated}
            />
          );
        }

        if (isManualActionReason(reason)) {
          return (
            <CaptchaCard
              key={app.id}
              app={app}
              onApplicationUpdated={onApplicationUpdated}
            />
          );
        }

        if (reason.includes("Qlam inbox address is missing")) {
          return (
            <Card key={app.id} className="border-destructive/40 bg-destructive/10 p-4">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 text-destructive shrink-0" />
                <span className="text-xs font-semibold text-foreground">
                  Action Needed: {jobTitle} at {companyName}
                </span>
              </div>
              <p className="text-xs text-foreground font-medium mt-1">
                Your Qlam inbox address is missing. We will fix this.
              </p>
            </Card>
          );
        }

        if (reason === "verification_code") {
          return (
            <Card key={app.id} className="border-warning/40 bg-warning/10 p-4">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 text-warning shrink-0" />
                <span className="text-xs font-semibold text-foreground">
                  Verification Timeout: {jobTitle} at {companyName}
                </span>
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                A verification code was requested by the employer, but none was received in time.
              </p>
            </Card>
          );
        }

        const questions = parseQuestionsFromReason(app.needs_user_reason);
        const isSubmitting = submittingAppId === app.id;

        return (
          <Card key={app.id} className="border-warning/40 bg-warning/10">
            <CardHeader className="pb-3">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-5 w-5 text-warning shrink-0" />
                <CardTitle className="text-base font-semibold text-foreground">
                  Action Needed: {jobTitle} at {companyName}
                </CardTitle>
              </div>
              <CardDescription className="text-xs text-muted-foreground mt-1">
                The employer requires additional custom information to complete your application.
                Your answers will be saved to your Answers Bank so you won&apos;t be asked again.
              </CardDescription>
            </CardHeader>

            <CardContent className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                {questions.map((q) => {
                  const currentValue = answersByApp[app.id]?.[q.key] || "";
                  const inputId = `${app.id}-${q.key}`;

                  return (
                    <div
                      key={q.key}
                      className="space-y-1.5 p-3 rounded-lg bg-card border border-border"
                    >
                      <Label htmlFor={inputId} className="text-xs font-medium flex items-center gap-1">
                        <HelpCircle className="h-3 w-3 text-muted-foreground shrink-0" />
                        <span>{q.text}</span>
                        {q.required && <span className="text-destructive">*</span>}
                      </Label>

                      {q.options && q.options.length > 0 ? (
                        <Select
                          value={currentValue}
                          onValueChange={(val) => handleInputChange(app.id, q.key, val)}
                        >
                          <SelectTrigger id={inputId} className="text-xs">
                            <SelectValue placeholder="Select an option..." />
                          </SelectTrigger>
                          <SelectContent>
                            {q.options.map((opt) => (
                              <SelectItem key={opt} value={opt} className="text-xs">
                                {opt}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <Input
                          id={inputId}
                          placeholder="Your answer..."
                          value={currentValue}
                          onChange={(e) =>
                            handleInputChange(app.id, q.key, e.target.value)
                          }
                          className="text-xs"
                        />
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="flex justify-end pt-1">
                <Button
                  size="sm"
                  onClick={() => handleSubmit(app, questions)}
                  disabled={isSubmitting}
                  className="gap-1.5 text-xs font-medium"
                >
                  {isSubmitting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ArrowRight className="h-3.5 w-3.5" />
                  )}
                  <span>Save Answers &amp; Re-queue</span>
                </Button>
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
