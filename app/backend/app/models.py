"""
SQLAlchemy-Models. Nur EIN zentrales Model: Item.

Das metadata-Feld ist bewusst als JSONB ausgelegt, damit n8n beliebige
Payloads liefern kann, ohne dass wir Migrationen brauchen.

Versionierung:
  Ein Item ist ein THREAD aus mehreren Versionen.
  - Aktuelle Version (HEAD) liegt auf den normalen Spalten
    (type / file_path / item_metadata / version)
  - Vorherige Versionen liegen als Snapshot-Array in `versions` (JSONB)
  - Jeder Kommentar trägt eine `version`-Zahl die markiert zu welcher
    Version er erstellt wurde
"""
import uuid
from datetime import datetime
from enum import Enum as PyEnum

from sqlalchemy import Boolean, DateTime, Enum, Integer, String, func
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from .database import Base


class ItemStatus(str, PyEnum):
    """Lifecycle eines Items im Review-Prozess."""
    PENDING_REVIEW = "pending_review"
    APPROVED = "approved"
    NEEDS_REVISION = "needs_revision"


class Item(Base):
    __tablename__ = "items"

    # --- Identität ---
    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    # Optionale externe Thread-ID (z.B. n8n_workflow_run_id). Wird benutzt um
    # Revisionen zu matchen, wenn n8n unsere `id` (noch) nicht kennt.
    thread_id: Mapped[str | None] = mapped_column(
        String(255), nullable=True, index=True
    )

    # --- Klassifizierung ---
    status: Mapped[ItemStatus] = mapped_column(
        Enum(ItemStatus, name="item_status", native_enum=True),
        default=ItemStatus.PENDING_REVIEW,
        nullable=False,
        index=True,
    )
    # type/platform/project: Strings statt Enums – n8n kann neue Werte einführen.
    type: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    platform: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    project: Mapped[str] = mapped_column(String(128), nullable=False, index=True)

    # --- Aktuelle (HEAD) Version ---
    # Relativer Pfad ab MEDIA_ROOT, z.B. "tiktok/vids/abc_v3.mp4"
    file_path: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    # Dynamische Payload (alles Unbekannte aus n8n landet hier)
    item_metadata: Mapped[dict] = mapped_column(
        "metadata", JSONB, nullable=False, default=dict
    )
    # Versionsnummer der HEAD. Beginnt bei 1 und zählt bei jeder Revision +1.
    version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )

    # --- Versions-Historie (innerhalb der aktuellen Stufe) ---
    # Array of Snapshots. Jüngster Snapshot = letzter Eintrag.
    # Snapshot-Schema:
    #   { "version": int, "type": str, "file_path": str|None,
    #     "metadata": {...}, "created_at": ISO-Timestamp }
    versions: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default="[]"
    )

    # --- Callback URL (Egress-Routing) ---
    # Die URL, an die Status-Updates zurückgesendet werden.
    # Wird beim Ingress aus dem Feld `callback_url` des n8n-Payloads gesetzt.
    # Hat Vorrang vor der globalen N8N_WEBHOOK_URL aus der .env.
    # Format: volle URL, z.B. "https://n8n.your-domain.com/webhook/your-workflow-name"
    callback_url: Mapped[str | None] = mapped_column(String(2048), nullable=True)

    # --- Mehrstufen-Workflow ---
    # multi_step: True wenn dieses Item Teil eines mehrstufigen Workflows ist.
    # step: Aktuelle Stufennummer (beginnt bei 1).
    # steps: Array abgeschlossener Stufen-Snapshots (älteste zuerst).
    #   Snapshot-Schema:
    #   { "step": int, "type": str, "file_path": str|None,
    #     "metadata": {...}, "status": str, "version": int,
    #     "versions": [...], "comments": [...],
    #     "generation_model": str|None, "completed_at": ISO-Timestamp }
    multi_step: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    step: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    steps: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default="[]"
    )

    # --- Kommentare (über alle Versionen hinweg) ---
    # Schema:
    #   { text, timestamp_sec, author, created_at, version: int }
    # `version` ist die Version DES ITEMS zum Zeitpunkt des Kommentars.
    comments: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default="[]"
    )

    # --- Archive ---
    # Wird durch Background-Job auf True gesetzt für approved Items > 48h.
    archived: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false", index=True
    )
    # Wann wurde der Status auf 'approved' gesetzt? Hilfreich für Auto-Archive
    # und Reporting. Bleibt nach Re-Approve aktuell, wird bei Revision genullt.
    approved_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    # --- Audit ---
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    def to_dict(self) -> dict:
        """JSON-serialisierbare Repräsentation (für Egress-Webhook etc.)."""
        meta = self.item_metadata or {}
        return {
            "id": str(self.id),
            "thread_id": self.thread_id,
            "status": self.status.value if isinstance(self.status, ItemStatus) else self.status,
            "type": self.type,
            "platform": self.platform,
            "project": self.project,
            "file_path": self.file_path,
            "metadata": meta,
            # Convenience-Feld: welches KI-Modell wurde zur Generierung gewählt.
            # Wird beim Approve gesetzt und von n8n ausgelesen.
            "generation_model": meta.get("_generation_model"),
            "version": self.version,
            "versions": self.versions or [],
            "comments": self.comments or [],
            "callback_url": self.callback_url,
            "multi_step": bool(self.multi_step),
            "step": self.step or 1,
            "steps": self.steps or [],
            "archived": self.archived,
            "approved_at": self.approved_at.isoformat() if self.approved_at else None,
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }
