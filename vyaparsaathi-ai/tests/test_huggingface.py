"""Hugging Face features, all with mocked provider calls (nothing billable runs)."""

import json
import time
import unittest
from types import SimpleNamespace
from unittest import mock

from fastapi.testclient import TestClient

import main
from app.core import agent
from app.hf import auth, chat_stream, client, jobs, knowledge, tools
from app.hf.errors import classify

SECRET = "test-secret-not-real"
ENABLED = {"HF_TOKEN": "hf_placeholder", "HF_FEATURES": "chat,agent,image,video,embeddings", "BACKEND_SHARED_SECRET": SECRET}


class HttpError(Exception):
    def __init__(self, status):
        super().__init__(f"status {status}")
        self.response = SimpleNamespace(status_code=status)


def signed(user="user_alpha1"):
    return {"x-vs-user": auth.sign(user, SECRET)}


def state(language="English"):
    return {"user_profile": {"language": language}, "business_context": {}}


def wait_for(api, job_id, headers, statuses=("done", "failed")):
    for _ in range(100):
        job = api.get(f"/api/hf/jobs/{job_id}", headers=headers).json()["job"]
        if job["status"] in statuses:
            return job
        time.sleep(0.02)
    raise AssertionError("job did not finish")


def sse_events(response):
    return [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")]


class FreshStore(unittest.TestCase):
    def setUp(self):
        jobs.store = jobs.JobStore()
        mock.patch("app.hf.routes.jobs.store", jobs.store).start()
        self.addCleanup(mock.patch.stopall)


class DisabledByDefault(FreshStore):
    def test_status_off_without_token(self):
        with mock.patch.dict("os.environ", {"HF_TOKEN": "", "HF_FEATURES": "", "BACKEND_SHARED_SECRET": ""}):
            status = TestClient(main.app).get("/api/hf/status").json()
        self.assertFalse(status["configured"])
        self.assertEqual(status["chat_provider"], "gemini")
        self.assertNotIn("hf_", json.dumps(status))  # never leaks a token

    def test_generation_refused_until_configured(self):
        with mock.patch.dict("os.environ", {"HF_TOKEN": "", "HF_FEATURES": "", "BACKEND_SHARED_SECRET": SECRET}):
            response = TestClient(main.app).post("/api/hf/image", json={"prompt": "red chai cup"}, headers=signed())
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json()["detail"]["code"], "not_configured")

    def test_features_switched_off_with_none(self):
        with mock.patch.dict("os.environ", {"HF_TOKEN": "hf_placeholder", "HF_FEATURES": "none", "BACKEND_SHARED_SECRET": SECRET}):
            response = TestClient(main.app).post("/api/hf/video", json={"prompt": "chai cart at dusk"}, headers=signed())
        self.assertEqual(response.status_code, 503)


class Auth(unittest.TestCase):
    def test_sign_and_verify(self):
        header = auth.sign("user_alpha1", SECRET, now=1000)
        self.assertEqual(auth.verify(header, SECRET, now=1100), "user_alpha1")
        self.assertIsNone(auth.verify(header, SECRET, now=1000 + 301))  # too old
        self.assertIsNone(auth.verify(header, "other-secret", now=1100))
        self.assertIsNone(auth.verify(header.replace("user_alpha1", "user_bravo2"), SECRET, now=1100))
        self.assertIsNone(auth.verify(None, SECRET))

    def test_unsigned_request_rejected(self):
        with mock.patch.dict("os.environ", ENABLED):
            api = TestClient(main.app)
            self.assertEqual(api.post("/api/hf/image", json={"prompt": "red chai cup"}).status_code, 401)
            self.assertEqual(api.post("/api/hf/image", json={"prompt": "red chai cup"}, headers={"x-vs-user": "user_alpha1.1.abc"}).status_code, 401)


