"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { setPhonePreview } from "@/components/shell/PhoneFrame";
import { Button, Card, CardTitle } from "@/components/ui";
import { useApp } from "@/state/AppProvider";

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

const subscribeResize = (callback: () => void) => {
  window.addEventListener("resize", callback);
  return () => window.removeEventListener("resize", callback);
};

/** "Install the app" (PWA) and "App look test" (phone frame on a laptop). */
export function InstallCards() {
  const { x } = useApp().copy;
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [installed, setInstalled] = useState(false);
  const standalone = useSyncExternalStore(subscribeResize, () => window.matchMedia("(display-mode: standalone)").matches, () => false);
  const wide = useSyncExternalStore(subscribeResize, () => window.innerWidth >= 900, () => false);
  const ios = useSyncExternalStore(subscribeResize, () => /iphone|ipad|ipod/i.test(navigator.userAgent), () => false);
  const embedded = useSyncExternalStore(subscribeResize, () => new URLSearchParams(window.location.search).get("embed") === "1", () => false);

  useEffect(() => {
    const onPrompt = (event: Event) => { event.preventDefault(); setPrompt(event as InstallPrompt); };
    const onInstalled = () => { setInstalled(true); setPrompt(null); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const install = async () => {
    if (!prompt) return;
    await prompt.prompt();
    const choice = await prompt.userChoice;
    if (choice.outcome === "accepted") setInstalled(true);
    setPrompt(null);
  };

  return (
    <>
      <Card>
        <CardTitle icon="install_mobile" title={x.installApp} sub={x.installSub} />
        {installed || standalone ? (
          <p className="text-sm font-semibold text-accent">{x.installed}</p>
        ) : prompt ? (
          <Button icon="download" onClick={() => void install()}>{x.installNow}</Button>
        ) : (
          <p className="text-sm text-muted">{ios ? x.installIos : x.installMenu}</p>
        )}
      </Card>
      <Card>
        <CardTitle icon="smartphone" title={x.appLookTest} sub={x.appLookSub} />
        {embedded ? (
          <Button variant="outline" icon="close_fullscreen" onClick={() => setPhonePreview(false)}>Exit preview</Button>
        ) : wide ? (
          <Button variant="outline" icon="phone_iphone" onClick={() => setPhonePreview(true)}>{x.openPhonePreview}</Button>
        ) : (
          <p className="text-sm text-muted">{x.phonePreviewWide}</p>
        )}
      </Card>
    </>
  );
}
