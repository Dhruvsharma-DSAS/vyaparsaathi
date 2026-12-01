"""Hugging Face Inference Providers settings, read from the environment at call time.

Nothing here is ever sent to the browser except feature flags and public model ids.
Hosted generation stays OFF until HF_TOKEN is set AND the feature is listed in HF_FEATURES.
"""

import os
from dataclasses import dataclass

FEATURES = ("chat", "agent", "image", "video", "embeddings")

# Defaults checked against Hugging Face's live provider mapping (Dec 2026):
#   openai/gpt-oss-120b            conversational  (baseten, cerebras, deepinfra, ...)
#   deepseek-ai/DeepSeek-V4.1-Flash conversational (together, fireworks-ai, deepinfra, ...)
#   Qwen/Qwen-Image                text-to-image   (fal-ai, wavespeed)
#   black-forest-labs/FLUX.1-schnell text-to-image (fal-ai, wavespeed)
#   Wan-AI/Wan2.2-TI2V-5B          text-to-video   (fal-ai, wavespeed)
#   BAAI/bge-m3                    embeddings      (hf-inference)
DEFAULT_CHAT_MODEL = "openai/gpt-oss-120b"
DEFAULT_AGENT_MODEL = "deepseek-ai/DeepSeek-V4.1-Flash"
DEFAULT_IMAGE_MODELS = "Qwen/Qwen-Image:fal-ai,black-forest-labs/FLUX.1-schnell:fal-ai"
DEFAULT_VIDEO_MODEL = "Wan-AI/Wan2.2-TI2V-5B:fal-ai"
DEFAULT_EMBEDDING_MODEL = "BAAI/bge-m3:hf-inference"


@dataclass(frozen=True)
class ModelChoice:
    model: str
    provider: str  # a provider name, or "auto" to let Hugging Face pick

    @property
    def label(self) -> str:
        return self.model.split("/", 1)[-1]


def _env(name: str, default: str = "") -> str:
    return (os.getenv(name) or default).strip()


def parse_choice(text: str, default_provider: str = "auto") -> ModelChoice:
    """'org/model:provider' or 'org/model' (provider defaults to auto)."""
    model, _, provider = text.strip().partition(":")
    return ModelChoice(model.strip(), (provider.strip() or default_provider))


def token() -> str | None:
    return _env("HF_TOKEN") or None


def enabled_features() -> set[str]:
    if not token():
        return set()
    listed = {item.strip().lower() for item in _env("HF_FEATURES").split(",") if item.strip()}
    return listed & set(FEATURES)


def enabled(feature: str) -> bool:
    return feature in enabled_features()


def chat_provider() -> str:
    """'gemini' (default, existing Gemini/Groq chain) or 'huggingface' (only if the chat feature is on)."""
    wanted = _env("CHAT_PROVIDER", "gemini").lower()
    return "huggingface" if wanted == "huggingface" and enabled("chat") else "gemini"


def chat_model() -> ModelChoice:
    return parse_choice(_env("HF_CHAT_MODEL", DEFAULT_CHAT_MODEL), _env("HF_CHAT_PROVIDER", "auto"))


def agent_model() -> ModelChoice:
    return parse_choice(_env("HF_AGENT_MODEL", DEFAULT_AGENT_MODEL), _env("HF_AGENT_PROVIDER", "auto"))


def image_models() -> list[ModelChoice]:
    choices = [parse_choice(item, "fal-ai") for item in _env("HF_IMAGE_MODELS", DEFAULT_IMAGE_MODELS).split(",") if item.strip()]
    return choices or [parse_choice(DEFAULT_IMAGE_MODELS.split(",")[0])]


def video_model() -> ModelChoice:
    return parse_choice(_env("HF_VIDEO_MODEL", DEFAULT_VIDEO_MODEL), "fal-ai")


def embedding_model() -> ModelChoice:
    return parse_choice(_env("HF_EMBEDDING_MODEL", DEFAULT_EMBEDDING_MODEL), "hf-inference")


def _number(name: str, default: float) -> float:
    try:
        return float(_env(name, str(default)))
    except ValueError:
        return default


def timeout_seconds() -> float:
    return _number("HF_TIMEOUT_SECONDS", 60)


def video_timeout_seconds() -> float:
    return _number("HF_VIDEO_TIMEOUT_SECONDS", 300)


def daily_limit(kind: str) -> int:
    return int(_number("HF_DAILY_IMAGE_LIMIT", 20) if kind == "image" else _number("HF_DAILY_VIDEO_LIMIT", 3))


def shared_secret() -> str | None:
    return _env("BACKEND_SHARED_SECRET") or None


def public_status(user_signed_in: bool) -> dict:
    """Safe to show in the UI: flags and public model ids only."""
    features = enabled_features()
    auth_ready = shared_secret() is not None
    return {
        "configured": bool(features) and auth_ready,
        "signed_in": user_signed_in,
        "features": {name: name in features and auth_ready for name in FEATURES},
        "chat_provider": chat_provider(),
        "models": {
            "chat": chat_model().model,
            "agent": agent_model().model,
            "image": [{"id": choice.model, "label": choice.label} for choice in image_models()],
            "video": video_model().model,
            "embeddings": embedding_model().model,
        },
    }
