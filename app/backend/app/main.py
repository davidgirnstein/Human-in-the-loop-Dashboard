"""
FastAPI Entry Point.

Verbindet:
  - DB-Init beim Start
  - UTF-8 JSON-Responses (ensure_ascii=False) → Umlaute bleiben lesbar
  - CORS (mit expliziter Origin-Liste, credentials=True für Cloudflare Access)
  - Static-Files-Serving für /media (ebenfalls vom Frontend via nginx erreichbar)
  - Die Router (webhook, items)
  - Auto-Archive Hintergrund-Job (alle 15min: approved & älter 48h → archived=True)
"""
import asyncio
import json
import logging
import os
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import FastAPI, File, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import update

from .config import get_settings
from .database import AsyncSessionLocal, init_db
from .models import Item, ItemStatus
from .routes import debug as debug_router
from .routes import items as items_router
from .routes import webhook as webhook_router

settings = get_settings()

logging.basicConfig(
    level=getattr(logging, settings.LOG_LEVEL.upper(), logging.INFO),
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)


class UTF8JSONResponse(JSONResponse):
    """
    JSON-Response die Umlaute & Non-ASCII unicode direkt als UTF-8 serialisiert
    (statt als \\u00e4-Escapes). Wichtig z.B. für Kommentare mit "ö/ä/ü".

    Wird als default_response_class für die gesamte App gesetzt und gilt damit
    automatisch für ALLE Endpunkte (inkl. OpenAPI/Swagger).
    """

    def render(self, content: Any) -> bytes:
        return json.dumps(
            content,
            ensure_ascii=False,          # ← der eigentliche Fix
            allow_nan=False,
            indent=None,
            separators=(",", ":"),
        ).encode("utf-8")


# --- Auto-Archive Konfiguration ---
# Items, die seit X Stunden im Status "approved" sind UND noch nicht
# archiviert wurden, werden automatisch ins Archiv verschoben.
AUTO_ARCHIVE_AFTER_HOURS = 48
AUTO_ARCHIVE_INTERVAL_SECONDS = 15 * 60  # alle 15 Minuten


async def _auto_archive_once() -> int:
    """
    Verschiebt approved Items > 48h ins Archive.
    Gibt die Anzahl der bewegten Zeilen zurück (für Logging).
    """
    cutoff = datetime.now(timezone.utc) - timedelta(hours=AUTO_ARCHIVE_AFTER_HOURS)
    async with AsyncSessionLocal() as db:
        stmt = (
            update(Item)
            .where(
                Item.status == ItemStatus.APPROVED,
                Item.archived.is_(False),
                # Fallback wenn approved_at noch nicht gesetzt war (legacy-Items):
                # dann auf updated_at zurückfallen.
                (
                    (Item.approved_at.is_not(None) & (Item.approved_at < cutoff))
                    | (Item.approved_at.is_(None) & (Item.updated_at < cutoff))
                ),
            )
            .values(archived=True)
        )
        result = await db.execute(stmt)
        await db.commit()
        return result.rowcount or 0


async def _auto_archive_loop() -> None:
    """Endlos-Loop, der periodisch _auto_archive_once aufruft."""
    log = logging.getLogger("auto_archive")
    # Kurz warten nach App-Start, damit DB sicher hochgefahren ist
    await asyncio.sleep(10)
    while True:
        try:
            moved = await _auto_archive_once()
            if moved:
                log.info("Auto-archive: %s items archived", moved)
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001
            log.exception("Auto-archive Lauf fehlgeschlagen")
        await asyncio.sleep(AUTO_ARCHIVE_INTERVAL_SECONDS)


@asynccontextmanager
async def lifespan(app: FastAPI):  # noqa: ARG001
    """Startup: Schema sicherstellen + Background-Tasks. Shutdown: cleanup."""
    await init_db()
    # /media sicherstellen (bei frischem Volume)
    os.makedirs(settings.MEDIA_ROOT, exist_ok=True)

    # Auto-Archive Loop als asyncio-Task starten
    archive_task = asyncio.create_task(_auto_archive_loop(), name="auto_archive")

    try:
        yield
    finally:
        archive_task.cancel()
        try:
            await archive_task
        except (asyncio.CancelledError, Exception):  # noqa: BLE001
            pass


app = FastAPI(
    title="AI Review Dashboard API",
    version="1.0.0",
    description=(
        "Human-in-the-Loop Review System für n8n-Automatisierungen. "
        "Ingress via /api/webhook/ingress, Egress bei Status-Änderung."
    ),
    lifespan=lifespan,
    default_response_class=UTF8JSONResponse,  # UTF-8 statt \uXXXX Escapes
)

# --- CORS ---
# WICHTIG für Cloudflare Access / Cookies:
#   - allow_credentials=True erlaubt das Mitsenden der CF_Authorization Cookies
#   - DANN ist allow_origins="*" laut Spezifikation VERBOTEN → muss explizit sein
#
# Die Logik unten schaltet automatisch in den "sicheren Modus" wenn eine
# spezifische Origin in ALLOWED_ORIGINS gesetzt ist (empfohlen für Prod).
_is_wildcard = settings.cors_origins == ["*"]
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=not _is_wildcard,  # mit Wildcard keine Credentials (Spec)
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["*"],
)
if _is_wildcard:
    logging.getLogger(__name__).warning(
        "ALLOWED_ORIGINS='*' – credentials deaktiviert. "
        "Für Cloudflare-Access o.ä. bitte eine explizite Origin setzen, "
        "z.B. ALLOWED_ORIGINS=https://your-domain.example.com"
    )

# --- Static Files: /media erreichbar unter http://backend:8000/media/... ---
# Das Frontend serviert Media aber NORMALERWEISE über nginx direkt (schneller).
# Dieses Mount ist Fallback / Dev-Komfort / API-only Use-Cases.
app.mount(
    "/media",
    StaticFiles(directory=settings.MEDIA_ROOT, check_dir=False),
    name="media",
)

# --- Router ---
app.include_router(webhook_router.router)
app.include_router(items_router.router)
app.include_router(debug_router.router)


@app.get("/api/health", tags=["meta"])
async def health() -> dict:
    """Einfacher Healthcheck – verwendet vom Docker-HEALTHCHECK."""
    return {"status": "ok"}


@app.get("/", tags=["meta"])
async def root() -> dict:
    return {
        "service": "ai-review-dashboard",
        "version": app.version,
        "docs": "/docs",
    }


@app.post("/api/upload", tags=["media"])
async def upload_file(file: UploadFile = File(...)) -> dict:
    """Lädt eine Datei hoch und speichert sie unter MEDIA_ROOT."""
    dest = os.path.join(settings.MEDIA_ROOT, file.filename)
    with open(dest, "wb") as f:
        f.write(await file.read())
    return {"file_path": file.filename, "status": "success"}
