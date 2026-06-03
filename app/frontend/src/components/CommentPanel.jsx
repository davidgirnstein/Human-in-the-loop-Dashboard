import { useState } from "react";
import { Clock, Send, MessageSquare } from "lucide-react";
import { formatDateTime, formatTimestamp } from "../lib/format.js";

/**
 * Kommentar-Panel mit Timestamp-Logik.
 *
 * Wichtig: die übergebenen `comments` sind bereits vom Parent (ItemDetail)
 * nach Version gefiltert. Hier wird also genau die Auswahl angezeigt, die
 * der User per Versions-Switcher gewählt hat.
 *
 * Props:
 *  - comments         : Array aus Backend, BEREITS NACH VERSION GEFILTERT
 *  - onSubmit(payload): submit neuer Kommentar { text, timestamp_sec }
 *  - mediaRef         : React-Ref auf <video>/<audio> – für currentTime-Button & Jump
 *  - hasTimeline      : true bei type === "video" | "audio"
 *  - author           : String, wer kommentiert (wird vom Dashboard verwaltet)
 *  - currentVersion   : aktuelle HEAD-Version
 *  - viewingVersion   : welche Version wird gerade angeguckt
 *  - readOnly         : true wenn alte Version offen ist – blockt das Senden
 */
export default function CommentPanel({
  comments = [],
  onSubmit,
  mediaRef,
  hasTimeline,
  author,
  currentVersion = null,
  viewingVersion = null,
  readOnly = false,
}) {
  const [text, setText] = useState("");
  const [pinnedTime, setPinnedTime] = useState(null); // explizit gesetzter Timestamp
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    try {
      await onSubmit({
        text: text.trim(),
        // Nur wenn Medium eine Timeline hat UND User explizit Timestamp gesetzt hat
        timestamp_sec: hasTimeline && pinnedTime != null ? pinnedTime : null,
      });
      setText("");
      setPinnedTime(null);
    } finally {
      setBusy(false);
    }
  }

  /** Liest aktuelle Position des Players und "pinnt" sie an den Kommentar. */
  function pinCurrentTime() {
    const el = mediaRef?.current;
    if (!el) return;
    const t = Number(el.currentTime || 0);
    setPinnedTime(Math.round(t * 100) / 100); // auf 1/100 Sekunde runden
  }

  /** Klick auf Timestamp-Chip eines bestehenden Kommentars: springt ins Medium. */
  function jumpTo(seconds) {
    const el = mediaRef?.current;
    if (!el || seconds == null) return;
    try {
      el.currentTime = seconds;
      el.play?.().catch(() => { /* autoplay kann blockiert sein */ });
    } catch { /* ignore */ }
  }

  return (
    <div className="card">
      <header className="px-4 py-3 border-b border-ink-200 flex items-center gap-2 flex-wrap">
        <MessageSquare size={16} className="text-ink-600" />
        <h3 className="font-semibold text-ink-900">Kommentare</h3>
        <span className="text-xs text-ink-500">({comments.length})</span>
        {viewingVersion != null && (
          <span
            className="ml-auto text-xs px-2 py-0.5 rounded-full
                       bg-ink-100 text-ink-700 font-mono"
            title={
              readOnly
                ? `Du siehst die Kommentare der Version v${viewingVersion}.`
                : `Neue Kommentare landen automatisch in v${viewingVersion} (HEAD).`
            }
          >
            v{viewingVersion}
            {currentVersion === viewingVersion ? " · HEAD" : ""}
          </span>
        )}
      </header>

      {/* Liste – nur Kommentare der aktuell gewählten Version.
           Beim Umschalten der Versionen aktualisiert ItemDetail die
           gefilterte Liste, die hier ankommt. */}
      <ul className="divide-y divide-ink-100 max-h-[40vh] overflow-auto">
        {comments.length === 0 && (
          <li className="p-4 text-sm text-ink-500">
            {viewingVersion != null
              ? `Keine Kommentare zu Version v${viewingVersion}.`
              : "Noch keine Kommentare."}
          </li>
        )}
        {comments.map((c, i) => {
          const cVersion = c.version ?? null;
          const isOldVersion =
            cVersion != null &&
            currentVersion != null &&
            cVersion < currentVersion;
          return (
            <li
              key={i}
              className={"p-3 text-sm " + (isOldVersion ? "bg-ink-50/50" : "")}
            >
              <div className="flex items-center gap-2 flex-wrap text-xs
                              text-ink-500 mb-1">
                <span className="font-medium text-ink-700">
                  {c.author || "—"}
                </span>
                <span>·</span>
                <span>{formatDateTime(c.created_at)}</span>
                {cVersion != null && (
                  <span
                    className={
                      "inline-flex items-center px-1.5 py-0.5 rounded " +
                      "font-mono text-[10px] " +
                      (isOldVersion
                        ? "bg-ink-100 text-ink-500"
                        : "bg-emerald-100 text-emerald-800")
                    }
                    title={
                      isOldVersion
                        ? `Kommentar zu älterer Version v${cVersion}`
                        : `Kommentar zu aktueller Version v${cVersion}`
                    }
                  >
                    v{cVersion}
                  </span>
                )}
                {c.timestamp_sec != null && (
                  <button
                    type="button"
                    onClick={() => jumpTo(c.timestamp_sec)}
                    className="ml-auto inline-flex items-center gap-1 px-2 py-0.5
                               rounded bg-ink-100 hover:bg-ink-200 text-ink-800
                               font-mono text-[11px]"
                    title="Zu dieser Stelle springen"
                  >
                    <Clock size={11} />
                    {formatTimestamp(c.timestamp_sec)}
                  </button>
                )}
              </div>
              <p className="text-ink-900 whitespace-pre-wrap">{c.text}</p>
            </li>
          );
        })}
      </ul>

      {/* Eingabe – auf alten Versionen ausgeblendet, weil ein neuer
          Kommentar dort sowieso vom Server an die HEAD geheftet würde
          (Version-Tag = item.version) und damit visuell "verschwinden"
          würde. Stattdessen zeigen wir einen Read-Only-Hinweis. */}
      {readOnly && (
        <div className="p-3 border-t border-ink-200 text-xs text-ink-500
                        bg-ink-50/40">
          Diese Version ist nur lesbar. Wechsle zur HEAD (v{currentVersion}),
          um Kommentare hinzuzufügen.
        </div>
      )}
      {!readOnly && (
      <form onSubmit={handleSubmit} className="p-3 border-t border-ink-200 space-y-2">
        <textarea
          className="textarea min-h-[72px]"
          placeholder={`Kommentar als ${author}…`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // Cmd/Ctrl+Enter = submit (Power-User Shortcut)
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") handleSubmit(e);
          }}
        />
        <div className="flex items-center gap-2">
          {hasTimeline && (
            <>
              <button
                type="button"
                onClick={pinCurrentTime}
                className="btn-ghost"
                title="Aktuellen Zeitpunkt an Kommentar heften"
              >
                <Clock size={14} />
                {pinnedTime != null
                  ? `@ ${formatTimestamp(pinnedTime)}`
                  : "Zeit heften"}
              </button>
              {pinnedTime != null && (
                <button
                  type="button"
                  onClick={() => setPinnedTime(null)}
                  className="text-xs text-ink-500 hover:text-ink-700"
                >
                  entfernen
                </button>
              )}
            </>
          )}
          <div className="flex-1" />
          <button
            type="submit"
            className="btn-primary"
            disabled={busy || !text.trim()}
          >
            <Send size={14} />
            Senden
          </button>
        </div>
      </form>
      )}
    </div>
  );
}
