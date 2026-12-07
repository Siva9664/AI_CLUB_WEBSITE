"""Automatic tags and keyword categorisation for collected news.

Tags come from two places: the publisher's own feed categories (cleaned, arXiv subject codes translated) and
whole-word keyword rules on the title and summary. Nothing is inferred from article bodies, which are never
fetched. Administrators can edit the tags of any article.
"""

import re

from app.services.content.common import plain_text

MAX_TAGS = 6
MAX_TAG_LENGTH = 40

ARXIV_SUBJECTS = {
    "cs.ai": "Artificial Intelligence",
    "cs.lg": "Machine Learning",
    "cs.se": "Software Engineering",
    "cs.cv": "Computer Vision",
    "cs.cl": "Natural Language Processing",
    "cs.ro": "Robotics",
    "cs.cr": "Cybersecurity",
    "cs.ne": "Neural Networks",
    "stat.ml": "Machine Learning",
}

TAG_RULES: dict[str, tuple[str, ...]] = {
    "Generative AI": ("generative ai", "genai", "diffusion model", "text-to-image", "image generation"),
    "Large Language Models": ("llm", "llms", "large language model", "large language models", "language model", "chatbot", "gpt"),
    "Machine Learning": ("machine learning", "deep learning", "neural network", "neural networks", "reinforcement learning"),
    "Computer Vision": ("computer vision", "image recognition", "object detection", "segmentation"),
    "Natural Language Processing": ("natural language processing", "nlp", "speech recognition", "translation model"),
    "Robotics": ("robot", "robots", "robotics", "humanoid", "drone", "drones", "autonomous vehicle"),
    "Cybersecurity": ("cybersecurity", "vulnerability", "ransomware", "malware", "encryption", "zero-day"),
    "Cloud": ("cloud computing", "cloud", "kubernetes", "serverless"),
    "Semiconductors": ("semiconductor", "semiconductors", "chip", "chips", "gpu", "gpus", "processor"),
    "Quantum": ("quantum",),
    "Space": ("nasa", "spacecraft", "satellite", "satellites", "space station", "rover"),
    "Research": ("research", "study", "paper", "preprint", "benchmark", "dataset"),
    "Open Source": ("open source", "open-source"),
    "Data Science": ("data science", "analytics", "big data"),
    "Education": ("students", "education", "curriculum", "course"),
    "Careers": ("internship", "fellowship", "scholarship", "jobs", "hiring"),
    "Hackathon": ("hackathon", "hackathons", "coding contest", "coding challenge"),
    "Standards": ("standard", "standards", "nist", "framework", "guidelines"),
}

_COMPILED = {tag: re.compile(r"\b(?:" + "|".join(re.escape(word) for word in words) + r")\b", re.IGNORECASE) for tag, words in TAG_RULES.items()}


def clean_tag(value: str | None) -> str:
    text = plain_text(str(value or ""), 200).strip(" .,;:#-/")
    text = re.sub(r"\s+", " ", text)
    if not text or len(text) > MAX_TAG_LENGTH or not re.search(r"[A-Za-z]", text):
        return ""
    return ARXIV_SUBJECTS.get(text.lower(), text)


def normalise_tags(values: list[str] | None, limit: int = MAX_TAGS) -> list[str]:
    """Cleaned, de-duplicated (case-insensitive) tags in their original order."""
    seen: set[str] = set()
    result: list[str] = []
    for value in values or []:
        tag = clean_tag(value)
        if tag and tag.lower() not in seen:
            seen.add(tag.lower())
            result.append(tag)
        if len(result) >= limit:
            break
    return result


def auto_tags(title: str, summary: str, feed_categories: list[str] | None = None) -> list[str]:
    text = f"{title} {summary}"
    matched = [tag for tag, pattern in _COMPILED.items() if pattern.search(text)]
    # Keyword tags first (consistent vocabulary), then whatever the publisher supplied.
    return normalise_tags(matched + list(feed_categories or []))


def keyword_category(text: str, rules: list[tuple[str, list[str]]]) -> str | None:
    """Best category from administrator keyword rules: most whole-word hits wins; the earlier rule wins ties."""
    best, best_hits = None, 0
    for label, keywords in rules:
        words = [word.strip() for word in keywords if word and word.strip()]
        if not words:
            continue
        pattern = re.compile(r"\b(?:" + "|".join(re.escape(word) for word in words) + r")\b", re.IGNORECASE)
        hits = len(pattern.findall(text))
        if hits > best_hits:
            best, best_hits = label, hits
    return best
