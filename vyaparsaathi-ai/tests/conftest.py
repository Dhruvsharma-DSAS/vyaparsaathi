import pytest


@pytest.fixture(autouse=True)
def no_real_hugging_face_calls(monkeypatch):
    """Tests must never reach Hugging Face: any unmocked call fails loudly instead of going to the network."""
    from app.hf import client

    def blocked(*args, **kwargs):
        raise RuntimeError("Real Hugging Face call attempted in a test")

    monkeypatch.setattr(client, "_client", blocked)
