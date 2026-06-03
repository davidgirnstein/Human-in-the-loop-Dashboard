import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  RotateCcw,
  Copy,
  Trash2,
  History,
  Download,
  Archive as ArchiveIcon,
  ArchiveRestore,
  Pencil,
  X,
  Layers,
  ChevronDown,
  ChevronRight,
  MessageSquare,
} from "lucide-react";
import { api, versionFileUrl, mediaUrl } from "../api/client.js";
import MediaRenderer from "./MediaRenderer.jsx";
import CommentPanel from "./CommentPanel.jsx";
import { formatDateTime, statusClass, statusLabel } from "../lib/format.js";

// Metadata-Keys, die als bearbeitbarer "Textinhalt" gelten.
// Reihenfolge bestimmt, welcher Key für type="text"-Items ohne Datei
// als primäres Feld erkannt wird. Auch für Stufen-Timeline-Previews genutzt.
const CONTENT_KEYS = [
  "tweet_text",
  "post_text",
  "caption",
  "content",
  "description",
  "text",
  "body",
  "message",
  "script",
  "prompt",
  "video_idea",
  "idea",
];

// KI-Modelle für die Generierung der nächsten Stufe.
// Wird beim Approve an n8n weitergegeben.
const AI_MODELS = [
  { id: "gemini", label: "Gemini" },
  { id: "local", label: "Local" },
  { id: "claude", label: "Claude" },
];

/**
 * Detail/Review-Modus. Zwei-Spalten auf Desktop, gestapelt auf Mobile.
 * Links: Media + Metadaten + Versions-Switcher,  Rechts: Kommentare.
 *
 * Versionierung-UX:
 *   - Standardmäßig wird die HEAD (neueste) Version angezeigt.
 *   - Über die Versions-Liste kann eine ältere Version eingesehen werden;
 *     dann wird der Player/das Bild auf die alte Datei umgeschaltet.
 *   - "Freigeben"/"Revision" wirkt IMMER auf die HEAD – das ist intentional,
 *     alte Versionen sind nur Read-Only-Archiv.
 *   - Bei Bild/Video kann eine ältere Version per Direkt-Download exportiert
 *     werden (auch wenn schon eine neuere existiert).
 */
