"""Turn provider failures into short, user-facing error codes (never raw provider text)."""

from dataclasses import dataclass


@dataclass(frozen=True)
class FriendlyError:
    code: str
    status: int
    message: str
    retryable: bool


MESSAGES = {
    "timeout": ("The model took too long to answer. You can try again.", 504, True),
    "quota": ("The Hugging Face credit for this app is used up. Please try later.", 402, False),
    "rate_limited": ("Too many requests right now. Please wait a minute and try again.", 429, True),
    "auth": ("The server's Hugging Face token is not valid for Inference Providers.", 503, False),
    "model_unavailable": ("This model is not available from its provider right now.", 503, True),
    "unavailable": ("The model provider is busy or down. Please try again shortly.", 503, True),
    "bad_request": ("The model could not use this request. Try a shorter or simpler prompt.", 400, False),
    "failed": ("Something went wrong while generating. Please try again.", 502, True),
}


def friendly(code: str) -> FriendlyError:
    message, status, retryable = MESSAGES.get(code, MESSAGES["failed"])
    return FriendlyError(code if code in MESSAGES else "failed", status, message, retryable)


def _status_of(error: BaseException) -> int | None:
    response = getattr(error, "response", None)
    status = getattr(response, "status_code", None) or getattr(error, "status_code", None)
    return status if isinstance(status, int) else None


def classify(error: BaseException) -> FriendlyError:
    name = type(error).__name__
    text = str(error).lower()
    status = _status_of(error)
    if isinstance(error, TimeoutError) or "timeout" in name.lower() or "timed out" in text:
        return friendly("timeout")
    if status == 402 or "payment required" in text or "exceeded your monthly included credits" in text:
        return friendly("quota")
    if status == 429 or "rate limit" in text or "too many requests" in text:
        return friendly("rate_limited")
    if status in (401, 403) or "invalid credentials" in text or "unauthorized" in text:
        return friendly("auth")
    if status == 404 or "not supported" in text or "not found" in text or "no provider" in text:
        return friendly("model_unavailable")
    if name == "OverloadedError" or (status is not None and status >= 500):
        return friendly("unavailable")
    if status in (400, 413, 422):
        return friendly("bad_request")
    return friendly("failed")
