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
  const { x } = useApp().copy;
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
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-xs font-semibold text-muted">{x.styleLabel}
                  <select value={model} onChange={(event) => setModel(event.target.value)} className="mt-1 w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink">
                    {status.models.image.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
                  </select>
                </label>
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
              <label className="block text-xs font-semibold text-muted">{x.styleLabel}
                <select value={videoModel} onChange={(event) => setVideoModel(event.target.value)} className="mt-1 w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink">
                  {status.models.video.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
                </select>
              </label>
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

      {jobs.length > 1 && (
        <Card>
          <CardTitle icon="history" title={x.recentCreations} />
          <ul className="grid grid-cols-3 gap-2">
            {jobs.filter((job) => job.id !== current).map((job) => (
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
