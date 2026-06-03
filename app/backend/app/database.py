"""
Async SQLAlchemy Setup.
Die Session-Factory wird per Dependency in die Routes injiziert.
"""
from typing import AsyncGenerator

from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase

from .config import get_settings

settings = get_settings()

# echo=False in Produktion – sonst sehr gesprächig bei JSONB
engine = create_async_engine(settings.DATABASE_URL, echo=False, future=True)

AsyncSessionLocal = async_sessionmaker(
    engine, class_=AsyncSession, expire_on_commit=False
)


class Base(DeclarativeBase):
    """Basisklasse für alle ORM-Models."""
    pass


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    """FastAPI Dependency – liefert eine DB-Session und schließt sie sauber."""
    async with AsyncSessionLocal() as session:
        try:
            yield session
        except Exception:
            await session.rollback()
            raise


async def init_db() -> None:
    """
    Schema beim Start anlegen (idempotent).
    Für produktive Migrations-Workflows später ggf. auf Alembic umstellen –
    der aktuelle Ansatz reicht für ein single-node Review-Dashboard.

    Zusätzlich: Idempotente ALTER-Statements für Felder, die nach dem
    initialen `create_all` hinzugekommen sind. `create_all` legt KEINE
    fehlenden Spalten in einer bereits existierenden Tabelle nach, deshalb
    schubsen wir die neuen Felder hier per `ADD COLUMN IF NOT EXISTS`
    hinterher. Das ist Postgres-spezifisch und für unser Setup okay.
    """
    from . import models  # noqa: F401  # Import um Models zu registrieren
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

        # --- Idempotente Migrationen für bestehende Installationen ---
        # Reihenfolge ist egal, jedes Statement ist self-contained.
        migrations = [
            # Versionierung
            "ALTER TABLE items ADD COLUMN IF NOT EXISTS thread_id VARCHAR(255)",
            "ALTER TABLE items ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1",
            "ALTER TABLE items ADD COLUMN IF NOT EXISTS versions JSONB NOT NULL DEFAULT '[]'::jsonb",
            # Archive
            "ALTER TABLE items ADD COLUMN IF NOT EXISTS archived BOOLEAN NOT NULL DEFAULT false",
            "ALTER TABLE items ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ",
            # Indexe für die neuen Filter-Felder
            "CREATE INDEX IF NOT EXISTS ix_items_thread_id ON items(thread_id)",
            "CREATE INDEX IF NOT EXISTS ix_items_archived ON items(archived)",
            # Mehrstufen-Workflow
            "ALTER TABLE items ADD COLUMN IF NOT EXISTS multi_step BOOLEAN NOT NULL DEFAULT false",
            "ALTER TABLE items ADD COLUMN IF NOT EXISTS step INTEGER NOT NULL DEFAULT 1",
            "ALTER TABLE items ADD COLUMN IF NOT EXISTS steps JSONB NOT NULL DEFAULT '[]'::jsonb",
            # Callback-URL für Egress-Routing (pro Workflow unterschiedlich)
            "ALTER TABLE items ADD COLUMN IF NOT EXISTS callback_url VARCHAR(2048)",
        ]
        for stmt in migrations:
            await conn.exec_driver_sql(stmt)
