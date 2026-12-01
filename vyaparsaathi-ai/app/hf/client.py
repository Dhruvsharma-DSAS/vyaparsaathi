"""Thin wrapper over huggingface_hub.InferenceClient. The token is read here and nowhere else."""

import io
import re
from typing import Any, Iterator

from app.hf import config
from app.hf.config import ModelChoice


class NotConfigured(RuntimeError):
    """The feature is switched off (no HF_TOKEN or not listed in HF_FEATURES)."""


def _client(choice: ModelChoice, timeout: float | None = None):
    hf_token = config.token()
    if not hf_token:
        raise NotConfigured("HF_TOKEN is not set")
    from huggingface_hub import InferenceClient  # imported lazily so the API starts without it

    return InferenceClient(provider=choice.provider, api_key=hf_token, timeout=timeout or config.timeout_seconds())


ASPECTS = {"square": (1024, 1024), "portrait": (832, 1216), "landscape": (1216, 832)}


def generate_image(prompt: str, choice: ModelChoice, aspect: str = "square") -> bytes:
    width, height = ASPECTS.get(aspect, ASPECTS["square"])
    image = _client(choice).text_to_image(prompt, model=choice.model, width=width, height=height)
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def generate_video(prompt: str, choice: ModelChoice) -> bytes:
    return _client(choice, timeout=config.video_timeout_seconds()).text_to_video(prompt, model=choice.model)


def embed(texts: list[str], choice: ModelChoice) -> list[list[float]]:
    vectors = _client(choice).feature_extraction(texts, model=choice.model, normalize=True)
    rows = vectors.tolist() if hasattr(vectors, "tolist") else vectors
    # Some models return one vector per token; average them into one vector per text.
    result = []
    for row in rows:
        if row and isinstance(row[0], list):
            size = len(row[0])
            row = [sum(token[i] for token in row) / len(row) for i in range(size)]
        result.append([float(value) for value in row])
    return result


# Many Hugging Face chat models think before they answer, and the thinking counts towards max_tokens.
# A small budget can be used up by thinking alone, which leaves an empty answer.
CHAT_MAX_TOKENS = 2500


def message_text(message: Any) -> str:
    """The answer text of a chat message (never the model's hidden reasoning)."""
    content = getattr(message, "content", None)
    if isinstance(content, list):
        content = "".join(str(part.get("text", "")) if isinstance(part, dict) else str(part) for part in content)
    text = (content or "").strip()
    # Some models put their thinking inline between <think> tags.
    return re.sub(r"<think>.*?(</think>|$)", "", text, flags=re.S).strip()


def chat(messages: list[dict], choice: ModelChoice, tools: list[dict] | None = None, max_tokens: int = CHAT_MAX_TOKENS) -> Any:
    """One non-streaming chat completion (used for the tool-calling round)."""
    return _client(choice).chat_completion(
        messages, model=choice.model, tools=tools, tool_choice="auto" if tools else None, max_tokens=max_tokens, temperature=0.3,
    )


def chat_stream(messages: list[dict], choice: ModelChoice, max_tokens: int = CHAT_MAX_TOKENS) -> Iterator[str]:
    """Yield answer text as the model writes it (thinking, in <think> tags or a separate field, is skipped)."""
    thinking = False
    for chunk in _client(choice).chat_completion(messages, model=choice.model, stream=True, max_tokens=max_tokens, temperature=0.4):
        choices = getattr(chunk, "choices", None) or []
        if choices:
            piece = getattr(choices[0].delta, "content", None)
            if not piece:
                continue
            if "<think>" in piece:
                thinking = True
                piece = piece.split("<think>", 1)[0]
            if thinking and "</think>" in piece:
                thinking = False
                piece = piece.split("</think>", 1)[1]
            elif thinking:
                continue
            if piece:
                yield piece
