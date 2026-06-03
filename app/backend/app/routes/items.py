"""
CRUD/Query-Endpunkte für das Frontend.

Alle mutierenden Operationen triggern ggf. den Egress-Webhook zu n8n.
"""
import logging
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from fastapi.responses import FileResponse
from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified  # noqa: F401 (used in update_status)

from ..config import get_settings
from ..database import get_db
from ..models import Item, ItemStatus
from ..debug_log import log_event
from ..schemas import (
    ArchiveUpdate,
    CommentIn,
    ItemListResponse,
    ItemOut,
    MetadataUpdate,
    OkResponse,
    StatusUpdate,
)
from ..services.webhook_sender import send_status_webhook

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/items", tags=["items"])

settings = get_settings()


# ---------------------------------------------------------------------------
# LISTE – mit Filtern für das Dashboard
# ---------------------------------------------------------------------------
@router.get("", response_model=ItemListResponse)
async def list_items(
    db: AsyncSession = Depends(get_db),
    status_filter: ItemStatus | None = Query(default=None, alias="status"),
    type: str | None = None,
    platform: str | None = None,
    project: str | None = None,
    # Active/Archive-Tab im Frontend.
    #   None      -> egal (zeigt beide)
    #   False/0   -> nur aktiv
    #   True/1    -> nur archiviert
    archived: bool | None = None,
    # 'pending_first' sortiert pending_review zuerst, dann updated_at DESC
    order: Literal["newest", "oldest", "pending_first"] = "pending_first",
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
):
    """
    Liefert Items gefiltert nach den üblichen Dimensionen.
    Frontend ruft das als Haupt-Query beim Dashboard-Load auf.

    Active-Tab im Frontend: archived=false (alles was nicht im Archiv ist).
    Archive-Tab im Frontend: archived=true (auto-archiviert nach 48h
    approved, oder manuell verschoben).
    """
    base = select(Item)
    count_q = select(func.count(Item.id))

    if status_filter is not None:
        base = base.where(Item.status == status_filter)
        count_q = count_q.where(Item.status == status_filter)
    if type:
        base = base.where(Item.type == type)
        count_q = count_q.where(Item.type == type)
    if platform:
        base = base.where(Item.platform == platform)
        count_q = count_q.where(Item.platform == platform)
    if project:
        base = base.where(Item.project == project)
        count_q = count_q.where(Item.project == project)
    if archived is not None:
        base = base.where(Item.archived == archived)
        count_q = count_q.where(Item.archived == archived)

    # Sortierung
    if order == "newest":
        base = base.order_by(Item.created_at.desc())
    elif order == "oldest":
        base = base.order_by(Item.created_at.asc())
    else:  # pending_first
        # Case-Expression: pending=0, approved/revision=1 -> zuerst pending
        pending_expr = case((Item.status == ItemStatus.PENDING_REVIEW, 0), else_=1)
        base = base.order_by(pending_expr.asc(), Item.updated_at.desc())

    base = base.limit(limit).offset(offset)

    total_res = await db.execute(count_q)
    rows_res = await db.execute(base)
    total = total_res.scalar_one()
    items = rows_res.scalars().all()

    return ItemListResponse(
        total=total,
        items=[_to_out(i) for i in items],
    )


# ---------------------------------------------------------------------------
# EINZEL-GET
# ---------------------------------------------------------------------------
@router.get("/{item_id}", response_model=ItemOut)
async def get_item(item_id: UUID, db: AsyncSession = Depends(get_db)) -> ItemOut:
    item = await _load_or_404(db, item_id)
    return _to_out(item)


# ---------------------------------------------------------------------------
# FACETS – für Filter-Dropdowns (platforms, types, projects)
# ---------------------------------------------------------------------------
@router.get("/_meta/facets")
async def facets(db: AsyncSession = Depends(get_db)) -> dict:
    """
    Liefert verfügbare Filterwerte, damit das Frontend die Dropdowns
    dynamisch füllen kann – ohne hardgecodete Listen.
    """
    async def distinct(col):
        res = await db.execute(select(col).distinct().where(col.is_not(None)))
        return sorted(v for v in res.scalars().all() if v)

    return {
        "types": await distinct(Item.type),
        "platforms": await distinct(Item.platform),
        "projects": await distinct(Item.project),
        "statuses": [s.value for s in ItemStatus],
    }


