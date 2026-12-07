#!/usr/bin/env python3
"""Evidence tables for the UI audit (frontend/audit/ui-audit.spec.js).

Reads the results.jsonl of one or more audit runs and writes a Markdown file with, per run: totals, every
page in every layout and theme (status, H1, findings, screenshot link), interactions, forms, links,
animation and performance. Nothing is summarised away: every recorded finding appears.

Usage: python3 scripts/dev/ui-audit-report.py OUT.md LABEL=RUN_DIR[=SCREENSHOT_LINK_PREFIX] ...
"""

import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

INTERACTION_PROBLEMS = ("click failed", "did NOT close", "focus NOT returned", "no visible change")


def load(run_dir: Path) -> list[dict]:
    lines = (run_dir / "results.jsonl").read_text().splitlines()
    return [json.loads(line) for line in lines if line.strip()]


def page_findings(row: dict) -> list[str]:
    found = []
    if row.get("error"):
        return [f"navigation error: {row['error']}"]
    if row.get("status") and row["status"] >= 400:
        found.append(f"HTTP {row['status']}")
    if not row.get("h1"):
        found.append("no H1")
    if row.get("overflowPx", 0) > 0:
        found.append(f"sideways scroll +{row['overflowPx']} px ({', '.join(row.get('wideElements') or [])})")
    for violation in row.get("axe") or []:
        found.append(f"axe {violation['id']} ({violation['impact']}, {violation['nodes']}×: {'; '.join(violation['sample'])})")
    found += [f"console error: {text}" for text in row.get("consoleErrors") or []]
    found += [f"page error: {text}" for text in row.get("pageErrors") or []]
    found += [f"failed request: {text}" for text in row.get("failedRequests") or []]
    found += [f"broken image: {src}" for src in row.get("brokenImages") or []]
    # The screenshot name carries the requested theme; "theme" is what the page actually showed.
    requested = Path(row.get("screenshot") or "").name.split("-")[2:3]
    if requested and row.get("theme") and row["theme"] != requested[0]:
        found.append(f"theme {row['theme']} shown instead of {requested[0]}")
    return found


def header(*columns: str) -> list[str]:
    return ["| " + " | ".join(columns) + " |", "|" + "---|" * len(columns)]


def esc(text: str) -> str:
    return str(text).replace("|", "\\|").replace("\n", " ")


