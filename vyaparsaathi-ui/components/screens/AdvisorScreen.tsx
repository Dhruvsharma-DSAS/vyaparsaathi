"use client";

import "regenerator-runtime/runtime";
import { clsx } from "clsx";
import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import SpeechRecognition, { useSpeechRecognition } from "react-speech-recognition";
import { Icon, ProgressBar } from "@/components/ui";
import { api, isRateLimited, warmUpApi } from "@/lib/api";
import { StreamUnavailable, streamChat, type StreamEvent } from "@/lib/chat-stream";
import { nowTime } from "@/lib/format";
import { speechLanguage } from "@/lib/i18n";
import type { ChatAction, ChatMessage, City, NearbySummary } from "@/lib/types";
import { useApp } from "@/state/AppProvider";

const MAX_INPUT_HEIGHT = 140;

/** Questions about "my area" in any of the app's languages; these share the user's location first. */
const LOCATION_INTENT = /near me|my (area|location|locality)|around me|nearby|this area|mere (paas|ilake|area)|yahan|aas ?pass|पास|इलाक|आसपास|परिसर|जवळ|પાસે|વિસ્તાર|কাছে|এলাকা/i;

function getPosition() {
  return new Promise<GeolocationPosition>((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("unsupported"));
    navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 12000, maximumAge: 300000 });
  });
}

/** Joins typed text and live voice text without touching the user's own spaces. */
export function composeDraft(draft: string, transcript: string) {
  if (!transcript) return draft;
  if (!draft) return transcript;
  return /\s$/.test(draft) ? draft + transcript : `${draft} ${transcript}`;
}

