"use client";

import { useEffect, useState } from "react";
import { Download, Share, Smartphone, X } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: "accepted" | "dismissed";
    platform: string;
  }>;
  prompt(): Promise<void>;
}

const DISMISSED_KEY = "qlam.pwa.install_dismissed";

function isStandaloneMode(): boolean {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    nav.standalone === true
  );
}

function isIosBrowser(): boolean {
  if (typeof window === "undefined") return false;
  return /iPad|iPhone|iPod/.test(window.navigator.userAgent);
}

export function InstallQlamCard() {
  const [installed, setInstalled] = useState(true);
  const [dismissed, setDismissed] = useState(true);
  const [isIos, setIsIos] = useState(false);
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [prompting, setPrompting] = useState(false);

  useEffect(() => {
    setInstalled(isStandaloneMode());
    setIsIos(isIosBrowser());

    try {
      setDismissed(window.localStorage.getItem(DISMISSED_KEY) === "1");
    } catch {
      setDismissed(false);
    }

    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleAppInstalled);

    return () => {
      window.removeEventListener(
        "beforeinstallprompt",
        handleBeforeInstallPrompt
      );
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, []);

  if (installed || dismissed || (!deferredPrompt && !isIos)) {
    return null;
  }

  const handleDismiss = () => {
    setDismissed(true);
    try {
      window.localStorage.setItem(DISMISSED_KEY, "1");
    } catch {
      // Ignore storage failures
    }
  };

  const handleInstall = async () => {
    if (!deferredPrompt) return;
    setPrompting(true);
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === "accepted") {
        setInstalled(true);
      }
      setDeferredPrompt(null);
    } finally {
      setPrompting(false);
    }
  };

  return (
    <Card>
      <CardContent className="p-4 flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="h-9 w-9 rounded-lg bg-secondary border border-border flex items-center justify-center shrink-0">
            <Smartphone className="h-4 w-4 text-accent" />
          </div>
          <div className="space-y-1 min-w-0">
            <p className="text-xs font-semibold text-foreground">Install Qlam</p>
            {deferredPrompt ? (
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                Add Qlam to your home screen for quick, app-like access.
              </p>
            ) : (
              <p className="text-[11px] text-muted-foreground leading-relaxed flex flex-wrap items-center gap-1">
                <span>Tap</span>
                <Share className="h-3 w-3 inline text-foreground" aria-hidden="true" />
                <span>Share, then Add to Home Screen.</span>
              </p>
            )}

            {deferredPrompt && (
              <div className="pt-1.5">
                <Button
                  type="button"
                  size="sm"
                  onClick={handleInstall}
                  disabled={prompting}
                  className="text-xs gap-1.5"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Install Qlam</span>
                </Button>
              </div>
            )}
          </div>
        </div>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={handleDismiss}
          aria-label="Dismiss install prompt"
          className="h-8 w-8 text-muted-foreground hover:text-foreground shrink-0"
        >
          <X className="h-4 w-4" />
        </Button>
      </CardContent>
    </Card>
  );
}
