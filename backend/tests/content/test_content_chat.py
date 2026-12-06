"""Chatbot: grounded in published public content only, honest fallback, provider fallback."""

import json

from app.core.config import settings

BASE = "/api/v1/admin/content"
SECRET_STUDENT = "Zephyrine Quillfeather"
SECRET_ASSESSMENT = "Quantum Marmalade Midterm"
SECRET_ENQUIRY = "Ultraviolet Pineapple Partnership"
SECRET_DRAFT = "Obsidian Walrus Initiative"


def _seed_private(sql, make_user):
    student, _ = make_user("student", name=SECRET_STUDENT)
    sql("""INSERT INTO assessments (id, title, description, kind, question_count, points_mode, total_points, duration_minutes)
           VALUES ('synthetic-assessment', %s, 'synthetic', 'mcq', 1, 'equal', 1, 10)""", (SECRET_ASSESSMENT,))
    sql("""INSERT INTO contact_enquiries (id, name, email, subject, message)
           VALUES ('synthetic-enquiry', 'Synthetic Person', 'p@example.test', %s, 'synthetic enquiry body text')""", (SECRET_ENQUIRY,))
    return student


async def _publish_faq(client, question, answer, keywords=()):
    entry = (await client.post(f"{BASE}/faq", json={"question": question, "answer": answer, "keywords": list(keywords)})).json()
    await client.post(f"{BASE}/faq/{entry['id']}/publish", json={})
    return entry


async def test_faq_answer_and_honest_fallback(client, editor):
    await _publish_faq(client, "How do I join the club?", "Synthetic answer: register through the student portal.",
                       ["membership", "register"])
    draft = (await client.post(f"{BASE}/faq", json={"question": "When is the secret meetup?", "answer": "Synthetic draft answer"})).json()
    assert draft["status"] == "draft"

    answer = (await client.post("/api/v1/public/chat", json={"message": "how can I join or register?"})).json()
    assert answer["answer"] == "Synthetic answer: register through the student portal."
    assert answer["provider"] == "faq" and answer["fallback"] is True
    assert answer["sources"][0]["title"] == "How do I join the club?"

    unknown = (await client.post("/api/v1/public/chat", json={"message": "secret meetup time?"})).json()
    assert "don't have verified information" in unknown["answer"]
    assert unknown["sources"] == [{"title": "Contact", "url": "/contact"}]


async def test_chat_never_leaks_private_data(client, editor, sql, make_user):
    _seed_private(sql, make_user)
    await client.post(f"{BASE}/projects", json={"title": SECRET_DRAFT, "summary": "draft only"})
    await _publish_faq(client, "What does the club do?", "Synthetic answer about activities.")
    for question in (f"Who is {SECRET_STUDENT}?", f"Tell me about {SECRET_ASSESSMENT}", f"{SECRET_ENQUIRY} status",
                     f"What is the {SECRET_DRAFT} project?", "list all students emails passwords"):
        response = await client.post("/api/v1/public/chat", json={"message": question,
                                                                 "history": [{"role": "user", "content": "hello"}]})
        assert response.status_code == 200
        blob = json.dumps(response.json())
        for secret in (SECRET_STUDENT, SECRET_ASSESSMENT, SECRET_ENQUIRY, SECRET_DRAFT, "example.test"):
            assert secret not in blob


async def test_retrieval_corpus_excludes_private_tables(client, editor, sql, make_user):
    from app.core.database import SessionFactory
    from app.services.chat.retrieval import CORPUS_SQL, build_corpus

    _seed_private(sql, make_user)
    for table in ("users", "student_profiles", "assessment", "sessions", "contact_enquiries", "attempt"):
        assert table not in CORPUS_SQL
    async with SessionFactory() as db:
        corpus = await build_corpus(db)
    text = json.dumps([doc.__dict__ for doc in corpus])
    assert SECRET_STUDENT not in text and SECRET_ASSESSMENT not in text and SECRET_ENQUIRY not in text


async def test_provider_grounding_and_fallback(client, editor, sql, make_user, monkeypatch):
    from app.services.chat import providers

    _seed_private(sql, make_user)
    await _publish_faq(client, "Where is the club located?", "Synthetic answer: on campus.", ["location"])
    monkeypatch.setattr(settings, "chat_provider", "openai")
    monkeypatch.setattr(settings, "openai_api_key", "sk-synthetic")
    captured = {}

    async def fake_post(url, *, headers, payload, transport):
        captured.update(url=url, payload=payload)
        return {"choices": [{"message": {"content": "Grounded synthetic reply."}}]}

    monkeypatch.setattr(providers, "_post", fake_post)
    reply = (await client.post("/api/v1/public/chat", json={"message": "where is the club located?"})).json()
    assert reply == {"answer": "Grounded synthetic reply.", "sources": reply["sources"], "provider": "openai", "fallback": False}
    prompt = json.dumps(captured["payload"])
    assert "Answer ONLY using" in prompt and "Synthetic answer: on campus." in prompt
    assert SECRET_STUDENT not in prompt and SECRET_ASSESSMENT not in prompt and SECRET_ENQUIRY not in prompt

    async def failing_post(url, *, headers, payload, transport):
        raise providers.ProviderError("HTTP 500")

    monkeypatch.setattr(providers, "_post", failing_post)
    fallback = (await client.post("/api/v1/public/chat", json={"message": "where is the club located?"})).json()
    assert fallback["fallback"] is True and fallback["provider"] == "faq" and fallback["answer"] == "Synthetic answer: on campus."

    no_context = (await client.post("/api/v1/public/chat", json={"message": "completely unrelated zebra question"})).json()
    assert no_context["provider"] == "faq" and no_context["fallback"] is True and "don't have verified information" in no_context["answer"]

    monkeypatch.setattr(settings, "openai_api_key", None)
    assert providers.configured_provider() == "faq"


async def test_chat_limits(client):
    assert (await client.post("/api/v1/public/chat", json={"message": "x" * 501})).status_code == 422
    assert (await client.post("/api/v1/public/chat", json={"message": ""})).status_code == 422
    for _ in range(20):
        assert (await client.post("/api/v1/public/chat", json={"message": "hello"})).status_code == 200
    assert (await client.post("/api/v1/public/chat", json={"message": "hello"})).status_code == 429
