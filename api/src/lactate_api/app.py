"""FastAPI application: JSON API under /api, the built React app for everything else."""
from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from . import analytics, feedback, routes_account, routes_admin, routes_auth, routes_coach, routes_data, routes_internal
from .settings import Settings, get_settings

UNSAFE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    app = FastAPI(title="Lactate", docs_url=None, redoc_url=None, openapi_url="/api/openapi.json")
    app.state.settings = settings

    @app.middleware("http")
    async def guard(request: Request, call_next):
        # Cookies are SameSite=Lax; refuse cross-site writes outright as well.
        if request.method in UNSAFE_METHODS and request.url.path.startswith("/api/"):
            origin = request.headers.get("origin")
            if origin and origin != settings.expected_origin:
                return JSONResponse({"detail": "Cross-site request refused."}, status_code=403)
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Referrer-Policy", "same-origin")
        response.headers.setdefault("X-Frame-Options", "DENY")
        if request.url.path.startswith("/api/"):
            response.headers.setdefault("Cache-Control", "no-store")
        return response

    app.include_router(routes_auth.router)
    app.include_router(routes_data.router)
    app.include_router(routes_internal.router)
    app.include_router(routes_account.router)
    app.include_router(routes_coach.router)
    app.include_router(feedback.router)
    app.include_router(routes_admin.router)
    app.include_router(routes_admin.internal)
    analytics.install(app, settings)

    @app.get("/api/health")
    def health():
        return {"ok": True}

    static = Path(settings.static_dir) if settings.static_dir else None
    if static and (static / "index.html").exists():
        if (static / "assets").is_dir():
            app.mount("/assets", StaticFiles(directory=static / "assets"), name="assets")

        @app.get("/{path:path}", include_in_schema=False)
        def spa(path: str):
            if path.startswith("api/"):
                return JSONResponse({"detail": "Not found."}, status_code=404)
            file = (static / path).resolve()
            if path and file.is_file() and static.resolve() in file.parents:
                return FileResponse(file)
            return FileResponse(static / "index.html", headers={"Cache-Control": "no-cache"})

    return app
