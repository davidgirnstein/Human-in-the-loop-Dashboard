"""
Pydantic Schemas – bewusst "lose" für Ingress, strikter für interne Operationen.

WICHTIG: Das Ingress-Schema akzeptiert beliebige zusätzliche Felder und
packt sie automatisch ins metadata-JSONB. So crasht das System NIE, wenn
n8n neue Felder sendet.
"""
from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import AliasChoices, BaseModel, ConfigDict, Field, field_validator

from .models import ItemStatus


# ---------------------------------------------------------------------------
# Kommentare
# ---------------------------------------------------------------------------
class CommentIn(BaseModel):
    """Was das Frontend sendet, wenn ein User einen Kommentar hinzufügt."""
    text: str = Field(..., min_length=1, max_length=5000)
    timestamp_sec: float | None = None   # Nur für Video/Audio
    author: str = Field(default="reviewer", max_length=128)


class CommentOut(BaseModel):
    text: str
    timestamp_sec: float | None = None
    author: str
    created_at: datetime
    # Auf welcher Version DES ITEMS wurde der Kommentar verfasst?
    # Bleibt None für Alt-Kommentare aus der Pre-Versioning-Zeit.
    version: int | None = None


# ---------------------------------------------------------------------------
# Versionen / History-Snapshot
# ---------------------------------------------------------------------------
class VersionInfo(BaseModel):
    """Snapshot einer früheren Item-Version."""
    version: int
    type: str
    file_path: str | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime | None = None


# ---------------------------------------------------------------------------
# Ingress (n8n -> System)
# ---------------------------------------------------------------------------
class IngressPayload(BaseModel):
    """
    Was n8n per POST /api/webhook/ingress schickt.
    Alles außer den expliziten Feldern landet im metadata-JSONB.

    Revisions-Erkennung (KRITISCH gegen Dubletten):
      n8n MUSS bei Revisions die gleiche Thread-Kennung senden, sonst legt
      das Backend ein neues Item an. Akzeptierte Felder (in dieser Reihenfolge):
        1. `id`           – DB-UUID, falls n8n sie kennt; sonst externe ID
        2. `thread_id`    – eigene Kennung (Tweet-ID, Post-ID, n8n-run-ID, …)
        3. `revision_id`  – Alias für `thread_id` (gleicher Effekt)

    Solange n8n bei Revisions des selben Inhalts immer denselben Wert in
    `thread_id` ODER `revision_id` mitschickt, wird der Eintrag aktualisiert
    statt dupliziert.
    """
    # extra="allow" erlaubt n8n NEUE FELDER ohne Backend-Deploy.
    # populate_by_name lassen wir aus, weil wir AliasChoices verwenden.
    model_config = ConfigDict(extra="allow")

    type: Literal["video", "image", "text", "pdf", "audio"]
    platform: str
    project: str
    file_path: str | None = None

    # --- Revisions-Hinweise (alles optional) ---
    # Wenn n8n die DB-UUID des bestehenden Items kennt, matchen wir direkt.
    # Ist `id` keine UUID, wird sie als externe Thread-ID behandelt. Das ist
    # wichtig für n8n-Workflows, die ihre eigene stabile Content-ID senden.
    id: UUID | str | None = None
    # Externe Thread-Kennung. Wir akzeptieren mehrere Eingangsnamen:
    #   - "thread_id" (offizieller Name)
    #   - "revision_id" (häufig in n8n-Workflows mit eigener Versionslogik)
    # Pydantic mappt beide auf das interne Feld `thread_id`.
    thread_id: str | None = Field(
        default=None,
        validation_alias=AliasChoices("thread_id", "revision_id"),
    )

    # Optional können clients direkt initiales metadata mitliefern
    metadata: dict[str, Any] | None = None

    # Mehrstufen-Workflow: wenn True, wird bei Revisionen eines bereits
    # approved Items KEINE neue Revision angelegt sondern eine neue Stufe
    # gestartet. Die aktuelle Stufe wird als Snapshot archiviert.
    multi_step: bool = False

    # Callback-URL: wohin das Dashboard Status-Updates zurückschickt.
    # Wenn gesetzt, überschreibt es die globale N8N_WEBHOOK_URL für dieses Item.
    # Empfehlung in n8n: auf die volle Webhook-URL des aufrufenden Workflows setzen,
    # z.B. "https://n8n.your-domain.com/webhook/your-workflow-name"
    callback_url: str | None = None

    @field_validator("id", mode="before")
    @classmethod
    def parse_id(cls, value: Any) -> UUID | str | None:
        if value in (None, ""):
            return None
        if isinstance(value, UUID):
            return value
        try:
            return UUID(str(value))
        except (TypeError, ValueError, AttributeError):
            return str(value)

    @property
    def db_id(self) -> UUID | None:
        """Nur echte UUIDs dürfen als Primary-Key-Lookup verwendet werden."""
        return self.id if isinstance(self.id, UUID) else None

    @property
    def thread_key(self) -> str | None:
        """
        Stabile externe Kennung für Revisionen.

        `thread_id`/`revision_id` haben Vorrang. Falls n8n aber nur ein
        eigenes `id`-Feld sendet (z.B. Tweet-/Post-ID), nutzen wir dieses als
        Thread-Schlüssel, solange es keine DB-UUID ist.
        """
        if self.thread_id:
            return self.thread_id
        if self.id is not None and not isinstance(self.id, UUID):
            return str(self.id)
        return None

    def build_metadata(self) -> dict[str, Any]:
        """Mergen: explicit 'metadata' + alle übrigen Extra-Felder."""
        # `id`, `thread_id`, `revision_id`, `multi_step` sind Routing-Info, KEINE Metadaten.
        # Auch der Alias `revision_id` wird hier ausgeklammert – falls er
        # via extra="allow" doch durchgerutscht ist.
        known = {
            "type", "platform", "project", "file_path",
            "metadata", "id", "thread_id", "revision_id", "multi_step", "callback_url",
        }
        extra_fields = {
            k: v for k, v in self.model_dump().items() if k not in known
        }
        base = dict(self.metadata or {})
        # Extra-Felder gewinnen NICHT über explizites metadata
        for k, v in extra_fields.items():
            base.setdefault(k, v)
        return base


