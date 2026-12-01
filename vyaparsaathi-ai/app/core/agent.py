import asyncio
import json
import os
import time
from collections import deque
from pathlib import Path

from dotenv import load_dotenv
from deep_translator import GoogleTranslator
from langchain_core.prompts import ChatPromptTemplate
from langchain_google_genai import ChatGoogleGenerativeAI
from langchain_groq import ChatGroq

from app.core.chat_profile import localized_question, next_profile_field, rule_based_extraction
from app.models.state import VyaparState


env_path = Path(__file__).resolve().parents[2] / ".env"
load_dotenv(env_path, override=True)
google_api_key = os.getenv("GOOGLE_API_KEY")
groq_api_key = os.getenv("GROQ_API_KEY")
gemini_model = os.getenv("GEMINI_MODEL", "gemini-3.6-flash")
groq_model = os.getenv("GROQ_MODEL", "llama-3.3-70b-versatile")
# "gemini" (default): try Gemini first, then Groq. "groq": try Groq first, then Gemini.
preferred_provider = os.getenv("LLM_PROVIDER", "gemini").strip().lower()


class GeminiRateLimiter:
    """Keep free-tier traffic below the provider's RPM and RPD limits."""

    def __init__(self, calls_per_minute: int = 4, calls_per_day: int = 18):
        self.calls_per_minute = calls_per_minute
        self.calls_per_day = calls_per_day
        self.minute_calls = deque()
        self.day_calls = deque()
        self.lock = asyncio.Lock()

    async def wait_for_slot(self):
        async with self.lock:
            while True:
                now = time.monotonic()
                while self.minute_calls and now - self.minute_calls[0] >= 60:
                    self.minute_calls.popleft()
                while self.day_calls and now - self.day_calls[0] >= 86400:
                    self.day_calls.popleft()

                if len(self.day_calls) >= self.calls_per_day:
                    raise RuntimeError("Gemini daily safety limit reached")
                if len(self.minute_calls) < self.calls_per_minute:
                    self.minute_calls.append(now)
                    self.day_calls.append(now)
                    return

                wait_seconds = 60 - (now - self.minute_calls[0])
                if wait_seconds > 8:
                    raise RuntimeError("Gemini minute safety limit reached")
                await asyncio.sleep(max(0.2, wait_seconds))


class Provider:
    """One chat model provider with a model for extraction and one for replies."""

    def __init__(self, name: str, extractor, speaker, limiter=None):
        self.name = name
        self.extractor = extractor
        self.speaker = speaker
        self.limiter = limiter

    async def invoke(self, role: str, template: str, variables: dict):
        model = self.extractor if role == "extract" else self.speaker
        if self.limiter is not None:
            await self.limiter.wait_for_slot()
        chain = ChatPromptTemplate.from_template(template) | model
        return await chain.ainvoke(variables)


def build_providers() -> list[Provider]:
    providers: dict[str, Provider] = {}
    if google_api_key:
        providers["gemini"] = Provider(
            "gemini",
            ChatGoogleGenerativeAI(model=gemini_model, temperature=0.0, google_api_key=google_api_key),
            ChatGoogleGenerativeAI(model=gemini_model, temperature=0.4, google_api_key=google_api_key),
            GeminiRateLimiter(),
        )
    if groq_api_key:
        providers["groq"] = Provider(
            "groq",
            ChatGroq(model=groq_model, temperature=0.0, api_key=groq_api_key, max_retries=1, timeout=30),
            ChatGroq(model=groq_model, temperature=0.4, api_key=groq_api_key, max_retries=1, timeout=30),
        )
    order = ["groq", "gemini"] if preferred_provider == "groq" else ["gemini", "groq"]
    return [providers[name] for name in order if name in providers]


providers = build_providers()


async def _invoke_huggingface(template: str, variables: dict) -> str | None:
    """Optional Hugging Face chat model (CHAT_PROVIDER=huggingface and "chat" in HF_FEATURES)."""
    from app.hf import client as hf_client, config as hf_config

    prompt = ChatPromptTemplate.from_template(template).format(**variables)
    response = await asyncio.to_thread(hf_client.chat, [{"role": "user", "content": prompt}], hf_config.chat_model())
    return _response_text(response.choices[0].message.content or "")


async def invoke_with_fallback(role: str, template: str, variables: dict, prefer: str | None = None):
    """Try each configured provider in order (optionally `prefer` first); return (text, provider name) or (None, None)."""
    from app.hf import config as hf_config

    if prefer is None and hf_config.chat_provider() == "huggingface":
        try:
            text = await _invoke_huggingface(template, variables)
            if text:
                return text, "huggingface"
        except Exception as error:
            print(f"huggingface {role} failed; falling back to the default providers: {type(error).__name__}")
    ordered = sorted(providers, key=lambda provider: provider.name != prefer) if prefer else providers
    for provider in ordered:
        try:
            response = await provider.invoke(role, template, variables)
            text = _response_text(response.content)
            if text:
                return text, provider.name
        except Exception as error:
            print(f"{provider.name} {role} failed; trying the next provider: {error}")
    return None, None

