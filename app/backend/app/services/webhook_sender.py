"""
Egress-Webhook Service (System -> n8n).

Bei Status-Änderung im Frontend ruft das Backend die Callback-URL des Items auf
und übermittelt das gesamte Item inkl. Comments & Metadata.

URL-Priorisierung:
  1. item_dict["callback_url"]  – pro Item gesetzt, überschreibt alles
  2. N8N_WEBHOOK_URL (aus .env)  – globaler Fallback
  3. Kein Treffer               – Egress wird übersprungen (aber geloggt)

Der Call ist "fire-and-forget" – d.h. Fehler werden geloggt aber nicht zum
User durchgereicht. So blockiert ein flakiger n8n-Workflow die UI nicht.
"""
import logging
from typing import Any

import httpx

from ..config import get_settings
from ..debug_log import log_event

logger = logging.getLogger(__name__)


async def send_status_webhook(item_dict: dict[str, Any]) -> None:
    """
    Sendet das komplette Item-Dict an die per-Item Callback-URL oder die
    globale N8N_WEBHOOK_URL.
    """
    settings = get_settings()

    # Per-Item URL hat Vorrang vor der globalen Fallback-URL
    target_url: str = item_dict.get("callback_url") or settings.N8N_WEBHOOK_URL or ""

    if not target_url:
        logger.info(
            "Kein Egress-Ziel – weder callback_url am Item noch N8N_WEBHOOK_URL gesetzt"
        )
        await log_event(
            "egress",
            item_dict,
            url="(nicht konfiguriert)",
            error="Weder callback_url noch N8N_WEBHOOK_URL gesetzt",
        )
        return

    headers = {"Content-Type": "application/json"}
    if settings.N8N_WEBHOOK_SECRET:
        headers["X-Webhook-Secret"] = settings.N8N_WEBHOOK_SECRET

    routing_source = "item.callback_url" if item_dict.get("callback_url") else "N8N_WEBHOOK_URL"
    logger.info(
        "Egress-Webhook wird gesendet: id=%s via %s -> %s",
        item_dict.get("id"),
        routing_source,
        target_url,
    )

    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.post(target_url, json=item_dict, headers=headers)
            response.raise_for_status()
            logger.info(
                "Egress-Webhook OK: id=%s status=%s http=%s via=%s",
                item_dict.get("id"),
                item_dict.get("status"),
                response.status_code,
                routing_source,
            )
            await log_event(
                "egress",
                item_dict,
                url=target_url,
                http_status=response.status_code,
            )
    except httpx.HTTPStatusError as exc:
        logger.error(
            "Egress-Webhook HTTP-Fehler %s: %s",
            exc.response.status_code,
            exc,
        )
        await log_event(
            "egress",
            item_dict,
            url=target_url,
            http_status=exc.response.status_code,
            error=f"HTTP {exc.response.status_code}: {exc.response.text[:200]}",
        )
    except httpx.HTTPError as exc:
        logger.error("Egress-Webhook FEHLGESCHLAGEN (%s): %s", type(exc).__name__, exc)
        await log_event(
            "egress",
            item_dict,
            url=target_url,
            error=f"{type(exc).__name__}: {exc}",
        )
    except Exception as exc:  # noqa: BLE001
        logger.exception("Egress-Webhook unerwarteter Fehler: %s", exc)
        await log_event(
            "egress",
            item_dict,
            url=target_url,
            error=f"Unerwarteter Fehler: {exc}",
        )
