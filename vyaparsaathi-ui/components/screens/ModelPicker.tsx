"use client";

import { clsx } from "clsx";
import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/ui";
import type { ChatProvider } from "@/lib/types";

type Model = { id: ChatProvider; label: string };
type Look = { logo: string | null; name?: string; note: string; tags: string[] };

/**
 * Each model family's maker logo (files in /public/ai-logos, from the MIT-licensed LobeHub icon set;
 * the logos are trademarks of their owners and are shown only to name the model), plus a short note.
 */
const LOOKS: Array<[RegExp, Look]> = [
  [/^auto$/, { logo: null, note: "Picks the best working model for you", tags: ["Recommended"] }],
  [/^gemini$/, { logo: "gemini", note: "Google's fast all-rounder", tags: ["Fast", "Hindi"] }],
  [/^groq$/, { logo: "groq", note: "Super quick replies", tags: ["Fastest"] }],
  [/deepseek/i, { logo: "deepseek", name: "DeepSeek", note: "Strong thinker, uses app tools", tags: ["Smart", "Tools"] }],
  [/gpt-oss/i, { logo: "openai", name: "OpenAI", note: "Open model with clear reasoning", tags: ["Reasoning"] }],
  [/glm/i, { logo: "zhipu", name: "Z.ai", note: "Good at long, detailed plans", tags: ["Detailed"] }],
  [/kimi/i, { logo: "kimi", name: "Moonshot", note: "Careful answers for big questions", tags: ["Deep"] }],
  [/qwen/i, { logo: "qwen", name: "Alibaba", note: "Handles many Indian languages", tags: ["Multilingual"] }],
  [/gemma/i, { logo: "gemma", name: "Google", note: "Light and friendly", tags: ["Light"] }],
  [/llama/i, { logo: "meta", name: "Meta", note: "Popular open model", tags: ["Balanced"] }],
];

function lookOf(id: string): Look {
  const key = id.startsWith("hf:") ? id.slice(3) : id;
  return LOOKS.find(([pattern]) => pattern.test(key))?.[1] ?? { logo: "huggingface", note: "Open model", tags: [] };
}

function Badge({ id, size = "md" }: { id: string; size?: "sm" | "md" }) {
  const look = lookOf(id);
  const box = size === "sm" ? "h-9 w-9 rounded-xl" : "h-12 w-12 rounded-2xl";
  if (!look.logo) {
    return <span aria-hidden="true" className={clsx("grid shrink-0 place-items-center bg-gradient-to-br from-emerald-400 to-teal-600 font-black text-white shadow-sm", box)}>✦</span>;
  }
  return (
    <span aria-hidden="true" className={clsx("grid shrink-0 place-items-center bg-white shadow-sm ring-1 ring-black/5", box)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- small local SVG logo */}
      <img src={`/ai-logos/${look.logo}.svg`} alt="" className={size === "sm" ? "h-5 w-5" : "h-7 w-7"} />
    </span>
  );
}

