import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.exc import TimeoutError as PoolTimeout

from app.api.v1.router import register
from app.core.config import settings
from app.core.database import database_probe, engine
from app.core.logging import configure_logging
from app.core.schema import schema_problem, schema_status
from app.frontend_static import mount_frontend
from app.middleware.csrf import CsrfMiddleware
from app.middleware.origin import OriginMiddleware
from app.middleware.request_context import RequestContextMiddleware
from app.middleware.security_headers import SecurityHeadersMiddleware

logger = logging.getLogger("ai_club.errors")


@asynccontextmanager
async def lifespan(app: FastAPI):
    configure_logging()
    try:
        async with engine.connect() as connection:
            problem = schema_problem(await schema_status(connection))
        if problem:
            logging.getLogger("ai_club.startup").error("schema_not_current: %s", problem)
    except Exception:  # noqa: BLE001 - the readiness check reports an unreachable database
        logging.getLogger("ai_club.startup").warning("schema_check_skipped: the database is not reachable")
    yield
    await engine.dispose()


app = FastAPI(
    title=settings.app_name,
    version="2.0.0",
    docs_url="/api/v1/docs" if settings.app_env != "production" else None,
    openapi_url="/api/v1/openapi.json" if settings.app_env != "production" else None,
    redoc_url=None,
    lifespan=lifespan,
)
app.state.settings = settings
# Starlette wraps the most recently added middleware as the outermost layer.
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "X-CSRF-Token", "X-Request-ID", "Idempotency-Key"],
    expose_headers=["X-Request-ID"],
    max_age=600,
)
app.add_middleware(OriginMiddleware)
app.add_middleware(CsrfMiddleware)
app.add_middleware(SecurityHeadersMiddleware)
app.add_middleware(RequestContextMiddleware)


def _request_id(request: Request) -> str | None:
    return getattr(request.state, "request_id", None)


@app.exception_handler(HTTPException)
async def http_error_handler(request: Request, exc: HTTPException) -> JSONResponse:
    headers = dict(exc.headers or {})
    code = headers.pop("X-Error-Code", None)
    content = {
        "error": exc.detail if isinstance(exc.detail, str) else "The request could not be completed.",
        "request_id": _request_id(request),
    }
    if code:
        content["code"] = code
        headers["X-Error-Code"] = code
    if isinstance(exc.detail, dict):
        content.update(exc.detail)
    response = JSONResponse(status_code=exc.status_code, content=content, headers=headers)
    if exc.status_code == 401:
        response.headers["Cache-Control"] = "private, no-store"
    return response


@app.exception_handler(RequestValidationError)
async def validation_error_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    issues = [{"location": [str(part) for part in issue.get("loc", [])], "message": issue.get("msg", "Invalid value.")} for issue in exc.errors()]
    first = issues[0]["message"] if issues else "Invalid request."
    return JSONResponse(
        status_code=422,
        content={"error": f"Invalid request: {first}", "code": "VALIDATION_ERROR", "issues": issues, "request_id": _request_id(request)},
    )


BUSY_RETRY_AFTER_SECONDS = 2


@app.exception_handler(SQLAlchemyError)
async def database_error_handler(request: Request, exc: SQLAlchemyError) -> JSONResponse:
    if isinstance(exc, PoolTimeout):
        # Every pooled connection was busy for the whole pool timeout: the server is overloaded, not broken.
        # Clients (the exam page included) retry after the advertised delay.
        logger.warning("database_pool_busy", extra={"request_id": _request_id(request)})
        return JSONResponse(
            status_code=503,
            content={"error": "The server is busy. Please try again in a few seconds.", "code": "SERVER_BUSY", "request_id": _request_id(request)},
            headers={"Cache-Control": "no-store", "Retry-After": str(BUSY_RETRY_AFTER_SECONDS)},
        )
    logger.error(
        "database_request_failed", extra={"request_id": _request_id(request), "error": type(exc).__name__}, exc_info=settings.app_env != "production"
    )
    return JSONResponse(
        status_code=503,
        content={"error": "The database is temporarily unavailable.", "code": "DATABASE_UNAVAILABLE", "request_id": _request_id(request)},
        headers={"Cache-Control": "no-store"},
    )


@app.exception_handler(Exception)
async def unexpected_error_handler(request: Request, exc: Exception) -> JSONResponse:
    logger.error("unhandled_request_error", extra={"request_id": _request_id(request)}, exc_info=True)
    return JSONResponse(
        status_code=500,
        content={"error": "The server could not complete the request.", "code": "INTERNAL_ERROR", "request_id": _request_id(request)},
    )


@app.get("/api/v1/health/live", tags=["health"])
@app.get("/api/health/live", include_in_schema=False)
@app.get("/api/health", include_in_schema=False)
async def health_live() -> dict[str, str]:
    return {"status": "ok", "service": "ai-club-api"}


@app.get("/api/v1/health/ready", tags=["health"])
@app.get("/api/health/ready", include_in_schema=False)
async def health_ready(request: Request) -> JSONResponse:
    try:
        await database_probe()
        async with engine.connect() as connection:
            status = await schema_status(connection)
    except Exception:
        logger.warning("readiness_database_unavailable", extra={"request_id": _request_id(request)})
        return JSONResponse(status_code=503, content={"status": "not_ready", "database": "unavailable"}, headers={"Cache-Control": "no-store"})
    if schema_problem(status):
        # A database that is not at the latest migration would fail requests with SQL errors; keep the
        # instance out of service until `alembic upgrade head` has run.
        logger.warning("readiness_schema_not_current", extra={"request_id": _request_id(request), "schema": status["state"]})
        return JSONResponse(
            status_code=503,
            content={"status": "not_ready", "database": "available", "schema": status["state"]},
            headers={"Cache-Control": "no-store"},
        )
    return JSONResponse(content={"status": "ready", "database": "available"}, headers={"Cache-Control": "no-store"})


@app.get("/api/v1/ping", tags=["health"])
async def ping() -> dict[str, str]:
    return {"ping": "pong", "service": "ai-club-api"}


register(app, settings.api_v1_prefix)
if settings.frontend_dist:
    # Must stay last: the SPA catch-all serves every remaining non-API path.
    mount_frontend(app, settings.frontend_dist)
