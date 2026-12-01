"use client";

import { clsx } from "clsx";
import { AnimatePresence, motion } from "framer-motion";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Button, Card, CardTitle, Icon, Notice, PageHeader } from "@/components/ui";
import { useApp } from "@/state/AppProvider";

type Kind = "image" | "video";
type Job = {
  id: string; kind: Kind; status: "queued" | "running" | "done" | "failed"; prompt: string; model: string;
  progress: number; elapsed_seconds: number; expected_seconds: number; attempts: number; file_url: string | null;
  error: { code: string; message: string; retryable: boolean } | null;
};
type Status = {
  configured: boolean; signed_in: boolean;
  features: Record<"chat" | "agent" | "image" | "video" | "embeddings", boolean>;
  models: { image: Array<{ id: string; label: string }>; video: Array<{ id: string; label: string }> };
};

const base = "/api/backend";

/** Maker logo, a short note and a cost hint per image/video model (logos: /public/ai-logos, MIT LobeHub set). */
const MODEL_LOOKS: Array<[RegExp, { logo: string; maker: string; note: string; tag: string }]> = [
  [/FLUX\.1-schnell/i, { logo: "flux", maker: "Black Forest Labs", note: "Fastest, great for product shots", tag: "Lowest cost" }],
  [/FLUX\.1-dev/i, { logo: "flux", maker: "Black Forest Labs", note: "More detail, a bit slower", tag: "Detailed" }],
  [/Qwen-Image/i, { logo: "qwen", maker: "Alibaba", note: "Best when the picture needs text", tag: "Text on image" }],
  [/Z-Image/i, { logo: "alibaba", maker: "Alibaba", note: "Quick and colourful", tag: "Fast" }],
  [/Krea/i, { logo: "krea", maker: "Krea", note: "Stylish, poster-like look", tag: "Stylish" }],
  [/stable-diffusion/i, { logo: "stability", maker: "Stability AI", note: "Classic all-rounder", tag: "Classic" }],
  [/Wan2\.1/i, { logo: "alibaba", maker: "Alibaba", note: "Short clip, quickest to make", tag: "Lowest cost" }],
  [/Wan2\.2/i, { logo: "alibaba", maker: "Alibaba", note: "Smoother, more detailed clip", tag: "Better quality" }],
  [/LongCat/i, { logo: "longcat", maker: "Meituan", note: "Longer scenes", tag: "Longer" }],
];
const lookOf = (id: string) => MODEL_LOOKS.find(([pattern]) => pattern.test(id))?.[1] ?? { logo: "huggingface", maker: "Hugging Face", note: "Open model", tag: "" };
const prettyLabel = (label: string) => label.replace("stable-diffusion-xl-base-1.0", "Stable Diffusion XL");

