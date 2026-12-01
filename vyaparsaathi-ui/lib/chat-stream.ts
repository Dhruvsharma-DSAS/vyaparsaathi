import type { ChatAction, ChatMessage, ChatProvider, ChatSource, VyaparState } from "./types";

export type StreamEvent =
  | { type: "meta"; route: "general" | "knowledge" | "stock"; language: string; provider: string }
  | { type: "delta"; text: string }
  | { type: "sources"; sources: ChatSource[]; tools: string[] }
  | { type: "done"; updated_state: VyaparState; response_text: string; actions?: ChatAction[]; provider?: string | null }
  | { type: "error"; code: string; message: string; retryable: boolean };

/** Splits Server-Sent Events text into parsed events; returns them and the unfinished remainder. */
export function parseSse(buffer: string): { events: StreamEvent[]; rest: string } {
  const blocks = buffer.split("\n\n");
  const rest = blocks.pop() ?? "";
  const events: StreamEvent[] = [];
  for (const block of blocks) {
    const data = block.split("\n").filter((line) => line.startsWith("data: ")).map((line) => line.slice(6)).join("\n");
    if (!data) continue;
    try {
      events.push(JSON.parse(data) as StreamEvent);
    } catch {
      // Ignore a malformed event rather than breaking the whole reply.
    }
  }
  return { events, rest };
}

export class StreamUnavailable extends Error {}

/** POST /api/chat-stream through the site's proxy and report each event as it arrives. */
export async function streamChat(
  body: { state: VyaparState; message: string; chat_history: Array<Pick<ChatMessage, "role" | "text" | "time">>; provider?: ChatProvider; context?: string },
  onEvent: (event: StreamEvent) => void,
  signal?: AbortSignal,
) {
  const response = await fetch("/api/backend/api/chat-stream", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "text/event-stream" },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok || !response.body || !(response.headers.get("content-type") ?? "").includes("text/event-stream")) {
    throw new StreamUnavailable(`chat stream unavailable (${response.status})`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parsed = parseSse(buffer);
    buffer = parsed.rest;
    parsed.events.forEach(onEvent);
  }
  parseSse(`${buffer}\n\n`).events.forEach(onEvent);
}
