"""Streaming chat: routes each message to the right helper and yields events.

Events (sent as Server-Sent Events):
  {"type": "meta", "route": "general|knowledge|stock", "language": "...", "provider": "..."}
  {"type": "delta", "text": "..."}                 # reply text as it arrives
  {"type": "sources", "sources": [...], "tools": [...]}
  {"type": "done", "updated_state": {...}, "response_text": "...", "actions": [...]}
  {"type": "error", "code": "...", "message": "...", "retryable": bool}
"""

import asyncio
import json
import re
import threading
from typing import AsyncIterator, Callable, Iterator

from app.core import agent
from app.core.chat_profile import rule_based_extraction
from app.hf import client, config, knowledge, tools
from app.hf.errors import classify, friendly
from app.models.state import VyaparState

DEVANAGARI = re.compile(r"[ऀ-ॿ]")
HINGLISH_WORDS = {
    "hai", "hain", "kya", "kaise", "kaisa", "mujhe", "mera", "meri", "mere", "chahiye", "karna", "karu", "karun", "kitna", "kitne",
    "nahi", "nahin", "accha", "acha", "theek", "thik", "bhai", "yaar", "kaun", "kahan", "kab", "paisa", "paise", "dukaan", "dukan",
    "batao", "bataiye", "samjhao", "aur", "lekin", "toh", "hoga", "chalega", "kaam", "shuru", "lagega", "milega", "wala", "wali",
}
STOCK_WORDS = re.compile(r"\b(stock|inventory|maal|saman|samaan|raw material|ingredients?|kitna (maal|saman)|kachcha maal)\b|सामान|स्टॉक|माल", re.IGNORECASE)
KNOWLEDGE_WORDS = re.compile(
    r"\b(scheme|yojana|loan|karza|licen[cs]e|fssai|udyam|svanidhi|pmegp|mudra|faq|how (do|can|to)|kaise|which business|catalog|"
    r"price|cost|kharcha|lagat|install|language|pitch|safe|samples?)\b|योजना|लाइसेंस|लोन|कर्ज|खर्च|कैसे",
    re.IGNORECASE,
)


def reply_language(message: str, app_language: str) -> str:
    """English, Hindi or Hinglish, following how the user actually typed."""
    if DEVANAGARI.search(message):
        return "Hindi" if app_language in ("English", "Hindi") else app_language
    words = set(re.findall(r"[a-z]+", message.lower()))
    if len(words & HINGLISH_WORDS) >= 2 or (len(words & HINGLISH_WORDS) >= 1 and len(words) <= 4):
        return "Hinglish"
    return app_language or "English"


def classify_route(message: str) -> str:
    if STOCK_WORDS.search(message):
        return "stock"
    if KNOWLEDGE_WORDS.search(message) and knowledge.search(message, None, limit=1):
        return "knowledge"
    return "general"


ANSWER_PROMPT = """You are VyaparSaathi, a friendly advisor for small sellers in Indian cities.
Answer the user's question using ONLY the numbered records and tool results below. Mention the record numbers you used, like [1].
If they do not answer it, say so in one line and suggest the right app screen (Explore, My plan, Money, Pitch).
Never invent prices or loan approval; say estimates are estimates. Reply in {language}
(Hinglish = Hindi in English letters mixed with English words). Max 120 words, plain text, no markdown tables.

Records:
{records}

Tool results:
{tool_results}

User: {message}"""


def _records_text(sources: list[dict]) -> str:
    return "\n".join(f"[{number}] {source['title']}: {source['excerpt']}" for number, source in enumerate(sources, 1)) or "none"


async def _in_thread(factory: Callable[[], Iterator[str]]) -> AsyncIterator[str]:
    """Iterate a blocking generator in a worker thread and yield its items here."""
    queue: asyncio.Queue = asyncio.Queue()
    loop = asyncio.get_running_loop()
    done = object()

    def worker():
        try:
            for item in factory():
                loop.call_soon_threadsafe(queue.put_nowait, item)
        except Exception as error:  # noqa: BLE001
            loop.call_soon_threadsafe(queue.put_nowait, error)
        finally:
            loop.call_soon_threadsafe(queue.put_nowait, done)

    threading.Thread(target=worker, daemon=True).start()
    while True:
        item = await queue.get()
        if item is done:
            return
        if isinstance(item, Exception):
            raise item
        yield item


