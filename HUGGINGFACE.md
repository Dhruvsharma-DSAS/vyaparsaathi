# Hugging Face setup (Promo studio, smarter chat)

Your Hugging Face token lives **only on Render** (the Python API). Users of the app never see it.
Each signed-in user gets daily limits, and every request is tied to that user.
Nothing runs on Hugging Face until you switch it on with `HF_FEATURES`.

## 1. Create the token

1. https://huggingface.co/settings/tokens → **Create new token** → **Fine-grained**.
2. Tick **Make calls to Inference Providers** only. Nothing else is needed.
3. Copy it (starts with `hf_`). Do not paste it in chats, code or GitHub.
4. Optional: set a monthly spending limit at https://huggingface.co/settings/billing.

## 2. Make one shared secret

Any long random text. On a Mac:

```bash
openssl rand -hex 32
```

You put this **same value** on Render and on Vercel.

## 3. Render (Python API) → your service → Environment

| Key | Value | Needed? |
|---|---|---|
| `HF_TOKEN` | your `hf_...` token | yes |
| `HF_FEATURES` | `image,video,embeddings,agent` | yes (pick what you want) |
| `BACKEND_SHARED_SECRET` | the random value from step 2 | yes |
| `CHAT_PROVIDER` | `gemini` (keep) or `huggingface` | optional |
| `HF_DAILY_IMAGE_LIMIT` | `20` | optional (per user per day) |
| `HF_DAILY_VIDEO_LIMIT` | `3` | optional (per user per day) |

Keep your existing `GOOGLE_API_KEY`, `GROQ_API_KEY`, `LLM_PROVIDER`, `CORS_ORIGINS`.
Save → Render redeploys by itself.

## 4. Vercel (website) → Project → Settings → Environment Variables

| Key | Value |
|---|---|
| `BACKEND_SHARED_SECRET` | the same random value as on Render |

Do **not** add `HF_TOKEN` to Vercel. Redeploy after saving.

## What each feature does

| `HF_FEATURES` item | What it switches on | Default model (provider) |
|---|---|---|
| `image` | Promo studio: product photos | `Qwen/Qwen-Image` (fal-ai); users can also pick `FLUX.1-schnell` (faster) |
| `video` | Promo studio: short promo video | `Wan-AI/Wan2.2-TI2V-5B` (fal-ai) |
| `embeddings` | Chat finds the right catalog/FAQ/scheme records, even for Hindi or Hinglish questions | `BAAI/bge-m3` (hf-inference) |
| `agent` | Chat uses tools (catalog search, daily stock estimate) | `deepseek-ai/DeepSeek-V4.1-Flash` (auto) |
| `chat` | Lets `CHAT_PROVIDER=huggingface` use a Hugging Face model for everyday chat | `openai/gpt-oss-120b` (auto) |

Without any of these, the app works as before (Gemini, then Groq). Chat sources and streaming work even without Hugging Face.
Provider support for every default was checked on Hugging Face's live model pages on 1 Dec 2026.

## Changing models (optional, Render)

Write `org/model` or `org/model:provider` (`auto` lets Hugging Face choose):

```
HF_AGENT_MODEL=zai-org/GLM-5.3
HF_CHAT_MODEL=meta-llama/Llama-3.3-70B-Instruct
HF_IMAGE_MODELS=Qwen/Qwen-Image:fal-ai,black-forest-labs/FLUX.1-dev:fal-ai
HF_VIDEO_MODEL=Wan-AI/Wan2.1-T2V-1.3B:fal-ai
HF_EMBEDDING_MODEL=Qwen/Qwen3-Embedding-0.6B:deepinfra
```

Before switching, check the model page on huggingface.co shows the provider as available ("Inference Providers").

## Check it works

- `https://<your-render-url>/health` → `"huggingface": [...]` lists the features that are on (never the token).
- In the app: Home → **Promo studio**. If it says "not switched on", recheck `HF_FEATURES` and `BACKEND_SHARED_SECRET` on both sides.

## Costs and limits

- Images and videos are billed by the provider through your Hugging Face account. Videos cost the most.
- Asking for the same image or video again reuses the finished one. It is not made (or billed) twice.
- A failed job does not use up the user's daily limit. Users can press **Try again** without filling the form again.
- Finished files are kept in memory for 1 hour. They are cleared when Render restarts, so users should download what they want to keep.