# ---------------------------------------------------------------------------
# STATUS UPDATE – triggert Egress-Webhook
# ---------------------------------------------------------------------------
@router.patch("/{item_id}/status", response_model=ItemOut)
async def update_status(
    item_id: UUID,
    body: StatusUpdate,
    background: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
) -> ItemOut:
    item = await _load_or_404(db, item_id)

    item.status = body.status

    # approved_at-Tracking für Auto-Archive + Reporting.
    # Bei NEEDS_REVISION zurücksetzen, damit ein altes Approval nicht
    # versehentlich noch zum Archive führt, falls jemand wieder approved.
    if body.status == ItemStatus.APPROVED:
        item.approved_at = datetime.now(timezone.utc)
        # KI-Modell für die nächste Generierung in Metadata speichern.
        # Wird beim nächsten Ingress in den Stufen-Snapshot übernommen
        # und danach aus der Metadata entfernt.
        if body.generation_model:
            meta = dict(item.item_metadata or {})
            meta["_generation_model"] = body.generation_model
            item.item_metadata = meta
            flag_modified(item, "item_metadata")
    elif body.status == ItemStatus.NEEDS_REVISION:
        item.approved_at = None
        item.archived = False

    await db.commit()
    await db.refresh(item)

    # Egress nur für die "finalen" Zustände auslösen.
    if body.status in (ItemStatus.APPROVED, ItemStatus.NEEDS_REVISION):
        egress_data = item.to_dict()
        if body.generation_model:
            egress_data["generation_model"] = body.generation_model

        # Status-Update sofort loggen (unabhängig vom Egress-Webhook)
        await log_event(
            "status_update",
            {
                "item_id": str(item.id),
                "status": body.status.value,
                "generation_model": body.generation_model,
                "step": item.step,
                "multi_step": item.multi_step,
            },
            result={"egress_target": settings.N8N_WEBHOOK_URL or "(nicht konfiguriert)"},
        )

        background.add_task(send_status_webhook, egress_data)

    logger.info("Status update: id=%s -> %s", item.id, item.status)
    return _to_out(item)


# ---------------------------------------------------------------------------
# ARCHIVE TOGGLE (manuell – Auto-Archive macht der Background-Job)
# ---------------------------------------------------------------------------
@router.patch("/{item_id}/archive", response_model=ItemOut)
async def update_archive(
    item_id: UUID,
    body: ArchiveUpdate,
    db: AsyncSession = Depends(get_db),
) -> ItemOut:
    item = await _load_or_404(db, item_id)
    item.archived = body.archived
    await db.commit()
    await db.refresh(item)
    logger.info("Archive update: id=%s -> archived=%s", item.id, item.archived)
    return _to_out(item)


# ---------------------------------------------------------------------------
# METADATA-UPDATE (manuelle Text-Bearbeitung durch den Reviewer)
# ---------------------------------------------------------------------------
@router.patch("/{item_id}/metadata", response_model=ItemOut)
async def update_metadata(
    item_id: UUID,
    body: MetadataUpdate,
    db: AsyncSession = Depends(get_db),
) -> ItemOut:
    """
    Merged die gesendeten Felder in das bestehende metadata-JSONB.
    Nur die explizit gesendeten Keys werden überschrieben – alle anderen
    bleiben unverändert. Typischer Einsatz: Reviewer korrigiert tweet_text
    oder caption direkt im Dashboard, ohne eine KI-Revision anzufordern.
    """
    item = await _load_or_404(db, item_id)
    current_meta = dict(item.item_metadata or {})
    current_meta.update(body.metadata)
    item.item_metadata = current_meta
    flag_modified(item, "item_metadata")
    await db.commit()
    await db.refresh(item)
    logger.info("Metadata update: id=%s keys=%s", item.id, list(body.metadata.keys()))
    return _to_out(item)


