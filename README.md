# 🤖 AI-Driven Content Hub & Review Dashboard

A **Human-in-the-Loop operations center** for AI-generated content pipelines. Built to orchestrate multi-stage AI generation workflows, review rich-media assets, manage revision cycles with structured feedback, and trigger publication via webhooks — all from a single, self-hosted dashboard.

---

## 🚀 The Product Vision (The "Why")

Scaling AI content creation is an **orchestration problem**, not just a generation problem.

When you run multiple automation workflows in parallel — generating social posts, video scripts, image prompts, and marketing copy across different platforms and projects — you quickly accumulate a critical operational challenge:

- **Where do all generated assets actually live?** Files scattered across n8n executions, cloud storage buckets, and local drives.
- **How do reviewers stay in sync with the AI's output loop?** Without a structured review layer, you approve blindly or miss revisions entirely.
- **How do you close the feedback loop back to the AI?** A "request revision" action needs to carry structured context (what to change, which version, with what model) back to the orchestrator.
- **How do you prevent publishing unreviewed content?** There's no gate between generation and publication.

This dashboard was built to solve exactly those problems. It acts as a **central review station** between your AI generation engine (n8n, Make, custom scripts) and your publishing layer. Every generated asset lands here for human review before any downstream action is triggered.

**The core insight:** The most important primitive in an AI content pipeline isn't the model or the prompt — it's the **feedback loop**. This dashboard makes that loop explicit, auditable, and actionable.

---

## 🏗️ System Architecture & Workflow

```
┌─────────────────────────────────────────────────────────────────┐
│                        AI GENERATION ENGINE                     │
│             (n8n / Make / custom automation script)             │
└──────────────────────────┬──────────────────────────────────────┘
                           │  POST /api/webhook/ingress
                           │  { type, platform, project,
                           │    file_path, metadata, callback_url }
                           ▼
┌─────────────────────────────────────────────────────────────────┐
│                    REVIEW DASHBOARD (this app)                  │
│                                                                 │
│  ┌──────────────┐   ┌──────────────────┐   ┌────────────────┐  │
│  │  Asset Grid  │ → │  Detail & Review  │ → │ Approve /      │  │
│  │  (filtered,  │   │  (media preview,  │   │ Request        │  │
│  │   tabbed)    │   │   comments,       │   │ Revision       │  │
│  │              │   │   version history)│   │                │  │
│  └──────────────┘   └──────────────────┘   └───────┬────────┘  │
│                                                     │           │
│  PostgreSQL: items, versions, comments, steps       │           │
│  /media volume: video, image, audio, PDF files      │           │
└─────────────────────────────────────────────────────┼───────────┘
                                                      │  POST callback_url (or N8N_WEBHOOK_URL)
                                                      │  { status: "approved" | "needs_revision",
                                                      │    generation_model, comments, metadata }
                                                      ▼
┌─────────────────────────────────────────────────────────────────┐
│                    DOWNSTREAM AUTOMATION                        │
│     Publish to social · Re-generate with new prompt ·          │
│     Trigger next pipeline stage · Archive to CMS               │
└─────────────────────────────────────────────────────────────────┘
```

### Data Flow in Detail

| Phase | Actor | Action |
|---|---|---|
| **1. Ingest** | Automation engine | `POST /api/webhook/ingress` with asset metadata and optional `file_path` |
| **2. Queue** | Dashboard | Item lands in "Active" queue with status `pending_review` |
| **3. Review** | Human reviewer | Opens item, previews media, reads AI-generated metadata, adds timestamped comments |
| **4. Decision** | Human reviewer | Clicks **Approve** (selects target AI model for next stage) or **Request Revision** |
| **5. Egress** | Backend | `POST callback_url` (or global `N8N_WEBHOOK_URL`) with full item payload including decision and comments |
| **6. Revision loop** | Automation engine | Re-generates content based on comments, sends new version back to `/api/webhook/ingress` with same `thread_id` |
| **7. Archive** | Background job | Approved items auto-archive after 48 hours |

### Multi-Step Workflows

