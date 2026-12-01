"use client";

import { MotionConfig, motion } from "framer-motion";
import dynamic from "next/dynamic";
import { useEffect, useState, useSyncExternalStore, type ComponentType } from "react";
import { AuthScreen } from "@/components/auth/AuthScreen";
import { ScreenSkeleton, Splash } from "@/components/brand";
import { HomeScreen } from "@/components/screens/HomeScreen";
import { AppShell } from "@/components/shell/AppShell";
import { PhoneFrame, isEmbedded, phonePreviewEnabled } from "@/components/shell/PhoneFrame";
import type { Screen } from "@/lib/types";
import { AppProvider, useApp } from "@/state/AppProvider";
import { AuthProvider, useAuth } from "@/state/AuthProvider";

// Each screen is its own bundle, so the first load only ships Home.
const load = <T,>(loader: () => Promise<T>, pick: (module: T) => ComponentType) =>
  dynamic(() => loader().then(pick), { loading: () => <ScreenSkeleton /> });

const screens: Record<Screen, ComponentType> = {
  home: HomeScreen,
  advisor: load(() => import("@/components/screens/AdvisorScreen"), (m) => m.AdvisorScreen),
  explore: load(() => import("@/components/screens/ExploreScreen"), (m) => m.ExploreScreen),
  money: load(() => import("@/components/screens/MoneyScreen"), (m) => m.MoneyScreen),
  plan: load(() => import("@/components/screens/PlanScreen"), (m) => m.PlanScreen),
  pitch: load(() => import("@/components/screens/PitchScreen"), (m) => m.PitchScreen),
  studio: load(() => import("@/components/screens/StudioScreen"), (m) => m.StudioScreen),
  settings: load(() => import("@/components/screens/SettingsScreen"), (m) => m.SettingsScreen),
};

/** Order used to decide whether a screen slides in from the left or the right. */
const order: Screen[] = ["home", "advisor", "explore", "plan", "money", "pitch", "studio", "settings"];

function CurrentScreen() {
  const { screen, hydrated } = useApp();
  // Remember the screen we came from (React's "store previous value in state" pattern).
  const [history, setHistory] = useState({ current: screen, previous: screen });
  if (history.current !== screen) setHistory({ current: screen, previous: history.current });
  const direction = order.indexOf(screen) >= order.indexOf(history.previous) ? 1 : -1;

  // After the first screen shows, quietly fetch the others so switching is instant.
  useEffect(() => {
    const idle = window.requestIdleCallback ?? ((callback: () => void) => window.setTimeout(callback, 1200));
    idle(() => {
      void import("@/components/screens/AdvisorScreen");
      void import("@/components/screens/ExploreScreen");
      void import("@/components/screens/MoneyScreen");
      void import("@/components/screens/PlanScreen");
    });
  }, []);

  if (!hydrated) return <ScreenSkeleton />;
  const ScreenComponent = screens[screen];
  // Enter-only transition: the new screen mounts at once, so it can never wait on an exit animation.
  return (
    <motion.div
      key={screen}
      initial={{ opacity: 0, x: 18 * direction }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
    >
      <ScreenComponent />
    </motion.div>
  );
}

function Gate() {
  const { status, user } = useAuth();
  if (status === "loading") return <Splash />;
  if (!user) return <AuthScreen />;
  return (
    // key: a different account always starts from its own saved plan
    <AppProvider key={user.id}>
      <AppShell>
        <CurrentScreen />
      </AppShell>
    </AppProvider>
  );
}

const subscribeNothing = () => () => {};

export default function VyaparSaathiCityApp() {
  // Phone preview (Settings → App look test): on a laptop, show the app inside a phone frame.
  const framed = useSyncExternalStore(subscribeNothing, () => phonePreviewEnabled() && !isEmbedded() && window.innerWidth >= 900, () => false);

  useEffect(() => {
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }
  }, []);

  if (framed) return <PhoneFrame />;
  return (
    <MotionConfig reducedMotion="user">
      <AuthProvider>
        <Gate />
      </AuthProvider>
    </MotionConfig>
  );
}
