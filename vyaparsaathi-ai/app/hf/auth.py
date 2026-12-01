"""Who is signed in, as vouched for by the website.

The Next.js proxy (/api/backend) checks the user's session cookie and adds
    x-vs-user: <user id>.<unix seconds>.<hex HMAC-SHA256(secret, "<user id>.<unix seconds>")>
The secret (BACKEND_SHARED_SECRET) is set on both Vercel and Render and never reaches the browser.
"""

import hashlib
import hmac
import re
import time

from fastapi import HTTPException, Request

from app.hf import config

MAX_AGE_SECONDS = 300
USER_ID = re.compile(r"^[A-Za-z0-9_-]{6,64}$")


def sign(user_id: str, secret: str, now: float | None = None) -> str:
    stamp = str(int(now if now is not None else time.time()))
    digest = hmac.new(secret.encode(), f"{user_id}.{stamp}".encode(), hashlib.sha256).hexdigest()
    return f"{user_id}.{stamp}.{digest}"


def verify(header: str | None, secret: str | None, now: float | None = None) -> str | None:
    """Return the user id if the header is genuine and fresh, else None."""
    if not header or not secret:
        return None
    parts = header.split(".")
    if len(parts) != 3:
        return None
    user_id, stamp, digest = parts
    if not USER_ID.match(user_id) or not stamp.isdigit():
        return None
    current = now if now is not None else time.time()
    if abs(current - int(stamp)) > MAX_AGE_SECONDS:
        return None
    expected = hmac.new(secret.encode(), f"{user_id}.{stamp}".encode(), hashlib.sha256).hexdigest()
    return user_id if hmac.compare_digest(expected, digest) else None


def current_user(request: Request) -> str | None:
    return verify(request.headers.get("x-vs-user"), config.shared_secret())


def require_user(request: Request) -> str:
    """FastAPI dependency for anything that can spend Hugging Face credits or read user data."""
    if config.shared_secret() is None:
        raise HTTPException(status_code=503, detail={"code": "not_configured", "message": "Sign-in check is not set up on the server (BACKEND_SHARED_SECRET)."})
    user_id = current_user(request)
    if user_id is None:
        raise HTTPException(status_code=401, detail={"code": "signed_out", "message": "Please sign in again."})
    return user_id
