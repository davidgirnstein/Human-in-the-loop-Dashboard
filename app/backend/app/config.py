"""
Zentrale Konfiguration. Alle Werte werden aus Environment-Variablen gelesen
(werden von docker-compose aus der .env injiziert).
"""
from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    # Datenbank
    DATABASE_URL: str = "postgresql+asyncpg://reviewer:reviewer@db:5432/reviewdb"

    # Egress-Webhook zu n8n
    N8N_WEBHOOK_URL: str = ""          # Leer => Egress deaktiviert
    N8N_WEBHOOK_SECRET: str = ""       # Optional; wird als X-Webhook-Secret Header gesendet

    # Media-Root im Container (wird via Volume gemountet)
    MEDIA_ROOT: str = "/media"

    # CORS
    ALLOWED_ORIGINS: str = "*"

    # Logging
    LOG_LEVEL: str = "INFO"

    model_config = SettingsConfigDict(env_file=".env", case_sensitive=True, extra="ignore")

    @property
    def cors_origins(self) -> list[str]:
        if self.ALLOWED_ORIGINS.strip() == "*":
            return ["*"]
        return [o.strip() for o in self.ALLOWED_ORIGINS.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
