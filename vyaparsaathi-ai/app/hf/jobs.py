"""Background generation jobs (images and short videos).

- The same user asking for the same thing again gets the existing job back: no double billing.
- A failed job can be retried by id; the user never has to fill the form again.
- Results live in memory for JOB_TTL_SECONDS (Render keeps one instance; a restart clears them).
"""

import asyncio
import hashlib
import json
import threading
import time
import uuid
from dataclasses import dataclass, field
from datetime import date
from typing import Callable

from app.hf.errors import FriendlyError, classify

JOB_TTL_SECONDS = 3600
MAX_JOBS = 60
EXPECTED_SECONDS = {"image": 25, "video": 120}


@dataclass
class Job:
    id: str
    user_id: str
    kind: str  # "image" | "video"
    params: dict
    key: str
    status: str = "queued"  # queued | running | done | failed
    created_at: float = field(default_factory=time.time)
    started_at: float | None = None
    finished_at: float | None = None
    result: bytes | None = None
    media_type: str = ""
    error: FriendlyError | None = None
    attempts: int = 0

    def public(self) -> dict:
        now = time.time()
        elapsed = (self.finished_at or now) - (self.started_at or self.created_at)
        expected = EXPECTED_SECONDS.get(self.kind, 60)
        progress = 1.0 if self.status == "done" else min(0.95, elapsed / expected) if self.status == "running" else 0.0
        return {
            "id": self.id,
            "kind": self.kind,
            "status": self.status,
            "prompt": self.params.get("prompt", ""),
            "model": self.params.get("model", ""),
            "progress": round(progress, 2),
            "elapsed_seconds": int(elapsed),
            "expected_seconds": expected,
            "attempts": self.attempts,
            "file_url": f"/api/hf/jobs/{self.id}/file" if self.status == "done" else None,
            "error": {"code": self.error.code, "message": self.error.message, "retryable": self.error.retryable} if self.error else None,
        }


class LimitReached(Exception):
    pass


class JobStore:
    def __init__(self):
        self.jobs: dict[str, Job] = {}
        self.by_key: dict[str, str] = {}
        self.usage: dict[tuple[str, str, str], int] = {}
        self.lock = threading.Lock()

    @staticmethod
    def key_for(user_id: str, kind: str, params: dict) -> str:
        raw = json.dumps([user_id, kind, params], sort_keys=True, ensure_ascii=False)
        return hashlib.sha256(raw.encode()).hexdigest()

    def _prune(self):
        now = time.time()
        for job_id, job in list(self.jobs.items()):
            if now - job.created_at > JOB_TTL_SECONDS:
                self.jobs.pop(job_id, None)
                self.by_key.pop(job.key, None)
        while len(self.jobs) > MAX_JOBS:
            oldest = min(self.jobs.values(), key=lambda job: job.created_at)
            self.jobs.pop(oldest.id, None)
            self.by_key.pop(oldest.key, None)

    def _usage_key(self, user_id: str, kind: str):
        return (user_id, kind, date.today().isoformat())

    def submit(self, user_id: str, kind: str, params: dict, limit: int) -> tuple[Job, bool]:
        """Return (job, is_new). An identical queued/running/done job is reused instead of re-running."""
        key = self.key_for(user_id, kind, params)
        with self.lock:
            self._prune()
            existing = self.jobs.get(self.by_key.get(key, ""))
            if existing and existing.status != "failed":
                return existing, False
            if existing and existing.status == "failed":
                return existing, False  # caller offers "Try again" (retry) for failed jobs
            used = self.usage.get(self._usage_key(user_id, kind), 0)
            if used >= limit:
                raise LimitReached(kind)
            self.usage[self._usage_key(user_id, kind)] = used + 1
            job = Job(id=uuid.uuid4().hex, user_id=user_id, kind=kind, params=params, key=key)
            self.jobs[job.id] = job
            self.by_key[key] = job.id
            return job, True

    def get(self, job_id: str, user_id: str) -> Job | None:
        """Only the owner can see a job."""
        with self.lock:
            job = self.jobs.get(job_id)
            return job if job and job.user_id == user_id else None

    def list_for(self, user_id: str) -> list[Job]:
        with self.lock:
            self._prune()
            return sorted((job for job in self.jobs.values() if job.user_id == user_id), key=lambda job: job.created_at, reverse=True)[:10]

    def prepare_retry(self, job: Job, limit: int) -> bool:
        with self.lock:
            if job.status != "failed" or (job.error and not job.error.retryable and job.error.code != "timeout"):
                return False
            used = self.usage.get(self._usage_key(job.user_id, job.kind), 0)
            if used >= limit:
                raise LimitReached(job.kind)
            self.usage[self._usage_key(job.user_id, job.kind)] = used + 1
            job.status, job.error, job.result = "queued", None, None
            job.started_at = job.finished_at = None
            return True

    def run_sync(self, job: Job, work: Callable[[], bytes], media_type: str):
        """Do the work and record the outcome. A failure gives the day's credit back."""
        with self.lock:
            job.status, job.started_at, job.attempts = "running", time.time(), job.attempts + 1
        try:
            data = work()
            with self.lock:
                job.result, job.media_type, job.status = data, media_type, "done"
        except Exception as error:  # noqa: BLE001 - every provider failure becomes a friendly error
            friendly_error = classify(error)
            print(f"{job.kind} job {job.id} failed: {friendly_error.code} ({type(error).__name__})")
            with self.lock:
                job.error, job.status = friendly_error, "failed"
                usage_key = self._usage_key(job.user_id, job.kind)
                self.usage[usage_key] = max(0, self.usage.get(usage_key, 1) - 1)
        finally:
            with self.lock:
                job.finished_at = time.time()

    def start(self, job: Job, work: Callable[[], bytes], media_type: str) -> asyncio.Task:
        return asyncio.create_task(asyncio.to_thread(self.run_sync, job, work, media_type))


store = JobStore()
