"""News topics: categories for the technology subjects the reviewed sources cover, with keyword rules.

Adds Cybersecurity, Cloud and DevOps, Software Development, Data Science, Robotics and IoT, Semiconductors and VLSI
and AR and VR (not built in, so administrators can rename, edit or delete them), and gives AI News its keyword rule
when it has none. Rows and keywords an administrator already set are never overwritten: a category whose key or label
already exists is skipped. Data only; no table changes.

Revision ID: 0015_news_topics
Revises: 0014_news_discovery
"""

import sqlalchemy as sa

from alembic import op

revision = "0015_news_topics"
down_revision = "0014_news_discovery"
branch_labels = None
depends_on = None

AI_KEY = "ai-news"
AI_KEYWORDS = [
    "AI", "artificial intelligence", "machine learning", "deep learning", "neural network", "neural networks", "LLM", "LLMs",
    "large language model", "large language models", "generative AI", "GenAI", "ChatGPT", "OpenAI", "Anthropic", "DeepMind",
    "computer vision", "NLP", "chatbot", "AI model", "AI models", "AI agent", "AI agents", "agentic",
]  # fmt: skip

# key, label, sort order, description, keywords
TOPICS = [
    ("cybersecurity", "Cybersecurity", 12, "Security vulnerabilities, attacks, defences and privacy.", [
        "cybersecurity", "security", "vulnerability", "vulnerabilities", "ransomware", "malware", "phishing", "zero-day",
        "exploit", "exploited", "breach", "hackers", "CVE", "encryption", "botnet", "spyware", "Patch Tuesday", "privacy",
    ]),
    ("cloud-and-devops", "Cloud and DevOps", 13, "Cloud platforms, infrastructure, containers and operations.", [
        "cloud", "AWS", "Azure", "Google Cloud", "Kubernetes", "Docker", "serverless", "DevOps", "data center",
        "data centers", "containers", "microservices", "observability", "infrastructure",
    ]),
    ("software-development", "Software Development", 14, "Programming languages, tools, open source and engineering practice.", [
        "software", "programming", "developer", "developers", "open source", "open-source", "Python", "Rust", "JavaScript",
        "TypeScript", "Java", "Linux", "GitHub", "API", "APIs", "compiler", "database", "WebAssembly",
    ]),
    ("data-science", "Data Science", 15, "Data analysis, statistics, data engineering and analytics.", [
        "data science", "data scientist", "data scientists", "analytics", "big data", "dataset", "datasets",
        "data engineering", "pandas", "SQL", "statistics", "data analysis", "visualization",
    ]),
    ("robotics-and-iot", "Robotics and IoT", 16, "Robots, drones, embedded systems and connected devices.", [
        "robot", "robots", "robotics", "humanoid", "drone", "drones", "autonomous", "IoT", "Internet of Things", "embedded",
        "microcontroller", "Raspberry Pi", "Arduino", "sensor", "sensors", "automation",
    ]),
    ("semiconductors-and-vlsi", "Semiconductors and VLSI", 17, "Chips, VLSI and PCB design, processors and manufacturing.", [
        "semiconductor", "semiconductors", "chip", "chips", "chipmaker", "VLSI", "PCB", "PCBs", "printed circuit board",
        "FPGA", "ASIC", "RISC-V", "TSMC", "foundry", "lithography", "transistor", "transistors", "wafer", "EDA", "GPU",
        "GPUs", "processor", "CHIPS Act",
    ]),
    ("ar-and-vr", "AR and VR", 18, "Augmented, virtual and mixed reality.", [
        "augmented reality", "virtual reality", "mixed reality", "AR", "VR", "XR", "headset", "headsets", "Vision Pro",
        "Quest", "metaverse", "spatial computing",
    ]),
]  # fmt: skip


def upgrade() -> None:
    bind = op.get_bind()
    insert = sa.text(
        """INSERT INTO news_categories (key, label, description, keywords, builtin, enabled, sort_order)
           SELECT :key, :label, :description, CAST(:keywords AS text[]), FALSE, TRUE, :sort_order
           WHERE NOT EXISTS (SELECT 1 FROM news_categories WHERE key = :key OR lower(label) = lower(:label))"""
    )
    for key, label, order, description, keywords in TOPICS:
        bind.execute(insert, {"key": key, "label": label, "description": description, "keywords": keywords, "sort_order": order})
    bind.execute(
        sa.text("UPDATE news_categories SET keywords = CAST(:keywords AS text[]), updated_at = NOW() WHERE key = :key AND cardinality(keywords) = 0"),
        {"key": AI_KEY, "keywords": AI_KEYWORDS},
    )


def downgrade() -> None:
    # Removes only what this migration added and nobody has used or changed: a category with articles, or whose
    # keywords an administrator edited, stays.
    bind = op.get_bind()
    for key, _label, _order, _description, keywords in TOPICS:
        bind.execute(
            sa.text(
                """DELETE FROM news_categories c WHERE c.key = :key AND c.keywords = CAST(:keywords AS text[])
                     AND NOT EXISTS (SELECT 1 FROM news_details n WHERE n.category = c.label)"""
            ),
            {"key": key, "keywords": keywords},
        )
    bind.execute(
        sa.text("UPDATE news_categories SET keywords = '{}', updated_at = NOW() WHERE key = :key AND keywords = CAST(:keywords AS text[])"),
        {"key": AI_KEY, "keywords": AI_KEYWORDS},
    )
