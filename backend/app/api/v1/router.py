"""Automatic route registration.

Each module in ``app.api.v1.routes`` exposes ``router`` and ``PREFIX`` (mounted
under /api/v1). A module may also set ``LEGACY_PREFIX`` (e.g. "/api/auth") to keep
serving the pre-v1 path for browsers that still hold an older build; it is not listed in
the OpenAPI schema. Any other /api/* path is answered with 404.
"""

import importlib
import pkgutil

from fastapi import APIRouter, FastAPI

from app.api.v1 import routes as routes_package


def route_modules() -> list:
    modules = []
    for info in sorted(pkgutil.iter_modules(routes_package.__path__), key=lambda item: item.name):
        module = importlib.import_module(f"{routes_package.__name__}.{info.name}")
        if isinstance(getattr(module, "router", None), APIRouter) and hasattr(module, "PREFIX"):
            modules.append(module)
    return modules


def register(app: FastAPI, api_prefix: str) -> None:
    for module in route_modules():
        tags = getattr(module, "TAGS", [module.__name__.rsplit(".", 1)[-1]])
        app.include_router(module.router, prefix=f"{api_prefix}{module.PREFIX}", tags=tags)
        legacy = getattr(module, "LEGACY_PREFIX", None)
        if legacy:
            app.include_router(module.router, prefix=legacy, include_in_schema=False)
