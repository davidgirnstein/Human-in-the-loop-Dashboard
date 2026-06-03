import { useEffect, useState } from "react";
import { Sparkles, UserRound, Terminal } from "lucide-react";
import Dashboard from "./components/Dashboard.jsx";
import DebugPanel from "./components/DebugPanel.jsx";
import ItemDetail from "./components/ItemDetail.jsx";

const DEFAULT_DASHBOARD_FILTERS = {
  status: "",
  type: "",
  platform: "",
  project: "",
};

function loadStoredFilters() {
  try {
    const raw = window.sessionStorage?.getItem("dashboard_filters");
    if (raw) return { ...DEFAULT_DASHBOARD_FILTERS, ...JSON.parse(raw) };
  } catch { /* ok */ }
  return DEFAULT_DASHBOARD_FILTERS;
}

function loadStoredTab() {
  try {
    const t = window.sessionStorage?.getItem("dashboard_tab");
    if (t === "active" || t === "archive") return t;
  } catch { /* ok */ }
  return "active";
}

/**
 * Root-App. Simple Zwei-Views-Navigation (Dashboard <-> Detail).
 * Bewusst KEIN Router: bleibt leichtgewichtig und lokal.
 *
 * Author-Name wird lokal gehalten (in-memory) – bei Reload einfach neu eingeben.
 * Für einen Mehrbenutzer-Case mit Auth: Hier einen Login-Context einbauen.
 */
export default function App() {
  const [openId, setOpenId] = useState(null);
  const [author, setAuthor] = useState("reviewer");
  const [showDebug, setShowDebug] = useState(false);
  const [dashboardTab, setDashboardTab] = useState(loadStoredTab);
  const [dashboardFilters, setDashboardFilters] = useState(loadStoredFilters);
  const [dashboardRefreshKey, setDashboardRefreshKey] = useState(0);

  function setDashboardTabPersisted(tab) {
    setDashboardTab(tab);
    try { window.sessionStorage?.setItem("dashboard_tab", tab); } catch { /* ok */ }
  }

  function setDashboardFiltersPersisted(filters) {
    setDashboardFilters(filters);
    try {
      window.sessionStorage?.setItem("dashboard_filters", JSON.stringify(filters));
    } catch { /* ok */ }
  }

  function closeDetail() {
    setOpenId(null);
    setDashboardRefreshKey((k) => k + 1);
  }

  useEffect(() => {
    // minimaler Author-Prompt beim ersten Load (einfach, transparent)
    const stored = window.sessionStorage?.getItem("reviewer_name");
    if (stored) setAuthor(stored);
  }, []);

  function setAuthorPersisted(v) {
    setAuthor(v);
    try { window.sessionStorage?.setItem("reviewer_name", v); } catch { /* ok */ }
  }

  return (
    <div className="h-full flex flex-col bg-ink-50">
      {/* Header */}
      <header className="shrink-0 bg-ink-950 text-white px-4 py-3
                         flex items-center gap-3">
        <div className="flex items-center gap-2 font-semibold tracking-tight">
          <Sparkles size={18} className="text-accent" />
          <span>AI Review</span>
          <span className="text-ink-400 font-normal">Dashboard</span>
        </div>
        <div className="flex-1" />
        {/* Developer Webhook Log */}
        <button
          onClick={() => setShowDebug((v) => !v)}
          className={
            "p-1.5 rounded transition-colors " +
            (showDebug
              ? "text-green-400 bg-ink-800"
              : "text-ink-500 hover:text-ink-200")
          }
          title="Webhook Log öffnen / schließen"
        >
          <Terminal size={15} />
        </button>
        <label className="flex items-center gap-2 text-sm">
          <UserRound size={14} className="text-ink-300" />
          <input
            value={author}
            onChange={(e) => setAuthorPersisted(e.target.value)}
            className="bg-ink-900 border border-ink-800 rounded px-2 py-1
                       text-sm text-white placeholder-ink-500
                       focus:outline-none focus:border-accent
                       w-28 sm:w-40"
            placeholder="Dein Name"
          />
        </label>
      </header>

      {/* Inhalt – Dashboard bleibt gemountet, damit Filter/Tab erhalten bleiben */}
      <div className="flex-1 min-h-0 relative overflow-hidden">
        <div
          className={openId ? "hidden" : "h-full"}
          aria-hidden={!!openId}
        >
          <Dashboard
            onOpenItem={setOpenId}
            tab={dashboardTab}
            setTab={setDashboardTabPersisted}
            filters={dashboardFilters}
            setFilters={setDashboardFiltersPersisted}
            refreshKey={dashboardRefreshKey}
          />
        </div>
        {openId && (
          <div className="absolute inset-0 z-10 h-full min-h-0 overflow-auto bg-ink-50">
            <ItemDetail
              itemId={openId}
              author={author}
              onBack={closeDetail}
              onChanged={() => setDashboardRefreshKey((k) => k + 1)}
            />
          </div>
        )}
      </div>

      {/* Developer Webhook Log Panel */}
      {showDebug && <DebugPanel onClose={() => setShowDebug(false)} />}
    </div>
  );
}