export default function ItemDetail({ itemId, onBack, onChanged, author }) {
  const [item, setItem] = useState(null);
  const [err, setErr] = useState("");
  const [savingStatus, setSavingStatus] = useState(false);
  const [savingArchive, setSavingArchive] = useState(false);
  // null = HEAD anzeigen. Sonst eine konkrete Versions-Nummer aus item.versions.
  const [selectedVersion, setSelectedVersion] = useState(null);
  const mediaRef = useRef(null);

  // Manuelle Text-Bearbeitung
  const [editMode, setEditMode] = useState(false);
  const [editedText, setEditedText] = useState("");       // für type="text" ohne Datei
  const [editedMetaFields, setEditedMetaFields] = useState({}); // für caption, tweet_text, …
  const [savingEdit, setSavingEdit] = useState(false);

  // KI-Modell für die nächste Generierungsstufe (wird beim Approve übermittelt)
  const [selectedModel, setSelectedModel] = useState("gemini");

  async function load() {
    try {
      setErr("");
      const data = await api.getItem(itemId);
      setItem(data);
      // Beim Laden immer auf HEAD positionieren
      setSelectedVersion(null);
    } catch (e) {
      setErr(e.message);
    }
  }

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [itemId]);

  // Welche "Sicht" wird gerade angezeigt? (HEAD oder ein älterer Snapshot)
  // Ein Snapshot enthält den KOMPLETTEN Stand jener Version:
  //   type, platform, project, file_path, metadata (mit tweet_text /
  //   source_url / timestamp / prompt etc.), status zum Zeitpunkt des
  //   Snapshots, created_at.
  const viewedVersion = useMemo(() => {
    if (!item) return null;
    const headVersion = normalizeVersionNumber(item.version) ?? 1;
    const selected = normalizeVersionNumber(selectedVersion);
    if (selected === null || selected === headVersion) {
      // HEAD-Sicht
      return {
        version: headVersion,
        type: item.type,
        platform: item.platform,
        project: item.project,
        file_path: item.file_path,
        metadata: item.metadata || {},
        status: item.status,
        created_at: item.updated_at,
        isHead: true,
      };
    }
    const snap = (item.versions || []).find(
      (v) => versionEquals(v.version, selected)
    );
    if (!snap) {
      return {
        version: headVersion,
        type: item.type,
        platform: item.platform,
        project: item.project,
        file_path: item.file_path,
        metadata: item.metadata || {},
        status: item.status,
        created_at: item.updated_at,
        isHead: true,
      };
    }
    return { ...normalizeVersionSnapshot(snap), isHead: false };
  }, [item, selectedVersion]);

  // Pseudo-Item für den Renderer/Comment-Panel: spiegelt JEDES Feld
  // der gewählten Version – damit Tweet-Text, Quelle, Plattform, Project
  // und Metadaten im Detail-View sich wirklich auf den Stand dieser
  // Version aktualisieren, nicht nur die Datei.
  const viewedItem = useMemo(() => {
    if (!item || !viewedVersion) return null;
    return {
      ...item,
      type: viewedVersion.type ?? item.type,
      platform: viewedVersion.platform ?? item.platform,
      project: viewedVersion.project ?? item.project,
      file_path: viewedVersion.file_path ?? null,
      metadata: viewedVersion.metadata || {},
    };
  }, [item, viewedVersion]);

  // Kann der Haupttext direkt im Renderer bearbeitet werden?
  // Nur wenn: type="text", kein file_path (Text kommt aus Metadata, nicht Datei).
  const canEditInline = viewedItem?.type === "text" && !viewedItem?.file_path;

  // Metadata-Keys, die als Textinhalt im ContentTextPanel angezeigt/bearbeitet
  // werden sollen (für Bild/Video/Audio-Items mit caption, tweet_text, …).
  const textMetaKeys = useMemo(() => {
    if (!viewedItem?.metadata) return [];
    return CONTENT_KEYS.filter(
      (k) =>
        typeof viewedItem.metadata[k] === "string" &&
        viewedItem.metadata[k].length > 0,
    );
  }, [viewedItem]);

  // ContentTextPanel zeigen wenn:
  //   - canEditInline = false (d.h. NICHT type=text ohne Datei), UND
  //   - es bekannte Textinhalt-Felder in Metadata gibt.
  // Für type="text" ohne Datei übernimmt der Inline-Editor im MediaRenderer.
  const showContentPanel = !canEditInline && textMetaKeys.length > 0;

  // MetadataBlock: alle Felder editierbar AUSSER denen, die bereits im
  // ContentTextPanel oder Inline-Editor sichtbar/bearbeitbar sind.
  // So gibt es keine doppelten Edit-Felder für denselben Key.
  const metaSkipKeys = useMemo(() => {
    if (canEditInline) return new Set(CONTENT_KEYS); // Inline-Editor übernimmt diese
    if (showContentPanel) return new Set(textMetaKeys); // ContentTextPanel übernimmt diese
    return new Set();
  }, [canEditInline, showContentPanel, textMetaKeys]);

  // Kommentare werden HART nach Version gefiltert: ein Kommentar gehört
  // genau zu der Version, in der er erstellt wurde. Pre-Versioning-Daten
  // (ohne `version` im Eintrag) werden ausschließlich auf der HEAD-Sicht
  // gezeigt, weil wir nicht zuordnen können, zu welchem Snapshot sie gehören.
  const visibleComments = useMemo(() => {
    if (!item || !viewedVersion) return [];
    const all = item.comments || [];
    return all.filter((c) => {
      if (c.version == null) {
        // Legacy-Kommentar ohne Version → nur auf HEAD anzeigen.
        return viewedVersion.isHead;
      }
      return versionEquals(c.version, viewedVersion.version);
    });
  }, [item, viewedVersion]);

  const hasTimeline =
    viewedItem?.type === "video" || viewedItem?.type === "audio";

  async function setStatus(newStatus, generationModel = null) {
    setSavingStatus(true);
    try {
      const updated = await api.updateStatus(itemId, newStatus, generationModel);
      setItem(updated);
      onChanged?.(updated);
    } catch (e) {
      setErr(e.message);
    } finally {
      setSavingStatus(false);
    }
  }

  async function submitComment(payload) {
    const updated = await api.addComment(itemId, { ...payload, author });
    setItem(updated);
    onChanged?.(updated);
  }

  async function toggleArchive() {
    setSavingArchive(true);
    try {
      const updated = await api.setArchived(itemId, !item.archived);
      setItem(updated);
      onChanged?.(updated);
    } catch (e) {
      setErr(e.message);
    } finally {
      setSavingArchive(false);
    }
  }

  function startEdit() {
    const meta = viewedItem?.metadata || {};

    if (canEditInline) {
      const text =
        CONTENT_KEYS.map((k) => meta[k]).find((v) => typeof v === "string") ?? "";
      setEditedText(text);
    }

    // Alle Metadata-Felder für Bearbeitung laden – Typen als Strings
    // (Booleans bleiben boolean für das Toggle-Widget)
    const fields = {};
    Object.entries(meta).forEach(([k, v]) => {
      if (canEditInline && CONTENT_KEYS.includes(k)) return; // via Inline-Editor
      if (v === null || v === undefined) {
        fields[k] = "";
      } else if (typeof v === "boolean") {
        fields[k] = v; // Boolean bleibt boolean (Toggle)
      } else if (typeof v === "object") {
        fields[k] = JSON.stringify(v, null, 2); // Array/Objekt als JSON-String
      } else {
        fields[k] = String(v); // number/string → string
      }
    });
    setEditedMetaFields(fields);
    setEditMode(true);
  }

  function cancelEdit() {
    setEditMode(false);
    setEditedText("");
    setEditedMetaFields({});
  }

  async function saveEdit() {
    setSavingEdit(true);
    try {
      const originalMeta = viewedItem?.metadata || {};
      const patch = {};

      // Inline-Text (type=text ohne Datei)
      if (canEditInline) {
        const activeKey =
          CONTENT_KEYS.find((k) => originalMeta[k] !== undefined) ?? "text";
        patch[activeKey] = editedText;
      }

      // Alle anderen Felder — Typen zurück-konvertieren
      Object.entries(editedMetaFields).forEach(([k, v]) => {
        const orig = originalMeta[k];
        if (typeof orig === "boolean" || typeof v === "boolean") {
          // Boolean bleibt boolean (Toggle gibt direkt boolean)
          patch[k] = v === true || v === "true";
        } else if (typeof orig === "number") {
          const n = Number(v);
          patch[k] = Number.isFinite(n) ? n : v;
        } else if (orig !== null && typeof orig === "object") {
          // JSON-String zurück parsen
          try {
            patch[k] = JSON.parse(v);
          } catch {
            patch[k] = v; // Fallback: als String speichern
          }
        } else {
          patch[k] = v;
        }
      });

      if (Object.keys(patch).length > 0) {
        const updated = await api.updateMetadata(itemId, patch);
        setItem(updated);
        onChanged?.(updated);
      }
      setEditMode(false);
      setEditedText("");
      setEditedMetaFields({});
    } catch (e) {
      setErr(e.message);
    } finally {
      setSavingEdit(false);
    }
  }

  async function doDelete() {
    if (!confirm("Wirklich löschen? Das kann nicht rückgängig gemacht werden.")) return;
    await api.deleteItem(itemId);
    onBack?.();
  }

  if (err) {
    return (
      <div className="p-6 text-danger">
        <button onClick={onBack} className="btn-ghost mb-4">
          <ArrowLeft size={14} /> Zurück
        </button>
        Fehler: {err}
      </div>
    );
  }
  if (!item || !viewedItem) {
    return <div className="p-6 text-ink-500">Lade…</div>;
  }

  const headVersion = normalizeVersionNumber(item.version) ?? 1;
  const versionsOlderFirst = (item.versions || [])
    .map(normalizeVersionSnapshot)
    .filter((v) => normalizeVersionNumber(v.version) !== null);
  // Newest first für Anzeige: HEAD oben + reverse versions
  const allVersionsNewestFirst = [
    {
      version: headVersion,
      type: item.type,
      file_path: item.file_path,
      metadata: item.metadata || {},
      created_at: item.updated_at,
      isHead: true,
    },
    ...[...versionsOlderFirst].reverse().map((v) => ({ ...v, isHead: false })),
  ];

  const showingHead = viewedVersion?.isHead ?? true;

  return (
    <div className="p-4 lg:p-6 max-w-[1400px] mx-auto">
      {/* Topbar */}
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <button onClick={onBack} className="btn-ghost">
          <ArrowLeft size={14} /> Zurück
        </button>
        <span className={statusClass(item.status)}>{statusLabel(item.status)}</span>
        <span className="text-xs text-ink-500">
          {item.type} · {item.platform} · {item.project}
        </span>
        {item.multi_step && (
          <span
            className="inline-flex items-center gap-1 text-xs font-medium
                       px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200"
            title={`Mehrstufen-Workflow · ${(item.steps || []).length} abgeschlossene Stufe(n)`}
          >
            <Layers size={12} /> Stufe {item.step}
          </span>
        )}
        {item.callback_url && (
          <span
            className="inline-flex items-center gap-1 text-xs font-medium
                       px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 max-w-[240px] truncate"
            title={`Egress → ${item.callback_url}`}
          >
            ↩ {item.callback_url.replace(/^https?:\/\/[^/]+\/webhook\//, "")}
          </span>
        )}
        {headVersion > 1 && (
          <span
            className="inline-flex items-center gap-1 text-xs font-medium
                       px-2 py-0.5 rounded-full bg-ink-100 text-ink-700"
            title="Revisionen innerhalb dieser Stufe"
          >
            <History size={12} /> v{headVersion}
          </span>
        )}
        {item.archived && (
          <span
            className="inline-flex items-center gap-1 text-xs font-medium
                       px-2 py-0.5 rounded-full bg-ink-200 text-ink-700"
          >
            <ArchiveIcon size={12} /> archiviert
          </span>
        )}

        <div className="flex-1" />

        <button
          className="btn-ghost"
          disabled={savingArchive}
          onClick={toggleArchive}
          title={item.archived ? "Aus Archiv holen" : "Ins Archiv verschieben"}
        >
          {item.archived ? (
            <>
              <ArchiveRestore size={14} /> Aus Archiv
            </>
          ) : (
            <>
              <ArchiveIcon size={14} /> Archivieren
            </>
          )}
        </button>

        {/* Bearbeiten / Speichern / Abbrechen */}
        {!editMode ? (
          <button
            className="btn-ghost"
            disabled={!showingHead}
            onClick={startEdit}
            title={
              showingHead
                ? "Text manuell bearbeiten"
                : "Bearbeitung nur für die neueste Version möglich"
            }
          >
            <Pencil size={14} /> Bearbeiten
          </button>
        ) : (
          <>
            <button
              className="btn-success"
              disabled={savingEdit}
              onClick={saveEdit}
              title="Änderungen speichern"
            >
              <Check size={14} /> Speichern
            </button>
            <button
              className="btn-ghost"
              disabled={savingEdit}
              onClick={cancelEdit}
              title="Bearbeitung abbrechen"
            >
              <X size={14} /> Abbrechen
            </button>
          </>
        )}

        {/* KI-Modell-Auswahl + Freigeben (immer sichtbar, Modell wird an n8n weitergegeben) */}
        <div className="flex items-center gap-0">
          <select
            value={selectedModel}
            onChange={(e) => setSelectedModel(e.target.value)}
            disabled={savingStatus || !showingHead || editMode}
            className="text-xs border border-r-0 border-ink-300 rounded-l px-2 py-1.5
                       bg-white text-ink-700 cursor-pointer focus:outline-none
                       focus:ring-1 focus:ring-emerald-400 disabled:opacity-50
                       disabled:cursor-not-allowed"
            title="KI-Modell für die nächste Generierung"
          >
            {AI_MODELS.map((m) => (
              <option key={m.id} value={m.id}>{m.label}</option>
            ))}
          </select>
          <button
            className="btn-success rounded-l-none"
            disabled={savingStatus || item.status === "approved" || !showingHead || editMode}
            onClick={() => setStatus("approved", selectedModel)}
            title={
              showingHead
                ? `Freigeben – generiere nächste Stufe mit ${AI_MODELS.find(m => m.id === selectedModel)?.label}`
                : "Approve gilt immer für die neueste Version – wechsle zurück zu HEAD."
            }
          >
            <Check size={14} /> Freigeben
          </button>
        </div>
        <button
          className="btn-warn"
          disabled={
            savingStatus || item.status === "needs_revision" || !showingHead || editMode
          }
          onClick={() => setStatus("needs_revision")}
          title="Revision anfordern"
        >
          <RotateCcw size={14} /> Revision
        </button>
      </div>

      {/* Hinweisbanner Bearbeitungsmodus */}
      {editMode && showingHead && (
        <div
          className="card p-3 mb-4 text-xs flex flex-wrap items-center gap-2
                     bg-amber-50 border border-amber-300"
        >
          <Pencil size={14} className="text-amber-600" />
          <span className="text-amber-800">
            <b>Bearbeitungsmodus aktiv</b> – Änderungen werden erst nach Klick
            auf „Speichern" übernommen und beim nächsten Versenden berücksichtigt.
          </span>
          <button onClick={cancelEdit} className="btn-ghost ml-auto text-amber-700">
            <X size={12} /> Abbrechen
          </button>
        </div>
      )}

      {/* Hinweisbanner wenn alte Version geöffnet ist */}
      {!showingHead && (
        <div
          className="card p-3 mb-4 text-xs flex flex-wrap items-center gap-2
                     bg-ink-50 border border-ink-200"
        >
          <History size={14} className="text-ink-600" />
          <span className="text-ink-700">
            Du siehst gerade <b>Version {viewedVersion.version}</b> –
            ein älteres Snapshot. Approve/Revision sind deaktiviert.
          </span>
          <button
            onClick={() => setSelectedVersion(null)}
            className="btn-ghost ml-auto"
          >
            Zurück zur HEAD (v{headVersion})
          </button>
        </div>
      )}

      {/* 2-Spalten-Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-[2fr_1fr] gap-4">
        {/* Linke Spalte: Media + Meta + Versions */}
        <div className="space-y-4 min-w-0">
          <div className="card overflow-hidden">
            <MediaRenderer
              ref={mediaRef}
              item={viewedItem}
              key={
                `v${viewedVersion.version}-${viewedItem.type}-` +
                (viewedItem.file_path || "none")
              }
              editMode={editMode && canEditInline && showingHead}
              editedText={editedText}
              onTextChange={setEditedText}
            />
          </div>

          {/* Textinhalt-Panel für Nicht-Text-Typen mit caption / tweet_text / … */}
          {showContentPanel && (
            <ContentTextPanel
              metadata={viewedItem.metadata}
              editMode={editMode && showingHead}
              editedFields={editedMetaFields}
              onFieldChange={(key, val) =>
                setEditedMetaFields((prev) => ({ ...prev, [key]: val }))
              }
            />
          )}

          {/* Stufen-Timeline (Mehrstufen-Workflow) */}
          {item.multi_step && (item.steps || []).length > 0 && (
            <StepsTimeline steps={item.steps} />
          )}

          {/* Versions-Liste (Revisionen innerhalb der aktuellen Stufe) */}
          {headVersion > 1 && (
            <VersionsList
              item={item}
              versions={allVersionsNewestFirst}
              selectedVersion={selectedVersion}
              onSelect={(v) => {
                setSelectedVersion(
                  versionEquals(v, headVersion) ? null : normalizeVersionNumber(v)
                );
              }}
            />
          )}

          <MetadataBlock
            item={viewedItem}
            originalMeta={item?.metadata || {}}
            editMode={editMode && showingHead}
            editedFields={editedMetaFields}
            onFieldChange={(key, val) =>
              setEditedMetaFields((prev) => ({ ...prev, [key]: val }))
            }
            skipKeys={metaSkipKeys}
          />
        </div>

        {/* Rechte Spalte: Kommentare + Aktionen */}
        <div className="space-y-4 min-w-0">
          <CommentPanel
            comments={visibleComments}
            onSubmit={submitComment}
            mediaRef={mediaRef}
            hasTimeline={hasTimeline}
            author={author}
            currentVersion={headVersion}
            viewingVersion={viewedVersion.version}
            // Kommentar-Eingabe nur auf der HEAD erlaubt – Kommentare zu
            // einer alten Version würde der Server sowieso wieder mit
            // item.version (=HEAD) taggen und damit "verschieben".
            readOnly={!showingHead}
          />

          <div className="card p-4 space-y-3 text-sm">
            <div className="flex justify-between">
              <span className="text-ink-500">Aktuelle Version</span>
              <span className="font-mono">v{headVersion}</span>
            </div>
            {item.thread_id && (
              <div className="flex justify-between">
                <span className="text-ink-500">Thread</span>
                <span className="font-mono text-xs break-all">
                  {item.thread_id}
                </span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-ink-500">Erstellt</span>
              <span>{formatDateTime(item.created_at)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-ink-500">Aktualisiert</span>
              <span>{formatDateTime(item.updated_at)}</span>
            </div>
            {item.approved_at && (
              <div className="flex justify-between">
                <span className="text-ink-500">Freigabe</span>
                <span>{formatDateTime(item.approved_at)}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-ink-500">ID</span>
              <CopyableId id={item.id} />
            </div>
            <hr className="border-ink-100" />
            <button onClick={doDelete} className="btn-ghost text-danger">
              <Trash2 size={14} /> Item löschen
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Listet alle Versionen (HEAD oben). Klick wechselt die Anzeige.
 * Download-Button pro Version – funktioniert auch für Bilder/Videos
 * der älteren Versionen.
 */
function VersionsList({ item, versions, selectedVersion, onSelect }) {
  return (
    <div className="card">
      <header className="px-4 py-3 border-b border-ink-200 font-semibold
                        flex items-center gap-2">
        <History size={14} />
        {item.multi_step ? `Revisionen – Stufe ${item.step}` : "Versionen"}
        <span className="text-xs font-normal text-ink-500">
          neueste zuerst
        </span>
      </header>
      <ul className="divide-y divide-ink-100 text-sm">
        {versions.map((v) => {
          const isActive =
            (selectedVersion === null && v.isHead) ||
            versionEquals(selectedVersion, v.version);
          const fileName = v.file_path
            ? v.file_path.split("/").pop()
            : "(kein File)";
          return (
            <li
              key={v.version}
              className={
                "px-4 py-2 flex items-center gap-3 " +
                (isActive ? "bg-ink-50" : "")
              }
            >
              <button
                onClick={() => onSelect(v.version)}
                className="flex-1 min-w-0 text-left"
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs px-1.5 py-0.5 rounded
                                   bg-ink-100 text-ink-700">
                    v{v.version}
                  </span>
                  {v.isHead && (
                    <span
                      className="text-[10px] uppercase tracking-wide
                                 text-emerald-700 font-semibold"
                    >
                      HEAD
                    </span>
                  )}
                  <span className="text-xs text-ink-500">{v.type}</span>
                </div>
                <div className="text-xs text-ink-600 truncate font-mono">
                  {fileName}
                </div>
                {v.created_at && (
                  <div className="text-[11px] text-ink-400 mt-0.5">
                    {formatDateTime(v.created_at)}
                  </div>
                )}
              </button>

              {/* Download – sinnvoll vor allem für image/video/audio/pdf */}
              {v.file_path && (
                <a
                  href={versionFileUrl(item.id, v.version)}
                  className="btn-ghost"
                  download
                  title={`v${v.version} herunterladen`}
                >
                  <Download size={14} />
                </a>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Rendert das JSONB-metadata-Feld. Im editMode sind ALLE Felder editierbar
 * (außer denen in skipKeys, die bereits an anderer Stelle bearbeitet werden).
 * Typen werden passend dargestellt: string → textarea, number → Zahlen-Input,
 * boolean → Toggle, object/array → JSON-Textarea.
 */
function MetadataBlock({
  item,
  originalMeta = {},
  editMode = false,
  editedFields = {},
  onFieldChange,
  skipKeys = new Set(),
}) {
  const entries = useMemo(
    () => Object.entries(item.metadata || {}),
    [item.metadata],
  );

  const visibleEntries = entries.filter(([k]) => !skipKeys.has(k));

  if (entries.length === 0) {
    return (
      <div className="card p-4 text-sm text-ink-500">
        Keine zusätzlichen Metadaten.
      </div>
    );
  }

  const editableCount = editMode ? visibleEntries.length : 0;

  return (
    <div className="card">
      <header className="px-4 py-3 border-b border-ink-200 font-semibold flex items-center gap-2">
        Metadaten
        {editMode && editableCount > 0 && (
          <span className="text-xs font-normal text-amber-600 font-medium">
            · {editableCount} Feld{editableCount !== 1 ? "er" : ""} editierbar
          </span>
        )}
      </header>
      <dl className="divide-y divide-ink-100 text-sm">
        {entries.map(([k, v]) => {
          const isSkipped = skipKeys.has(k);
          const isEditable = editMode && !isSkipped;
          // Wert aus dem Edit-State nehmen, sonst Original
          const current = k in editedFields ? editedFields[k] : v;
          const origType =
            v === null ? "null"
            : Array.isArray(v) ? "array"
            : typeof v;

          return (
            <div key={k} className="flex gap-3 px-4 py-2">
              <dt
                className={
                  "w-40 shrink-0 font-mono text-xs pt-0.5 break-all " +
                  (isEditable
                    ? "text-amber-700 font-semibold"
                    : isSkipped
                    ? "text-ink-300"
                    : "text-ink-500")
                }
              >
                {k}
                {origType !== "string" && (
                  <span className="ml-1 text-[10px] font-normal text-ink-400">
                    {origType}
                  </span>
                )}
              </dt>
              <dd className="flex-1 min-w-0 font-mono text-xs">
                {isEditable ? (
                  <MetaFieldEditor
                    value={current}
                    origType={origType}
                    onChange={(val) => onFieldChange?.(k, val)}
                  />
                ) : (
                  <span className={"break-words" + (isSkipped ? " text-ink-300" : "")}>
                    {renderValue(v)}
                  </span>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}

/** Typ-bewusstes Eingabefeld für einen einzelnen Metadata-Wert. */
function MetaFieldEditor({ value, origType, onChange }) {
  const strVal = value === null || value === undefined ? "" : String(value);

  if (origType === "boolean") {
    return (
      <select
        className="text-xs font-mono border border-amber-300 rounded px-2 py-1
                   bg-amber-50 text-ink-900 focus:outline-none focus:ring-1
                   focus:ring-amber-400"
        value={value === true ? "true" : "false"}
        onChange={(e) => onChange(e.target.value === "true")}
      >
        <option value="true">true</option>
        <option value="false">false</option>
      </select>
    );
  }

  if (origType === "number") {
    return (
      <input
        type="text"
        inputMode="numeric"
        className="w-full text-xs font-mono text-ink-900 bg-amber-50
                   border border-amber-300 rounded p-2
                   focus:outline-none focus:ring-1 focus:ring-amber-400"
        value={strVal}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Zahl"
      />
    );
  }

  if (origType === "object" || origType === "array") {
    const jsonVal = typeof value === "string"
      ? value
      : JSON.stringify(value, null, 2);
    return (
      <textarea
        className="w-full text-xs font-mono text-ink-900 bg-amber-50
                   border border-amber-300 rounded p-2 resize-y
                   focus:outline-none focus:ring-1 focus:ring-amber-400
                   focus:border-amber-400 leading-relaxed"
        value={jsonVal}
        onChange={(e) => onChange(e.target.value)}
        rows={Math.min(12, Math.max(3, (jsonVal.match(/\n/g) || []).length + 2))}
        placeholder="JSON"
        spellCheck={false}
      />
    );
  }

  // String (default)
  const rows = Math.min(10, Math.max(1, Math.ceil(strVal.length / 60)));
  return (
    <textarea
      className="w-full text-xs font-mono text-ink-900 bg-amber-50
                 border border-amber-300 rounded p-2 resize-y
                 focus:outline-none focus:ring-1 focus:ring-amber-400
                 focus:border-amber-400 leading-relaxed"
      value={strVal}
      onChange={(e) => onChange(e.target.value)}
      rows={rows}
    />
  );
}

function renderValue(v) {
  if (v == null) return <span className="text-ink-400">null</span>;
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return (
    <pre className="whitespace-pre-wrap text-ink-700">
      {JSON.stringify(v, null, 2)}
    </pre>
  );
}

function CopyableId({ id }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={() => {
        navigator.clipboard?.writeText(id);
        setCopied(true);
        setTimeout(() => setCopied(false), 1200);
      }}
      className="inline-flex items-center gap-1 font-mono text-xs text-ink-600
                 hover:text-ink-900"
      title="ID kopieren"
    >
      <Copy size={12} />
      {copied ? "kopiert" : id.slice(0, 8) + "…"}
    </button>
  );
}

/**
 * Listet alle abgeschlossenen Stufen eines Mehrstufen-Workflows als
 * aufklappbare Timeline (neueste Stufe zuerst).
 * Jede Stufe zeigt: Medientyp, Textvorschau oder Dateiname, KI-Modell,
 * Datum, Kommentare und Revisions-Anzahl.
 */
function StepsTimeline({ steps }) {
  if (!steps || steps.length === 0) return null;
  return (
    <div className="card">
      <header
        className="px-4 py-3 border-b border-ink-200 font-semibold
                   flex items-center gap-2"
      >
        <Layers size={14} className="text-blue-600" />
        Abgeschlossene Stufen
        <span className="text-xs font-normal text-ink-500">
          {steps.length} Stufe{steps.length !== 1 ? "n" : ""}
        </span>
      </header>
      <div className="divide-y divide-ink-100">
        {[...steps].reverse().map((step) => (
          <StepAccordion key={step.step} step={step} />
        ))}
      </div>
    </div>
  );
}

function StepAccordion({ step }) {
  const [open, setOpen] = useState(false);
  const textPreview = getStepTextPreview(step.metadata);
  const commentCount = (step.comments || []).length;
  const revisionCount = (step.versions || []).length;

  return (
    <div>
      <button
        className="w-full px-4 py-3 flex items-center gap-2 text-left
                   hover:bg-ink-50 transition-colors"
        onClick={() => setOpen(!open)}
      >
        {/* Stufen-Badge */}
        <span
          className="font-mono text-xs px-1.5 py-0.5 rounded shrink-0
                     bg-blue-50 text-blue-700 border border-blue-200"
        >
          S{step.step}
        </span>
        {/* Typ */}
        <span className="text-xs uppercase tracking-wide text-ink-500 shrink-0 w-10">
          {step.type}
        </span>
        {/* KI-Modell (falls bekannt) */}
        {step.generation_model && (
          <span
            className="text-[11px] px-1.5 py-0.5 rounded-full shrink-0
                       bg-violet-50 text-violet-700 border border-violet-200"
          >
            → {step.generation_model}
          </span>
        )}
        {/* Textvorschau oder Dateiname */}
        <span className="flex-1 min-w-0 text-xs text-ink-600 truncate">
          {textPreview ||
            (step.file_path ? step.file_path.split("/").pop() : "—")}
        </span>
        {/* Stats */}
        <span className="flex items-center gap-2 shrink-0">
          {commentCount > 0 && (
            <span className="inline-flex items-center gap-0.5 text-[11px] text-ink-400">
              <MessageSquare size={11} /> {commentCount}
            </span>
          )}
          {revisionCount > 0 && (
            <span className="inline-flex items-center gap-0.5 text-[11px] text-ink-400">
              <History size={11} /> {revisionCount}
            </span>
          )}
          <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600 font-medium">
            <Check size={11} /> OK
          </span>
        </span>
        {/* Datum */}
        {step.completed_at && (
          <span className="text-[11px] text-ink-400 shrink-0 hidden sm:block">
            {formatDateTime(step.completed_at)}
          </span>
        )}
        {open ? (
          <ChevronDown size={14} className="shrink-0 text-ink-400" />
        ) : (
          <ChevronRight size={14} className="shrink-0 text-ink-400" />
        )}
      </button>

      {open && (
        <div className="px-4 pb-4 pt-2 bg-ink-50 space-y-3 border-t border-ink-100">
          {/* Medien-Vorschau */}
          {step.type === "image" && step.file_path && (
            <img
              src={mediaUrl(step.file_path)}
              alt=""
              className="max-h-48 w-auto object-contain rounded border border-ink-200"
            />
          )}
          {textPreview && (
            <pre
              className="text-xs font-mono text-ink-800 whitespace-pre-wrap
                         bg-white p-3 rounded border border-ink-100
                         max-h-48 overflow-auto leading-relaxed"
            >
              {textPreview}
            </pre>
          )}
          {!textPreview && step.file_path && step.type !== "image" && (
            <div className="text-xs font-mono text-ink-600 flex items-center gap-2">
              <span className="uppercase font-semibold">{step.type}</span>
              <span>{step.file_path.split("/").pop()}</span>
            </div>
          )}

          {/* Revisions-Info */}
          {revisionCount > 0 && (
            <div className="text-xs text-ink-500">
              {revisionCount} Revision{revisionCount !== 1 ? "en" : ""} vor
              Freigabe (v1 → v{step.version})
            </div>
          )}

          {/* Kommentare */}
          {commentCount > 0 ? (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-ink-600 flex items-center gap-1">
                <MessageSquare size={11} /> {commentCount} Kommentar
                {commentCount !== 1 ? "e" : ""}
              </div>
              {(step.comments || []).map((c, i) => (
                <div
                  key={i}
                  className="text-xs bg-white rounded border border-ink-100 p-2"
                >
                  <span className="font-semibold text-ink-700">{c.author}: </span>
                  <span className="text-ink-600">{c.text}</span>
                </div>
              ))}
            </div>
          ) : (
            revisionCount === 0 && (
              <div className="text-xs text-ink-400">
                Direkt freigegeben – keine Kommentare oder Revisionen.
              </div>
            )
          )}
        </div>
      )}
    </div>
  );
}

/** Gibt den ersten nicht-leeren Textinhalt aus den Step-Metadata zurück. */
function getStepTextPreview(metadata) {
  for (const k of CONTENT_KEYS) {
    const v = metadata?.[k];
    if (typeof v === "string" && v.length > 0) {
      return v.length > 400 ? v.slice(0, 400) + "…" : v;
    }
  }
  return null;
}

/**
 * Zeigt bekannte Textinhalt-Felder aus den Metadata (caption, tweet_text, …)
 * an und macht sie im Bearbeitungsmodus editierbar.
 * Wird nur für Nicht-Text-Typen (Bild, Video, …) eingeblendet.
 */
function ContentTextPanel({ metadata, editMode, editedFields, onFieldChange }) {
  const entries = CONTENT_KEYS.filter(
    (k) => typeof metadata?.[k] === "string" && metadata[k].length > 0,
  ).map((k) => ({ key: k, value: metadata[k] }));

  if (entries.length === 0) return null;

  return (
    <div className="card">
      <header
        className="px-4 py-3 border-b border-ink-200 font-semibold
                   flex items-center gap-2"
      >
        Textinhalt
        {editMode && (
          <span className="text-xs font-normal text-amber-600 font-medium">
            · Bearbeitung aktiv
          </span>
        )}
      </header>
      <div className="divide-y divide-ink-100">
        {entries.map(({ key, value }) => {
          const current = editedFields[key] ?? value;
          return (
            <div key={key} className="p-4">
              <div className="text-xs font-mono text-ink-500 mb-2 uppercase tracking-wide">
                {key}
              </div>
              {editMode ? (
                <textarea
                  className="w-full text-sm font-mono text-ink-900 bg-amber-50
                             border border-amber-300 rounded-md p-3 resize-y
                             focus:outline-none focus:ring-2 focus:ring-amber-400
                             focus:border-amber-400 leading-relaxed"
                  value={current}
                  onChange={(e) => onFieldChange(key, e.target.value)}
                  rows={Math.min(20, Math.max(3, Math.ceil(current.length / 65)))}
                />
              ) : (
                <pre className="whitespace-pre-wrap text-sm font-mono text-ink-800 leading-relaxed">
                  {value}
                </pre>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function normalizeVersionNumber(value) {
  const version = Number(value);
  return Number.isInteger(version) && version > 0 ? version : null;
}

function versionEquals(a, b) {
  const left = normalizeVersionNumber(a);
  const right = normalizeVersionNumber(b);
  if (left !== null && right !== null) return left === right;
  return String(a) === String(b);
}

function normalizeVersionSnapshot(snapshot) {
  return {
    ...snapshot,
    version: normalizeVersionNumber(snapshot.version) ?? snapshot.version,
    metadata: snapshot.metadata || {},
    file_path: snapshot.file_path ?? null,
  };
}