class ImageAndVideoJobs(FreshStore):
    def test_same_request_reuses_job_and_owner_only(self):
        fake = mock.Mock(return_value=b"PNGDATA")
        with mock.patch.dict("os.environ", ENABLED), mock.patch.object(client, "generate_image", fake), TestClient(main.app) as api:
            body = {"prompt": "Momo plate on banana leaf", "aspect": "square"}
            first = api.post("/api/hf/image", json=body, headers=signed()).json()
            job = wait_for(api, first["job"]["id"], signed())
            self.assertEqual(job["status"], "done")
            again = api.post("/api/hf/image", json=body, headers=signed()).json()
            self.assertTrue(again["reused"])
            self.assertEqual(again["job"]["id"], first["job"]["id"])
            self.assertEqual(fake.call_count, 1)  # never billed twice
            file = api.get(f"/api/hf/jobs/{job['id']}/file", headers=signed())
            self.assertEqual(file.content, b"PNGDATA")
            self.assertEqual(file.headers["content-type"], "image/png")
            self.assertEqual(api.get(f"/api/hf/jobs/{job['id']}", headers=signed("user_bravo2")).status_code, 404)

    def test_unknown_model_rejected(self):
        with mock.patch.dict("os.environ", ENABLED), TestClient(main.app) as api:
            response = api.post("/api/hf/image", json={"prompt": "chai cup", "model": "someone/expensive-model"}, headers=signed())
        self.assertEqual(response.status_code, 400)

    def test_video_failure_then_retry_without_resubmitting(self):
        calls = {"count": 0}

        def flaky(prompt, choice):
            calls["count"] += 1
            if calls["count"] == 1:
                raise HttpError(503)
            return b"MP4DATA"

        with mock.patch.dict("os.environ", ENABLED), mock.patch.object(client, "generate_video", side_effect=flaky), TestClient(main.app) as api:
            created = api.post("/api/hf/video", json={"prompt": "Juice cart in the sun"}, headers=signed()).json()
            failed = wait_for(api, created["job"]["id"], signed())
            self.assertEqual(failed["status"], "failed")
            self.assertEqual(failed["error"]["code"], "unavailable")
            self.assertTrue(failed["error"]["retryable"])
            # Asking again with the same prompt returns the failed job (the UI offers "Try again").
            self.assertEqual(api.post("/api/hf/video", json={"prompt": "Juice cart in the sun"}, headers=signed()).json()["job"]["id"], failed["id"])
            api.post(f"/api/hf/jobs/{failed['id']}/retry", headers=signed())
            done = wait_for(api, failed["id"], signed())
            self.assertEqual(done["status"], "done")
            self.assertEqual(done["attempts"], 2)

    def test_quota_error_is_not_retryable(self):
        with mock.patch.dict("os.environ", ENABLED), mock.patch.object(client, "generate_image", side_effect=HttpError(402)), TestClient(main.app) as api:
            created = api.post("/api/hf/image", json={"prompt": "pickle jars"}, headers=signed()).json()
            failed = wait_for(api, created["job"]["id"], signed())
        self.assertEqual(failed["error"]["code"], "quota")
        self.assertFalse(failed["error"]["retryable"])

    def test_daily_limit(self):
        env = {**ENABLED, "HF_DAILY_VIDEO_LIMIT": "1"}
        with mock.patch.dict("os.environ", env), mock.patch.object(client, "generate_video", return_value=b"MP4"), TestClient(main.app) as api:
            first = api.post("/api/hf/video", json={"prompt": "first video"}, headers=signed())
            wait_for(api, first.json()["job"]["id"], signed())
            second = api.post("/api/hf/video", json={"prompt": "second video"}, headers=signed())
        self.assertEqual(second.status_code, 429)
        self.assertEqual(second.json()["detail"]["code"], "daily_limit")


class ErrorMapping(unittest.TestCase):
    def test_codes(self):
        self.assertEqual(classify(TimeoutError()).code, "timeout")
        self.assertEqual(classify(HttpError(429)).code, "rate_limited")
        self.assertEqual(classify(HttpError(401)).code, "auth")
        self.assertEqual(classify(HttpError(404)).code, "model_unavailable")
        self.assertEqual(classify(ValueError("Model x is not supported for task y")).code, "model_unavailable")
        self.assertEqual(classify(HttpError(500)).code, "unavailable")