For complex content types that require sequential generation stages (e.g., concept → script → video), the dashboard supports a **multi-step workflow** mode. Each stage is tracked independently with its own version history, comments, and approval status. Completed stages are preserved in a readable timeline.

---

## ✨ Key Features

### Multi-Media Asset Library
- Supports **text, images, video, audio, and PDF** content types
- Native in-browser preview for all media types (video seek, image zoom)
- Media served directly via nginx — no backend proxy overhead

### Asynchronous Feedback Loops via Webhooks
- Ingress webhook accepts arbitrary JSON payloads — no schema changes needed when adding new automation fields
- Per-item `callback_url` overrides the global webhook target, enabling multiple parallel workflows to route responses independently
- Optional `X-Webhook-Secret` header for webhook authentication
- Fire-and-forget egress: webhook failures are logged but never block the reviewer's UI

### Revision History Tracking
- Every `needs_revision` + re-generation cycle is tracked as an immutable version snapshot
- Reviewers can browse and download any previous version of an asset
- Comments are tagged to the exact version they were written against
- Full audit trail: who commented, at what timestamp in the video, on which version

### Multi-Stage Pipeline Support
- Multi-step workflow mode chains approval stages (e.g., approve concept → AI generates script → approve script → AI generates video)
- Completed stages are preserved as a collapsible timeline with comments and revision counts
- AI model selector on each approval: pass `gemini`, `claude`, `local`, or any custom identifier downstream

### Human-in-the-Loop Controls
- **Inline text editing**: reviewers can directly fix AI-generated copy before publishing
- **Structured metadata editing**: all JSONB metadata fields are editable via type-aware inputs
- **Manual archive control**: move any item to/from archive independently of the auto-archive timer
- **One-click delete** for cleanup

### Developer Tooling
- Built-in webhook log panel (last 200 ingress/egress events, in-memory)
- FastAPI auto-generated OpenAPI docs at `/docs`
- Health check endpoint at `/api/health`

---

## 🛠️ Tech Stack

| Layer | Technology | Purpose |
|---|---|---|
| **Frontend** | React 18 | Component-based UI |
| **Frontend** | Vite 6 | Build tooling & dev server |
| **Frontend** | Tailwind CSS 3 | Utility-first styling |
| **Frontend** | Lucide React | Icon library |
| **Frontend Serving** | Nginx 1.27 | Static file serving + API reverse proxy |
| **Backend** | FastAPI (Python 3.12) | Async REST API |
| **Backend** | SQLAlchemy 2 (async) | ORM with async session support |
| **Backend** | asyncpg | Async PostgreSQL driver |
| **Backend** | Pydantic v2 | Schema validation & settings management |
| **Backend** | httpx | Async HTTP client for egress webhooks |
| **Database** | PostgreSQL 16 | Primary datastore with JSONB for flexible metadata |
| **Infrastructure** | Docker + Docker Compose | Containerised local and production deployment |

---

## ⚙️ Local Setup & Environment

### Prerequisites

