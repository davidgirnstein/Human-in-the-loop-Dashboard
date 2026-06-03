# =============================================================================
# Backend Dockerfile (FastAPI + uvicorn + asyncpg)
# =============================================================================
FROM python:3.12-slim

# System-Pakete nur das Nötigste – asyncpg bringt sein Binary mit
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Abhängigkeiten früh cachen
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# App-Code
COPY ./app ./app

# /media kommt über volume mount ins Image
RUN mkdir -p /media

EXPOSE 8000

# Healthcheck über FastAPI-Endpoint
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s \
  CMD curl -f http://localhost:8000/api/health || exit 1

# Produktionsstart – 2 Worker reichen für einen Mac Mini Use-Case
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "2"]
