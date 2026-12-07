"""API parity gate for retiring the legacy Express service.

The Express service has been retired; its routes are kept in docs/parity/inventory/express-routes.tsv.
Checks that every Express endpoint in the inventory is mapped exactly once in docs/parity/*.tsv,
that every REPLACED/MERGED row names a route that exists in the live FastAPI app with that method,
that the listed pytest node ids exist, and that the frontend no longer calls legacy /api paths.
Writes docs/API_PARITY_MATRIX.md. Exit status 1 when the gate fails.

Run: uv --directory backend run python ../scripts/dev/parity-check.py
"""

import csv
import re
import shutil
import subprocess
import sys
from collections import Counter
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

INVENTORY = ROOT / "docs/parity/inventory/express-routes.tsv"
HEADER = ["express_method", "express_path", "v1_method", "v1_path", "status", "auth", "permission", "tests", "notes"]
STATUSES = {"REPLACED", "MERGED", "DROPPED"}


def norm(path: str) -> str:
    """Canonical template: :id / {anything} -> {}."""
    path = re.sub(r":[A-Za-z_]\w*", "{}", path)
    return re.sub(r"\{[^}]+\}", "{}", path).rstrip("/") or "/"


def express_inventory() -> list[tuple[str, str]]:
    """The legacy Express routes, frozen in docs/parity/inventory/express-routes.tsv when Express was retired."""
    with INVENTORY.open(encoding="utf-8", newline="") as handle:
        rows = list(csv.reader(handle, delimiter="\t"))[1:]
    return [(r[0], r[1]) for r in rows if r]


def _collect(route: Any, prefix: str, out: list) -> None:
    rtype = type(route).__name__
    if rtype == "_IncludedRouter":
        ctx = getattr(route, "include_context", None)
        pfx = getattr(ctx, "prefix", "") or ""
        for sub in getattr(getattr(route, "original_router", None), "routes", []) or []:
            _collect(sub, prefix + pfx, out)
    elif rtype == "Mount":
        pfx = getattr(route, "path", "") or ""
        app_ = getattr(route, "app", None)
        if app_ is not None:
            for sub in getattr(app_, "routes", []) or []:
                _collect(sub, prefix + pfx, out)
    else:
        for method in getattr(route, "methods", None) or []:
            if method in {"HEAD", "OPTIONS"}:
                continue
            out.append((method, norm(prefix + route.path)))


def fastapi_routes() -> set[tuple[str, str]]:
    # Only the route table is read; nothing connects. Placeholders let the app import where no
    # environment is configured (CI); real values, when present, are left alone.
    import os

    os.environ.setdefault("DATABASE_URL", "postgresql+psycopg://parity:unused@127.0.0.1:9/parity_check")
    os.environ["ONLINE_DATABASE_URL"] = ""
    os.environ.setdefault("SESSION_SECRET", "parity-check-placeholder-not-a-secret-0123456789")
    from app.main import app

    out: list = []
    for route in app.routes:
        _collect(route, "", out)
    return {(m, norm(p)) for m, p in out}


def test_ids() -> set[str]:
    uv = shutil.which("uv") or "uv"
    args = [uv, "run", "--quiet", "pytest", "--collect-only", "-q", "-p", "no:cacheprovider"]
    out = subprocess.run(args, cwd=ROOT / "backend", capture_output=True, text=True).stdout  # noqa: S603 - fixed arguments
    ids = set()
    for line in out.splitlines():
        if "::" in line:
            node = "backend/" + line.strip()
            ids.add(node)
            ids.add(re.sub(r"\[.*\]$", "", node))
    return ids


def frontend_legacy_calls() -> list[str]:
    hits = []
    for path in (ROOT / "frontend/src").rglob("*"):
        if path.suffix not in {".js", ".jsx"} or ".test." in path.name:
            continue
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            if line.lstrip().startswith(("*", "//", "/*")):
                continue
            for match in re.finditer(r"['\"`](/api/(?!v1\b)[A-Za-z][^'\"`\s]*)", line):
                hits.append(f"{path.relative_to(ROOT)}:{number} {match.group(1)}")
    return hits


