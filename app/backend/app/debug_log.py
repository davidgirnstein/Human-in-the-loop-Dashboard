"""
In-Memory Debug-Log für Webhook Ingress/Egress.

Speichert die letzten 200 Events im RAM (FIFO).
Wird bei Container-Restart zurückgesetzt – nur für Diagnose-Zwecke gedacht.

Drei Event-Typen werden geloggt:
  ingress       – eingehende n8n-Payloads an POST /api/webhook/ingress
  status_update – sofortiger Log wenn Nutzer Approve/Revision klickt (vor Egress)
  egress        – ausgehende Status-Webhooks an den konfigurierten N8N_WEBHOOK_URL
"""
import asyncio
import uuid
from collections import deque
from datetime import datetime, timezone
from typing import Any

_MAX_EVENTS = 200
_log: deque[dict] = deque(maxlen=_MAX_EVENTS)
_lock = asyncio.Lock()


async def log_event(
    direction: str,         # "ingress" | "egress"
    payload: dict[str, Any],
    *,
    result: dict[str, Any] | None = None,   # Response-Body (Ingress) oder None
    url: str | None = None,                 # Ziel-URL (Egress)
    http_status: int | None = None,         # HTTP-Status der Antwort (Egress)
    error: str | None = None,              # Fehlermeldung falls vorhanden
) -> None:
    event: dict[str, Any] = {
        "id": str(uuid.uuid4()),
        "direction": direction,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "payload": payload,
    }
    if result is not None:
        event["result"] = result
    if url is not None:
        event["url"] = url
    if http_status is not None:
        event["http_status"] = http_status
    if error is not None:
        event["error"] = error

    async with _lock:
        _log.appendleft(event)


async def get_events() -> list[dict]:
    async with _lock:
        return list(_log)


async def clear_events() -> None:
    async with _lock:
        _log.clear()
