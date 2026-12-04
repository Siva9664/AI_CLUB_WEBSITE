from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, Response


class OriginMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next) -> Response:
        origin = request.headers.get("origin")
        if request.method not in {"GET", "HEAD", "OPTIONS"} and origin:
            if origin.rstrip("/") not in request.app.state.settings.allowed_origins:
                return JSONResponse(
                    status_code=403,
                    content={
                        "error": "Request origin is not allowed.",
                        "code": "ORIGIN_DENIED",
                        "request_id": getattr(request.state, "request_id", None),
                    },
                )
        return await call_next(request)
