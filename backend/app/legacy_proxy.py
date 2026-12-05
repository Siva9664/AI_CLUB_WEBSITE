"""Strangler fallthrough: forward unported /api/* requests to the legacy Express API.

Every route FastAPI implements is matched first; only unmatched paths reach this
proxy. Remove it (and LEGACY_API_UPSTREAM) once API parity is complete.
"""

import httpx
from fastapi import APIRouter, HTTPException, Request
from starlette.background import BackgroundTask
from starlette.responses import StreamingResponse

from app.core.config import settings

router = APIRouter(include_in_schema=False)

HOP_BY_HOP = {"connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailers",
              "transfer-encoding", "upgrade", "host", "content-length"}
FORWARD_REQUEST = {"cookie", "content-type", "x-csrf-token", "origin", "referer", "accept", "accept-language",
                   "user-agent", "range", "if-none-match", "if-modified-since", "x-request-id"}

_client: httpx.AsyncClient | None = None


def client() -> httpx.AsyncClient:
    global _client
    if _client is None:
        _client = httpx.AsyncClient(timeout=httpx.Timeout(60.0, connect=5.0), follow_redirects=False,
                                    limits=httpx.Limits(max_connections=200, max_keepalive_connections=50))
    return _client


async def close() -> None:
    global _client
    if _client is not None:
        await _client.aclose()
        _client = None


@router.api_route("/api/{path:path}", methods=["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"])
async def forward(path: str, request: Request) -> StreamingResponse:
    upstream = settings.legacy_api_upstream
    if not upstream or path.startswith("v1/"):
        raise HTTPException(status_code=404, detail="Not found.")
    headers = {key: value for key, value in request.headers.items() if key.lower() in FORWARD_REQUEST}
    peer = request.client.host if request.client else ""
    prior = request.headers.get("x-forwarded-for")
    headers["x-forwarded-for"] = f"{prior}, {peer}" if prior else peer
    headers["x-forwarded-proto"] = request.headers.get("x-forwarded-proto", request.url.scheme)
    outgoing = client().build_request(
        request.method,
        f"{upstream.rstrip('/')}/api/{path}",
        params=request.query_params.multi_items(),
        headers=headers,
        content=request.stream(),
    )
    try:
        response = await client().send(outgoing, stream=True)
    except httpx.HTTPError:
        raise HTTPException(status_code=502, detail="The legacy service is unavailable.") from None
    passthrough = [(key, value) for key, value in response.headers.multi_items() if key.lower() not in HOP_BY_HOP]
    streamed = StreamingResponse(response.aiter_raw(), status_code=response.status_code, background=BackgroundTask(response.aclose))
    streamed.raw_headers = [(key.lower().encode("latin-1"), value.encode("latin-1")) for key, value in passthrough]
    return streamed
