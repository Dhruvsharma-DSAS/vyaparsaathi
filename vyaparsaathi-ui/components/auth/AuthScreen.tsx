"use client";

import { clsx } from "clsx";
import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useState, type FormEvent } from "react";
import { BrandMark } from "@/components/brand";
import { Icon } from "@/components/ui";
import { storageKey } from "@/lib/config";
import { getCopy, isLanguage, languageOptions, type Language } from "@/lib/i18n";
import { useAuth } from "@/state/AuthProvider";

type Mode = "signIn" | "signUp";

function savedLanguage(): Language {
  try {
    const saved = JSON.parse(window.localStorage.getItem(storageKey) ?? "{}") as { language?: string };
    return saved.language && isLanguage(saved.language) ? saved.language : "English";
  } catch {
    return "English";
  }
}

const modeFromHash = (): Mode => (typeof window !== "undefined" && window.location.hash === "#signup" ? "signUp" : "signIn");

/**
 * Sign in / Create account as two separate pages (#signin, #signup).
 * Laptop: brand story on the left, form on the right. Phone: stacked.
 */
export function AuthScreen() {
  const { signIn, signUp } = useAuth();
  const [language, setLanguage] = useState<Language>(() => (typeof window === "undefined" ? "English" : savedLanguage()));
  const [mode, setModeState] = useState<Mode>(modeFromHash);
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [remember, setRemember] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  // Message passed back from a failed Google sign-in (?auth_error=...).
  const [error, setError] = useState(() => {
    if (typeof window === "undefined") return "";
    return (new URLSearchParams(window.location.search).get("auth_error") ?? "").slice(0, 160);
  });
  const [busy, setBusy] = useState(false);
  const [googleOn, setGoogleOn] = useState(false);
  const { x, t } = getCopy(language);

  useEffect(() => {
    // Show the Google button only when the server has Google keys.
    fetch("/api/auth/providers").then((response) => response.json()).then((data: { google?: boolean }) => setGoogleOn(Boolean(data.google))).catch(() => undefined);
    if (window.location.search.includes("auth_error")) window.history.replaceState(null, "", "/#signin");
  }, []);

  useEffect(() => {
    const onHash = () => { setModeState(modeFromHash()); setError(""); };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const setMode = (next: Mode) => {
    window.history.replaceState(null, "", next === "signUp" ? "#signup" : "#signin");
    setModeState(next);
    setError("");
  };

  const fields: Array<{ key: keyof typeof form; label: string; type: string; autoComplete: string; icon: string; hint?: string; show: boolean }> = [
    { key: "name", label: x.fullName, type: "text", autoComplete: "name", icon: "person", show: mode === "signUp" },
    { key: "email", label: x.email, type: "email", autoComplete: "email", icon: "mail", show: true },
    { key: "password", label: x.password, type: showPassword ? "text" : "password", autoComplete: mode === "signUp" ? "new-password" : "current-password", icon: "lock", hint: mode === "signUp" ? x.passwordHint : undefined, show: true },
  ];

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    const message = mode === "signIn" ? await signIn(form.email, form.password, remember) : await signUp(form.name, form.email, form.password);
    setBusy(false);
    if (message) setError(message);
  };

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[1.05fr_1fr]">
      {/* Brand story (laptop) / banner (phone) */}
      <section className="brand-gradient relative overflow-hidden px-6 pb-8 pt-6 text-white lg:flex lg:flex-col lg:justify-between lg:px-14 lg:py-12">
        <div aria-hidden="true" className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-white/10 blur-2xl" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-32 -left-20 h-96 w-96 rounded-full bg-saffron/25 blur-3xl" />
        <div className="relative flex items-center justify-between">
          <BrandMark light />
          <select
            aria-label="Language"
            value={language}
            onChange={(event) => setLanguage(event.target.value as Language)}
            className="rounded-full border border-white/30 bg-white/10 px-3 py-1.5 text-sm text-white backdrop-blur [&>option]:text-ink"
          >
            {languageOptions.map((option) => <option key={option.code} value={option.code}>{option.label}</option>)}
          </select>
        </div>

        <div className="relative mt-6 lg:mt-0">
          <motion.h1 initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }} className="max-w-md text-3xl font-extrabold leading-tight lg:text-5xl">
            {x.authTitle}
          </motion.h1>
          <ul className="mt-5 hidden space-y-3 lg:block">
            {[x.authBenefit1, x.authBenefit2, x.authBenefit3].map((benefit, index) => (
              <motion.li key={benefit} initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.15 + index * 0.08 }} className="flex items-center gap-3 text-base text-white/90">
                <span className="grid h-8 w-8 place-items-center rounded-full bg-white/15"><Icon name={["map", "smart_toy", "receipt_long"][index]} className="text-[18px]" /></span>
                {benefit}
              </motion.li>
            ))}
          </ul>
          <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2, duration: 0.5 }} className="mt-6 overflow-hidden rounded-3xl border border-white/20 bg-white/90 shadow-2xl lg:max-w-lg">
            <video className="aspect-video w-full object-cover" autoPlay muted loop playsInline poster="/media/saathi-story-poster.jpg" aria-label={x.videoCaption}>
              <source src="/media/saathi-story.webm" type="video/webm" />
              <source src="/media/saathi-story.mp4" type="video/mp4" />
            </video>
          </motion.div>
        </div>
        <p className="relative mt-6 hidden text-xs text-white/70 lg:block">{t.sampleNotice}</p>
      </section>

      {/* Form */}
      <section className="mx-auto flex w-full max-w-md flex-col justify-center px-6 py-8 lg:px-10">
        <AnimatePresence mode="wait">
          <motion.div key={mode} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.2 }}>
            <h2 className="text-2xl font-extrabold">{mode === "signIn" ? x.welcomeBack : x.createTitle}</h2>
            <p className="mt-1 text-sm text-muted">{x.authSub}</p>
          </motion.div>
        </AnimatePresence>

        <div className="relative mt-6 grid grid-cols-2 rounded-full border border-line bg-surface-2/70 p-1" role="tablist">
          {(["signIn", "signUp"] as Mode[]).map((option) => (
            <button
              key={option}
              type="button"
              role="tab"
              aria-selected={mode === option}
              onClick={() => setMode(option)}
              className={clsx("relative z-10 rounded-full px-3 py-2.5 text-sm font-semibold transition-colors", mode === option ? "text-accent" : "text-muted")}
            >
              {mode === option && <motion.span layoutId="auth-tab" className="absolute inset-0 -z-10 rounded-full bg-surface shadow-sm" transition={{ type: "spring", stiffness: 420, damping: 34 }} />}
              {x[option]}
            </button>
          ))}
        </div>

        {googleOn && (
          <>
            <a
              href="/api/auth/google"
              className="mt-5 flex w-full items-center justify-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3.5 font-semibold shadow-sm transition hover:border-accent/60 hover:shadow-md active:scale-[0.98]"
            >
              <svg viewBox="0 0 48 48" className="h-5 w-5" aria-hidden="true">
                <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
                <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
                <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
                <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
              </svg>
              {x.continueGoogle}
            </a>
            <div className="mt-4 flex items-center gap-3 text-xs uppercase tracking-widest text-muted" aria-hidden="true">
              <span className="h-px flex-1 bg-line" />{x.or}<span className="h-px flex-1 bg-line" />
            </div>
          </>
        )}

        <form onSubmit={(event) => void submit(event)} className="mt-5 space-y-3" noValidate>
          <AnimatePresence initial={false}>
            {fields.filter((field) => field.show).map((field) => (
              <motion.label
                key={field.key}
                layout
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.22 }}
                className="block overflow-hidden text-xs font-semibold text-muted"
              >
                {field.label}
                <span className="relative mt-1 block">
                  <Icon name={field.icon} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[20px] text-muted" />
                  <input
                    type={field.type}
                    autoComplete={field.autoComplete}
                    required
                    value={form[field.key]}
                    onChange={(event) => setForm((previous) => ({ ...previous, [field.key]: event.target.value }))}
                    className="w-full rounded-2xl border border-line bg-surface py-3.5 pl-11 pr-12 text-base font-normal text-ink outline-none transition focus:border-accent focus:ring-4 focus:ring-accent/15"
                  />
                  {field.key === "password" && (
                    <button
                      type="button"
                      onClick={() => setShowPassword((value) => !value)}
                      aria-label={showPassword ? x.hidePassword : x.showPassword}
                      className="absolute right-2 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full text-muted hover:bg-surface-2"
                    ><Icon name={showPassword ? "visibility_off" : "visibility"} className="text-[20px]" /></button>
                  )}
                </span>
                {field.hint && <span className="mt-1 block font-normal">{field.hint}</span>}
              </motion.label>
            ))}
          </AnimatePresence>

          {mode === "signIn" && (
            <label className="flex cursor-pointer items-center gap-2 pt-1 text-sm">
              <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
              {x.keepSignedIn}
            </label>
          )}

          <AnimatePresence>
            {error && (
              <motion.p role="alert" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="rounded-2xl bg-bad-soft p-3 text-sm text-bad">
                {error}
              </motion.p>
            )}
          </AnimatePresence>

          <motion.button
            type="submit"
            disabled={busy}
            whileTap={{ scale: 0.97 }}
            className="brand-gradient flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-4 font-bold text-white shadow-lg shadow-accent/25 disabled:opacity-60"
          >
            {busy ? <Icon name="progress_activity" className="animate-spin" /> : <Icon name={mode === "signIn" ? "login" : "person_add"} />}
            {busy ? x.authWorking : x[mode]}
          </motion.button>
        </form>

        <p className="mt-5 text-center text-sm text-muted">
          {mode === "signIn" ? x.newHere : x.haveAccount}{" "}
          <button type="button" onClick={() => setMode(mode === "signIn" ? "signUp" : "signIn")} className="font-semibold text-accent underline-offset-4 hover:underline">
            {mode === "signIn" ? x.signUp : x.signIn}
          </button>
        </p>
        <p className="mt-6 rounded-2xl bg-warn-soft p-3 text-xs leading-relaxed text-warn lg:hidden">{t.sampleNotice}</p>
      </section>
    </div>
  );
}