class ToolsAndSearch(unittest.TestCase):
    def test_tool_validation_and_auth(self):
        with self.assertRaises(tools.ToolError):
            tools.run_tool("inventory_lookup", {"business_id": "momo_cart"}, None)  # signed out
        with self.assertRaises(tools.ToolError):
            tools.run_tool("inventory_lookup", {"business_id": "rocket_factory"}, "user_alpha1")
        with self.assertRaises(tools.ToolError):
            tools.run_tool("inventory_lookup", '{"business_id": "momo_cart", "daily_units": 99999}', "user_alpha1")
        with self.assertRaises(tools.ToolError):
            tools.run_tool("delete_everything", {}, "user_alpha1")
        result = tools.run_tool("inventory_lookup", '{"business_id": "momo_cart", "daily_units": 100}', "user_alpha1")
        self.assertEqual(result["business"], "Momo cart")
        self.assertGreater(result["total_cost_per_day"], 0)

    def test_users_only_see_their_own_records(self):
        private = knowledge.Record(id="note:1", kind="faq", title="Secret supplier list", text="Secret supplier list for momo stock", owner="user_alpha1")
        mine = knowledge.search("secret supplier list", "user_alpha1", extra=[private])
        theirs = knowledge.search("secret supplier list", "user_bravo2", extra=[private])
        self.assertIn("note:1", [item["id"] for item in mine])
        self.assertNotIn("note:1", [item["id"] for item in theirs])

    def test_embeddings_used_when_enabled(self):
        def fake_embed(texts, choice):
            return [[1.0, 0.0] if ("PM SVANidhi" in text or "ठेला" in text) else [0.0, 1.0] for text in texts]

        knowledge.index.vectors = {}
        with mock.patch.dict("os.environ", ENABLED), mock.patch.object(client, "embed", side_effect=fake_embed):
            results = knowledge.search("ठेला", None, limit=2)
        self.assertEqual(results[0]["title"], "PM SVANidhi")

    def test_language_and_routes(self):
        self.assertEqual(chat_stream.reply_language("mujhe loan chahiye kya", "English"), "Hinglish")
        self.assertEqual(chat_stream.reply_language("मुझे लोन चाहिए", "English"), "Hindi")
        self.assertEqual(chat_stream.reply_language("What licence do I need?", "English"), "English")
        self.assertEqual(chat_stream.classify_route("momo ke liye kitna maal chahiye"), "stock")
        self.assertEqual(chat_stream.classify_route("PM SVANidhi loan documents"), "knowledge")
        self.assertEqual(chat_stream.classify_route("hello"), "general")


class FakeProvider:
    def __init__(self, pieces, fail_after=None, name="gemini"):
        self.name, self.pieces, self.fail_after = name, pieces, fail_after
        self.prompts = []

    async def stream(self, prompt, max_tokens=700):
        self.prompts.append(prompt)
        for position, piece in enumerate(self.pieces):
            if self.fail_after is not None and position == self.fail_after:
                raise HttpError(429)
            yield piece


def tool_call_response():
    call = SimpleNamespace(id="call_1", function=SimpleNamespace(name="inventory_lookup", arguments='{"business_id": "momo_cart", "daily_units": 80}'))
    return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content="", tool_calls=[call]))])