- [Docker Desktop](https://www.docker.com/products/docker-desktop/) (includes Docker Compose)
- Git

### 1 — Clone the repository

```bash
git clone https://github.com/your-username/ai-review-dashboard.git
cd ai-review-dashboard
```

### 2 — Configure environment variables

```bash
cp .env.example .env
```

Open `.env` and review each variable. For a standard local setup, the defaults work out-of-the-box. The key variables to configure for a real deployment are:

| Variable | Description | Required |
|---|---|---|
| `POSTGRES_PASSWORD` | Database password | Yes (change from default) |
| `N8N_WEBHOOK_URL` | Global egress target for status callbacks | Optional |
| `N8N_WEBHOOK_SECRET` | Shared secret for webhook authentication | Optional |
| `ALLOWED_ORIGINS` | CORS origin for production deployments | Yes (for prod) |
| `VITE_API_BASE_URL` | API URL baked into the frontend bundle | See note below |

> **`VITE_API_BASE_URL` note:** Leave empty for local Docker Compose. The frontend nginx container reverse-proxies `/api/*` to the backend automatically, so same-origin requests work without any configuration. Only set this when the frontend and backend run on different hosts (e.g., a cloud deployment).

### 3 — Build and start all services

```bash
docker compose up --build
```

This command:
1. Builds the Python backend image
2. Builds the React frontend image (Vite bundle baked with your env vars)
3. Starts PostgreSQL, the FastAPI backend, and the nginx frontend

### 4 — Open the dashboard

| Service | URL |
|---|---|
| **Dashboard** | http://localhost:5173 |
| **API Docs (Swagger)** | http://localhost:5173/docs |
| **Backend direct** | http://localhost:8000 |

### 5 — Send your first test item

Use `curl` or any HTTP client to simulate an ingress payload from your automation engine:

```bash
curl -X POST http://localhost:8000/api/webhook/ingress \
  -H "Content-Type: application/json" \
  -d '{
    "type": "text",
    "platform": "twitter",
    "project": "my-campaign",
    "tweet_text": "This is an AI-generated tweet waiting for review.",
    "callback_url": "https://your-n8n-instance.com/webhook/review-callback"
  }'
```

The item will immediately appear in the dashboard under the **Active** tab.

### Stopping the services

```bash
docker compose down
```

To also delete the database volume (full reset):

```bash
docker compose down -v
```

---

## 📁 Project Structure

```
.
├── docker-compose.yml          # Orchestrates all three services
├── .env.example                # Environment variable template
├── media/                      # Shared volume for all media files
│   └── .gitkeep
└── app/
    ├── backend/
    │   ├── Dockerfile
    │   ├── requirements.txt
    │   └── app/
    │       ├── main.py         # FastAPI app, CORS, lifespan, auto-archive loop
    │       ├── config.py       # Pydantic settings (reads from .env)
    │       ├── database.py     # Async SQLAlchemy engine & session
    │       ├── models.py       # Item ORM model with JSONB fields
    │       ├── schemas.py      # Pydantic schemas (ingress, egress, CRUD)
    │       ├── debug_log.py    # In-memory webhook event log
    │       ├── routes/
    │       │   ├── webhook.py  # POST /api/webhook/ingress
    │       │   ├── items.py    # CRUD, status updates, comments
    │       │   └── debug.py    # GET/DELETE /api/debug/logs
    │       └── services/
    │           └── webhook_sender.py  # Async egress webhook client
    └── frontend/
        ├── Dockerfile          # Multi-stage: Vite build → nginx serve
        ├── nginx.conf          # SPA fallback + /api proxy + /media alias
        ├── package.json
        └── src/
            ├── App.jsx         # Root component, author state, navigation
            ├── api/client.js   # Centralised API + media URL helpers
            ├── components/
            │   ├── Dashboard.jsx    # Item grid, tabs, filters
            │   ├── ItemDetail.jsx   # Full review view, versioning, edit mode
            │   ├── ItemCard.jsx     # Grid card with media preview
            │   ├── CommentPanel.jsx # Timestamped comment thread
            │   ├── FilterBar.jsx    # Dynamic filter dropdowns
            │   ├── MediaRenderer.jsx # Video/image/audio/text renderer
            │   └── DebugPanel.jsx   # Webhook log overlay
            └── lib/format.js   # Date, status, and timestamp formatting
```

---

## 🔒 Security Notes

- **Secrets**: All sensitive values (database credentials, webhook secrets) are read exclusively from environment variables. No secrets are hardcoded anywhere in the codebase.
- **Path traversal**: The media file download endpoint validates that resolved file paths remain within `MEDIA_ROOT` before serving files.
- **CORS**: In production, set `ALLOWED_ORIGINS` to your exact frontend origin. Using `*` is only appropriate for local development.
- **Debug endpoint**: The `/api/debug/logs` endpoint exposes webhook payloads in memory. Consider restricting access to it in production (e.g., via your reverse proxy or Cloudflare Access).
- **Authentication**: This dashboard does not include built-in authentication. For production deployments, place it behind an identity-aware proxy (e.g., Cloudflare Access, Authelia, or nginx basic auth).

---

## 📄 License

MIT — see [LICENSE](LICENSE) for details.