export function AdvisorScreen() {
  const {
    copy, language, messages, setMessages, vyaparState, setVyaparState, progress, newChat, languageStatus,
    userLocation, setUserLocation, setMapFocus, navigate, setCity,
  } = useApp();
  const [locating, setLocating] = useState(false);
  const translating = languageStatus.phase === "translating";
  const { t, x } = copy;
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [slow, setSlow] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const {
    transcript, listening, resetTranscript,
    browserSupportsSpeechRecognition, browserSupportsContinuousListening, isMicrophoneAvailable,
  } = useSpeechRecognition();

  const value = composeDraft(draft, transcript);
  const message = value.trim();

  // Wake the API as soon as the chat opens so the first reply is quicker.
  useEffect(() => { void warmUpApi(); }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, loading]);

  // Grow the text box with its content, up to a limit.
  useLayoutEffect(() => {
    const box = inputRef.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${Math.min(box.scrollHeight, MAX_INPUT_HEIGHT)}px`;
  }, [value]);

  // Show the "waking up" note when a reply takes longer than a few seconds.
  useEffect(() => {
    if (!loading) return;
    const timer = window.setTimeout(() => setSlow(true), 6000);
    return () => { window.clearTimeout(timer); setSlow(false); };
  }, [loading]);

  // Stop listening when the language changes so the next phrase uses the new locale.
  useEffect(() => {
    if (!browserSupportsSpeechRecognition) return;
    void SpeechRecognition.stopListening().catch(() => undefined);
  }, [language, browserSupportsSpeechRecognition]);

  /** Asks for the browser location, then loads what is around it from the places database. */
  const locate = async (): Promise<NearbySummary | null> => {
    if (userLocation) return userLocation;
    setLocating(true);
    setVoiceError("");
    try {
      const { coords } = await getPosition();
      const response = await fetch(`/api/nearby?lat=${coords.latitude.toFixed(5)}&lng=${coords.longitude.toFixed(5)}`);
      if (!response.ok) throw new Error(String(response.status));
      const summary = (await response.json()) as NearbySummary;
      setUserLocation(summary);
      return summary;
    } catch {
      setVoiceError(x.locationDenied);
      return null;
    } finally {
      setLocating(false);
    }
  };

  const showArea = async (history: ChatMessage[] = messages) => {
    const summary = await locate();
    if (!summary) return;
    setMessages([...history, { role: "ai", text: summary.context, time: nowTime(), nearby: summary, actions: [{ type: "map", label: x.showOnMap }] }]);
  };

  const runAction = (action: ChatAction) => {
    if (action.type === "link") {
      window.open(action.url, "_blank", "noopener,noreferrer");
    } else if (action.type === "map") {
      if (userLocation) {
        if (userLocation.covered && userLocation.city !== vyaparState.user_profile.city) setCity(userLocation.city as City);
        setMapFocus({ lat: userLocation.lat, lng: userLocation.lng, label: x.youAreHere });
      }
      navigate("explore", "market");
    } else {
      navigate(action.screen);
    }
  };

  const ask = async (text: string, history: ChatMessage[]) => {
    const time = nowTime();
    const withUser = [...history, { role: "user" as const, text, time }];
    setMessages(withUser);
    setLoading(true);
    try {
      // "near me" style questions share the location first so the answer uses real nearby data.
      const area = userLocation ?? (LOCATION_INTENT.test(text) ? await locate() : null);
      const cleanHistory = history.filter((item) => !item.failed).map(({ role, text: body, time: at }) => ({ role, text: body, time: at }));
      // Streamed reply: text shows as it arrives, then sources and actions.
      let reply = "";
      let received = false;
      let final: Extract<StreamEvent, { type: "done" }> | null = null;
      let problem: Extract<StreamEvent, { type: "error" }> | null = null;
      let found: Extract<StreamEvent, { type: "sources" }> | null = null;
      const aiTime = nowTime();
      const show = (streaming: boolean) => setMessages([...withUser, {
        role: "ai", text: reply, time: aiTime, streaming,
        sources: found?.sources.length ? found.sources : undefined, tools: found?.tools.length ? found.tools : undefined,
        actions: final?.actions ?? [],
      }]);
      try {
        await streamChat({ state: vyaparState, message: text, chat_history: cleanHistory, ...(area?.context ? { context: area.context } : {}) }, (event) => {
          received = true;
          if (event.type === "delta") {
            reply += event.text;
            setLoading(false); // the typing dots give way to the arriving text
            show(true);
          } else if (event.type === "sources") found = event;
          else if (event.type === "done") final = event;
          else if (event.type === "error") problem = event;
        });
      } catch (error) {
        if (!(error instanceof StreamUnavailable) && received) throw error;
        // Older API without streaming (or the stream could not start): use the regular chat call.
        const response = await api.chat(vyaparState, text, cleanHistory, area?.context);
        setVyaparState(response.updated_state);
        setMessages([...withUser, { role: "ai", text: response.response_text, time: nowTime(), actions: response.actions ?? [] }]);
        return;
      }
      const done = final as Extract<StreamEvent, { type: "done" }> | null;
      const failure = problem as Extract<StreamEvent, { type: "error" }> | null;
      if (done) setVyaparState(done.updated_state);
      if (!reply && failure) {
        setMessages([...withUser, { role: "ai", text: failure.code === "rate_limited" ? t.rateLimit : failure.message, time: nowTime(), failed: true }]);
      } else {
        show(false);
      }
    } catch (error) {
      setMessages([...withUser, { role: "ai", text: isRateLimited(error) ? t.rateLimit : t.connection, time: nowTime(), failed: true }]);
    } finally {
      setLoading(false);
      inputRef.current?.focus();
    }
  };

  const send = async () => {
    if (!message || loading || translating) return;
    if (listening) await SpeechRecognition.stopListening().catch(() => setVoiceError(t.voicePermission));
    resetTranscript();
    setDraft("");
    setVoiceError("");
    await ask(message, messages);
  };

  /** Re-sends the user message that produced a failed reply. */
  const retry = async (failedIndex: number) => {
    const question = messages[failedIndex - 1];
    if (loading || !question || question.role !== "user") return;
    await ask(question.text, messages.slice(0, failedIndex - 1));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter sends; Shift+Enter adds a line; never send while an IME (Hindi, Bengali…) is composing.
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
  };

  const toggleVoice = async () => {
    setVoiceError("");
    if (listening) {
      await SpeechRecognition.stopListening().catch(() => setVoiceError(t.voicePermission));
      setDraft(value);
      resetTranscript();
      return;
    }
    if (!browserSupportsSpeechRecognition) return setVoiceError(t.voiceUnsupported);
    if (!isMicrophoneAvailable) return setVoiceError(t.voicePermission);
    setDraft(value);
    resetTranscript();
    try {
      await SpeechRecognition.startListening({ continuous: browserSupportsContinuousListening, language: speechLanguage[language] });
    } catch {
      setVoiceError(t.voicePermission);
    }
  };

  const shownVoiceError = voiceError || (browserSupportsSpeechRecognition && !isMicrophoneAvailable ? t.voicePermission : "");
  const lastFailedIndex = messages.length - 1;

  return (
    <div className="flex min-h-[calc(100vh-11rem)] flex-col">
      <div className="mb-4 flex items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3 shadow-sm">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent text-accent-ink"><Icon name="support_agent" filled /></span>
        <div className="min-w-0 flex-1">
          <div className="flex justify-between text-xs font-semibold text-muted">
            <span>{t.profile}</span><span>{progress.percent}%</span>
          </div>
          <div className="mt-1.5"><ProgressBar percent={progress.percent} label={t.profile} /></div>
        </div>
        <button
          type="button"
          onClick={() => { newChat(); setDraft(""); resetTranscript(); inputRef.current?.focus(); }}
          disabled={loading || messages.length <= 1}
          aria-label={x.newChat}
          title={x.newChat}
          className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-line text-accent transition hover:bg-accent-soft disabled:opacity-40"
        ><Icon name="add_comment" /></button>
      </div>

      <div className="flex-1 space-y-3" aria-live="polite">
        {messages.length <= 1 && (
          // eslint-disable-next-line @next/next/no-img-element -- local SVG illustration
          <img src="/illustrations/saathi-chat.svg" alt="" width={320} height={180} className="rise float mx-auto mb-2 block w-3/4 rounded-2xl" />
        )}
        {messages.map((item, index) => (
          <motion.div
            key={`${item.role}-${index}-${item.time}`}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
            className={clsx("flex max-w-[85%] flex-col", item.role === "user" ? "ml-auto items-end" : "items-start")}
          >
            <div className={clsx(
              "whitespace-pre-wrap break-words rounded-2xl px-4 py-3 text-[15px] leading-relaxed shadow-sm",
              item.role === "user" && "rounded-br-md bg-accent text-accent-ink",
              item.role === "ai" && !item.failed && "rounded-bl-md border border-line bg-surface text-ink",
              item.failed && "rounded-bl-md border border-bad/30 bg-bad-soft text-bad",
              translating && item.text !== copy.t.greeting && "translating-bubble",
            )} aria-busy={translating || undefined}>
              {item.failed && <Icon name="cloud_off" className="mr-1.5 align-[-3px] text-[18px]" />}
              {item.nearby ? <NearbyCard summary={item.nearby} labels={x} /> : item.text}
              {item.streaming && <span aria-hidden="true" className="ml-0.5 inline-block h-4 w-1.5 animate-pulse rounded-sm bg-accent align-[-2px]" />}
            </div>
            {(item.sources?.length || item.tools?.length) ? (
              <div className="mt-2 w-full rounded-2xl border border-line/70 bg-surface-2/60 px-3 py-2 text-xs">
                <p className="mb-1 flex items-center gap-1 font-bold text-muted"><Icon name="menu_book" className="text-[15px]" />{x.sources}</p>
                <ol className="space-y-1">
                  {item.sources?.map((source, number) => (
                    <li key={source.id} className="flex gap-1.5">
                      <span className="font-bold text-accent">[{number + 1}]</span>
                      {source.url ? (
                        <a href={source.url} target="_blank" rel="noopener noreferrer" className="font-semibold underline decoration-accent/40 underline-offset-2 hover:text-accent">{source.title}</a>
                      ) : <span className="font-semibold">{source.title}</span>}
                      <span className="text-muted">· {source.kind}</span>
                    </li>
                  ))}
                </ol>
                {item.tools?.includes("inventory_lookup") && <p className="mt-1 flex items-center gap-1 text-accent"><Icon name="inventory_2" className="text-[15px]" />{x.stockChecked}</p>}
              </div>
            ) : null}
            {item.actions && item.actions.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-2">
                {item.actions.map((action) => (
                  <motion.button
                    key={`${action.type}-${action.label}`}
                    type="button"
                    whileTap={{ scale: 0.95 }}
                    onClick={() => runAction(action)}
                    className="flex items-center gap-1.5 rounded-full border border-accent/40 bg-accent-soft/60 px-3 py-1.5 text-xs font-semibold text-accent transition hover:bg-accent hover:text-white"
                  >
                    <Icon name={action.type === "link" ? "open_in_new" : action.type === "map" ? "map" : "arrow_forward"} className="text-[16px]" />
                    {action.label}
                  </motion.button>
                ))}
              </div>
            )}
            <div className="mt-1 flex items-center gap-3 px-2">
              {item.time && <span className="text-[10px] text-muted">{item.time}</span>}
              {item.failed && index === lastFailedIndex && (
                <button type="button" onClick={() => void retry(index)} disabled={loading} className="flex items-center gap-1 text-xs font-semibold text-accent disabled:opacity-50">
                  <Icon name="refresh" className="text-[16px]" />{x.retry}
                </button>
              )}
            </div>
          </motion.div>
        ))}

        <AnimatePresence>
          {loading && (
            <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} role="status" className="flex max-w-[85%] flex-col items-start">
              <div className="flex items-center gap-2 rounded-2xl rounded-bl-md border border-line bg-surface px-4 py-3 shadow-sm">
                <span className="flex gap-1" aria-hidden="true">
                  {[0, 1, 2].map((dot) => <span key={dot} className="h-2 w-2 animate-bounce rounded-full bg-accent" style={{ animationDelay: `${dot * 140}ms` }} />)}
                </span>
                <span className="text-xs text-muted">{x.thinking}</span>
              </div>
              {slow && <p className="mt-1 px-2 text-[11px] text-muted">{x.wakingUp}</p>}
            </motion.div>
          )}
        </AnimatePresence>
        {messages.length <= 1 && !loading && (
          <div className="flex flex-wrap gap-2 pt-1" aria-label="Suggestions">
            {[
              { text: x.askArea, icon: "location_on", run: () => void ask(x.askArea, messages) },
              { text: x.askMap, icon: "map", run: () => void showArea() },
              { text: x.askCosts, icon: "calculate", run: () => void ask(x.askCosts, messages) },
              { text: x.askLoan, icon: "account_balance", run: () => void ask(x.askLoan, messages) },
            ].map((suggestion) => (
              <motion.button
                key={suggestion.text}
                type="button"
                whileTap={{ scale: 0.96 }}
                onClick={suggestion.run}
                disabled={translating}
                className="flex items-center gap-1.5 rounded-2xl border border-line bg-surface px-3 py-2 text-left text-xs font-semibold shadow-sm transition hover:border-accent hover:text-accent"
              >
                <Icon name={suggestion.icon} className="text-[16px] text-accent" />{suggestion.text}
              </motion.button>
            ))}
          </div>
        )}
        <div ref={endRef} />
      </div>

      <div className="sticky bottom-24 mt-4 rounded-3xl border border-line bg-surface p-2 shadow-lg transition focus-within:border-accent focus-within:ring-4 focus-within:ring-accent/10">
        <div className="flex items-end gap-2">
          <textarea
            ref={inputRef}
            rows={1}
            className="max-h-[140px] min-h-11 min-w-0 flex-1 resize-none bg-transparent px-3 py-2.5 text-[15px] leading-6 text-ink outline-none placeholder:text-muted"
            placeholder={listening ? t.voiceListening : t.type}
            aria-label={t.type}
            value={value}
            onChange={(event) => { setDraft(event.target.value); resetTranscript(); }}
            onKeyDown={onKeyDown}
            enterKeyHint="send"
            autoComplete="off"
          />
          <button
            type="button"
            onClick={() => void showArea()}
            disabled={loading || locating}
            aria-label={x.shareLocation}
            title={x.shareLocation}
            className={clsx("grid h-11 w-11 shrink-0 place-items-center rounded-full transition disabled:opacity-60", userLocation ? "bg-accent-soft text-accent" : "bg-surface-2 text-indigo hover:bg-accent-soft")}
          ><Icon name={locating ? "progress_activity" : userLocation ? "my_location" : "location_on"} className={locating ? "animate-spin" : ""} /></button>
          <button
            type="button"
            onClick={() => void toggleVoice()}
            disabled={loading}
            aria-label={listening ? t.voiceStop : t.voiceButton}
            aria-pressed={listening}
            className={clsx("grid h-11 w-11 shrink-0 place-items-center rounded-full transition disabled:opacity-50", listening ? "animate-pulse bg-bad text-white" : "bg-surface-2 text-indigo hover:bg-accent-soft")}
          ><Icon name={listening ? "stop" : "mic"} /></button>
          <motion.button
            type="button"
            whileTap={{ scale: 0.92 }}
            onClick={() => void send()}
            disabled={loading || translating || !message}
            aria-label="Send message"
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-accent text-accent-ink shadow-md transition disabled:opacity-40 disabled:shadow-none"
          ><Icon name="arrow_upward" /></motion.button>
        </div>
        {shownVoiceError
          ? <p className="px-3 pb-1 pt-1 text-xs text-bad" role="alert">{shownVoiceError}</p>
          : <p className="px-3 pb-0.5 pt-1 text-[10px] text-muted">{listening ? t.voiceListening : x.sendHint}</p>}
      </div>
    </div>
  );
}

/** "Your area" card: real counts around the user's location from the places database. */
function NearbyCard({ summary, labels }: { summary: NearbySummary; labels: ReturnType<typeof useApp>["copy"]["x"] }) {
  return (
    <div className="min-w-[230px]">
      <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-accent"><Icon name="my_location" className="text-[16px]" />{labels.yourArea}</p>
      <p className="mt-1 font-bold">{summary.area ?? summary.city}</p>
      {summary.covered ? (
        <>
          <p className="text-xs text-muted">{labels.placesNearby.replace("{count}", summary.total.toLocaleString("en-IN"))}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {summary.groups.slice(0, 6).map((group) => (
              <span key={group.id} className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-semibold">{group.label} · {group.count}</span>
            ))}
          </div>
          <p className="mt-2 text-xs"><span className="font-semibold">{labels.fewestHere}:</span> {summary.fewest.map((group) => `${group.label} (${group.count})`).join(", ")}</p>
          {summary.station && <p className="mt-1 text-xs"><span className="font-semibold">{labels.nearestStation}:</span> {summary.station.name} · {summary.station.km.toFixed(1)} km</p>}
        </>
      ) : (
        <p className="mt-1 text-xs text-muted">{summary.context}</p>
      )}
    </div>
  );
}
