import { useCallback, useEffect, useState } from "react";
import { LayoutGrid, AlertTriangle, Inbox, Archive } from "lucide-react";
import { api } from "../api/client.js";
import FilterBar from "./FilterBar.jsx";
import ItemCard from "./ItemCard.jsx";

/**
 * Haupt-Dashboard mit Filter-Bar und Grid-Ansicht.
 *
 * Zwei Tabs:
 *   - "Active"  -> archived=false  (alles Frische, inkl. pending_review,
 *                  approved < 48h und needs_revision)
 *   - "Archive" -> archived=true   (auto-archiviert nach 48h approved oder
 *                  manuell verschoben)
 */
const TABS = [
  { key: "active", label: "Active", icon: Inbox, archived: false },
  { key: "archive", label: "Archive", icon: Archive, archived: true },
];

export default function Dashboard({
  onOpenItem,
  tab,
  setTab,
  filters,
  setFilters,
  refreshKey = 0,
}) {
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState({ active: null, archive: null });
  const [facets, setFacets] = useState(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);

  const archivedFlag = TABS.find((t) => t.key === tab).archived;

  const load = useCallback(async () => {
    setLoading(true);
    setErr("");
    try {
      const queryFilters = { ...filters, archived: archivedFlag };
      const data = await api.listItems(queryFilters);
      setItems(data.items);
      setTotal(data.total);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [filters, archivedFlag]);

  // Counter für die Tab-Badges (unabhängig vom aktuellen Tab).
  // Schlanker eigener Aufruf mit limit=1 – wir wollen nur das `total`.
  const loadCounts = useCallback(async () => {
    try {
      const [act, arc] = await Promise.all([
        api.listItems({ archived: false, limit: 1 }),
        api.listItems({ archived: true, limit: 1 }),
      ]);
      setCounts({ active: act.total, archive: arc.total });
    } catch {
      /* still nur kosmetisch */
    }
  }, []);

  useEffect(() => { load(); }, [load, refreshKey]);
  useEffect(() => { loadCounts(); }, [loadCounts, total]);

  // Facets einmalig + nach Refresh neu laden
  useEffect(() => {
    api.facets().then(setFacets).catch(() => { /* ignorieren */ });
  }, [total]);

  return (
    <div className="h-full flex flex-col">
      {/* --- Tabs --- */}
      <nav className="px-4 pt-4 flex items-center gap-1 border-b border-ink-100">
        {TABS.map((t) => {
          const Icon = t.icon;
          const isActive = tab === t.key;
          const count = counts[t.key];
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={
                "px-4 py-2 -mb-px flex items-center gap-2 border-b-2 " +
                "text-sm font-medium transition-colors " +
                (isActive
                  ? "border-ink-900 text-ink-900"
                  : "border-transparent text-ink-500 hover:text-ink-700")
              }
              aria-current={isActive ? "page" : undefined}
            >
              <Icon size={16} />
              <span>{t.label}</span>
              {count !== null && count !== undefined && (
                <span
                  className={
                    "ml-1 inline-flex items-center justify-center " +
                    "min-w-[20px] h-5 px-1.5 rounded-full text-[11px] " +
                    (isActive
                      ? "bg-ink-900 text-white"
                      : "bg-ink-100 text-ink-600")
                  }
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <FilterBar
        filters={filters}
        setFilters={setFilters}
        facets={facets}
        total={total}
        onRefresh={load}
      />

      <main className="flex-1 overflow-auto p-4">
        {err && (
          <div className="card p-4 mb-4 text-danger flex items-center gap-2">
            <AlertTriangle size={16} /> {err}
          </div>
        )}

        {loading && items.length === 0 && (
          <div className="text-ink-500 text-sm">Lade…</div>
        )}

        {!loading && items.length === 0 && !err && (
          <div className="card p-8 flex flex-col items-center gap-2 text-ink-500">
            <LayoutGrid size={32} />
            <p className="font-medium text-ink-700">
              {tab === "archive"
                ? "Archiv ist leer."
                : "Keine Items gefunden."}
            </p>
            <p className="text-xs text-center">
              {tab === "archive"
                ? "Approved Items werden nach 48h automatisch hierhin verschoben."
                : (
                    <>
                      Lass n8n etwas an{" "}
                      <code>POST /api/webhook/ingress</code> senden,
                      oder entferne Filter.
                    </>
                  )}
            </p>
          </div>
        )}

        <div className="grid gap-3
                        grid-cols-1 sm:grid-cols-2 md:grid-cols-3
                        lg:grid-cols-4 xl:grid-cols-5">
          {items.map((it) => (
            <ItemCard
              key={it.id}
              item={it}
              onClick={() => onOpenItem(it.id)}
            />
          ))}
        </div>
      </main>
    </div>
  );
}
