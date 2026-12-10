import Link from "next/link";
import { ArrowRight, Sparkles, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export default function LandingPage() {
  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground selection:bg-accent/20">
      {/* Navigation header */}
      <header className="border-b border-border bg-background/95 backdrop-blur sticky top-0 z-50">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-primary flex items-center justify-center text-primary-foreground font-semibold text-base">
              Q
            </div>
            <span className="font-light text-2xl tracking-tight text-foreground">
              Qlam
            </span>
          </Link>

          <div className="flex items-center gap-2.5">
            <Button variant="ghost" asChild className="hidden sm:inline-flex">
              <Link href="/login">Log in</Link>
            </Button>
            <Button asChild>
              <Link href="/login">Get Started</Link>
            </Button>
          </div>
        </div>
      </header>

      {/* Hero section */}
      <main className="flex-1 max-w-3xl w-full mx-auto px-4 sm:px-6">
        <section className="py-14 sm:py-20 text-center space-y-6">
          <Badge variant="warning" className="px-3.5 py-1 text-xs font-medium gap-1.5">
            <Sparkles className="h-3.5 w-3.5" />
            <span>Autonomous Job Application Agent</span>
          </Badge>

          <h1 className="text-3xl sm:text-5xl font-semibold tracking-tight text-foreground leading-tight">
            Apply to jobs while you sleep
          </h1>

          <p className="text-base sm:text-lg text-muted-foreground max-w-xl mx-auto leading-relaxed">
            Upload your resume once. Qlam finds jobs that fit, tailors your
            resume, and applies for you.
          </p>

          <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
            <Button size="lg" asChild className="w-full sm:w-auto px-8">
              <Link href="/login" className="flex items-center gap-2">
                <span>Get Started</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
            <Button size="lg" variant="outline" asChild className="w-full sm:w-auto">
              <Link href="/login">Log in</Link>
            </Button>
          </div>

          {/* Platform compatibility pill list */}
          <div className="pt-6 flex flex-wrap items-center justify-center gap-5 text-xs sm:text-sm text-muted-foreground">
            <div className="flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4 text-success" />
              <span>Greenhouse</span>
            </div>
            <div className="flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4 text-success" />
              <span>Lever</span>
            </div>
            <div className="flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4 text-success" />
              <span>Ashby</span>
            </div>
            <div className="flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4 text-success" />
              <span>Truth-checked tailoring</span>
            </div>
          </div>
        </section>

        {/* Feature Cards */}
        <section className="pb-16">
          <div className="grid grid-cols-1 gap-4">
            <Card>
              <CardContent className="p-5 flex items-start gap-4">
                <div className="h-9 w-9 shrink-0 rounded-lg bg-secondary border border-border text-foreground flex items-center justify-center font-semibold text-sm">
                  1
                </div>
                <div className="space-y-1">
                  <h2 className="font-semibold text-base text-foreground">
                    Smart Job Discovery
                  </h2>
                  <p className="text-sm text-muted-foreground leading-relaxed">
                    Continuous matching against ATS job boards aligned with your
                    skills and career criteria.
                  </p>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-5 flex items-start gap-4">
                <div className="h-9 w-9 shrink-0 rounded-lg bg-secondary border border-border text-foreground flex items-center justify-center font-semibold text-sm">
                  2
                </div>
                <div className="space-y-1">
                  <h2 className="font-semibold text-base text-foreground">
                    Faithful Tailoring
                  </h2>
                  <p className="text-sm text-muted-foreground leading-relaxed">
                    Reorders and sharpens your existing resume experience per role
                    without ever fabricating details.
                  </p>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-5 flex items-start gap-4">
                <div className="h-9 w-9 shrink-0 rounded-lg bg-secondary border border-border text-foreground flex items-center justify-center font-semibold text-sm">
                  3
                </div>
                <div className="space-y-1">
                  <h2 className="font-semibold text-base text-foreground">
                    Automated Submissions
                  </h2>
                  <p className="text-sm text-muted-foreground leading-relaxed">
                    Autonomous browser workers complete application forms and
                    track all correspondence directly in your inbox.
                  </p>
                </div>
              </CardContent>
            </Card>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-border py-6 text-center text-xs text-muted-foreground">
        <p>&copy; {new Date().getFullYear()} Qlam. All rights reserved.</p>
      </footer>
    </div>
  );
}
