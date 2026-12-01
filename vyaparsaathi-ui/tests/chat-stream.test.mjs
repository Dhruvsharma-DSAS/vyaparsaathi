import assert from "node:assert/strict";
import test from "node:test";
import { parseSse } from "../lib/chat-stream.ts";

test("events split across network chunks are rebuilt in order", () => {
  const first = parseSse('data: {"type":"meta","route":"knowledge"}\n\ndata: {"type":"delta","te');
  assert.deepEqual(first.events.map((event) => event.type), ["meta"]);
  const second = parseSse(`${first.rest}xt":"Namaste"}\n\ndata: {"type":"done","response_text":"Namaste"}\n\n`);
  assert.deepEqual(second.events.map((event) => event.type), ["delta", "done"]);
  assert.equal(second.events[0].text, "Namaste");
  assert.equal(second.rest, "");
});

test("a malformed event is skipped, not fatal", () => {
  const { events } = parseSse('data: {broken\n\ndata: {"type":"delta","text":"ok"}\n\n');
  assert.equal(events.length, 1);
  assert.equal(events[0].text, "ok");
});

test("provider error events keep their code for the UI", () => {
  const { events } = parseSse('data: {"type":"error","code":"rate_limited","message":"Too many requests","retryable":true}\n\n');
  assert.equal(events[0].code, "rate_limited");
  assert.equal(events[0].retryable, true);
});