RESPOND_PROMPT = """You are VyaparSaathi, a friendly business-planning advisor for small sellers in Indian cities.
Reply in {language} only (Hinglish = Hindi written in English letters, mixed with English words, the way people type in chat). Be brief (max 90 words), warm and practical. End with one clear question.

Profile (only known fields): {profile}
Missing detail to ask about next: {next_topic}
Nearby (from the user's shared location, real map data): {context}
Recent chat: {history}
User: "{message}"

Rules: never invent prices, local facts or loan approval; call estimates estimates. Use the Nearby facts when the
user asks about their area. Suggest app screens with actions when helpful.

Return ONLY JSON:
{{"updates": {{"user_profile": {{}}, "business_context": {{}}}},
 "reply": "text",
 "actions": [{{"type": "open", "screen": "explore|money|plan|pitch|advisor|home", "label": "short label"}},
             {{"type": "map", "label": "short label"}},
             {{"type": "link", "label": "short label", "url": "https://..."}}]}}
"updates" holds only facts the user stated now (city, available_capital, skills, working_hours, loan_needed,
mode, business_name, candidate_zones). Use at most 3 actions; links only to official government or bank sites.
"""

ALLOWED_SCREENS = {"explore", "money", "plan", "pitch", "advisor", "home"}
ALLOWED_LINK_SUFFIXES = (".gov.in", ".nic.in", "mudra.org.in", "pmsvanidhi.mohua.gov.in", "fssai.gov.in", "openstreetmap.org", "sidbi.in", "standupmitra.in", "kviconline.gov.in")


def _compact(value):
    """Drops empty values so the prompt carries only what is known (fewer tokens)."""
    if isinstance(value, dict):
        out = {key: _compact(item) for key, item in value.items()}
        return {key: item for key, item in out.items() if item not in (None, "", [], {})}
    if isinstance(value, list):
        return [_compact(item) for item in value if item not in (None, "", [], {})]
    return value


def _safe_actions(raw) -> list[dict]:
    actions = []
    for item in raw if isinstance(raw, list) else []:
        if not isinstance(item, dict):
            continue
        kind, label = item.get("type"), str(item.get("label") or "").strip()[:40]
        if kind == "open" and item.get("screen") in ALLOWED_SCREENS and label:
            actions.append({"type": "open", "screen": item["screen"], "label": label})
        elif kind == "map" and label:
            actions.append({"type": "map", "label": label})
        elif kind == "link" and label and isinstance(item.get("url"), str):
            url = item["url"].strip()
            host = url.split("/")[2].lower() if url.startswith("https://") and url.count("/") >= 2 else ""
            if host and any(host == suffix.lstrip(".") or host.endswith(suffix) for suffix in ALLOWED_LINK_SUFFIXES):
                actions.append({"type": "link", "label": label, "url": url})
    return actions[:3]


def _parse_json_object(text: str) -> dict:
    start, end = text.find("{"), text.rfind("}")
    if start == -1 or end == -1:
        raise ValueError("No JSON object in reply")
    data = json.loads(text[start:end + 1])
    if not isinstance(data, dict):
        raise ValueError("Reply is not a JSON object")
    return data


def _merge_state_values(existing, extracted):
    if isinstance(existing, dict) and isinstance(extracted, dict):
        merged = dict(existing)
        for key, value in extracted.items():
            merged[key] = _merge_state_values(merged.get(key), value) if key in merged else value
        return merged
    if isinstance(existing, list) and isinstance(extracted, list):
        return list(dict.fromkeys(existing + extracted)) if extracted else existing
    if extracted is None or extracted == "":
        return existing
    return extracted


def _response_text(content) -> str:
    if isinstance(content, str):
        return content.strip()
    if isinstance(content, list):
        text_parts = []
        for block in content:
            if isinstance(block, str):
                text_parts.append(block)
            elif isinstance(block, dict) and isinstance(block.get("text"), str):
                text_parts.append(block["text"])
        return "".join(text_parts).strip()
    return str(content).strip()


def _parse_extraction(content: str) -> dict:
    if content.startswith("```json"):
        content = content[7:-3].strip()
    elif content.startswith("```"):
        content = content[3:-3].strip()
    extracted = json.loads(content)
    if "user_profile" not in extracted and len(extracted) == 1:
        extracted = next(iter(extracted.values()))
    if not isinstance(extracted, dict):
        raise ValueError("The AI extraction response was not a JSON object")
    return extracted