function ModelCards({ options, value, onChange, label }: { options: Array<{ id: string; label: string }>; value: string; onChange: (id: string) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="grid gap-2 sm:grid-cols-2">
      {options.map((option, index) => {
        const look = lookOf(option.id);
        const selected = option.id === value;
        return (
          <motion.button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(option.id)}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: index * 0.03 }}
            whileHover={{ y: -2 }}
            whileTap={{ scale: 0.98 }}
            className={clsx(
              "flex items-center gap-3 rounded-2xl border p-2.5 text-left transition",
              selected ? "border-accent bg-accent-soft/60 shadow-sm" : "border-line bg-surface hover:border-accent/50",
            )}
          >
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white shadow-sm ring-1 ring-black/5">
              {/* eslint-disable-next-line @next/next/no-img-element -- small local SVG logo */}
              <img src={`/ai-logos/${look.logo}.svg`} alt="" className="h-6 w-6" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-bold leading-tight text-ink">{prettyLabel(option.label)}</span>
              <span className="block text-[11px] text-muted">{look.maker} · {look.note}</span>
              {look.tag && <span className={clsx("mt-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-bold", look.tag === "Lowest cost" ? "bg-accent text-accent-ink" : "bg-surface-2 text-ink/80")}>{look.tag}</span>}
            </span>
            <span className={clsx("grid h-5 w-5 shrink-0 place-items-center rounded-full border-2", selected ? "border-accent bg-accent text-accent-ink" : "border-line")}>
              {selected && <Icon name="check" className="text-[14px]" />}
            </span>
          </motion.button>
        );
      })}
    </div>
  );
}
const fileUrl = (job: Job) => (job.file_url ? `${base}${job.file_url}` : "");

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${base}${path}`, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) }, cache: "no-store" });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = body?.detail;
    throw new Error(typeof detail === "object" && detail?.message ? detail.message : typeof detail === "string" ? detail : "The studio could not be reached. Please try again.");
  }
  return body as T;
}

/** Promo studio: product images and short promo videos (Hugging Face, switched on by the server). */
export function StudioScreen() {
  const { copy, navigate } = useApp();
  const { x } = copy;
  const [status, setStatus] = useState<Status | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [kind, setKind] = useState<Kind>("image");
  const [prompt, setPrompt] = useState("");
  const [model, setModel] = useState("");
  const [videoModel, setVideoModel] = useState("");
  const [aspect, setAspect] = useState<"square" | "portrait" | "landscape">("square");
  const [jobs, setJobs] = useState<Job[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  const upsert = useCallback((job: Job) => setJobs((list) => [job, ...list.filter((item) => item.id !== job.id)]), []);

  useEffect(() => {
    let active = true;
    call<Status>("/api/hf/status").then((data) => {
      if (!active) return;
      setStatus(data);
      setLoaded(true);
      setModel((value) => value || data.models.image[0]?.id || "");
      setVideoModel((value) => value || data.models.video[0]?.id || "");
      if (!data.features.image && data.features.video) setKind("video");
      // Bring back recent and in-progress jobs, so a refresh never means submitting again.
      if (data.features.image || data.features.video) {
        call<{ jobs: Job[] }>("/api/hf/jobs").then((list) => {
          if (!active) return;
          setJobs(list.jobs);
          const running = list.jobs.find((job) => job.status === "queued" || job.status === "running");
          if (running) setCurrent(running.id);
        }).catch(() => undefined);
      }
    }).catch(() => { if (active) { setStatus(null); setLoaded(true); } });
    return () => { active = false; };
  }, []);

  // Poll the current job until it finishes.
  useEffect(() => {
    if (!current) return;
    let active = true;
    const tick = async () => {
      try {
        const { job } = await call<{ job: Job }>(`/api/hf/jobs/${current}`);
        if (!active) return;
        upsert(job);
        if (job.status === "queued" || job.status === "running") timer.current = window.setTimeout(tick, job.kind === "video" ? 3000 : 1500);
      } catch (problem) {
        if (active) setError(problem instanceof Error ? problem.message : String(problem));
      }
    };
    void tick();
    return () => { active = false; window.clearTimeout(timer.current); };
  }, [current, upsert]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (prompt.trim().length < 3 || busy) return;
    setError(""); setNote(""); setBusy(true);
    try {
      const body = kind === "image" ? { prompt: prompt.trim(), model, aspect } : { prompt: prompt.trim(), model: videoModel };
      const result = await call<{ job: Job; reused: boolean }>(`/api/hf/${kind}`, { method: "POST", body: JSON.stringify(body) });
      upsert(result.job);
      setCurrent(result.job.id);
      if (result.reused && result.job.status === "done") setNote(x.alreadyMade);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    } finally {
      setBusy(false);
    }
  };

  const retry = async (job: Job) => {
    setError("");
    try {
      const result = await call<{ job: Job }>(`/api/hf/jobs/${job.id}/retry`, { method: "POST" });
      upsert(result.job);
      setCurrent(null);
      window.setTimeout(() => setCurrent(job.id), 0);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    }
  };

  const active = jobs.find((job) => job.id === current) ?? null;
  const featureOn = status?.features[kind] ?? false;
  const running = active && (active.status === "queued" || active.status === "running");

  return (
    <div className="space-y-5">
      <PageHeader eyebrow="VyaparSaathi" title={x.navStudio} sub={x.studioSub} />

      {!loaded ? (
        <div className="skeleton h-64 rounded-3xl" role="status" aria-label="Loading" />
      ) : !status || (!status.features.image && !status.features.video) ? (
        <Notice tone="info">{x.studioOff}</Notice>
      ) : (
        <Card>
          <div className="mb-4 grid grid-cols-2 gap-1 rounded-2xl bg-surface-2 p-1" role="tablist">
            {(["image", "video"] as const).map((option) => (
              <button
                key={option}
                type="button"
                role="tab"
                aria-selected={kind === option}
                disabled={!status?.features[option]}
                onClick={() => setKind(option)}
                className={clsx("flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-sm font-semibold transition disabled:opacity-40", kind === option ? "bg-surface text-accent shadow-sm" : "text-muted")}
              >
                <Icon name={option === "image" ? "image" : "movie"} className="text-[18px]" />{option === "image" ? x.imageTab : x.videoTab}
              </button>
            ))}
          </div>

          <form onSubmit={(event) => void submit(event)} className="space-y-3">
            <label className="block text-sm font-semibold" htmlFor="studio-prompt">{x.promptLabel}</label>
            <textarea
              id="studio-prompt"
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              maxLength={kind === "image" ? 500 : 400}
              rows={3}
              placeholder={kind === "image" ? x.promptImageHint : x.promptVideoHint}
              className="w-full resize-none rounded-2xl border border-line bg-surface px-3 py-2.5 text-sm outline-none focus:border-accent"
            />
            {kind === "image" && status && (
              <div className="space-y-3">
                <div>
                  <p className="mb-1.5 text-xs font-semibold text-muted">{x.styleLabel}</p>
                  <ModelCards options={status.models.image} value={model} onChange={setModel} label={x.styleLabel} />
                </div>
                <div className="text-xs font-semibold text-muted">{x.shapeLabel}
                  <div className="mt-1 flex gap-1.5">
                    {([["square", x.shapeSquare, "crop_square"], ["portrait", x.shapePortrait, "crop_portrait"], ["landscape", x.shapeLandscape, "crop_landscape"]] as const).map(([value, label, icon]) => (
                      <button key={value} type="button" aria-pressed={aspect === value} onClick={() => setAspect(value)}
                        className={clsx("flex flex-1 items-center justify-center gap-1 rounded-xl border px-2 py-2 text-xs", aspect === value ? "border-accent bg-accent-soft text-accent" : "border-line text-ink")}>
                        <Icon name={icon} className="text-[16px]" />{label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
            {kind === "video" && status && (
              <div>
                <p className="mb-1.5 text-xs font-semibold text-muted">{x.styleLabel}</p>
                <ModelCards options={status.models.video} value={videoModel} onChange={setVideoModel} label={x.styleLabel} />
              </div>
            )}
            {kind === "video" && <p className="text-xs text-muted">{x.videoWait}</p>}
            {error && <Notice tone="bad">{error}</Notice>}
            {note && <Notice tone="ok">{note}</Notice>}
            <Button type="submit" icon={kind === "image" ? "auto_awesome" : "movie_edit"} disabled={!featureOn || busy || Boolean(running) || prompt.trim().length < 3}>
              {running || busy ? x.creating : x.create}
            </Button>
          </form>
        </Card>
      )}

      <AnimatePresence>
        {active && (
          <motion.div key={active.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
            <Card>
              {active.status === "done" ? (
                <div className="space-y-3">
                  {active.kind === "image"
                    // eslint-disable-next-line @next/next/no-img-element -- generated image served by our API
                    ? <img src={fileUrl(active)} alt={active.prompt} className="w-full rounded-2xl" />
                    : <video src={fileUrl(active)} controls playsInline className="w-full rounded-2xl bg-black" />}
                  <p className="text-xs text-muted">{active.model}</p>
                  <a href={fileUrl(active)} download className="inline-flex items-center gap-1.5 rounded-full bg-accent px-4 py-2 text-sm font-semibold text-white"><Icon name="download" className="text-[18px]" />{x.download}</a>
                </div>
              ) : active.status === "failed" && active.error?.code === "quota" ? (
                <div className="flex flex-col items-center gap-2 py-4 text-center">
                  <motion.span className="text-5xl" animate={{ rotate: [0, -10, 10, 0] }} transition={{ duration: 2, repeat: Infinity }} aria-hidden="true">😴</motion.span>
                  <p className="text-base font-black">Image and video making is paused</p>
                  <p className="max-w-sm text-sm text-muted">The studio&apos;s AI credit has run out for now. Your chat with Saathi still works. Please try the studio again later.</p>
                  <Button variant="outline" icon="forum" onClick={() => navigate("advisor")}>Chat with Saathi</Button>
                </div>
              ) : active.status === "failed" ? (
                <div className="space-y-3">
                  <Notice tone="bad">{active.error?.message}</Notice>
                  {active.error?.retryable && <Button variant="outline" icon="refresh" onClick={() => void retry(active)}>{x.tryAgain}</Button>}
                </div>
              ) : (
                <div className="space-y-3" role="status" aria-live="polite">
                  <div className="skeleton aspect-square w-full rounded-2xl" />
                  <div className="flex items-center justify-between text-xs font-semibold"><span>{x.creating}</span><span className="tabular-nums text-muted">{active.elapsed_seconds}s / ~{active.expected_seconds}s</span></div>
                  <div className="h-2 overflow-hidden rounded-full bg-surface-2">
                    <motion.div className="h-full rounded-full bg-accent" animate={{ width: `${Math.max(4, active.progress * 100)}%` }} transition={{ duration: 0.6 }} />
                  </div>
                </div>
              )}
            </Card>
          </motion.div>
        )}
      </AnimatePresence>

      {jobs.filter((job) => job.status !== "failed" && job.id !== current).length > 0 && (
        <Card>
          <CardTitle icon="history" title={x.recentCreations} />
          <ul className="grid grid-cols-3 gap-2">
            {jobs.filter((job) => job.id !== current && job.status !== "failed").map((job) => (
              <li key={job.id}>
                <button type="button" onClick={() => setCurrent(job.id)} className="relative block aspect-square w-full overflow-hidden rounded-xl border border-line bg-surface-2" title={job.prompt}>
                  {job.status === "done" && job.kind === "image"
                    // eslint-disable-next-line @next/next/no-img-element -- generated image served by our API
                    ? <img src={fileUrl(job)} alt={job.prompt} className="h-full w-full object-cover" />
                    : <Icon name={job.status === "failed" ? "error" : job.kind === "video" ? "movie" : "hourglass_top"} className={clsx("text-[28px]", job.status === "failed" ? "text-bad" : "text-accent")} />}
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
