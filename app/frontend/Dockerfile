# =============================================================================
# Frontend Dockerfile – Multi-Stage
#   Stage 1: Node baut statisches Vite-Bundle
#   Stage 2: Nginx serviert Bundle + /media (read-only mount)
# =============================================================================

# --- Stage 1: Build ----------------------------------------------------------
FROM node:20-alpine AS builder

# Die API-Base-URL wird zum Build-Zeitpunkt ins Bundle eingewoben.
# Per --build-arg von docker-compose aus der .env injiziert.
ARG VITE_API_BASE_URL=http://localhost:8000
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL

WORKDIR /app

# Abhängigkeiten cachen
COPY package.json ./
# package-lock.json optional einbinden, falls vorhanden
COPY package-lock.json* ./
RUN npm install --no-audit --no-fund

# Source + Build
COPY . .
RUN npm run build

# --- Stage 2: Serve ----------------------------------------------------------
FROM nginx:1.27-alpine AS runner

# Eigene nginx.conf
COPY nginx.conf /etc/nginx/conf.d/default.conf

# Static Build reinkopieren
COPY --from=builder /app/dist /usr/share/nginx/html

# /media wird via Volume gemountet (siehe docker-compose.yml).
# Wir legen nur sicher, dass der Ordner existiert:
RUN mkdir -p /usr/share/nginx/html/media

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
