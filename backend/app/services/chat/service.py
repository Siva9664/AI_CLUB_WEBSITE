"""Chat orchestration: retrieve public passages, answer with the configured provider, fall back to FAQ."""

import logging

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from app.services.chat import providers
from app.services.chat.retrieval import build_corpus, rank

logger = logging.getLogger("ai_club.chat")
MIN_COVERAGE = 0.5  # at least half of the meaningful query terms must appear in a passage


def _sources(docs) -> list[dict]:
    seen, sources = set(), []
    for doc in docs:
        key = (doc.title, doc.url)
        if key not in seen:
            seen.add(key)
            sources.append({"title": doc.title, "url": doc.url})
    return sources


async def answer(db: AsyncSession, message: str, history: list[dict], transport: httpx.AsyncBaseTransport | None = None) -> dict:
    corpus = await build_corpus(db)
    ranked = [doc for _score, coverage, doc in rank(message, corpus) if coverage >= MIN_COVERAGE][:4]
    faq_answer = ranked[0].answer if ranked else providers.FALLBACK_ANSWER
    # Answers produced without a language model are always flagged as the FAQ fallback.
    faq_result = {
        "answer": faq_answer,
        "sources": _sources(ranked[:1]) if ranked else [{"title": "Contact", "url": "/contact"}],
        "provider": "faq",
        "fallback": True,
    }
    provider = providers.configured_provider()
    if provider == "faq":
        return faq_result
    if not ranked:
        # Nothing verified to ground an answer on: never ask a model to improvise.
        return faq_result
    try:
        text = await providers.generate(provider, message, history, ranked, transport=transport)
        return {"answer": text, "sources": _sources(ranked), "provider": provider, "fallback": False}
    except providers.ProviderError as error:
        logger.warning("chat_provider_failed", extra={"provider": provider, "error": str(error)[:200]})
        return faq_result
