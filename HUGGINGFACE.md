# Hugging Face setup (Promo studio, smarter chat)

Your Hugging Face token lives **only on Render** (the Python API). Users of the app never see it.
Each signed-in user gets daily limits, and every request is tied to that user.
Nothing runs on Hugging Face until both `HF_TOKEN` and `BACKEND_SHARED_SECRET` are set.

## 1. Create the token

1. https://huggingface.co/settings/tokens → **Create new token** → **Fine-grained**.
2. Tick **Make calls to Inference Providers** only. Nothing else is needed.
3. Copy it (starts with `hf_`). Do not paste it in chats, code or GitHub.
4. Optional: set a monthly spending limit at https://huggingface.co/settings/billing.

## 2. Make the shared secret (the "random text")

This is a password that only your two servers know. Your website (Vercel) uses it to tell your
Python API (Render) "this request comes from a signed-in user". Users never see it, and you never type it anywhere else.

Make one on your Mac (it prints 64 random letters and numbers):

```bash
openssl rand -hex 32
```

Copy that output. It goes in **both** Render and Vercel, exactly the same. Any long random text works; don't reuse a real password.

## 3. Render (Python API) → your service → Environment

| Key | Value |
|---|---|
| `HF_TOKEN` | your `hf_...` token |
| `BACKEND_SHARED_SECRET` | the random text from step 2 |

That's all. Keep your existing `GOOGLE_API_KEY`, `GROQ_API_KEY`, `LLM_PROVIDER`, `CORS_ORIGINS`. Save → Render redeploys by itself.

## 4. Vercel (website) → Project → Settings → Environment Variables

| Key | Value |
|---|---|
| `BACKEND_SHARED_SECRET` | the **same** random text as on Render |

Do **not** add `HF_TOKEN` to Vercel. Redeploy after saving.

## What users get (they pick the model in the app)

**Chat** (model menu next to the chat title): Auto, Gemini, Groq, and these Hugging Face models:
DeepSeek-V4.1-Flash, gpt-oss-120b, GLM-5.3, Kimi-K3.1-Pro, Qwen3.8-27B, Gemma-4-31B, Llama-3.3-70B.
Auto uses Gemini first, then Groq, as before.

**Promo studio** (Home → Promo studio, or the sidebar):
- Images: FLUX.1-schnell (default: fastest, lowest cost), Qwen-Image (best for text on images), FLUX.1-dev, Z-Image-Turbo, Krea-2-Turbo, Stable Diffusion XL
- Video: Wan2.1-T2V-1.3B (default: lowest cost), Wan2.2-TI2V-5B, LongCat-Video

**Behind the scenes:** search over catalog, schemes, licences and FAQs (bge-m3, works with Hindi/Hinglish), and
chat tools (catalog search, daily stock estimate) on a Hugging Face model when the user picks one or uses Auto.

Every model above was checked as available from a provider on Hugging Face on 1 Dec 2026.

## Optional settings (Render)

| Key | What it does |
|---|---|
| `HF_FEATURES` | Limit features, e.g. `image,embeddings`. `none` turns all Hugging Face features off. Empty = all on. |
| `HF_DAILY_IMAGE_LIMIT` / `HF_DAILY_VIDEO_LIMIT` | Per user per day (default 20 images, 3 videos) |
| `CHAT_PROVIDER` | `huggingface` makes Auto try `HF_CHAT_MODEL` before Gemini (default `gemini`) |
| `HF_CHAT_MODELS`, `HF_IMAGE_MODELS`, `HF_VIDEO_MODELS` | Replace a model list, comma-separated, `org/model` or `org/model:provider` |
| `HF_AGENT_MODEL`, `HF_EMBEDDING_MODEL` | Models used for chat tools (Auto) and for search |

Before adding a model, check its page on huggingface.co lists it under "Inference Providers".

## Check it works

- `https://<your-render-url>/health` → `"huggingface": [...]` lists the features that are on (never the token).
- In the app: Home → **Promo studio**. If it says "not switched on", recheck `HF_TOKEN`, and that `BACKEND_SHARED_SECRET` is identical on Render and Vercel.
- In the chat, the model menu shows a "Hugging Face" group once it is set up.

## Costs and limits

- **None of the image or video models are free.** Hugging Face gives free accounts only a very small monthly credit; when it runs out every image and video request fails with "402 Payment Required" and the studio shows "paused". Add credit or a payment method at https://huggingface.co/settings/billing. Chat keeps working on Gemini/Groq either way.

- Images and videos are billed by the provider through your Hugging Face account. Videos cost the most.
- Asking for the same image or video again reuses the finished one. It is not made (or billed) twice.
- A failed job does not use up the user's daily limit. Users can press **Try again** without filling the form again.
- Finished files are kept in memory for 1 hour. They are cleared when Render restarts, so users should download what they want to keep.