def run_section(label: str, rows: list[dict], shot_prefix: str | None) -> list[str]:
    pages = [row for row in rows if row["kind"] == "page"]
    out = [f"## {label}", ""]
    totals = Counter()
    for row in pages:
        totals["pages"] += 1
        totals["console errors"] += len(row.get("consoleErrors") or [])
        totals["page errors"] += len(row.get("pageErrors") or [])
        totals["failed requests"] += len(row.get("failedRequests") or [])
        totals["axe violations"] += len(row.get("axe") or [])
        totals["sideways scrolling"] += int((row.get("overflowPx") or 0) > 0)
        totals["broken images"] += len(row.get("brokenImages") or [])
        totals["missing H1"] += int(not row.get("h1"))
        for item in row.get("interactions") or []:
            totals["controls exercised"] += int(not item["result"].startswith("not clicked"))
            totals["interaction problems"] += int(any(problem in item["result"] for problem in INTERACTION_PROBLEMS))
        for form in row.get("forms") or []:
            totals["forms checked"] += 1
            totals["form problems"] += int(bool(form["requestsSent"]) or not form["validationShown"])
    links = [row for row in rows if row["kind"] == "link"]
    totals["links followed"] = len(links)
    totals["links to 'Page not found'"] = sum(1 for row in links if row["notFound"])
    out += ["| Measure | Count |", "|---|---|"] + [f"| {key} | {value} |" for key, value in totals.items()] + [""]

    by_role = defaultdict(list)
    for row in pages:
        by_role[row["role"]].append(row)
    for role, items in by_role.items():
        out += [f"### {label}: {role} pages", "", "| Page | Layout | Theme | Result | H1 | Findings | Screenshot |", "|---|---|---|---|---|---|---|"]
        for row in sorted(items, key=lambda r: (r["path"], r["layout"], r["theme"])):
            findings = page_findings(row)
            shot = f"[view]({shot_prefix}/{row['screenshot']})" if shot_prefix and row.get("screenshot") else "—"
            path = row["path"] if row.get("finalPath") in (None, row["path"]) else f"{row['path']} → {row['finalPath']}"
            out.append(
                f"| `{esc(path)}` | {row['layout']} | {row['theme']} | {'issues' if findings else 'clean'} | {esc((row.get('h1') or ['—'])[0])} | "
                f"{esc('<br>'.join(findings) or '—')} | {shot} |"
            )
        out.append("")

    out += [f"### {label}: interactions (controls that open, toggle or navigate)", "", "| Page | Layout | Control | Result |", "|---|---|---|---|"]
    for row in pages:
        for item in row.get("interactions") or []:
            result = item["result"] + (" — " + item["detail"] if item.get("detail") else "")
            out.append(f"| `{row['path']}` | {row['layout']} | {esc(item['control'])} | {esc(result)} |")
    out += ["", f"### {label}: forms submitted with empty required fields", ""]
    out += header("Page", "Layout", "Form", "Empty required", "Validation shown", "Requests sent")
    for row in pages:
        for form in row.get("forms") or []:
            out.append(
                f"| `{row['path']}` | {row['layout']} | {esc(form['form'])} | {form['emptyRequired']} | "
                f"{'yes' if form['validationShown'] else '**no**'} | {esc(', '.join(form['requestsSent']) or 'none')} |"
            )
    if links:
        out += ["", f"### {label}: every internal link followed", "", "| Role | Link | Lands on | H1 | Problem |", "|---|---|---|---|---|"]
        for row in links:
            problem = "Page not found" if row["notFound"] else "; ".join(row["pageErrors"] + row["consoleErrors"]) or "—"
            out.append(f"| {row['role']} | `{esc(row['href'])}` | `{row['finalPath']}` | {esc(row['h1'] or '—')} | {esc(problem)} |")
    for row in rows:
        if row["kind"] == "external-links" and (row["links"] or row["other"]):
            out += ["", f"External links ({row['role']}, listed, not opened): " + ", ".join(f"`{link}`" for link in row["links"] + row["other"])]
    animations = [row for row in rows if row["kind"] == "animation"]
    if animations:
        out += ["", f"### {label}: animation", ""]
        out += header("Motion preference", "Hero mode", "WebGL canvas", "Running animations", "LCP ms", "Page errors")
        for row in animations:
            out.append(
                f"| {row['reducedMotion']} | {row['hero']} | {row['canvas']} | {row['runningAnimations']} | {row['perf']['lcpMs']} | "
                f"{esc('; '.join(row['pageErrors'] + row['consoleErrors']) or 'none')} |"
            )
    out += ["", f"### {label}: performance (dark theme)", ""]
    out += header("Page", "Layout", "DOMContentLoaded ms", "LCP ms", "CLS", "Long tasks", "Requests", "Transferred KB", "Script KB")
    for row in pages:
        if row["theme"] == "dark" and row.get("perf"):
            perf = row["perf"]
            out.append(
                f"| `{row['path']}` | {row['layout']} | {perf['domContentLoadedMs']} | {perf['lcpMs']} | {perf['cls']} | {perf['longTasks']} | "
                f"{perf['requests']} | {perf['transferKb']} | {perf['scriptKb']} |"
            )
    warnings = Counter(text for row in pages for text in row.get("consoleWarnings") or [])
    if warnings:
        out += ["", f"### {label}: console warnings (distinct)", ""] + [f"- {count}× {esc(text)}" for text, count in warnings.most_common()]
    return [*out, ""]


def main() -> int:
    target, runs = Path(sys.argv[1]), sys.argv[2:]
    out = ["# UI audit evidence", "", "Generated by `scripts/dev/ui-audit-report.py` from the raw audit results.", ""]
    for spec in runs:
        label, run_dir, *prefix = spec.split("=")
        out += run_section(label, load(Path(run_dir)), prefix[0] if prefix else None)
    target.write_text("\n".join(out))
    print(f"wrote {target}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
