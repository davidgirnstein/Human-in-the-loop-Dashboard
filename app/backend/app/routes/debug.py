"""
Developer-Debug-Endpunkte.

Liefert die In-Memory Webhook-Logs (Ingress + Egress) für das
Developer-Panel im Frontend. Ausschließlich zu Diagnose-Zwecken –
in Produktion optional per Env-Flag deaktivierbar.
"""
from fastapi import APIRouter

from ..config import get_settings
from ..debug_log import clear_events, get_events
from ..schemas import OkResponse

router = APIRouter(prefix="/api/debug", tags=["debug"])


@router.get("/logs")
async def get_logs() -> dict:
    """Gibt alle gespeicherten Webhook-Events + aktuelle Konfiguration zurück."""
    settings = get_settings()
    return {
        "logs": await get_events(),
        "config": {
            "ingress_path": "/api/webhook/ingress",
            "egress_url": settings.N8N_WEBHOOK_URL or None,
            "egress_secret_set": bool(settings.N8N_WEBHOOK_SECRET),
        },
    }


@router.delete("/logs", response_model=OkResponse)
async def clear_logs() -> OkResponse:
    """Löscht alle gespeicherten Events."""
    await clear_events()
    return OkResponse(ok=True, detail="logs_cleared")
