import logging
import re
import time
import uuid

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import Response

from app.core.config import settings

logger = logging.getLogger("ai_club.http")
_REQUEST_ID = re.compile(r"^[A-Za-z0-9._:-]{8,128}$")
_REQUEST_START = re.compile(r"^(?:t=)?(\d{9,11}(?:\.\d{1,6})?)$")
MAX_EDGE_QUEUE_SECONDS = 120.0


def arrival_monotonic(edge_header: str | None, now_monotonic: float, now_wall: float) -> float:
    """Monotonic time at which the request reached the server.

    Without a trusted edge stamp this is the moment the application saw the request. With one (Nginx
    ``X-Request-Start: t=<epoch seconds>``) it is moved back by the time the request spent queued before the
    application could read it; stamps in the future or more than two minutes old are ignored."""
    if not edge_header or not settings.trust_edge_request_start:
        return now_monotonic
    match = _REQUEST_START.fullmatch(edge_header.strip())
    if not match:
        return now_monotonic
    queued = now_wall - float(match.group(1))
    if not 0 < queued <= MAX_EDGE_QUEUE_SECONDS:
        return now_monotonic
    return now_monotonic - queued


class RequestContextMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next) -> Response:
        supplied = request.headers.get("x-request-id", "")
        request_id = supplied if _REQUEST_ID.fullmatch(supplied) else str(uuid.uuid4())
        request.state.request_id = request_id
        # Monotonic arrival time: lets time-sensitive checks (rotating access codes) use the moment the
        # request reached the server rather than when it was processed after queueing under load.
        request.state.received_monotonic = arrival_monotonic(request.headers.get("x-request-start"), time.monotonic(), time.time())
        started = time.perf_counter()
        status_code = 500
        try:
            response = await call_next(request)
            status_code = response.status_code
            response.headers["X-Request-ID"] = request_id
            return response
        finally:
            logger.info(
                "request_complete",
                extra={
                    "request_id": request_id,
                    "method": request.method,
                    "path": request.url.path,
                    "status_code": status_code,
                    "duration_ms": round((time.perf_counter() - started) * 1000, 2),
                },
            )
