"use client";

import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useState } from "react";

const PINS = [
  { x: 18, y: 30, e: "🍛" }, { x: 72, y: 22, e: "☕" }, { x: 44, y: 55, e: "🛒" }, { x: 82, y: 64, e: "💇" },
  { x: 26, y: 72, e: "📱" }, { x: 58, y: 34, e: "🧁" }, { x: 36, y: 18, e: "🏫" }, { x: 64, y: 80, e: "🚉" },
];
const STEPS = ["Unrolling the city map…", "Counting chai stalls…", "Spotting busy corners…", "Dropping shop pins…", "Almost ready!"];

/** Playful stand-in while the map and its places load: a mini city with pins dropping in. */
export function MapLoader({ city }: { city?: string }) {
  const [step, setStep] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setStep((value) => Math.min(value + 1, STEPS.length - 1)), 1100);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div role="status" aria-live="polite" className="map-loader relative h-[420px] w-full overflow-hidden rounded-2xl border border-line">
      <div className="map-loader-roads absolute inset-0" aria-hidden="true" />
      <div className="map-loader-radar absolute left-1/2 top-1/2 h-[520px] w-[520px] -translate-x-1/2 -translate-y-1/2" aria-hidden="true" />
      {PINS.map((pin, index) => (
        <motion.span
          key={pin.e + index}
          aria-hidden="true"
          className="absolute grid h-9 w-9 place-items-center rotate-45 rounded-full rounded-br-none bg-surface text-lg shadow-lg ring-2 ring-accent/50"
          style={{ left: `${pin.x}%`, top: `${pin.y}%` }}
          initial={{ y: -260, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ delay: 0.25 + index * 0.35, type: "spring", stiffness: 260, damping: 14, repeat: Infinity, repeatDelay: PINS.length * 0.35 + 1.2, repeatType: "loop" }}
        ><span className="inline-block -rotate-45">{pin.e}</span></motion.span>
      ))}
      <div className="absolute inset-x-4 bottom-4 rounded-2xl bg-surface/90 p-3 shadow-lg backdrop-blur">
        <div className="flex items-center gap-2">
          <motion.span className="text-xl" animate={{ rotate: [0, -15, 15, 0], y: [0, -3, 0] }} transition={{ duration: 1.2, repeat: Infinity }} aria-hidden="true">🛺</motion.span>
          <div className="min-w-0 flex-1">
            <AnimatePresence mode="wait">
              <motion.p key={step} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} className="text-sm font-bold">
                {STEPS[step]}
              </motion.p>
            </AnimatePresence>
            {city && <p className="text-[11px] text-muted">{city}</p>}
          </div>
        </div>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2">
          <motion.div className="h-full rounded-full bg-accent" initial={{ width: "6%" }} animate={{ width: "92%" }} transition={{ duration: STEPS.length * 1.1, ease: "easeOut" }} />
        </div>
      </div>
    </div>
  );
}
