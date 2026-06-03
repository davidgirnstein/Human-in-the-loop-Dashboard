import { useEffect, useRef, useState } from "react";
import {
  Terminal,
  X,
  RefreshCw,
  Trash2,
  ChevronDown,
  ChevronRight,
  ArrowDownCircle,
  ArrowUpCircle,
  AlertCircle,
  Copy,
  Check,
} from "lucide-react";
import { api } from "../api/client.js";

/**
 * Developer-Panel: zeigt alle ein- und ausgehenden Webhook-Events.
 * Öffnet sich als festes Bottom-Sheet (75vh) über den restlichen Inhalt.
 *
 * Ingress  (▼ IN) : Requests von n8n an POST /api/webhook/ingress
 * Egress   (▲ OUT): Requests vom Backend an den N8N_WEBHOOK_URL
 */
export default function DebugPanel({ onClose }) {
  const [logs, setLogs] = useState([]);
  const [config, setConfig] = useState(null);
  const [loading, setLoading] = useState(true);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [expandedIds, setExpandedIds] = useState(new Set());
  const [filter, setFilter] = useState("all"); // "all" | "ingress" | "egress" | "status_update"
  const listRef = useRef(null);

  async function load() {
    try {
      const data = await api.getDebugLogs();
      setLogs(data.logs || []);
      setConfig(data.config || null);
    } catch (e) {
      console.error("[DebugPanel] load failed:", e);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    if (!autoRefresh) return;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [autoRefresh]);

  // Keyboard: Escape schließt das Panel
  useEffect(() => {
    function onKey(e) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function clearLogs() {
    await api.clearDebugLogs();
    setLogs([]);
    setExpandedIds(new Set());
  }

  function toggleExpand(id) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function expandAll() {
    setExpandedIds(new Set(filtered.map((l) => l.id)));
  }
  function collapseAll() {
    setExpandedIds(new Set());
  }

  const filtered =
    filter === "all" ? logs : logs.filter((l) => l.direction === filter);

  const ingressCount = logs.filter((l) => l.direction === "ingress").length;
  const egressCount = logs.filter((l) => l.direction === "egress").length;
  const statusCount = logs.filter((l) => l.direction === "status_update").length;
  const errorCount = logs.filter((l) => l.error).length;

  return (
    <div className="fixed inset-0 z-50 flex flex-col pointer-events-none">
      {/* Klickbarer Bereich oberhalb → schließt das Panel */}
      <div
        className="flex-1 pointer-events-auto"
        onClick={onClose}
      />

      {/* Das Panel selbst */}
      <div
        className="pointer-events-auto bg-ink-950 text-white flex flex-col
                   shadow-2xl border-t border-ink-700"
        style={{ height: "75vh" }}
      >
        {/* ── Titelleiste ── */}
        <div
          className="shrink-0 flex items-center gap-2 px-4 py-2.5
                     border-b border-ink-800 bg-ink-900"
        >
          <Terminal size={14} className="text-green-400 shrink-0" />
          <span className="font-mono font-semibold text-sm text-white">
            Webhook Log
          </span>

          {/* Statistiken */}
          <span className="text-xs font-mono text-ink-500 ml-1">
            {logs.length} Events
          </span>
          {ingressCount > 0 && (
            <span className="text-[11px] px-1.5 py-0.5 rounded bg-green-900/60 text-green-300 font-mono">
              ▼ {ingressCount} IN
            </span>
          )}
          {egressCount > 0 && (
            <span className="text-[11px] px-1.5 py-0.5 rounded bg-blue-900/60 text-blue-300 font-mono">
              ▲ {egressCount} OUT
            </span>
          )}
          {statusCount > 0 && (
            <span className="text-[11px] px-1.5 py-0.5 rounded bg-yellow-900/60 text-yellow-300 font-mono">
              ● {statusCount} STATUS
            </span>
          )}
          {errorCount > 0 && (
            <span className="text-[11px] px-1.5 py-0.5 rounded bg-red-900/60 text-red-300 font-mono">
              ✕ {errorCount} Fehler
            </span>
          )}

          <div className="flex-1" />

          {/* Filter */}
          <div className="flex items-center gap-1 text-xs font-mono">
            {[
              { id: "all", label: "Alle" },
              { id: "ingress", label: "▼ IN" },
              { id: "egress", label: "▲ OUT" },
              { id: "status_update", label: "● STATUS" },
            ].map((f) => (
              <button
                key={f.id}
                onClick={() => setFilter(f.id)}
                className={
                  "px-2 py-0.5 rounded transition-colors " +
                  (filter === f.id
                    ? "bg-ink-700 text-white"
                    : "text-ink-400 hover:text-ink-200")
                }
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="w-px h-4 bg-ink-700 mx-1" />

          {/* Auto-Refresh */}
          <button
            onClick={() => setAutoRefresh((v) => !v)}
            className={
              "text-xs font-mono px-2 py-0.5 rounded transition-colors " +
              (autoRefresh
                ? "bg-green-900/50 text-green-300"
                : "text-ink-500 hover:text-ink-300")
            }
            title="Auto-Refresh alle 3s"
          >
            <RefreshCw size={11} className={autoRefresh ? "animate-spin" : ""} />
          </button>

          {/* Expand/Collapse all */}
          <button
            onClick={expandAll}
            className="text-xs text-ink-400 hover:text-ink-200 px-1.5 py-0.5 font-mono"
            title="Alle aufklappen"
          >
            ▼▼
          </button>
          <button
            onClick={collapseAll}
            className="text-xs text-ink-400 hover:text-ink-200 px-1.5 py-0.5 font-mono"
            title="Alle zuklappen"
          >
            ▶▶
          </button>

          {/* Aktualisieren */}
          <button
            onClick={load}
            className="text-ink-400 hover:text-ink-200 p-1 rounded"
            title="Jetzt aktualisieren"
          >
            <RefreshCw size={13} />
          </button>

          {/* Löschen */}
          <button
            onClick={clearLogs}
            className="text-ink-400 hover:text-red-400 p-1 rounded"
            title="Log löschen"
          >
            <Trash2 size={13} />
          </button>

          {/* Schließen */}
          <button
            onClick={onClose}
            className="text-ink-400 hover:text-white p-1 rounded ml-1"
            title="Schließen (Esc)"
          >
            <X size={14} />
          </button>
        </div>

        {/* ── Konfigurations-Info ── */}
        {config && (
          <div className="shrink-0 px-4 py-2 bg-ink-900/60 border-b border-ink-800
                          font-mono text-[11px] flex flex-wrap gap-x-4 gap-y-1">
            <span className="text-ink-500">
              Ingress URL:{" "}
              <span className="text-green-400">/api/webhook/ingress</span>
              <span className="text-ink-600 ml-1">(fest, n8n sendet hier hin)</span>
            </span>
            <span className="text-ink-500">
              Egress URL:{" "}
              {config.egress_url ? (
                <span className="text-blue-400 break-all">{config.egress_url}</span>
              ) : (
                <span className="text-red-400 font-semibold">
                  ⚠ nicht konfiguriert – N8N_WEBHOOK_URL in .env setzen!
                </span>
              )}
            </span>
          </div>
        )}

        {/* ── Event-Liste ── */}
        <div ref={listRef} className="flex-1 overflow-auto">
          {loading && logs.length === 0 ? (
            <div className="p-6 text-ink-500 font-mono text-xs text-center">
              Lade…
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <Terminal size={24} className="mx-auto text-ink-700" />
              <p className="text-ink-500 font-mono text-xs">
                Noch keine Events.
              </p>
              <p className="text-ink-600 font-mono text-[11px]">
                Sende einen Webhook an{" "}
                <span className="text-green-500">
                  POST /api/webhook/ingress
                </span>
              </p>
            </div>
          ) : (
            <div className="divide-y divide-ink-800">
              {filtered.map((log) => (
                <LogEntry
                  key={log.id}
                  log={log}
                  expanded={expandedIds.has(log.id)}
                  onToggle={() => toggleExpand(log.id)}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const DIR_CONFIG = {
  ingress:       { label: "IN",     color: "text-green-400",  border: "border-l-green-600",  icon: ArrowDownCircle },
  egress:        { label: "OUT",    color: "text-blue-400",   border: "border-l-blue-600",   icon: ArrowUpCircle },
  status_update: { label: "STATUS", color: "text-yellow-400", border: "border-l-yellow-600", icon: null },
};

function LogEntry({ log, expanded, onToggle }) {
  const dir = DIR_CONFIG[log.direction] || DIR_CONFIG.egress;
  const hasError = !!log.error;
  const Icon = dir.icon;

  // Status-Badge für status_update Events
  const statusVal = log.payload?.status;
  const statusColor =
    statusVal === "approved"
      ? "bg-green-900/50 text-green-300"
      : statusVal === "needs_revision"
      ? "bg-yellow-900/50 text-yellow-300"
      : "bg-ink-800 text-ink-300";

  return (
    <div className={"border-l-2 " + (hasError ? "border-l-red-500" : dir.border)}>
      {/* ── Zusammenfassungszeile (klickbar) ── */}
      <button
        className="w-full px-3 py-2 flex items-center gap-2 text-left
                   hover:bg-ink-900 transition-colors font-mono text-xs"
        onClick={onToggle}
      >
        {/* Richtungs-Icon */}
        {Icon ? (
          <Icon size={13} className={"shrink-0 " + dir.color} />
        ) : (
          <span className={"shrink-0 text-[11px] font-bold " + dir.color}>●</span>
        )}

        {/* Label */}
        <span className={"shrink-0 font-bold text-[11px] w-12 " + dir.color}>
          {dir.label}
        </span>

        {/* Timestamp – vollständig */}
        <span className="text-ink-400 shrink-0">{fmtDateTime(log.timestamp)}</span>

        {/* Status-Badge (für status_update) */}
        {statusVal && (
          <span className={"shrink-0 text-[11px] px-1.5 py-0.5 rounded " + statusColor}>
            {statusVal}
          </span>
        )}

        {/* HTTP Status (Egress) */}
        {log.http_status != null && (
          <span
            className={
              "shrink-0 text-[11px] px-1 rounded " +
              (log.http_status < 300
                ? "bg-green-900/50 text-green-300"
                : "bg-red-900/50 text-red-300")
            }
          >
            HTTP {log.http_status}
          </span>
        )}

        {/* Fehler-Badge */}
        {hasError && (
          <span className="shrink-0 flex items-center gap-1 text-red-400 text-[11px]">
            <AlertCircle size={11} />
            {log.error.length > 60 ? log.error.slice(0, 60) + "…" : log.error}
          </span>
        )}

        {/* Detail / Item-ID */}
        {!hasError && log.result?.detail && (
          <span className="text-ink-400 text-[11px]">{log.result.detail}</span>
        )}
        {log.result?.id && (
          <span className="text-ink-500 text-[11px]">
            id={String(log.result.id).slice(0, 8)}…
          </span>
        )}
        {log.payload?.id && !log.result?.id && (
          <span className="text-ink-500 text-[11px]">
            item={String(log.payload.id).slice(0, 8)}…
          </span>
        )}

        {/* Ziel-URL (Egress) */}
        {log.direction !== "ingress" && log.url && (
          <span className="flex-1 min-w-0 truncate text-ink-500 text-[11px]">
            → {log.url}
          </span>
        )}

        <div className="flex-1" />

        {/* Expand-Indicator */}
        {expanded ? (
          <ChevronDown size={12} className="shrink-0 text-ink-600" />
        ) : (
          <ChevronRight size={12} className="shrink-0 text-ink-600" />
        )}
      </button>

      {/* ── Aufgeklappter JSON-Bereich ── */}
      {expanded && (
        <div className="px-4 pb-3 pt-1 space-y-2 bg-ink-950">
          <JsonBlock label="Payload" data={log.payload} color="text-green-300" />
          {log.result && (
            <JsonBlock label="Response" data={log.result} color="text-blue-300" />
          )}
          {log.error && (
            <div>
              <span className="text-[10px] uppercase tracking-widest text-red-500">
                Fehler
              </span>
              <pre className="mt-1 bg-red-950/40 rounded p-2 text-red-300 text-[11px] leading-relaxed whitespace-pre-wrap border border-red-900/40">
                {log.error}
              </pre>
            </div>
          )}
          {log.url && (
            <div className="text-[11px] text-ink-500 font-mono">
              URL: <span className="text-ink-300">{log.url}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function JsonBlock({ label, data, color }) {
  const [copied, setCopied] = useState(false);
  const json = JSON.stringify(data, null, 2);

  function copy() {
    navigator.clipboard?.writeText(json);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div>
      <div className="flex items-center gap-2 mb-1">
        <span className="text-[10px] uppercase tracking-widest text-ink-500">
          {label}
        </span>
        <button
          onClick={copy}
          className="text-ink-600 hover:text-ink-300 transition-colors"
          title="JSON kopieren"
        >
          {copied ? (
            <Check size={11} className="text-green-400" />
          ) : (
            <Copy size={11} />
          )}
        </button>
      </div>
      <pre
        className={
          "bg-ink-900 rounded p-3 overflow-auto max-h-72 text-[11px] leading-relaxed " +
          color
        }
      >
        {json}
      </pre>
    </div>
  );
}

function fmtDateTime(iso) {
  if (!iso) return "—";
  try {
    const d = new Date(iso);
    return d.toLocaleString("de-DE", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return iso;
  }
}
