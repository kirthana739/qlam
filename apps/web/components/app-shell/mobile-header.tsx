"use client";

import Link from "next/link";
import { LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";

interface MobileHeaderProps {
  userEmail?: string | null;
}

export function MobileHeader({ userEmail }: MobileHeaderProps) {
  return (
    <header className="md:hidden sticky top-0 z-40 border-b border-border bg-background/95 backdrop-blur pt-[env(safe-area-inset-top)]">
      <div className="flex items-center justify-between h-14 px-4">
        <Link href="/app/jobs" className="flex items-center gap-2.5 min-h-[44px]">
          <div className="h-7 w-7 rounded-lg bg-primary flex items-center justify-center text-primary-foreground font-semibold text-sm">
            Q
          </div>
          <span className="font-light text-lg tracking-tight text-foreground">
            Qlam
          </span>
        </Link>

        <div className="flex items-center gap-2">
          <form action="/auth/signout" method="post">
            <Button
              type="submit"
              variant="ghost"
              size="icon"
              className="text-muted-foreground hover:text-destructive"
              title={userEmail ? `Sign out (${userEmail})` : "Sign out"}
            >
              <LogOut className="h-4 w-4" />
              <span className="sr-only">Sign out</span>
            </Button>
          </form>
        </div>
      </div>
    </header>
  );
}