class StreamingChat(unittest.TestCase):
    def post(self, message, headers=None, env=None, language="English", provider="auto"):
        with mock.patch.dict("os.environ", env or {"HF_TOKEN": "", "HF_FEATURES": "", "BACKEND_SHARED_SECRET": SECRET}):
            response = TestClient(main.app).post("/api/chat-stream", json={"state": state(language), "message": message, "chat_history": [], "provider": provider}, headers=headers or {})
        self.assertEqual(response.headers["content-type"].split(";")[0], "text/event-stream")
        return sse_events(response)

    def test_general_route_uses_existing_chat(self):
        async def fake(current_state, message, history, choice="auto", city_context=None, nearby=None, reply_language=None):
            self.assertEqual(reply_language, "Hinglish")
            return {"updated_state": current_state, "response_text": "Namaste! Aap kis city mein ho?", "actions": [], "provider": "gemini"}

        with mock.patch.object(agent, "process_chat_message", side_effect=fake):
            events = self.post("namaste bhai kaise ho")
        self.assertEqual(events[0]["route"], "general")
        self.assertEqual("".join(event["text"] for event in events if event["type"] == "delta"), "Namaste! Aap kis city mein ho?")
        self.assertEqual(events[-1]["type"], "done")

    def test_knowledge_route_streams_from_default_provider_with_sources(self):
        with mock.patch.object(agent, "providers", [FakeProvider(["PM SVANidhi ", "gives up to ", "Rs 50,000 [1]."])]):
            events = self.post("PM SVANidhi loan documents", headers=signed())
        deltas = [event["text"] for event in events if event["type"] == "delta"]
        self.assertEqual(len(deltas), 3)  # arrived piece by piece
        sources = next(event for event in events if event["type"] == "sources")["sources"]
        self.assertEqual(sources[0]["title"], "PM SVANidhi")

    def test_stock_route_runs_inventory_tool_for_signed_in_user(self):
        with mock.patch.object(agent, "providers", [FakeProvider(["Momo cart stock: maida 3.5 kg [1]"])]):
            events = self.post("momo cart ke liye 50 plates ka kitna maal chahiye", headers=signed())
            unsigned = self.post("momo cart ke liye 50 plates ka kitna maal chahiye")
        self.assertEqual(next(event for event in events if event["type"] == "sources")["tools"], ["inventory_lookup"])
        self.assertEqual(next(event for event in unsigned if event["type"] == "sources")["tools"], [])

    def test_provider_error_mid_stream_reports_error(self):
        with mock.patch.object(agent, "providers", [FakeProvider(["Part one ", "part two"], fail_after=1)]):
            events = self.post("Which licence do I need for FSSAI?", headers=signed())
        error = next(event for event in events if event["type"] == "error")
        self.assertEqual(error["code"], "rate_limited")
        self.assertEqual(events[-1]["type"], "done")

    def test_provider_down_before_text_falls_back_to_records(self):
        with mock.patch.object(agent, "providers", [FakeProvider(["never"], fail_after=0)]):
            events = self.post("PM SVANidhi loan documents", headers=signed())
        text = "".join(event["text"] for event in events if event["type"] == "delta")
        self.assertIn("PM SVANidhi", text)

    def test_huggingface_agent_calls_tool_then_streams(self):
        with mock.patch.object(client, "chat", return_value=tool_call_response()) as chat_call, \
                mock.patch.object(client, "chat_stream", return_value=iter(["Maida ", "5.6 kg ", "a day."])):
            events = self.post("momo cart ka stock kitna chahiye", headers=signed(), env=ENABLED)
        self.assertEqual(events[0]["provider"], "hf:deepseek-ai/DeepSeek-V4.1-Flash")
        sent_tools = [spec["function"]["name"] for spec in chat_call.call_args.args[2]]
        self.assertEqual(sent_tools, ["product_search", "inventory_lookup"])
        self.assertEqual(next(event for event in events if event["type"] == "sources")["tools"], ["inventory_lookup"])
        self.assertEqual("".join(event["text"] for event in events if event["type"] == "delta"), "Maida 5.6 kg a day.")

    def test_huggingface_agent_rejects_bad_tool_arguments(self):
        bad = tool_call_response()
        bad.choices[0].message.tool_calls[0].function.arguments = '{"business_id": "bank_vault"}'
        captured = {}

        def fake_stream(messages, choice):
            captured["tool_message"] = messages[-1]["content"]
            return iter(["Sorry, I could not look that up."])

        with mock.patch.object(client, "chat", return_value=bad), mock.patch.object(client, "chat_stream", side_effect=fake_stream):
            events = self.post("bank vault ka stock", headers=signed(), env=ENABLED)
        self.assertIn("invalid arguments", captured["tool_message"])
        self.assertEqual(next(event for event in events if event["type"] == "sources")["tools"], [])


