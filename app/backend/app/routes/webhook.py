"""
Ingress-Webhook: nimmt neue Items von n8n entgegen.
Alle unbekannten Felder landen automatisch im metadata-JSONB – siehe
`schemas.IngressPayload.build_metadata()`.

Versionierung (Standard):
  Wenn der Payload eine `id`/`thread_id` eines bestehenden Items enthält,
  wird das Item AKTUALISIERT. Die alte HEAD wird in `versions` archiviert,
  Status auf `pending_review` zurückgesetzt.

Mehrstufen-Workflow (`multi_step: true`):
  Wenn zusätzlich `multi_step: true` gesetzt ist UND das bestehende Item
  bereits `approved` ist, wird eine NEUE STUFE gestartet statt einer Revision:
    - Aktuelle Stufe (inkl. Versions-History, Kommentare) → `steps[]` archiviert
    - HEAD wird mit dem neuen Payload befüllt
    - `step` wird hochgezählt, `version` auf 1 zurückgesetzt
  Ist das bestehende Item noch NICHT approved (pending/revision), verhält
  sich `multi_step: true` wie eine normale Revision.
"""
import logging
from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from ..database import get_db
from ..debug_log import log_event
from ..models import Item, ItemStatus
from ..schemas import IngressPayload, OkResponse

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/webhook", tags=["webhook"])


async def _find_existing_item(
    db: AsyncSession,
    payload: IngressPayload,
) -> Item | None:
    """
    3-stufige Revisions-Erkennung:
      1) Wenn `payload.id` eine DB-UUID ist -> direkter UUID-Lookup.
      2) Wenn `thread_id`/`revision_id` oder eine externe `id` gesetzt ist
         -> Lookup über thread_id.
      3) Sonst: kein Match -> neues Item.
    """
    if payload.db_id is not None:
        item = await db.get(Item, payload.db_id)
        if item is not None:
            return item
        logger.warning("Ingress mit id=%s, aber kein Treffer in DB", payload.db_id)

    if payload.thread_key:
        result = await db.execute(
            select(Item).where(Item.thread_id == payload.thread_key)
        )
        return result.scalar_one_or_none()

    return None


def _snapshot_head(item: Item) -> dict:
    """
    Versions-Snapshot der aktuellen HEAD (für normale Revision).
    Enthält alle Felder die nötig sind um den Stand konsistent zu rekonstruieren.
    """
    return {
        "version": item.version,
        "type": item.type,
        "platform": item.platform,
        "project": item.project,
        "file_path": item.file_path,
        "metadata": dict(item.item_metadata or {}),
        "status": item.status.value if hasattr(item.status, "value") else str(item.status),
        "created_at": (item.updated_at or datetime.now(timezone.utc)).isoformat(),
    }


def _snapshot_step(item: Item) -> dict:
    """
    Stufen-Snapshot für den Mehrstufen-Workflow.

    Archiviert die KOMPLETTE aktuelle Stufe:
      - Alle Revisionen (versions[]) innerhalb dieser Stufe
      - Alle Kommentare dieser Stufe
      - Das KI-Modell, das zur Generierung der NÄCHSTEN Stufe verwendet
        werden soll (aus metadata._generation_model, gesetzt beim Approve)

    Dieser Snapshot ist unveränderlich – er repräsentiert den Review-Verlauf
    einer abgeschlossenen Stufe des mehrstufigen Prozesses.
    """
    meta = dict(item.item_metadata or {})
    # _generation_model wurde beim Approve gesetzt und gehört zum Snapshot,
    # nicht in die neue Stufe.
    generation_model = meta.pop("_generation_model", None)
    return {
        "step": item.step or 1,
        "type": item.type,
        "platform": item.platform,
        "project": item.project,
        "file_path": item.file_path,
        "metadata": meta,
        "status": item.status.value if hasattr(item.status, "value") else str(item.status),
        "version": item.version or 1,
        "versions": list(item.versions or []),
        "comments": list(item.comments or []),
        "generation_model": generation_model,
        "completed_at": (
            item.approved_at or item.updated_at or datetime.now(timezone.utc)
        ).isoformat(),
    }


