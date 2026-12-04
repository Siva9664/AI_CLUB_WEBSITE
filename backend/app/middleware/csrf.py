from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, Response

from app.core.security import csrf_matches

SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}


class CsrfMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next) -> Response:
        if request.method in SAFE_METHODS or request.url.path in {"/health/live", "/api/health/live"}:
            return await call_next(request)
        cookie_name = request.app.state.settings.csrf_cookie_name
        cookie_token = request.cookies.get(cookie_name, "")
        header_token = request.headers.get("x-csrf-token", "")
        if len(cookie_token) < 32 or not csrf_matches(cookie_token, header_token):
            return JSONResponse(
                status_code=403,
                content={
                    "error": "A valid CSRF token is required.",
                    "code": "CSRF_INVALID",
                    "request_id": getattr(request.state, "request_id", None),
                },
            )
        return await call_next(request)