# ---------------------------------------------------------------------------
# KOMMENTAR ANHÄNGEN
# ---------------------------------------------------------------------------
@router.post("/{item_id}/comments", response_model=ItemOut)
async def add_comment(
    item_id: UUID,
    body: CommentIn,
    db: AsyncSession = Depends(get_db),
) -> ItemOut:
    item = await _load_or_404(db, item_id)

    # JSONB als Python-Liste manipulieren und flag_modified setzen,
    # sonst erkennt SQLAlchemy die Mutation nicht.
    comments = list(item.comments or [])
    comments.append({
        "text": body.text,
        "timestamp_sec": body.timestamp_sec,
        "author": body.author,
        "created_at": datetime.now(timezone.utc).isoformat(),
        # Auf welcher Item-Version wurde der Kommentar erfasst?
        "version": item.version,
    })
    item.comments = comments
    flag_modified(item, "comments")
    await db.commit()
    await db.refresh(item)
    return _to_out(item)


# ---------------------------------------------------------------------------
# DOWNLOAD einer (alten) Version
# ---------------------------------------------------------------------------
@router.get("/{item_id}/versions/{version}/file")
async def download_version_file(
    item_id: UUID,
    version: int,
    db: AsyncSession = Depends(get_db),
):
    """
    Liefert die Datei der gewünschten Version aus.
    - Wenn `version` == HEAD -> aktueller file_path
    - Sonst Suche im versions-Snapshot-Array

    Sinn: Auch wenn schon eine neuere Version existiert, kann man eine alte
    Bild-/Video-Variante runterladen.
    """
    item = await _load_or_404(db, item_id)

    file_path: str | None = None
    if version == item.version:
        file_path = item.file_path
    else:
        for snap in (item.versions or []):
            if snap.get("version") == version:
                file_path = snap.get("file_path")
                break

    if not file_path:
        raise HTTPException(status_code=404, detail="version_or_file_not_found")

    # MEDIA_ROOT + relativer Pfad. Path-Traversal absichern.
    media_root = Path(settings.MEDIA_ROOT).resolve()
    abs_path = (media_root / file_path.lstrip("/")).resolve()
    try:
        abs_path.relative_to(media_root)
    except ValueError:
        raise HTTPException(status_code=400, detail="invalid_file_path")

    if not abs_path.exists() or not abs_path.is_file():
        raise HTTPException(status_code=404, detail="file_missing_on_disk")

    filename = os.path.basename(file_path)
    return FileResponse(
        str(abs_path),
        filename=filename,
    )


# ---------------------------------------------------------------------------
# OPTIONAL: Item löschen (Admin-Cleanup)
# ---------------------------------------------------------------------------
@router.delete("/{item_id}", response_model=OkResponse)
async def delete_item(item_id: UUID, db: AsyncSession = Depends(get_db)) -> OkResponse:
    item = await _load_or_404(db, item_id)
    await db.delete(item)
    await db.commit()
    return OkResponse(ok=True, id=item_id, detail="deleted")


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
async def _load_or_404(db: AsyncSession, item_id: UUID) -> Item:
    res = await db.execute(select(Item).where(Item.id == item_id))
    item = res.scalar_one_or_none()
    if item is None:
        raise HTTPException(status_code=404, detail="item_not_found")
    return item


def _to_out(item: Item) -> ItemOut:
    return ItemOut(
        id=item.id,
        thread_id=item.thread_id,
        status=item.status,
        type=item.type,
        platform=item.platform,
        project=item.project,
        file_path=item.file_path,
        metadata=item.item_metadata or {},
        version=item.version or 1,
        versions=list(item.versions or []),
        comments=list(item.comments or []),
        multi_step=bool(item.multi_step),
        step=item.step or 1,
        steps=list(item.steps or []),
        archived=bool(item.archived),
        approved_at=item.approved_at,
        created_at=item.created_at,
        updated_at=item.updated_at,
    )