@router.post(
    "/ingress",
    response_model=OkResponse,
    summary="Neues Item, Revision oder neue Stufe von n8n aufnehmen",
)
async def ingress(
    payload: IngressPayload,
    db: AsyncSession = Depends(get_db),
) -> OkResponse:
    """
    Akzeptiert JSON-Payloads von n8n.

    Standard-Payload (neues Item):
    ```json
    { "type": "text", "platform": "twitter", "project": "...", "tweet_text": "..." }
    ```

    Revision (selber thread_id, Status noch nicht approved):
    ```json
    { "thread_id": "...", "type": "text", "tweet_text": "überarbeiteter Text" }
    ```

    Neue Stufe im Mehrstufen-Workflow (selber thread_id, Status = approved):
    ```json
    {
      "thread_id": "...",
      "multi_step": true,
      "type": "image",
      "platform": "instagram",
      "file_path": "content/generated_image.png",
      "prompt": "your generation prompt ..."
    }
    ```
    """
    raw_payload = payload.model_dump(mode="json")
    _log_result: dict | None = None
    try:
        existing = await _find_existing_item(db, payload)

        if existing is not None:
            # Immer multi_step aktualisieren falls gesetzt (auch für Revisionen)
            if payload.multi_step:
                existing.multi_step = True

            # Neue Stufe wenn:
            #   a) Item ist approved (Standard-Flow), ODER
            #   b) WF2 schickt einen "step"-Wert im Payload und der erwartete
            #      DB-Step (wf_step + 1) ist HÖHER als der aktuelle DB-Step.
            #      Das passiert wenn z.B. das Konzept (DB step 1) auf "revision"
            #      stand und WF2 dennoch ein Script (wf_step=1 → erwartet step 2)
            #      postet – das muss als neue Stufe erkannt werden, nicht als
            #      Revision der Konzept-Stufe.
            _wf_step = payload.model_extra.get("step")
            _expected_db_step = (_wf_step + 1) if isinstance(_wf_step, int) else None
            _is_next_step = (
                existing.status == ItemStatus.APPROVED
                or (
                    _expected_db_step is not None
                    and _expected_db_step > (existing.step or 1)
                )
            )
            if payload.multi_step and _is_next_step:
                # ---- Neue Stufe (Mehrstufen-Workflow) ----
                # Aktuelle Stufe komplett (inkl. Revisions-History + Kommentare)
                # als Snapshot archivieren.
                step_snap = _snapshot_step(existing)
                steps = list(existing.steps or [])
                steps.append(step_snap)
                existing.steps = steps
                flag_modified(existing, "steps")

                # HEAD mit neuem Inhalt der nächsten Stufe befüllen
                existing.type = payload.type
                existing.platform = payload.platform
                existing.project = payload.project
                existing.file_path = payload.file_path
                existing.item_metadata = payload.build_metadata()
                flag_modified(existing, "item_metadata")
                # Callback-URL aktualisieren falls die neue Stufe eine andere liefert
                if payload.callback_url:
                    existing.callback_url = payload.callback_url

                # Versions-History und Kommentare für neue Stufe zurücksetzen
                existing.version = 1
                existing.versions = []
                flag_modified(existing, "versions")
                existing.comments = []
                flag_modified(existing, "comments")

                existing.step = (existing.step or 1) + 1
                existing.status = ItemStatus.PENDING_REVIEW
                existing.archived = False
                existing.approved_at = None

                if payload.thread_key and not existing.thread_id:
                    existing.thread_id = payload.thread_key

                await db.commit()
                await db.refresh(existing)

                logger.info(
                    "Ingress (neue Stufe): item=%s -> step=%s",
                    existing.id, existing.step,
                )
                _log_result = OkResponse(
                    ok=True,
                    id=existing.id,
                    is_revision=False,
                    version=existing.version,
                    step=existing.step,
                    detail="new_step",
                ).model_dump(mode="json")
                return OkResponse(**_log_result)

            # ---- Revision (innerhalb der aktuellen Stufe) ----
            # Aktuelle HEAD als Versions-Snapshot innerhalb dieser Stufe archivieren.
            snapshot = _snapshot_head(existing)
            versions = list(existing.versions or [])
            versions.append(snapshot)
            existing.versions = versions
            flag_modified(existing, "versions")

            existing.type = payload.type
            existing.platform = payload.platform
            existing.project = payload.project
            existing.file_path = payload.file_path
            existing.item_metadata = payload.build_metadata()
            flag_modified(existing, "item_metadata")
            existing.version = (existing.version or 1) + 1
            # Callback-URL immer aktualisieren wenn mitgeliefert
            if payload.callback_url:
                existing.callback_url = payload.callback_url

            existing.status = ItemStatus.PENDING_REVIEW
            existing.archived = False
            existing.approved_at = None

            if payload.thread_key and not existing.thread_id:
                existing.thread_id = payload.thread_key

            await db.commit()
            await db.refresh(existing)

            logger.info(
                "Ingress (Revision): item=%s -> version=%s (step=%s)",
                existing.id, existing.version, existing.step,
            )
            _log_result = OkResponse(
                ok=True,
                id=existing.id,
                is_revision=True,
                version=existing.version,
                step=existing.step,
                detail="revision_applied",
            ).model_dump(mode="json")
            return OkResponse(**_log_result)

        # ---- Neues Item ----
        new_kwargs: dict = {
            "status": ItemStatus.PENDING_REVIEW,
            "type": payload.type,
            "platform": payload.platform,
            "project": payload.project,
            "file_path": payload.file_path,
            "item_metadata": payload.build_metadata(),
            "comments": [],
            "versions": [],
            "version": 1,
            "archived": False,
            "thread_id": payload.thread_key,
            "callback_url": payload.callback_url,
            "multi_step": payload.multi_step,
            "step": 1,
            "steps": [],
        }
        if payload.db_id is not None:
            new_kwargs["id"] = payload.db_id

        item = Item(**new_kwargs)
        db.add(item)
        await db.commit()
        await db.refresh(item)
        logger.info(
            "Ingress (neu): item=%s type=%s platform=%s project=%s "
            "thread_id=%s multi_step=%s",
            item.id, item.type, item.platform, item.project,
            item.thread_id, item.multi_step,
        )
        _log_result = OkResponse(
            ok=True,
            id=item.id,
            is_revision=False,
            version=item.version,
            step=1,
            detail="created",
        ).model_dump(mode="json")
        return OkResponse(**_log_result)
    except HTTPException as exc:
        _log_result = {"error": f"HTTP {exc.status_code}: {exc.detail}"}
        raise
    except Exception as exc:  # noqa: BLE001
        logger.exception("Ingress fehlgeschlagen")
        _log_result = {"error": str(exc)}
        raise HTTPException(status_code=400, detail=f"ingress_failed: {exc}")
    finally:
        await log_event("ingress", raw_payload, result=_log_result)
