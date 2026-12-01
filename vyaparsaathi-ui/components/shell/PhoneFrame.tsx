"use client";

import { useEffect, useState } from "react";
import { BrandMark } from "@/components/brand";
import { Icon } from "@/components/ui";

const PREVIEW_KEY = "vyaparsaathi-phone-preview";

export const isEmbedded = () => {
  try { return new URLSearchParams(window.location.search).get("embed") === "1"; } catch { return false; }
};

export const phonePreviewEnabled = () => {
  try { return window.localStorage.getItem(PREVIEW_KEY) === "1"; } catch { return false; }
};

/** Turns the phone preview on or off and reloads the whole page (also from inside the frame). */
export function setPhonePreview(on: boolean) {
  try {
    if (on) window.localStorage.setItem(PREVIEW_KEY, "1");
    else window.localStorage.removeItem(PREVIEW_KEY);
  } catch {
    // Storage blocked: nothing to change.
  }
  (window.top ?? window).location.href = "/";
}

const devices = [
  { id: "phone", label: "Phone", width: 390, height: 844 },
  { id: "small", label: "Small phone", width: 360, height: 740 },
  { id: "tablet", label: "Tablet", width: 768, height: 1024 },
] as const;

/**
 * "App look test": the real app running inside a phone frame on a laptop, so you can see
 * and use it exactly as it looks on a phone (same account and data — same site, same cookies).
 */
export function PhoneFrame() {
  const [device, setDevice] = useState<(typeof devices)[number]>(devices[0]);
  const [scale, setScale] = useState(1);
  const [time, setTime] = useState("9:41");

  useEffect(() => {
    const tick = () => setTime(new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).replace(/\s?[AP]M$/i, ""));
    const first = window.setTimeout(tick, 0);
    const id = window.setInterval(tick, 30_000);
    return () => { window.clearTimeout(first); window.clearInterval(id); };
  }, []);

  useEffect(() => {
    const fit = () => setScale(Math.min(1, (window.innerHeight - 120) / (device.height + 28)));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [device]);

  return (
    <div className="flex min-h-screen flex-col items-center bg-[radial-gradient(circle_at_30%_20%,var(--accent-soft),transparent_55%),radial-gradient(circle_at_80%_80%,var(--saffron-soft),transparent_50%)] px-4 py-5">
      <div className="mb-4 flex w-full max-w-3xl items-center justify-between gap-3">
        <BrandMark />
        <div className="flex items-center gap-2">
          {devices.map((option) => (
            <button
              key={option.id}
              type="button"
              aria-pressed={device.id === option.id}
              onClick={() => setDevice(option)}
              className={device.id === option.id ? "rounded-full bg-ink px-3 py-1.5 text-xs font-bold text-bg" : "rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold"}
            >{option.label}</button>
          ))}
          <button type="button" onClick={() => setPhonePreview(false)} className="flex items-center gap-1 rounded-full bg-accent px-3 py-1.5 text-xs font-bold text-white">
            <Icon name="close_fullscreen" className="text-[16px]" />Exit preview
          </button>
        </div>
      </div>
      <div style={{ width: (device.width + 28) * scale, height: (device.height + 28) * scale }}>
        <div
          className="relative origin-top-left rounded-[3rem] bg-[#0f1a14] p-[14px] shadow-[0_40px_80px_-30px_rgba(16,38,26,0.6)] ring-1 ring-black/40"
          style={{ width: device.width + 28, height: device.height + 28, transform: `scale(${scale})` }}
        >
          <div className="flex h-full w-full flex-col overflow-hidden rounded-[2.3rem] bg-bg">
            {/* Status bar, so the app starts below the notch like on a real phone */}
            <div aria-hidden="true" className="relative flex h-[44px] shrink-0 items-center justify-between px-7 text-[13px] font-semibold text-ink">
              <span>{time}</span>
              {device.id !== "tablet" && <span className="absolute left-1/2 top-[8px] h-[26px] w-[110px] -translate-x-1/2 rounded-full bg-black" />}
              <span className="flex items-center gap-1">
                <Icon name="signal_cellular_alt" className="text-[16px]" /><Icon name="wifi" className="text-[16px]" /><Icon name="battery_full" className="rotate-90 text-[16px]" />
              </span>
            </div>
            <iframe title="VyaparSaathi phone preview" src="/?embed=1" className="w-full flex-1 border-0 bg-bg" />
          </div>
        </div>
      </div>
      <p className="mt-4 text-xs text-muted">App look test · {device.width} × {device.height} · this is the live app, not a picture</p>
    </div>
  );
}
