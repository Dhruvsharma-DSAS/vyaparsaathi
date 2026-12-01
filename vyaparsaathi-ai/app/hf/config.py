"""Hugging Face Inference Providers settings, read from the environment at call time.

Nothing here is ever sent to the browser except feature flags and public model ids.
Everything stays OFF until HF_TOKEN (and BACKEND_SHARED_SECRET) are set. With a token, all features are on;
HF_FEATURES can limit them (e.g. "image,embeddings"), and HF_FEATURES=none turns them all off again.
Users pick the model in the app from the lists below (each list can be replaced with an env variable).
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
DEFAULT_CHAT_MODELS = ",".join([
    "deepseek-ai/DeepSeek-V4.1-Flash",   # tool calling, fast
    "openai/gpt-oss-120b",               # fast, strong reasoning
    "zai-org/GLM-5.3",
    "moonshotai/Kimi-K3.1-Pro",
    "Qwen/Qwen3.8-27B",
    "google/gemma-4-31B-it",
    "meta-llama/Llama-3.3-70B-Instruct",
])
DEFAULT_CHAT_MODEL = "openai/gpt-oss-120b"
DEFAULT_AGENT_MODEL = "deepseek-ai/DeepSeek-V4.1-Flash"
# Cheapest good model first: it is the default, so the Hugging Face credit lasts longest.
DEFAULT_IMAGE_MODELS = ",".join([
    "black-forest-labs/FLUX.1-schnell:fal-ai",   # fastest, lowest cost
    "Qwen/Qwen-Image:fal-ai",                    # best with text on images, costs more
    "black-forest-labs/FLUX.1-dev:fal-ai",
    "Tongyi-MAI/Z-Image-Turbo:fal-ai",
    "krea/Krea-2-Turbo:fal-ai",
    "stabilityai/stable-diffusion-xl-base-1.0:fal-ai",
])
DEFAULT_VIDEO_MODELS = ",".join([
    "Wan-AI/Wan2.1-T2V-1.3B:fal-ai",   # smallest, lowest cost
    "Wan-AI/Wan2.2-TI2V-5B:fal-ai",
    "meituan-longcat/LongCat-Video:fal-ai",
])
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
    raw = _env("HF_FEATURES")
    if not raw:
        return set(FEATURES)  # a token alone switches everything on
    listed = {item.strip().lower() for item in raw.split(",") if item.strip()}
    return listed & set(FEATURES)


def enabled(feature: str) -> bool:
    return feature in enabled_features()


def chat_provider() -> str:
    """'gemini' (default, existing Gemini/Groq chain) or 'huggingface' (only if the chat feature is on)."""
    wanted = _env("CHAT_PROVIDER", "gemini").lower()
    return "huggingface" if wanted == "huggingface" and enabled("chat") else "gemini"


def chat_model() -> ModelChoice:
    return parse_choice(_env("HF_CHAT_MODEL", DEFAULT_CHAT_MODEL), _env("HF_CHAT_PROVIDER", "auto"))


def chat_models() -> list[ModelChoice]:
    """Hugging Face chat models users can pick in the chat (HF_CHAT_MODELS replaces the list)."""
    choices = [parse_choice(item) for item in _env("HF_CHAT_MODELS", DEFAULT_CHAT_MODELS).split(",") if item.strip()]
    return choices or [chat_model()]


def agent_model() -> ModelChoice:
    return parse_choice(_env("HF_AGENT_MODEL", DEFAULT_AGENT_MODEL), _env("HF_AGENT_PROVIDER", "auto"))


def image_models() -> list[ModelChoice]:
    choices = [parse_choice(item, "fal-ai") for item in _env("HF_IMAGE_MODELS", DEFAULT_IMAGE_MODELS).split(",") if item.strip()]
    return choices or [parse_choice(DEFAULT_IMAGE_MODELS.split(",")[0])]


def video_models() -> list[ModelChoice]:
    choices = [parse_choice(item, "fal-ai") for item in _env("HF_VIDEO_MODELS", DEFAULT_VIDEO_MODELS).split(",") if item.strip()]
    return choices or [parse_choice(DEFAULT_VIDEO_MODELS.split(",")[0], "fal-ai")]


def video_model() -> ModelChoice:
    return video_models()[0]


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
            "chat": [{"id": f"hf:{choice.model}", "label": choice.label} for choice in chat_models()] if "chat" in features else [],
            "agent": agent_model().model,
            "image": [{"id": choice.model, "label": choice.label} for choice in image_models()],
            "video": [{"id": choice.model, "label": choice.label} for choice in video_models()],
            "embeddings": embedding_model().model,
        },
    }
