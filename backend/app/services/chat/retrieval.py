"""Retrieval over published, public content only (BM25 ranking).

The corpus is built exclusively from rows that are publicly visible: published
chatbot FAQ entries, the published site profile, and live research domains,
projects, events, public achievements (without student names) and approved
news. It never queries users, student profiles, assessments, answers,
sessions, contact enquiries, drafts or admin-only data.
"""

import math
import re
from collections import Counter
from dataclasses import dataclass, field

from app.core.config import settings
from app.core.database import Executor, from_json, one
from app.services.content.common import FIXED_SITE, achievement_public, live
from app.services.news import catalog
from app.services.news import queries as news_queries

STOPWORDS = set(
    """a an and are as at be by can do does for from has have how i in is it its me my of on or our the their this
to was we what when where which who why will with you your about tell please club ai siet""".split()
)
TOKEN = re.compile(r"[a-z0-9]+")


def tokens(text: str) -> list[str]:
    return [token for token in TOKEN.findall((text or "").lower()) if token not in STOPWORDS and len(token) > 1]


@dataclass
class Doc:
    kind: str
    title: str
    text: str
    answer: str
    url: str
    boost: float = 1.0
    terms: list[str] = field(default_factory=list)


def _agg(sql: str) -> str:
    return f"(SELECT COALESCE(json_agg(r), '[]'::json) FROM ({sql}) r)"


CORPUS_SQL = f"""SELECT
  {_agg(f"SELECT t.id, t.question, t.answer, t.keywords FROM cms_faq t WHERE {live('t')} ORDER BY t.sort_order LIMIT 500")} AS faq,
  (SELECT published FROM cms_site_profile WHERE id = 'site') AS site,
  {_agg(f"SELECT t.title, t.summary FROM cms_research_domains t WHERE {live('t')} LIMIT 100")} AS domains,
  {_agg(f"SELECT t.title, t.summary, t.tags FROM cms_projects t WHERE {live('t')} LIMIT 100")} AS projects,
  {_agg(f"SELECT t.title, t.summary, t.starts_at, t.venue FROM cms_events t WHERE {live('t')} ORDER BY t.starts_at DESC LIMIT 100")} AS events,
  {_agg(f"SELECT x.title, x.description, x.event_name, x.position FROM achievements x WHERE {achievement_public('x')} LIMIT 100")} AS achievements,
  {
    _agg(
        f"SELECT c.title, c.excerpt {news_queries.JOINED} WHERE {news_queries.PUBLIC_SQL} AND n.source_id IS NULL "
        "ORDER BY c.published_at DESC NULLS LAST LIMIT 50"
    )
} AS news
"""


async def build_corpus(db: Executor) -> list[Doc]:
    row = await one(db, CORPUS_SQL, {"approved": catalog.APPROVED_IDS, "archive_days": settings.news_archive_days}) or {}
    docs: list[Doc] = []
    for item in from_json(row.get("faq"), []) or []:
        keywords = " ".join(item.get("keywords") or [])
        docs.append(
            Doc("faq", item["question"], f"{item['question']} {item['question']} {keywords} {item['answer']}", item["answer"], "/#faq", boost=1.5)
        )
    site = from_json(row.get("site"), None) or {}
    if site:
        for key, label in (("introduction", "About the club"), ("vision", "Vision"), ("mission", "Mission")):
            if site.get(key):
                docs.append(Doc("site", label, f"{label} about club {site[key]}", site[key], "/about"))
        objectives = [item for item in site.get("objectives") or [] if item]
        if objectives:
            docs.append(
                Doc("site", "Objectives", "objectives goals aims " + " ".join(objectives), "Our objectives: " + "; ".join(objectives), "/about")
            )
        contact = {key: value for key, value in (site.get("contact") or {}).items() if value}
        if contact:
            parts = [f"{key.replace('_', ' ')}: {value}" for key, value in contact.items() if key != "map_url"]
            docs.append(
                Doc(
                    "site",
                    "Contact details",
                    "contact email phone address reach office hours location " + " ".join(parts),
                    "You can reach the club at " + "; ".join(parts) + ".",
                    "/contact",
                )
            )
    docs.append(
        Doc(
            "site",
            "About SIET AI Club",
            "name institution location college where located",
            f"{FIXED_SITE['club_name']} is the AI club of {FIXED_SITE['institution']}, {FIXED_SITE['location']}.",
            "/about",
            0.6,
        )
    )
    for item in from_json(row.get("domains"), []) or []:
        docs.append(
            Doc(
                "domain",
                item["title"],
                f"research domain area {item['title']} {item.get('summary') or ''}",
                f"{item['title']}: {item.get('summary') or ''}".strip(": "),
                "/about",
            )
        )
    for item in from_json(row.get("projects"), []) or []:
        tags = " ".join(item.get("tags") or [])
        docs.append(
            Doc(
                "project",
                item["title"],
                f"project {item['title']} {tags} {item.get('summary') or ''}",
                f"{item['title']}: {item.get('summary') or ''}".strip(": "),
                "/projects",
            )
        )
    for item in from_json(row.get("events"), []) or []:
        when = str(item.get("starts_at") or "")[:10]
        venue = f" at {item['venue']}" if item.get("venue") else ""
        docs.append(
            Doc(
                "event",
                item["title"],
                f"event workshop session {item['title']} {item.get('summary') or ''} {item.get('venue') or ''}",
                f"{item['title']} ({when}{venue}). {item.get('summary') or ''}".strip(),
                "/events",
            )
        )
    for item in from_json(row.get("achievements"), []) or []:
        event_name, description = item.get("event_name") or "", item.get("description") or ""
        docs.append(
            Doc(
                "achievement",
                item["title"],
                f"achievement award won {item['title']} {event_name} {item.get('position') or ''} {description}",
                f"{item['title']}{' - ' + event_name if event_name else ''}. {description}".strip(),
                "/achievements",
            )
        )
    for item in from_json(row.get("news"), []) or []:
        docs.append(
            Doc(
                "news",
                item["title"],
                f"news announcement {item['title']} {item.get('excerpt') or ''}",
                f"{item['title']}. {item.get('excerpt') or ''}".strip(),
                "/news",
                0.8,
            )
        )
    for doc in docs:
        doc.terms = tokens(doc.text)
    return docs


def rank(query: str, docs: list[Doc], k1: float = 1.4, b: float = 0.75) -> list[tuple[float, float, Doc]]:
    """Return ``(bm25_score, query_term_coverage, doc)`` for documents matching at least one query term."""
    terms = tokens(query)
    if not terms or not docs:
        return []
    count = len(docs)
    average = sum(len(doc.terms) for doc in docs) / count or 1.0
    frequency = Counter(term for doc in docs for term in set(doc.terms))
    scored = []
    for doc in docs:
        counts = Counter(doc.terms)
        score = 0.0
        matched = 0
        for term in set(terms):
            if term not in counts:
                continue
            matched += 1
            idf = math.log(1 + (count - frequency[term] + 0.5) / (frequency[term] + 0.5))
            tf = counts[term]
            score += idf * tf * (k1 + 1) / (tf + k1 * (1 - b + b * len(doc.terms) / average))
        if score > 0:
            scored.append((score * doc.boost, matched / len(set(terms)), doc))
    scored.sort(key=lambda pair: pair[0], reverse=True)
    return scored