# ---------------------------------------------------------------------------
# Item-Ausgabe (Frontend / Egress)
# ---------------------------------------------------------------------------
class ItemOut(BaseModel):
    id: UUID
    thread_id: str | None = None
    status: ItemStatus
    type: str
    platform: str
    project: str
    file_path: str | None
    metadata: dict[str, Any] = Field(default_factory=dict)
    # Versionierung (innerhalb der aktuellen Stufe)
    version: int = 1
    versions: list[dict[str, Any]] = Field(default_factory=list)
    # Kommentare (mit version-Tag pro Eintrag)
    comments: list[dict[str, Any]] = Field(default_factory=list)
    # Egress-Routing
    callback_url: str | None = None
    # Mehrstufen-Workflow
    multi_step: bool = False
    step: int = 1
    steps: list[dict[str, Any]] = Field(default_factory=list)
    # Archive
    archived: bool = False
    approved_at: datetime | None = None
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


# ---------------------------------------------------------------------------
# Status-Update (Freigabe / Revision)
# ---------------------------------------------------------------------------
class StatusUpdate(BaseModel):
    status: ItemStatus
    # Welches KI-Modell soll für die nächste Generierung verwendet werden?
    # Wird in der Egress-Payload an n8n weitergegeben.
    # Optionen: "gemini" | "local" | "claude" (erweiterbar)
    generation_model: str | None = None


# ---------------------------------------------------------------------------
# Archive-Update
# ---------------------------------------------------------------------------
class ArchiveUpdate(BaseModel):
    archived: bool


# ---------------------------------------------------------------------------
# Metadata-Update (manuelle Text-Bearbeitung durch den Reviewer)
# ---------------------------------------------------------------------------
class MetadataUpdate(BaseModel):
    """
    Erlaubt das gezielte Überschreiben einzelner Metadata-Felder durch den
    Reviewer. Nur die gesendeten Keys werden gemergt – bestehende Felder
    bleiben unverändert.
    """
    metadata: dict[str, Any]


# ---------------------------------------------------------------------------
# Filter / Listen-Response
# ---------------------------------------------------------------------------
class ItemListResponse(BaseModel):
    total: int
    items: list[ItemOut]


# ---------------------------------------------------------------------------
# Generic OK
# ---------------------------------------------------------------------------
class OkResponse(BaseModel):
    ok: bool = True
    id: UUID | None = None
    detail: str | None = None
    # Hilfsinfo bei Ingress: True wenn ein bestehendes Item upgedated wurde
    is_revision: bool | None = None
    version: int | None = None
    # Aktuelle Stufe (bei Mehrstufen-Workflows)
    step: int | None = None
