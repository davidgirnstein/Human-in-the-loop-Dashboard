/**
 * API-Client. Zentrale Stelle für alle Backend-Calls.
 * Passe hier die URL-Struktur an, wenn sich Endpunkte ändern – das Frontend
 * nutzt NUR diese Funktionen.
 */

// Vite injiziert VITE_API_BASE_URL zum Build-Zeitpunkt.
// Leerer String = Same-Origin (empfohlen, weil der Frontend-Nginx /api/* zum
// Backend-Container proxied). Absolute URL nur nötig wenn die API tatsächlich
// auf einem fremden Host läuft.
const _raw_api_base = import.meta.env.VITE_API_BASE_URL;
const API_BASE =
  _raw_api_base === undefined ? "http://localhost:8000" : _raw_api_base;

// Media wird ebenfalls vom Frontend-Nginx direkt ausgeliefert (same-origin).
const MEDIA_BASE =
  import.meta.env.VITE_MEDIA_BASE_URL ?? "/media";

async function request(path, { method = "GET", body, params } = {}) {
  let url = `${API_BASE}${path}`;
  if (params) {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== "") qs.append(k, v);
    });
    const q = qs.toString();
    if (q) url += `?${q}`;
  }

  const headers = { Accept: "application/json" };
  if (body) headers["Content-Type"] = "application/json";

  const res = await fetch(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    // WICHTIG bei Cloudflare Access (oder anderen Cookie-basierten Auth-Layern
    // vor der API): Cookies müssen bei jedem Request an die API-Subdomain
    // mitgeschickt werden – sonst kommt die CF-Login-Seite als HTML zurück.
    credentials: "include",
    // Kein Caching – sonst liefert der Browser im Offline-Fall alte HTML-Responses
    cache: "no-store",
  });

  // Erst den Body als TEXT lesen. Dann versuchen, als JSON zu parsen.
  // Wenn das fehlschlägt, wissen wir GENAU was wirklich kam (HTML? leer? Redirect?).
  const rawText = await res.text();

  // Wenn API HTML statt JSON zurückgibt → Cloudflare-/Proxy-Interstitial.
  // Das passiert selbst bei HTTP 200, deshalb VOR dem ok-Check prüfen.
  const contentType = res.headers.get("content-type") || "";
  const looksLikeHtml =
    rawText.trimStart().startsWith("<") ||
    contentType.includes("text/html");

  if (looksLikeHtml) {
    console.error(
      "[API] Non-JSON response (likely Cloudflare Access / Proxy login):",
      { url, status: res.status, contentType }
    );
    console.error("Raw Response:", rawText.substring(0, 500));
    throw new Error(
      `API ${res.status}: Non-JSON response (Cloudflare Access?). ` +
      `Prüfe ob die API-Subdomain öffentlich freigeschaltet ist oder ` +
      `ob der Browser die CF_Authorization-Cookies mitsendet.`
    );
  }

  let data = null;
  if (rawText.length > 0) {
    try {
      data = JSON.parse(rawText);
    } catch (parseErr) {
      console.error(
        "[API] JSON parse failed for", url,
        "status=", res.status, "contentType=", contentType
      );
      console.error("Raw Response:", rawText.substring(0, 500));
      throw new Error(
        `API ${res.status}: ungültiges JSON (${parseErr.message})`
      );
    }
  }

  if (!res.ok) {
    const detail =
      (data && (data.detail || data.message)) || res.statusText;
    throw new Error(`API ${res.status}: ${detail}`);
  }

  return data;
}

export const api = {
  // ---- Items ---------------------------------------------------------------
  listItems: (filters = {}) => request("/api/items", { params: filters }),
  getItem: (id) => request(`/api/items/${id}`),
  facets: () => request("/api/items/_meta/facets"),

  // generationModel: optionales KI-Modell für die nächste Generierungsstufe.
  // Wird bei Approve an n8n weitergereicht. Optionen: "gemini" | "local" | "claude"
  updateStatus: (id, status, generationModel = null) =>
    request(`/api/items/${id}/status`, {
      method: "PATCH",
      body: {
        status,
        ...(generationModel ? { generation_model: generationModel } : {}),
      },
    }),

  // Manuelles Verschieben in/aus dem Archive.
  // Auto-Archive macht der Backend-Job nach 48h approved.
  setArchived: (id, archived) =>
    request(`/api/items/${id}/archive`, {
      method: "PATCH",
      body: { archived },
    }),

  addComment: (id, { text, timestamp_sec = null, author = "reviewer" }) =>
    request(`/api/items/${id}/comments`, {
      method: "POST",
      body: { text, timestamp_sec, author },
    }),

  // Manuelles Überschreiben einzelner Metadata-Felder durch den Reviewer.
  // Nur die gesendeten Keys werden gemergt – restliche Felder bleiben erhalten.
  updateMetadata: (id, metadata) =>
    request(`/api/items/${id}/metadata`, {
      method: "PATCH",
      body: { metadata },
    }),

  deleteItem: (id) => request(`/api/items/${id}`, { method: "DELETE" }),

  // ---- Developer Debug Log ------------------------------------------------
  getDebugLogs: () => request("/api/debug/logs"),
  clearDebugLogs: () => request("/api/debug/logs", { method: "DELETE" }),
};

/**
 * Baut eine vollständige Media-URL aus file_path.
 * file_path ist relativ, z.B. "tiktok/abc.mp4" -> /media/tiktok/abc.mp4
 */
export function mediaUrl(filePath) {
  if (!filePath) return null;
  const clean = filePath.replace(/^\/+/, "");
  return `${MEDIA_BASE}/${clean}`;
}

/**
 * Download-URL für eine bestimmte Item-Version.
 * Wird vom Backend ausgeliefert (FileResponse mit attachment-Header).
 * Funktioniert auch noch wenn die Datei AUF DEM PFAD nicht mehr direkt
 * statisch erreichbar wäre (z.B. weil HEAD eine neuere Datei zeigt).
 */
export function versionFileUrl(itemId, version) {
  return `${API_BASE}/api/items/${itemId}/versions/${version}/file`;
}