class OptionalHuggingFaceChat(unittest.IsolatedAsyncioTestCase):
    async def test_hf_first_when_selected_then_falls_back(self):
        reply = SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content='{"reply": "hi"}'))])
        env = {**ENABLED, "CHAT_PROVIDER": "huggingface"}
        with mock.patch.dict("os.environ", env), mock.patch.object(client, "chat", return_value=reply):
            text, provider = await agent.invoke_with_fallback("speak", "Say {word}", {"word": "hi"})
        self.assertEqual(provider, "hf:openai/gpt-oss-120b")
        with mock.patch.dict("os.environ", env), mock.patch.object(client, "chat", side_effect=HttpError(503)), \
                mock.patch.object(agent, "providers", []):
            text, provider = await agent.invoke_with_fallback("speak", "Say {word}", {"word": "hi"})
        self.assertIsNone(provider)

    async def test_gemini_stays_default(self):
        with mock.patch.dict("os.environ", {**ENABLED, "CHAT_PROVIDER": "gemini"}), mock.patch.object(client, "chat") as chat_call, \
                mock.patch.object(agent, "providers", []):
            await agent.invoke_with_fallback("speak", "Say {word}", {"word": "hi"})
        chat_call.assert_not_called()


if __name__ == "__main__":
    unittest.main()


class ModelChoice(unittest.TestCase):
    def test_status_lists_every_model_option(self):
        with mock.patch.dict("os.environ", {"HF_TOKEN": "hf_placeholder", "HF_FEATURES": "", "BACKEND_SHARED_SECRET": SECRET}):
            status = TestClient(main.app).get("/api/hf/status").json()
        self.assertTrue(status["configured"])  # token + secret are enough
        self.assertTrue(all(status["features"].values()))
        self.assertGreaterEqual(len(status["models"]["chat"]), 5)
        self.assertGreaterEqual(len(status["models"]["image"]), 5)
        self.assertGreaterEqual(len(status["models"]["video"]), 2)
        self.assertTrue(all(item["id"].startswith("hf:") for item in status["models"]["chat"]))

    def test_features_can_be_switched_off(self):
        with mock.patch.dict("os.environ", {"HF_TOKEN": "hf_placeholder", "HF_FEATURES": "none", "BACKEND_SHARED_SECRET": SECRET}):
            status = TestClient(main.app).get("/api/hf/status").json()
        self.assertFalse(status["configured"])

    def test_explicit_groq_streams_only_from_groq(self):
        gemini = FakeProvider(["from gemini"], name="gemini")
        groq = FakeProvider(["from ", "groq [1]"], name="groq")
        with mock.patch.object(agent, "providers", [gemini, groq]):
            events = StreamingChat.post(self, "PM SVANidhi loan documents", headers=signed(), provider="groq")
        self.assertEqual("".join(event["text"] for event in events if event["type"] == "delta"), "from groq [1]")
        self.assertEqual(gemini.prompts, [])

    def test_picked_video_model_is_used(self):
        jobs.store = jobs.JobStore()
        used = []
        with mock.patch("app.hf.routes.jobs.store", jobs.store), mock.patch.dict("os.environ", ENABLED), \
                mock.patch.object(client, "generate_video", side_effect=lambda prompt, choice: used.append(choice.model) or b"MP4"), TestClient(main.app) as api:
            created = api.post("/api/hf/video", json={"prompt": "chai pour", "model": "Wan-AI/Wan2.1-T2V-1.3B"}, headers=signed()).json()
            wait_for(api, created["job"]["id"], signed())
            bad = api.post("/api/hf/video", json={"prompt": "chai pour", "model": "evil/model"}, headers=signed())
        self.assertEqual(used, ["Wan-AI/Wan2.1-T2V-1.3B"])
        self.assertEqual(bad.status_code, 400)
