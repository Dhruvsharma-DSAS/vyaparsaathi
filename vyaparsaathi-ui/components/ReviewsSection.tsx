"use client";

import { clsx } from "clsx";
import { AnimatePresence, motion } from "framer-motion";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button, Card, CardTitle, Icon, Notice } from "@/components/ui";
import { useApp } from "@/state/AppProvider";

type Review = { id: string; name: string; rating: number; comment: string; city: string | null; date: string; mine: boolean };
type Payload = { average: number | null; count: number; reviews: Review[]; mine: { rating: number; comment: string } | null };

function Stars({ value, size = "text-[18px]" }: { value: number; size?: string }) {
  return (
    <span className="flex text-saffron" aria-label={`${value} / 5`}>
      {[1, 2, 3, 4, 5].map((n) => <Icon key={n} name="star" filled={n <= Math.round(value)} className={clsx(size, n > Math.round(value) && "text-line")} />)}
    </span>
  );
}

/** Star rating + comment form; every review is stored in the Review table (Prisma). */
export function ReviewsSection({ compact }: { compact?: boolean }) {
  const { copy, vyaparState } = useApp();
  const { x } = copy;
  const [data, setData] = useState<Payload | null>(null);
  const [rating, setRating] = useState(0);
  const [hover, setHover] = useState(0);
  const [comment, setComment] = useState("");
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const response = await fetch("/api/reviews", { cache: "no-store" }).catch(() => null);
    if (!response?.ok) return;
    const payload = (await response.json()) as Payload;
    setData(payload);
    if (payload.mine) {
      setRating((current) => current || payload.mine!.rating);
      setComment((current) => current || payload.mine!.comment);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/reviews", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((payload: Payload | null) => {
        if (!active || !payload) return;
        setData(payload);
        if (payload.mine) { setRating(payload.mine.rating); setComment(payload.mine.comment); }
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    if (!rating) { setError(x.rateApp); return; }
    setStatus("saving");
    const response = await fetch("/api/reviews", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rating, comment, city: vyaparState.user_profile.city }),
    }).catch(() => null);
    if (!response?.ok) {
      const body = (await response?.json().catch(() => null)) as { error?: string } | null;
      setError(body?.error ?? "Could not save your review. Please try again.");
      setStatus("idle");
      return;
    }
    setStatus("saved");
    void load();
  };

  const shown = data?.reviews.slice(0, compact ? 3 : 10) ?? [];

  return (
    <Card id="reviews">
      <CardTitle
        icon="reviews"
        title={x.reviewsTitle}
        sub={x.reviewsSub}
        aside={data?.average ? (
          <span className="flex flex-col items-end">
            <span className="text-2xl font-extrabold leading-none">{data.average.toFixed(1)}</span>
            <span className="text-[11px] text-muted">{x.reviewCount.replace("{count}", String(data.count))}</span>
          </span>
        ) : undefined}
      />

      <form onSubmit={(event) => void submit(event)} className="space-y-3 rounded-2xl bg-surface-2 p-3">
        <p className="text-sm font-semibold">{x.rateApp}</p>
        <div className="flex gap-1" role="radiogroup" aria-label={x.rateApp} onMouseLeave={() => setHover(0)}>
          {[1, 2, 3, 4, 5].map((n) => (
            <motion.button
              key={n}
              type="button"
              role="radio"
              aria-checked={rating === n}
              aria-label={`${n} / 5`}
              whileTap={{ scale: 0.8 }}
              whileHover={{ scale: 1.15 }}
              onMouseEnter={() => setHover(n)}
              onClick={() => { setRating(n); setStatus("idle"); }}
              className="grid h-10 w-10 place-items-center rounded-xl"
            >
              <Icon name="star" filled={n <= (hover || rating)} className={clsx("text-[30px] transition-colors", n <= (hover || rating) ? "text-saffron" : "text-line")} />
            </motion.button>
          ))}
        </div>
        <textarea
          value={comment}
          onChange={(event) => { setComment(event.target.value); setStatus("idle"); }}
          maxLength={600}
          rows={3}
          placeholder={x.reviewPlaceholder}
          className="w-full resize-none rounded-2xl border border-line bg-surface px-3 py-2.5 text-sm outline-none focus:border-accent"
        />
        {error && <Notice tone="bad">{error}</Notice>}
        <AnimatePresence>
          {status === "saved" && (
            <motion.p initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="flex items-center gap-1.5 text-sm font-semibold text-accent">
              <Icon name="check_circle" filled className="text-[18px]" />{x.reviewThanks}
            </motion.p>
          )}
        </AnimatePresence>
        <Button type="submit" icon="send" disabled={status === "saving"}>{data?.mine ? x.updateReview : x.submitReview}</Button>
      </form>

      <ul className="mt-4 space-y-3">
        {data && shown.length === 0 && <li className="text-sm text-muted">{x.noReviews}</li>}
        {shown.map((review) => (
          <li key={review.id} className="rounded-2xl border border-line p-3">
            <div className="flex items-center gap-2">
              <span className="brand-gradient grid h-8 w-8 place-items-center rounded-full text-sm font-bold text-white">{review.name.charAt(0).toUpperCase()}</span>
              <span className="flex-1 leading-tight">
                <span className="block text-sm font-bold">{review.mine ? `${review.name} (${x.you})` : review.name}</span>
                <span className="block text-[11px] text-muted">{[review.city, new Date(review.date).toLocaleDateString()].filter(Boolean).join(" · ")}</span>
              </span>
              <Stars value={review.rating} size="text-[15px]" />
            </div>
            <p className="mt-2 text-sm leading-relaxed">{review.comment}</p>
          </li>
        ))}
      </ul>
    </Card>
  );
}
