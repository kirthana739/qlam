import { redirect } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { isDryRunMode } from "@/lib/applications/common";
import { DesktopSidebar } from "@/components/app-shell/desktop-sidebar";
import { MobileHeader } from "@/components/app-shell/mobile-header";
import { MobileTabBar } from "@/components/app-shell/mobile-tab-bar";
import { Badge } from "@/components/ui/badge";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const practiceMode = isDryRunMode();

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-background text-foreground">
      <DesktopSidebar userEmail={user.email} />
      <div className="flex-1 flex flex-col min-w-0">
        <MobileHeader userEmail={user.email} />
        <main className="flex-1 px-4 py-5 sm:px-6 sm:py-6 pb-[calc(6rem+env(safe-area-inset-bottom))] md:pb-10 max-w-3xl w-full mx-auto">
          {practiceMode && (
            <div className="mb-4 flex justify-start">
              <Badge
                variant="warning"
                className="px-3 py-1 text-[11px] font-medium gap-1.5"
              >
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                <span>Practice mode: nothing is submitted</span>
              </Badge>
            </div>
          )}
          {children}
        </main>
        <MobileTabBar />
      </div>
    </div>
  );
}