async def _stream_default_provider(prompt: str, choice: str = "auto") -> AsyncIterator[str]:
    """Stream from Gemini/Groq (only the chosen one, or each in turn for Auto) until one starts answering."""
    last_error: Exception | None = None
    for provider in [item for item in agent.providers if choice in ("auto", item.name)]:
        sent = False
        try:
            async for piece in provider.stream(prompt):
                if piece:
                    sent = True
                    yield piece
            return
        except Exception as error:  # noqa: BLE001
            last_error = error
            if sent:
                raise
            print(f"{provider.name} stream failed; trying the next provider: {type(error).__name__}")
    if last_error:
        raise last_error
    raise RuntimeError("no chat provider configured")


async def _agent_answer(message: str, language: str, sources: list[dict], user_id: str, used_tools: list[str], model: str | None = None) -> AsyncIterator[str]:
    """Tool-calling model on Hugging Face: one tool round (validated), then the streamed answer."""
    choice = config.parse_choice(model, config.agent_model().provider) if model else config.agent_model()
    messages = [
        {"role": "system", "content": ANSWER_PROMPT.split("Records:")[0].format(language=language)
         + "Use the tools for catalog searches and stock (raw material) estimates."},
        {"role": "user", "content": f"Records:\n{_records_text(sources)}\n\nQuestion: {message}"},
    ]
    response = await asyncio.to_thread(client.chat, messages, choice, tools.tool_specs())
    reply = response.choices[0].message
    calls = getattr(reply, "tool_calls", None) or []
    if not calls:
        content = client.message_text(reply)
        if not content:
            raise ValueError(f"empty answer from {choice.model}")
        for start in range(0, len(content), 24):
            yield content[start:start + 24]
        return
    messages.append({"role": "assistant", "content": reply.content or "", "tool_calls": [
        {"id": call.id, "type": "function", "function": {"name": call.function.name, "arguments": call.function.arguments}} for call in calls[:3]
    ]})
    for call in calls[:3]:
        try:
            result = tools.run_tool(call.function.name, call.function.arguments, user_id)
            used_tools.append(call.function.name)
        except tools.ToolError as error:
            result = {"error": str(error)}
        messages.append({"role": "tool", "tool_call_id": call.id, "content": json.dumps(result, ensure_ascii=False)[:3000]})
    async for piece in _in_thread(lambda: client.chat_stream(messages, choice)):
        yield piece


def _fallback_answer(sources: list[dict], tool_result: dict | None) -> str:
    if tool_result and tool_result.get("stock_needed"):
        lines = "; ".join(f"{line['item']} {line['per_day']} (about Rs {line['cost_per_day']})" for line in tool_result["stock_needed"])
        return f"{tool_result['business']}, {tool_result['daily_units']} units a day: {lines}. {tool_result['note']}"
    if sources:
        return f"{sources[0]['excerpt']} [1]"
    return "I could not find this in VyaparSaathi's records. Try Explore or My plan."


def _link_actions(sources: list[dict]) -> list[dict]:
    return agent._safe_actions([{"type": "link", "label": source["title"][:40], "url": source["url"]} for source in sources if source.get("url")])


def _provider_label(choice: str) -> str:
    if choice != "auto":
        return choice
    if config.chat_provider() == "huggingface":
        return f"hf:{config.chat_model().model}"
    return agent.providers[0].name if agent.providers else "none"


