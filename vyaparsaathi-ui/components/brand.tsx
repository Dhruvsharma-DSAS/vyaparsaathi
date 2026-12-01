"use client";

import { clsx } from "clsx";
import { motion } from "framer-motion";
import { Icon } from "@/components/ui";

/** Logo tile + wordmark used in the header, sidebar, sign-in page and splash. */
export function BrandMark({ light, compact }: { light?: boolean; compact?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <span className={clsx("grid h-10 w-10 shrink-0 place-items-center rounded-2xl shadow-md", light ? "bg-white text-accent" : "brand-gradient text-white shadow-accent/30")}>
        <Icon name="storefront" filled className="text-[22px]" />
      </span>
      {!compact && (
        <span className="leading-tight">
          <span className={clsx("block text-[18px] font-extrabold tracking-tight", light ? "text-white" : "text-ink")} style={{ fontFamily: "var(--font-display)" }}>VyaparSaathi</span>
          <span className={clsx("block text-[10px] font-bold uppercase tracking-[0.22em]", light ? "text-white/70" : "text-accent")}>City business planner</span>
        </span>
      )}
    </span>
  );
}

/** Branded loading screen while the session is checked. */
export function Splash() {
  return (
    <div className="grid min-h-screen place-items-center bg-bg" role="status" aria-label="Loading VyaparSaathi">
      <div className="flex flex-col items-center">
        <div className="relative grid h-28 w-28 place-items-center">
          <motion.span
            aria-hidden="true"
            className="absolute inset-0 rounded-full border-4 border-accent/15 border-t-accent"
            animate={{ rotate: 360 }}
            transition={{ repeat: Infinity, duration: 1.1, ease: "linear" }}
          />
          <motion.span
            initial={{ scale: 0.6, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: "spring", stiffness: 260, damping: 18 }}
            className="brand-gradient grid h-16 w-16 place-items-center rounded-2xl text-white shadow-xl shadow-accent/30"
          >
            <Icon name="storefront" filled className="text-[32px]" />
          </motion.span>
        </div>
        <motion.p initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 }} className="mt-5 text-xl font-extrabold tracking-tight" style={{ fontFamily: "var(--font-display)" }}>
          VyaparSaathi
        </motion.p>
        <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.3 }} className="mt-1 text-xs font-semibold uppercase tracking-[0.22em] text-muted">
          Plan · Map · Grow
        </motion.p>
        <span className="mt-5 h-1 w-40 overflow-hidden rounded-full bg-surface-2"><span className="loading-bar block h-full w-1/3 rounded-full bg-accent" /></span>
      </div>
    </div>
  );
}

/** Placeholder blocks shown while a screen's data loads. */
export function ScreenSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading">
      <div className="skeleton h-8 w-2/3 rounded-xl" />
      <div className="skeleton h-44 rounded-3xl" />
      <div className="grid grid-cols-2 gap-3">
        <div className="skeleton h-24 rounded-3xl" />
        <div className="skeleton h-24 rounded-3xl" />
      </div>
      <div className="skeleton h-32 rounded-3xl" />
    </div>
  );
}
