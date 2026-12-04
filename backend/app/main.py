import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.exc import SQLAlchemyError

from app.api.v1.router import router as api_router
from app.api.v1.routes import admin, auth
from app.core.config import settings
from app.core.database import database_probe, engine
from app.core.logging import configure_logging
from app.middleware.csrf import CsrfMiddleware
from app.middleware.origin import OriginMiddleware
from app.middleware.request_context import RequestContextMiddleware

logger = logging.getLogger("ai_club.errors")


@asynccontextmanager
async def lifespan(app: FastAPI):
    configure_logging()
    app.state.settings = settings
    yield
    await engine.dispose()


app = FastAPI(
    title=settings.app_name,
    version="0.1.0",
    docs_url="/docs",
    redoc_url=None,
    lifespan=lifespan,
)
app.state.settings = settings
# Starlette wraps the most recently added middleware as the outer layer.
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "X-CSRF-Token", "X-Request-ID"],
    expose_headers=["X-Request-ID"],
    max_age=600,
)
app.add_middleware(OriginMiddleware)
app.add_middleware(CsrfMiddleware)
app.add_middleware(RequestContextMiddleware)


def _request_id(request: Request) -> str | None:
    return getattr(request.state, "request_id", None)


@app.exception_handler(HTTPException)
async def http_error_handler(request: Request, exc: HTTPException) -> JSONResponse:
    code = exc.headers.get("X-Error-Code") if exc.headers else None
    content = {
        "error": exc.detail if isinstance(exc.detail, str) else "The request could not be completed.",
        "request_id": _request_id(request),
    }
    if code:
        content["code"] = code
    response = JSONResponse(status_code=exc.status_code, content=content, headers=exc.headers)
    if exc.status_code == 401:
        response.headers["Cache-Control"] = "private, no-store"
    return response


@app.exception_handler(RequestValidationError)
async def validation_error_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    issues = [
        {"location": issue.get("loc", []), "message": issue.get("msg", "Invalid value.")}
        for issue in exc.errors()
    ]
    return JSONResponse(
        status_code=422,
        content={
            "error": "Invalid request.",
            "code": "VALIDATION_ERROR",
            "issues": issues,
            "request_id": _request_id(request),
        },
    )


@app.exception_handler(SQLAlchemyError)
async def database_error_handler(request: Request, exc: SQLAlchemyError) -> JSONResponse:
    logger.error("database_request_failed", extra={"request_id": _request_id(request)})
    return JSONResponse(
        status_code=503,
        content={
            "error": "The database is temporarily unavailable.",
            "code": "DATABASE_UNAVAILABLE",
            "request_id": _request_id(request),
        },
        headers={"Cache-Control": "no-store"},
    )


@app.exception_handler(Exception)
async def unexpected_error_handler(request: Request, exc: Exception) -> JSONResponse:
    logger.error("unhandled_request_error", extra={"request_id": _request_id(request)})
    return JSONResponse(
        status_code=500,
        content={
            "error": "The server could not complete the request.",
            "code": "INTERNAL_ERROR",
            "request_id": _request_id(request),
        },
    )


@app.get("/health/live", tags=["health"])
@app.get("/api/health/live", include_in_schema=False)
@app.get("/api/health", include_in_schema=False)
async def health_live() -> dict[str, str]:
    return {"status": "ok", "service": "ai-club-api"}


@app.get("/health/ready", tags=["health"])
@app.get("/api/health/ready", include_in_schema=False)
async def health_ready(request: Request) -> JSONResponse:
    try:
        await database_probe()
    except Exception:
        logger.warning("readiness_database_unavailable", extra={"request_id": _request_id(request)})
        return JSONResponse(
            status_code=503,
            content={"status": "not_ready", "database": "unavailable", "request_id": _request_id(request)},
            headers={"Cache-Control": "no-store"},
        )
    return JSONResponse(
        content={"status": "ready", "database": "available", "request_id": _request_id(request)},
        headers={"Cache-Control": "no-store"},
    )


app.include_router(api_router, prefix=settings.api_v1_prefix)
# Keep established Express URL paths available during the migration window.
app.include_router(auth.router, prefix="/api/auth", tags=["authentication-compatibility"])
app.include_router(public.router, prefix="/api/public", tags=["public-content-compatibility"])
app.include_router(admin.router, prefix="/api/admin", tags=["administrator-compatibility"])