async def stream_chat(
    state: VyaparState, message: str, history: list, context: str | None, user_id: str | None,
    choice: str = "auto", city_context: dict | None = None,
) -> AsyncIterator[dict]:
    app_language = (state.user_profile.language if state.user_profile else None) or "English"
    language = reply_language(message, app_language)
    route = classify_route(message)
    choice = agent.normalize_choice(choice)

    if route == "general":
        yield {"type": "meta", "route": route, "language": language, "provider": _provider_label(choice)}
        try:
            result = await agent.process_chat_message(state, message, history, choice, city_context, nearby=context, reply_language=language)
        except Exception as error:  # noqa: BLE001
            text = str(error).lower()
            problem = friendly("rate_limited") if ("limit" in text or "429" in text) else classify(error)
            yield {"type": "error", "code": problem.code, "message": problem.message, "retryable": problem.retryable}
            return
        reply = result["response_text"]
        # The profile-building reply comes from one JSON call, so it is sent in pieces once ready.
        for start in range(0, len(reply), 32):
            yield {"type": "delta", "text": reply[start:start + 32]}
        yield {"type": "done", "updated_state": result["updated_state"].model_dump(), "response_text": reply,
               "actions": result["actions"], "provider": result.get("provider")}
        return

    sources = knowledge.search(message, user_id, limit=4)
    used_tools: list[str] = []
    tool_result = None
    # Tools run on a Hugging Face model: the one the user picked, or the agent model for Auto.
    use_agent = config.enabled("agent") and user_id is not None and (choice == "auto" or choice.startswith("hf:"))
    agent_model = choice[3:] if choice.startswith("hf:") else None
    yield {"type": "meta", "route": route, "language": language,
           "provider": f"hf:{agent_model or config.agent_model().model}" if use_agent else _provider_label(choice)}

    if not use_agent and route == "stock" and user_id:
        saved_business = state.business_context.business_name if state.business_context else None
        business_id = tools.match_business(message) or (tools.match_business(saved_business) if saved_business else None)
        if business_id in tools.TEMPLATES:
            units = re.search(r"\b(\d{1,4})\s*(plates?|units?|cups?|glass(es)?|pieces?|boxes?)\b", message.lower())
            tool_result = tools.run_tool("inventory_lookup", {"business_id": business_id, "daily_units": int(units.group(1)) if units else 50}, user_id)
            used_tools.append("inventory_lookup")

    pieces: list[str] = []
    try:
        if use_agent:
            stream = _agent_answer(message, language, sources, user_id, used_tools, agent_model)
        elif choice.startswith("hf:") and config.enabled("chat"):
            prompt = ANSWER_PROMPT.format(language=language, records=_records_text(sources), message=message[:600],
                                          tool_results=json.dumps(tool_result, ensure_ascii=False) if tool_result else "none")
            model_choice = config.parse_choice(choice[3:], config.chat_model().provider)
            stream = _in_thread(lambda: client.chat_stream([{"role": "user", "content": prompt}], model_choice))
        elif agent.providers:
            stream = _stream_default_provider(ANSWER_PROMPT.format(
                language=language, records=_records_text(sources), message=message[:600],
                tool_results=json.dumps(tool_result, ensure_ascii=False) if tool_result else "none",
            ), choice)
        else:
            stream = None
        if stream is not None:
            async for piece in stream:
                pieces.append(piece)
                yield {"type": "delta", "text": piece}
    except Exception as error:  # noqa: BLE001
        problem = classify(error)
        print(f"chat stream failed ({route}): {problem.code} ({type(error).__name__}: {str(error).splitlines()[0][:160] if str(error) else ''})")
        # A Hugging Face model failed before answering: let Gemini/Groq answer instead.
        if not pieces and (use_agent or choice.startswith("hf:")) and agent.providers:
            try:
                async for piece in _stream_default_provider(ANSWER_PROMPT.format(
                    language=language, records=_records_text(sources), message=message[:600],
                    tool_results=json.dumps(tool_result, ensure_ascii=False) if tool_result else "none",
                )):
                    pieces.append(piece)
                    yield {"type": "delta", "text": piece}
            except Exception as second:  # noqa: BLE001
                print(f"default providers also failed: {type(second).__name__}")
        if not pieces:
            fallback = _fallback_answer(sources, tool_result)
            pieces.append(fallback)
            yield {"type": "delta", "text": fallback}
        else:
            yield {"type": "error", "code": problem.code, "message": problem.message, "retryable": problem.retryable}
    if not pieces:
        fallback = _fallback_answer(sources, tool_result)
        pieces.append(fallback)
        yield {"type": "delta", "text": fallback}

    yield {"type": "sources", "sources": sources, "tools": used_tools}
    updated = rule_based_extraction(state, message)
    yield {"type": "done", "updated_state": updated.model_dump(), "response_text": "".join(pieces), "actions": _link_actions(sources)}