export function ModelPicker({
  value, onChange, models, disabled, title, autoLabel,
}: {
  value: ChatProvider;
  onChange: (id: ChatProvider) => void;
  models: Model[];
  disabled?: boolean;
  title: string;
  autoLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const groups: Array<{ name: string; items: Model[] }> = [
    { name: "", items: [{ id: "auto", label: autoLabel }] },
    { name: "Google · Groq", items: [{ id: "gemini", label: "Gemini" }, { id: "groq", label: "Groq" }] },
    { name: "Hugging Face", items: models },
  ];
  const current = groups.flatMap((group) => group.items).find((item) => item.id === value) ?? groups[0].items[0];

  useEffect(() => {
    if (!open) return;
    const close = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [open]);

  const choose = (id: ChatProvider) => {
    onChange(id);
    setOpen(false);
    trigger.current?.focus();
  };

  return (
    <>
      <motion.button
        ref={trigger}
        type="button"
        whileTap={{ scale: 0.97 }}
        onClick={() => setOpen(true)}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="group flex w-full min-w-0 items-center gap-3 rounded-2xl border border-line bg-surface-2/60 px-2.5 py-2 text-left transition hover:border-accent/60 hover:bg-accent-soft/40 disabled:opacity-50"
      >
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span key={current.id} initial={{ scale: 0.4, rotate: -30, opacity: 0 }} animate={{ scale: 1, rotate: 0, opacity: 1 }} exit={{ scale: 0.4, opacity: 0 }} transition={{ type: "spring", stiffness: 420, damping: 18 }}>
            <Badge id={current.id} size="sm" />
          </motion.span>
        </AnimatePresence>
        <span className="min-w-0 flex-1">
          <span className="block text-[10px] font-bold uppercase tracking-wider text-muted">{title}</span>
          <span className="block truncate text-sm font-bold text-ink">{current.label}</span>
        </span>
        <Icon name="unfold_more" className="text-[20px] text-muted transition group-hover:text-accent" />
      </motion.button>

      {typeof document !== "undefined" && createPortal(<AnimatePresence>
        {open && (
          <div className="fixed inset-0 z-[1200] flex items-end justify-center sm:items-center sm:p-6">
            <motion.button
              type="button"
              aria-label="Close"
              tabIndex={-1}
              onClick={() => setOpen(false)}
              className="absolute inset-0 bg-black/40 backdrop-blur-[2px]"
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            />
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label={title}
              initial={{ y: "100%", opacity: 0.6 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: "100%", opacity: 0 }}
              transition={{ type: "spring", stiffness: 340, damping: 32 }}
              className="relative flex max-h-[82vh] w-full max-w-md flex-col overflow-hidden rounded-t-[28px] border border-line bg-surface shadow-2xl sm:rounded-[28px]"
            >
              <div className="mx-auto mt-2.5 h-1.5 w-10 rounded-full bg-line sm:hidden" aria-hidden="true" />
              <div className="flex items-center justify-between px-5 pb-2 pt-3">
                <div>
                  <p className="text-lg font-black">{title}</p>
                  <p className="text-xs text-muted">Pick who answers in Saathi</p>
                </div>
                <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="grid h-9 w-9 place-items-center rounded-full bg-surface-2 text-muted transition hover:rotate-90 hover:text-ink">
                  <Icon name="close" />
                </button>
              </div>
              <div className="overflow-y-auto px-3 pb-5" role="radiogroup" aria-label={title}>
                {groups.map((group, groupIndex) => (
                  <div key={group.name || "auto"} className="mt-2">
                    {group.name && (
                      <p className="flex items-center gap-1.5 px-2 pb-1.5 pt-2 text-[11px] font-bold uppercase tracking-wider text-muted">
                        {group.name === "Hugging Face" && (
                          // eslint-disable-next-line @next/next/no-img-element -- small local SVG logo
                          <img src="/ai-logos/huggingface.svg" alt="" className="h-4 w-4" />
                        )}
                        {group.name}
                      </p>
                    )}
                    {group.items.length === 0 && (
                      <p className="mx-2 rounded-2xl border border-dashed border-line px-3 py-3 text-xs leading-snug text-muted">
                        Hugging Face models show here when the AI server is connected and switched on.
                      </p>
                    )}
                    <div className="space-y-1.5">
                      {group.items.map((item, index) => {
                        const look = lookOf(item.id);
                        const selected = item.id === value;
                        return (
                          <motion.button
                            key={item.id}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            autoFocus={selected}
                            onClick={() => choose(item.id)}
                            initial={{ opacity: 0, y: 12 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: 0.03 * (groupIndex * 3 + index) }}
                            whileHover={{ x: 3 }}
                            whileTap={{ scale: 0.98 }}
                            className={clsx(
                              "relative flex w-full items-center gap-3 rounded-2xl border px-3 py-2.5 text-left outline-none transition focus-visible:ring-4 focus-visible:ring-accent/20",
                              selected ? "border-accent bg-accent-soft/60" : "border-transparent hover:border-line hover:bg-surface-2/70",
                            )}
                          >
                            <Badge id={item.id} />
                            <span className="min-w-0 flex-1">
                              <span className="block break-words text-sm font-bold leading-tight">
                                {item.label}
                                {look.name && <span className="ml-1.5 text-[11px] font-semibold text-muted">by {look.name}</span>}
                              </span>
                              <span className="mt-0.5 block text-xs leading-snug text-muted">{look.note}</span>
                              {look.tags.length > 0 && (
                                <span className="mt-1 flex flex-wrap gap-1">
                                  {look.tags.map((tag) => <span key={tag} className="rounded-full bg-surface-2 px-2 py-0.5 text-[10px] font-bold text-ink/80">{tag}</span>)}
                                </span>
                              )}
                            </span>
                            <span className={clsx("grid h-6 w-6 shrink-0 place-items-center rounded-full border-2 transition", selected ? "border-accent bg-accent text-accent-ink" : "border-line")}>
                              {selected && <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 500, damping: 15 }}><Icon name="check" className="text-[16px]" /></motion.span>}
                            </span>
                          </motion.button>
                        );
                      })}
                    </div>
                  </div>
                ))}
                <p className="px-2 pt-4 text-[11px] leading-snug text-muted">If a model is busy, Saathi answers with Gemini or Groq so you are never stuck.</p>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>, document.body)}
    </>
  );
}
