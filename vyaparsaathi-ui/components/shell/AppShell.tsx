"use client";

import { clsx } from "clsx";
import { AnimatePresence, motion } from "framer-motion";
import { useState, type ReactNode } from "react";
import { BrandMark } from "@/components/brand";
import { Icon } from "@/components/ui";
import { LanguageStatusBanner } from "@/components/shell/LanguageStatusBanner";
import { navItems, screenSection } from "@/lib/config";
import { languageOptions } from "@/lib/i18n";
import { useApp } from "@/state/AppProvider";

/** Phones: a phone-width column with a top bar and floating dock. Laptops (lg+): a sidebar and a wider page. */

function LanguageMenu({ up, wide }: { up?: boolean; wide?: boolean }) {
  const { language, changeLanguage, languageStatus } = useApp();
  const [open, setOpen] = useState(false);
  const busy = languageStatus.phase === "translating";
  return (
    <div className="relative">
      <button
        type="button"
        aria-label="Change language"
        aria-expanded={open}
        aria-busy={busy}
        disabled={busy}
        onClick={() => setOpen((value) => !value)}
        className={clsx(
          "flex items-center gap-3 text-ink/80 transition hover:bg-accent-soft hover:text-accent active:scale-95",
          wide ? "h-11 w-full rounded-2xl px-3 text-sm font-semibold" : "h-10 w-10 justify-center rounded-full",
        )}
      >
        {busy ? <Icon name="progress_activity" className="animate-spin text-[21px] text-accent" /> : <Icon name="translate" className="text-[21px]" />}
        {wide && <span>{languageOptions.find((option) => option.code === language)?.label ?? language}</span>}
      </button>
      {open && (
        <div className={clsx("absolute z-[1100] w-40 rounded-2xl border border-line bg-surface p-1.5 shadow-xl", up ? "bottom-12 left-0" : "right-0 top-12")}>
          {languageOptions.map((option) => (
            <button
              type="button"
              key={option.code}
              onClick={() => { void changeLanguage(option.code); setOpen(false); }}
              className={clsx(
                "w-full rounded-lg px-3 py-2 text-left text-sm",
                language === option.code ? "bg-accent-soft font-bold text-accent" : "hover:bg-surface-2",
              )}
            >{option.label}</button>
          ))}
        </div>
      )}
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const app = useApp();
  const { copy, screen, navigate, isOnline, theme, setTheme } = app;
  const activeSection = screenSection[screen];
  const title = navItems.find((item) => item.screen === activeSection)?.title(copy) ?? "VyaparSaathi City";
  const iconButton = "grid h-10 w-10 place-items-center rounded-full text-ink/80 transition hover:bg-accent-soft hover:text-accent active:scale-95";

  return (
    <div className="relative mx-auto min-h-screen max-w-md overflow-x-clip bg-bg/70 text-ink sm:my-0 sm:shadow-[0_30px_80px_-30px_rgba(16,38,26,0.35)] lg:max-w-none lg:overflow-visible lg:bg-transparent lg:shadow-none">
      {/* Laptop sidebar */}
      <aside className="glass no-print fixed inset-y-0 left-0 z-[1000] hidden w-64 flex-col border-r border-line/60 px-4 py-6 lg:flex">
        <button type="button" onClick={() => navigate("home")} className="mb-8 rounded-2xl px-2 text-left" aria-label={copy.t.navHome}><BrandMark /></button>
        <nav aria-label="Main navigation" className="flex flex-col gap-1">
          {[...navItems, { screen: "studio" as const, icon: "auto_awesome", label: () => copy.x.navStudio }, { screen: "settings" as const, icon: "settings", label: () => copy.x.navSettings }].map((item) => {
            const active = screen === "settings" || screen === "studio" ? item.screen === screen : activeSection === item.screen;
            return (
              <button
                key={item.screen}
                type="button"
                onClick={() => navigate(item.screen)}
                aria-current={active ? "page" : undefined}
                className={clsx("relative isolate flex h-12 items-center gap-3 rounded-2xl px-3 text-[15px] font-semibold transition-colors", active ? "text-white" : "text-muted hover:bg-accent-soft hover:text-ink")}
              >
                {active && <motion.span layoutId="side-pill" className="brand-gradient absolute inset-0 -z-10 rounded-2xl shadow-md shadow-accent/30" transition={{ type: "spring", stiffness: 480, damping: 36 }} />}
                <Icon name={item.icon} filled={active} className="text-[22px]" />
                {item.label(copy)}
              </button>
            );
          })}
        </nav>
        <div className="mt-auto space-y-1 border-t border-line/60 pt-4">
          <button
            type="button"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            className="flex h-11 w-full items-center gap-3 rounded-2xl px-3 text-sm font-semibold text-ink/80 transition hover:bg-accent-soft hover:text-accent"
          ><Icon name={theme === "dark" ? "light_mode" : "dark_mode"} className="text-[21px]" />{copy.x[theme === "dark" ? "light" : "dark"]}</button>
          <LanguageMenu up wide />
          {app.syncState === "saved" && <p className="flex items-center gap-2 px-3 pt-2 text-xs font-semibold text-accent"><Icon name="cloud_done" className="text-[16px]" />{copy.x.savedToAccount}</p>}
          {!isOnline && <p className="px-3 pt-2 text-xs font-bold text-warn">{copy.t.offlineLabel}</p>}
        </div>
      </aside>

      <header className="glass header-solid no-print fixed inset-x-0 top-0 z-[1000] mx-auto flex h-16 max-w-md items-center justify-between border-b border-line/60 px-4 lg:hidden">
        <button type="button" onClick={() => navigate("home")} className="flex min-w-0 items-center gap-2.5 rounded-full pr-2" aria-label={copy.t.navHome}>
          <span className="brand-gradient grid h-9 w-9 shrink-0 place-items-center rounded-xl text-white shadow-md shadow-accent/30">
            <Icon name="storefront" filled className="text-[20px]" />
          </span>
          <span className="truncate text-[17px] font-extrabold tracking-tight" style={{ fontFamily: "var(--font-display)" }}>
            {screen === "home" ? "VyaparSaathi" : title}
          </span>
          {!isOnline && <span className="rounded-full bg-warn-soft px-2 py-1 text-[9px] font-bold text-warn">{copy.t.offlineLabel}</span>}
          {app.syncState === "saved" && (
            <motion.span key={app.syncState} initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} title={copy.x.savedToAccount} aria-label={copy.x.savedToAccount}>
              <Icon name="cloud_done" className="text-[18px] text-accent" />
            </motion.span>
          )}
        </button>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            aria-label={`${copy.x.theme}: ${copy.x[theme === "dark" ? "light" : "dark"]}`}
            className={iconButton}
          ><Icon name={theme === "dark" ? "light_mode" : "dark_mode"} className="text-[21px]" /></button>
          <LanguageMenu />
          <button
            type="button"
            aria-label={copy.x.navSettings}
            aria-current={screen === "settings" ? "page" : undefined}
            onClick={() => navigate("settings")}
            className={clsx(iconButton, screen === "settings" && "bg-accent-soft text-accent")}
          ><Icon name="settings" className="text-[21px]" /></button>
        </div>
      </header>

      <LanguageStatusBanner />

      <main className="min-h-screen px-5 pb-32 pt-22 lg:ml-64 lg:px-10 lg:pb-16 lg:pt-10">
        <div className="lg:mx-auto lg:max-w-4xl">
        {!isOnline && <p className="mb-3 rounded-2xl bg-warn-soft p-3 text-xs text-warn">{copy.t.offlineStatus}</p>}
        {app.languageError && <p role="alert" className="mb-3 rounded-2xl bg-bad-soft p-3 text-sm text-bad">{app.languageError}</p>}
        {children}
        </div>
      </main>

      {/* Floating dock */}
      <nav
        aria-label="Main navigation"
        className="glass no-print isolate fixed inset-x-0 bottom-[max(env(safe-area-inset-bottom),14px)] lg:hidden z-[1000] mx-auto flex w-[calc(100%-28px)] max-w-[400px] justify-between rounded-full border border-line/70 p-1.5 shadow-[0_18px_40px_-16px_rgba(16,38,26,0.45)]"
      >
        {navItems.map((item) => {
          // Settings is not in the dock, so no dock item is highlighted there.
          const active = screen !== "settings" && screen !== "studio" && activeSection === item.screen;
          return (
            <button
              key={item.screen}
              type="button"
              onClick={() => navigate(item.screen)}
              aria-current={active ? "page" : undefined}
              aria-label={item.label(copy)}
              className={clsx(
                "relative flex h-12 min-w-0 items-center justify-center gap-1.5 rounded-full px-2 text-sm font-semibold transition-[flex-grow,color] duration-300",
                active ? "flex-[2.2] text-white" : "flex-1 text-muted hover:text-ink",
              )}
            >
              {active && <motion.span layoutId="nav-pill" className="brand-gradient absolute inset-0 -z-10 rounded-full shadow-md shadow-accent/30" transition={{ type: "spring", stiffness: 480, damping: 36 }} />}
              <Icon name={item.icon} filled={active} className="text-[22px]" />
              <AnimatePresence initial={false}>
                {active && (
                  <motion.span
                    initial={{ opacity: 0, width: 0 }}
                    animate={{ opacity: 1, width: "auto" }}
                    exit={{ opacity: 0, width: 0 }}
                    transition={{ duration: 0.2 }}
                    className="overflow-hidden whitespace-nowrap text-[13px]"
                  >{item.label(copy)}</motion.span>
                )}
              </AnimatePresence>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
