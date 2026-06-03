/**
 * Kleine Format-Helfer. Bewusst minimalistisch – keine moment.js-Abhängigkeit.
 */

export function formatTimestamp(sec) {
  if (sec == null || isNaN(sec)) return "";
  const s = Math.floor(sec % 60).toString().padStart(2, "0");
  const m = Math.floor(sec / 60).toString().padStart(2, "0");
  return `${m}:${s}`;
}

export function formatDateTime(iso) {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    return d.toLocaleString(undefined, {
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function statusLabel(status) {
  switch (status) {
    case "pending_review":  return "Pending";
    case "approved":        return "Freigegeben";
    case "needs_revision":  return "Revision";
    default:                return status;
  }
}

export function statusClass(status) {
  switch (status) {
    case "pending_review":  return "chip-pending";
    case "approved":        return "chip-approved";
    case "needs_revision":  return "chip-revision";
    default:                return "chip";
  }
}