async def process_chat_message(
    current_state: VyaparState,
    user_message: str,
    chat_history: list,
    context: str | None = None,
    reply_language: str | None = None,
) -> dict:
    """One AI call per message: profile updates, the reply and suggested actions together."""
    # Cheap keyword extraction first, so obvious facts (city, amount, business) never depend on the AI.
    updated_state = rule_based_extraction(current_state, user_message)
    state_dict = updated_state.model_dump()
    language = (state_dict.get("user_profile") or {}).get("language") or "English"
    prompt_language = reply_language or language
    next_field = next_profile_field(updated_state)
    history = [
        f"{'User' if item.get('role') == 'user' else 'Saathi'}: {str(item.get('text', ''))[:240]}"
        for item in chat_history[-6:] if isinstance(item, dict)
    ]

    text, _ = await invoke_with_fallback("speak", RESPOND_PROMPT, {
        "language": prompt_language,
        "profile": json.dumps(_compact(state_dict), ensure_ascii=False, separators=(",", ":"))[:1500],
        "next_topic": next_field or "none - help with what they ask, or suggest the next planning step",
        "context": (context or "not shared")[:900],
        "history": " | ".join(history) or "none",
        "message": user_message[:600],
    })

    reply, actions = "", []
    if text:
        try:
            data = _parse_json_object(text)
            reply = str(data.get("reply") or "").strip()
            actions = _safe_actions(data.get("actions"))
            updates = data.get("updates")
            if isinstance(updates, dict):
                merged = _merge_state_values(state_dict, {key: updates[key] for key in ("user_profile", "business_context") if isinstance(updates.get(key), dict)})
                merged.setdefault("user_profile", {})["language"] = language
                updated_state = VyaparState(**merged)
        except (ValueError, TypeError, KeyError, json.JSONDecodeError) as error:
            print(f"AI reply was not valid JSON; using it as plain text: {error}")
            reply = text.strip()
    if not reply:
        reply = localized_question(next_profile_field(updated_state), language, updated_state)
    return {"updated_state": updated_state, "response_text": reply, "actions": actions}


def _is_translation_error(text: str) -> bool:
    error_markers = (
        "error 500",
        "server error",
        "that's an error",
        "service unavailable",
        "too many requests",
    )
    normalized = text.lower()
    return any(marker in normalized for marker in error_markers)


TRANSLATE_PROMPT = """Translate each string in this JSON array into {language}.
Keep the meaning, tone, numbers, rupee amounts, names and place names. Do not add or drop items.
Return ONLY a JSON array of strings with exactly {count} items, in the same order.

{items}
"""


def _parse_translation(text: str, count: int) -> list[str]:
    content = text.strip()
    if content.startswith("```"):
        content = content.split("\n", 1)[1] if "\n" in content else content[3:]
        content = content.rsplit("```", 1)[0]
    start, end = content.find("["), content.rfind("]")
    if start == -1 or end == -1:
        raise ValueError("No JSON array in translation response")
    items = json.loads(content[start:end + 1])
    if not isinstance(items, list) or len(items) != count or not all(isinstance(item, str) and item.strip() for item in items):
        raise ValueError("Translation response has the wrong shape")
    return items


async def _translate_with_ai(texts: list[str], language: str) -> list[str] | None:
    """One request for the whole transcript through Gemini/Groq; None if no provider manages it."""
    if not providers:
        return None
    # Groq is usually much faster for this short, mechanical task.
    text, provider = await invoke_with_fallback("extract", TRANSLATE_PROMPT, prefer="groq", variables={
        "language": language,
        "count": len(texts),
        "items": json.dumps(texts, ensure_ascii=False),
    })
    if not text:
        return None
    try:
        return _parse_translation(text, len(texts))
    except (ValueError, json.JSONDecodeError) as error:
        print(f"{provider} translation was not usable: {error}")
        return None


async def _translate_with_google(texts: list[str], target: str) -> list[str]:
    """Fallback: the free Google Translate web endpoint (often rate-limited on cloud hosts)."""
    def translate_text(text: str) -> str:
        if not text.strip():
            return text
        translated = GoogleTranslator(source="auto", target=target).translate(text)
        if not isinstance(translated, str) or _is_translation_error(translated):
            raise RuntimeError("Translation provider returned an error response")
        return translated

    results = []
    for text in texts:
        for attempt in range(3):
            try:
                results.append(await asyncio.to_thread(translate_text, text))
                break
            except Exception as error:
                if attempt == 2:
                    raise RuntimeError("Unable to translate the conversation") from error
                await asyncio.sleep(0.5 * (attempt + 1))
    return results


async def translate_chat_history(chat_history: list, language: str) -> list:
    """Translate the displayed transcript: AI providers first, Google Translate as a fallback."""
    if not chat_history:
        return []

    language_codes = {
        "English": "en",
        "Hindi": "hi",
        "Marathi": "mr",
        "Gujarati": "gu",
        "Bengali": "bn",
    }
    target = language_codes.get(language, "en")
    texts = [str(message.get("text", "")) for message in chat_history]

    translated = await _translate_with_ai(texts, language)
    if translated is None:
        translated = await _translate_with_google(texts, target)
    return [{**message, "text": text} for message, text in zip(chat_history, translated)]