def main() -> int:
    inventory = express_inventory()
    rows = []
    for tsv in sorted((ROOT / "docs/parity").glob("*.tsv")):
        with tsv.open(encoding="utf-8") as handle:
            reader = csv.reader(handle, delimiter="\t")
            header = next(reader)
            if header != HEADER:
                print(f"{tsv.name}: header must be {HEADER}")
                return 1
            for r in reader:
                if any(r):
                    padded = (r + [""] * len(HEADER))[: len(HEADER)]
                    rows.append(dict(zip(HEADER, padded, strict=True), source=tsv.name))

    live = fastapi_routes()
    known_tests = test_ids()
    problems = []
    mapped = Counter((r["express_method"].upper(), norm(r["express_path"])) for r in rows)
    inv = Counter((m.upper(), norm(p)) for m, p in inventory)
    for key in inv:
        if mapped[key] == 0:
            problems.append(f"UNMAPPED {key[0]} {key[1]}")
        elif mapped[key] > 1:
            problems.append(f"DUPLICATE mapping {key[0]} {key[1]}")
    for key in mapped:
        if key not in inv:
            problems.append(f"NOT IN INVENTORY {key[0]} {key[1]}")
    for r in rows:
        where = f"{r['source']}: {r['express_method']} {r['express_path']}"
        if r["status"] not in STATUSES:
            problems.append(f"{where}: bad status {r['status']!r}")
            continue
        if r["status"] == "DROPPED":
            if not r["notes"].strip():
                problems.append(f"{where}: DROPPED needs a reason in notes")
            continue
        if (r["v1_method"].upper(), norm(r["v1_path"])) not in live:
            problems.append(f"{where}: v1 route {r['v1_method']} {r['v1_path']} does not exist in FastAPI")
        tests = [t.strip() for t in r["tests"].split(",") if t.strip()]
        if not tests:
            problems.append(f"{where}: no test listed")
        for t in tests:
            if t not in known_tests:
                problems.append(f"{where}: unknown test {t}")
    legacy_calls = frontend_legacy_calls()

    counts = Counter(r["status"] for r in rows)
    lines = [
        "# API parity matrix — legacy Express → FastAPI `/api/v1`",
        "",
        "Generated by `scripts/dev/parity-check.py` from `docs/parity/*.tsv`; do not edit by hand.",
        "",
        f"- Express endpoints in the inventory: **{len(inventory)}** (frozen inventory of the retired Express service)",
        f"- Mapped: {sum(counts.values())} — REPLACED {counts['REPLACED']}, MERGED {counts['MERGED']}, DROPPED {counts['DROPPED']}",
        f"- Gate problems: **{len(problems)}**; frontend calls to legacy `/api/*` paths: **{len(legacy_calls)}**",
        "",
        "| Express | FastAPI v1 | Status | Auth | Permission | Tests | Notes |",
        "|---|---|---|---|---|---|---|",
    ]
    for r in sorted(rows, key=lambda r: (r["express_path"], r["express_method"])):
        v1 = f"`{r['v1_method']} {r['v1_path']}`" if r["v1_path"] else "—"
        tests = "<br>".join(f"`{t.strip().split('::')[-1]}`" for t in r["tests"].split(",") if t.strip())
        express = f"`{r['express_method']} {r['express_path']}`"
        lines.append(f"| {express} | {v1} | {r['status']} | {r['auth']} | {r['permission']} | {tests} | {r['notes']} |")
    if problems or legacy_calls:
        lines += ["", "## Open problems", ""] + [f"- {p}" for p in problems] + [f"- frontend legacy call: `{c}`" for c in legacy_calls]
    (ROOT / "docs/API_PARITY_MATRIX.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(
        f"inventory={len(inventory)} mapped={sum(counts.values())} {dict(counts)}",
        f"problems={len(problems)} frontend_legacy_calls={len(legacy_calls)}",
    )
    for p in problems[:40]:
        print("  " + p)
    for c in legacy_calls[:40]:
        print("  legacy call: " + c)
    return 1 if problems or legacy_calls else 0


if __name__ == "__main__":
    sys.exit(main())
