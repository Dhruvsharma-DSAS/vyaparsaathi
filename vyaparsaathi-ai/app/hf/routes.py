"""HTTP routes for streaming chat, knowledge search and image/video generation."""

import json

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, Field

from app.hf import auth, client, config, jobs, knowledge
from app.hf.chat_stream import stream_chat
from app.models.state import VyaparState

router = APIRouter()


class StreamChatRequest(BaseModel):
    state: VyaparState
    message: str = Field(min_length=1, max_length=3000)
    chat_history: list = Field(default_factory=list, max_length=40)
    context: str | None = Field(default=None, max_length=1500)
    provider: str = Field(default="auto", max_length=140)
    city_context: dict | None = None


class ImageRequest(BaseModel):
    prompt: str = Field(min_length=3, max_length=500)
    model: str | None = Field(default=None, max_length=120)
    aspect: str = Field(default="square", pattern="^(square|portrait|landscape)$")


class VideoRequest(BaseModel):
    prompt: str = Field(min_length=3, max_length=400)
    model: str | None = Field(default=None, max_length=120)


class SearchRequest(BaseModel):
    query: str = Field(min_length=1, max_length=300)


def _fail(status: int, code: str, message: str):
    raise HTTPException(status_code=status, detail={"code": code, "message": message})


def _require_feature(feature: str):
    if not config.enabled(feature):
        _fail(503, "not_configured", f"{feature.capitalize()} generation is switched off on the server.")


@router.get("/api/hf/status")
async def hf_status(request: Request):
    return config.public_status(auth.current_user(request) is not None)


@router.post("/api/chat-stream")
async def chat_stream_endpoint(req: StreamChatRequest, request: Request):
    user_id = auth.current_user(request)  # None is allowed: general chat works as before; tools need a user

    async def events():
        history = [item for item in req.chat_history if isinstance(item, dict)][-10:]
        async for event in stream_chat(req.state, req.message, history, req.context, user_id, req.provider, req.city_context):
            yield f"data: {json.dumps(event, ensure_ascii=False, default=str)}\n\n"

    return StreamingResponse(events(), media_type="text/event-stream", headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})


@router.post("/api/knowledge/search")
async def knowledge_search(req: SearchRequest, user_id: str = Depends(auth.require_user)):
    return {"results": knowledge.search(req.query, user_id, limit=5)}


def _submit(user_id: str, kind: str, params: dict, work, media_type: str):
    try:
        job, is_new = jobs.store.submit(user_id, kind, params, config.daily_limit(kind))
    except jobs.LimitReached:
        _fail(429, "daily_limit", f"You have used today's {kind} limit. Please try again tomorrow.")
    if is_new:
        jobs.store.start(job, work, media_type)
    return {"job": job.public(), "reused": not is_new}


@router.post("/api/hf/image")
async def create_image(req: ImageRequest, user_id: str = Depends(auth.require_user)):
    _require_feature("image")
    choices = {choice.model: choice for choice in config.image_models()}
    choice = choices.get(req.model or "") or config.image_models()[0]
    if req.model and req.model not in choices:
        _fail(400, "bad_model", "This image model is not offered.")
    params = {"prompt": req.prompt.strip(), "model": choice.model, "aspect": req.aspect}
    return _submit(user_id, "image", params, lambda: client.generate_image(params["prompt"], choice, req.aspect), "image/png")


@router.post("/api/hf/video")
async def create_video(req: VideoRequest, user_id: str = Depends(auth.require_user)):
    _require_feature("video")
    choices = {choice.model: choice for choice in config.video_models()}
    if req.model and req.model not in choices:
        _fail(400, "bad_model", "This video model is not offered.")
    choice = choices.get(req.model or "") or config.video_model()
    params = {"prompt": req.prompt.strip(), "model": choice.model}
    return _submit(user_id, "video", params, lambda: client.generate_video(params["prompt"], choice), "video/mp4")


@router.get("/api/hf/jobs")
async def list_jobs(user_id: str = Depends(auth.require_user)):
    return {"jobs": [job.public() for job in jobs.store.list_for(user_id)]}


@router.get("/api/hf/jobs/{job_id}")
async def get_job(job_id: str, user_id: str = Depends(auth.require_user)):
    job = jobs.store.get(job_id, user_id)
    if job is None:
        _fail(404, "not_found", "This generation has expired or does not exist.")
    return {"job": job.public()}


@router.get("/api/hf/jobs/{job_id}/file")
async def get_job_file(job_id: str, user_id: str = Depends(auth.require_user)):
    job = jobs.store.get(job_id, user_id)
    if job is None or job.status != "done" or job.result is None:
        _fail(404, "not_found", "The file is not ready.")
    extension = "png" if job.media_type == "image/png" else "mp4"
    return Response(job.result, media_type=job.media_type, headers={
        "Cache-Control": "private, max-age=3600",
        "Content-Disposition": f'inline; filename="vyaparsaathi-{job.kind}-{job.id[:8]}.{extension}"',
    })


@router.post("/api/hf/jobs/{job_id}/retry")
async def retry_job(job_id: str, user_id: str = Depends(auth.require_user)):
    job = jobs.store.get(job_id, user_id)
    if job is None:
        _fail(404, "not_found", "This generation has expired. Please start it again.")
    _require_feature(job.kind)
    try:
        if not jobs.store.prepare_retry(job, config.daily_limit(job.kind)):
            return {"job": job.public(), "reused": True}
    except jobs.LimitReached:
        _fail(429, "daily_limit", f"You have used today's {job.kind} limit. Please try again tomorrow.")
    params = job.params
    if job.kind == "image":
        choice = next((item for item in config.image_models() if item.model == params["model"]), config.image_models()[0])
        work = lambda: client.generate_image(params["prompt"], choice, params.get("aspect", "square"))  # noqa: E731
        media = "image/png"
    else:
        choice = next((item for item in config.video_models() if item.model == params["model"]), config.video_model())
        work = lambda: client.generate_video(params["prompt"], choice)  # noqa: E731
        media = "video/mp4"
    jobs.store.start(job, work, media)
    return {"job": job.public(), "reused": False}
