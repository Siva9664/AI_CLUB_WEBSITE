"""Optional serving of the built React app by FastAPI itself.

Ubuntu deployments put Nginx in front (deploy/nginx). On Windows, or any host without a reverse proxy,
set FRONTEND_DIST (e.g. ``frontend/dist``) and the API also serves the single-page app: hashed assets with
long-lived caching, other files as-is, and ``index.html`` for every other non-API path so client-side
routes work. Paths are resolved inside the build directory only (no traversal).
"""

from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse

CSP = (
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: blob:; "
    "media-src 'self' blob:; font-src 'self' https://fonts.gstatic.com; connect-src 'self'; "
    "frame-src https://www.youtube-nocookie.com https://player.vimeo.com; worker-src 'self' blob:; "
    "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
)


def mount_frontend(app: FastAPI, dist: Path) -> None:
    root = dist.resolve()
    index = root / "index.html"
    if not index.is_file():
        raise RuntimeError(f"FRONTEND_DIST={dist} does not contain index.html; run the frontend build first")

    @app.get("/{path:path}", include_in_schema=False)
    async def spa(path: str, request: Request) -> FileResponse:
        if path == "api" or path.startswith("api/"):
            raise HTTPException(status_code=404)
        candidate = (root / path).resolve() if path else index
        if candidate != index and (root not in candidate.parents or not candidate.is_file()):
            candidate = index
        if candidate == index:
            headers = {"Cache-Control": "no-cache", "Content-Security-Policy": CSP}
        elif "assets" in candidate.relative_to(root).parts:
            headers = {"Cache-Control": "public, max-age=31536000, immutable"}
        else:
            headers = {"Cache-Control": "public, max-age=604800"}
        return FileResponse(candidate, headers=headers)
