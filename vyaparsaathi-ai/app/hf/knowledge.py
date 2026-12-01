"""Search over VyaparSaathi's own catalog (business templates), schemes, licences and FAQs.

Keyword scoring always works. When the "embeddings" feature is on, multilingual embeddings
(default BAAI/bge-m3) are mixed in, so Hindi or Hinglish questions find English records.
Every record has an `owner`: None means public reference data; otherwise only that user sees it.
"""

import json
import math
import re
import threading
from dataclasses import dataclass
from pathlib import Path

from app.core.city_guidance import LICENCE_TEMPLATES
from app.hf import client, config

DATA = Path(__file__).resolve().parents[1] / "data"

# A few Hinglish/Hindi words mapped to the English words used in the records.
SYNONYMS = {
    "dukaan": "shop", "dukan": "shop", "दुकान": "shop", "thela": "cart", "ठेला": "cart",
    "loan": "loan", "karza": "loan", "कर्ज": "loan", "ऋण": "loan", "yojana": "scheme", "योजना": "scheme",
    "licence": "licence", "license": "licence", "laisens": "licence", "लाइसेंस": "licence",
    "chai": "chai", "चाय": "chai", "momo": "momo", "मोमो": "momo", "juice": "juice", "जूस": "juice",
    "kharcha": "cost", "kharch": "cost", "खर्च": "cost", "lagat": "cost", "लागत": "cost", "daam": "price", "दाम": "price",
    "maal": "stock", "saman": "stock", "samaan": "stock", "सामान": "stock", "stock": "stock", "inventory": "stock",
    "tiffin": "tiffin", "टिफिन": "tiffin", "achar": "pickles", "अचार": "pickles", "papad": "papad",
}


@dataclass(frozen=True)
class Record:
    id: str
    kind: str  # product | scheme | licence | faq
    title: str
    text: str
    url: str | None = None
    owner: str | None = None


def _load(name: str):
    with open(DATA / name, encoding="utf-8") as handle:
        return json.load(handle)


def build_records() -> list[Record]:
    records: list[Record] = []
    for item in _load("business_templates.json"):
        stock = ", ".join(part["name"] for part in item.get("recipe", []))
        facts = [
            f"{item['name']} ({item.get('model', 'small')} business, busy in the {item.get('busy_period', 'day')}).",
            f"Selling price about Rs {item['selling_price']} per unit." if item.get("selling_price") is not None else "",
            f"Cost per unit about Rs {item['unit_cost']}." if item.get("unit_cost") is not None else "",
            f"Startup cost about Rs {item['startup_cost']}." if item.get("startup_cost") is not None else "",
            f"Fixed monthly cost about Rs {item['fixed_monthly_cost']}." if item.get("fixed_monthly_cost") is not None else "",
            f"Stock and ingredients: {stock}." if stock else "",
            f"{item.get('data_confidence', '')}.",
        ]
        records.append(Record(id=f"product:{item['id']}", kind="product", title=item["name"], text=" ".join(part for part in facts if part)))
    for item in _load("city_schemes.json"):
        records.append(Record(
            id=f"scheme:{item['id']}", kind="scheme", title=item["name"],
            text=f"{item['name']}: loan or support up to Rs {item.get('maximum_amount')}. For {', '.join(item.get('business_models', []))} businesses. "
                 f"Documents: {', '.join(item.get('documents', []))}. {item.get('note') or ''}",
            url=item.get("official_url"),
        ))
    for item in LICENCE_TEMPLATES:
        records.append(Record(
            id=f"licence:{item['id']}", kind="licence", title=item["name"],
            text=f"{item['name']} for {', '.join(item['applies_to'])} businesses. Where: {item['where']}. {item['note']}",
            url=item.get("official_url"),
        ))
    for item in _load("app_faq.json"):
        records.append(Record(id=f"faq:{item['id']}", kind="faq", title=item["q"], text=f"{item['q']} {item['a']}"))
    return records


RECORDS = build_records()
WORD = re.compile(r"[\wऀ-ॿ]+", re.UNICODE)
STOP = {"the", "a", "an", "is", "of", "for", "to", "in", "and", "or", "i", "my", "me", "kya", "hai", "ka", "ki", "ke", "mein", "me", "se", "how", "what", "which", "do", "can"}


def tokens(text: str) -> list[str]:
    words = []
    for word in WORD.findall(text.lower()):
        word = SYNONYMS.get(word, word)
        if word not in STOP and len(word) > 1:
            words.append(word[:-1] if word.endswith("s") and len(word) > 4 else word)
    return words


def visible(records: list[Record], user_id: str | None) -> list[Record]:
    """Public records plus the user's own; never another user's."""
    return [record for record in records if record.owner is None or (user_id is not None and record.owner == user_id)]


def keyword_scores(query: str, records: list[Record]) -> list[float]:
    query_words = set(tokens(query))
    if not query_words:
        return [0.0] * len(records)
    doc_words = [tokens(f"{record.title} {record.title} {record.text}") for record in records]
    count = len(records)
    scores = []
    for words in doc_words:
        bag = set(words)
        score = 0.0
        for word in query_words & bag:
            containing = sum(1 for other in doc_words if word in other)
            score += math.log(1 + count / containing)
        scores.append(score / (1 + 0.02 * len(words)))
    return scores


class EmbeddingIndex:
    """Record vectors are computed once per model and kept in memory."""

    def __init__(self):
        self.vectors: dict[str, list[list[float]]] = {}
        self.lock = threading.Lock()

    def scores(self, query: str, records: list[Record]) -> list[float] | None:
        if not config.enabled("embeddings"):
            return None
        choice = config.embedding_model()
        cache_key = f"{choice.model}:{choice.provider}:{len(RECORDS)}"
        try:
            with self.lock:
                if cache_key not in self.vectors:
                    self.vectors = {cache_key: client.embed([f"{record.title}. {record.text}"[:1000] for record in RECORDS], choice)}
                all_vectors = self.vectors[cache_key]
            query_vector = client.embed([query[:500]], choice)[0]
        except Exception as error:  # noqa: BLE001 - search still works with keywords
            print(f"Embedding search unavailable, using keywords only: {type(error).__name__}")
            return None
        by_id = {record.id: vector for record, vector in zip(RECORDS, all_vectors)}
        return [sum(a * b for a, b in zip(query_vector, by_id[record.id])) if record.id in by_id else 0.0 for record in records]


index = EmbeddingIndex()


def search(query: str, user_id: str | None, limit: int = 4, kinds: set[str] | None = None, extra: list[Record] | None = None) -> list[dict]:
    records = visible(RECORDS + (extra or []), user_id)
    if kinds:
        records = [record for record in records if record.kind in kinds]
    if not records:
        return []
    keyword = keyword_scores(query, records)
    top_keyword = max(keyword) or 1.0
    semantic = index.scores(query, records)
    combined = []
    for position, record in enumerate(records):
        score = keyword[position] / top_keyword
        if semantic is not None:
            score = 0.4 * score + 0.6 * max(0.0, semantic[position])
        combined.append((score, record))
    combined.sort(key=lambda pair: pair[0], reverse=True)
    threshold = 0.35 if semantic is not None else 0.2
    return [
        {"id": record.id, "kind": record.kind, "title": record.title, "excerpt": record.text[:420], "url": record.url, "score": round(score, 3)}
        for score, record in combined[:limit] if score >= threshold
    ]
