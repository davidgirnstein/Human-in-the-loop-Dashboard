import { Filter, X, RefreshCw } from "lucide-react";
import { statusLabel } from "../lib/format.js";

/**
 * Sticky Filter-Bar oben im Dashboard.
 * Mobile: Bricht in zwei Zeilen um. Desktop: einzeilig.
 */
export default function FilterBar({
  filters,
  setFilters,
  facets,
  onRefresh,
  total,
}) {
  const clear = () =>
    setFilters({ status: "", type: "", platform: "", project: "" });

  const active = Object.values(filters).some(Boolean);

  return (
    <div className="sticky top-0 z-10 bg-ink-50/90 backdrop-blur
                    border-b border-ink-200 px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-2 text-ink-700 font-medium">
          <Filter size={16} />
          <span className="hidden sm:inline">Filter</span>
        </div>

        <Select
          value={filters.status}
          onChange={(v) => setFilters({ ...filters, status: v })}
          placeholder="Status"
          options={(facets?.statuses || []).map((s) => ({
            value: s, label: statusLabel(s),
          }))}
        />
        <Select
          value={filters.type}
          onChange={(v) => setFilters({ ...filters, type: v })}
          placeholder="Type"
          options={(facets?.types || []).map((x) => ({ value: x, label: x }))}
        />
        <Select
          value={filters.platform}
          onChange={(v) => setFilters({ ...filters, platform: v })}
          placeholder="Plattform"
          options={(facets?.platforms || []).map((x) => ({ value: x, label: x }))}
        />
        <Select
          value={filters.project}
          onChange={(v) => setFilters({ ...filters, project: v })}
          placeholder="Projekt"
          options={(facets?.projects || []).map((x) => ({ value: x, label: x }))}
        />

        {active && (
          <button onClick={clear} className="btn-ghost" title="Filter zurücksetzen">
            <X size={14} />
            <span className="hidden sm:inline">Reset</span>
          </button>
        )}

        <div className="flex-1" />

        <div className="text-sm text-ink-500 mr-2">
          {total ?? 0} Items
        </div>
        <button onClick={onRefresh} className="btn-ghost" title="Neu laden">
          <RefreshCw size={14} />
          <span className="hidden sm:inline">Refresh</span>
        </button>
      </div>
    </div>
  );
}

function Select({ value, onChange, placeholder, options }) {
  return (
    <select
      className="select max-w-[180px] w-auto"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">{placeholder}</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>{o.label}</option>
      ))}
    </select>
  );
}
