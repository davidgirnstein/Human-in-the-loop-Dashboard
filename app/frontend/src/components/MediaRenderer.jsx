import { forwardRef, useEffect, useState } from "react";
import { FileText } from "lucide-react";
import { mediaUrl } from "../api/client.js";

/**
 * Dynamischer Media-Renderer. Verhält sich wie ein Media-Element mit Ref,
 * damit die Detail-Ansicht `currentTime` auslesen / setzen kann.
 *
 * forwardRef liefert die eigentliche <video>/<audio> (oder null bei text/image/pdf).
 *
 * Für type="text" ohne file_path kann der Inhalt über editMode/editedText/onTextChange
 * direkt im Dashboard bearbeitet werden.
 */
const MediaRenderer = forwardRef(function MediaRenderer(
  { item, editMode = false, editedText = "", onTextChange },
  ref,
) {
  const url = mediaUrl(item.file_path);

  if (item.type === "text") {
    return (
      <TextRenderer
        url={url}
        fallbackText={metadataTextFallback(item.metadata)}
        editMode={editMode}
        editedText={editedText}
        onTextChange={onTextChange}
      />
    );
  }

  if (!url) {
    return (
      <div className="aspect-video bg-ink-100 flex items-center justify-center
                      text-ink-500">
        Keine Datei hinterlegt.
      </div>
    );
  }

  switch (item.type) {
    case "image":
      return (
        <div className="bg-ink-100 flex items-center justify-center">
          <img
            src={url}
            alt=""
            className="max-h-[70vh] w-auto mx-auto object-contain"
          />
        </div>
      );

    case "video":
      return (
        <video
          ref={ref}
          src={url}
          controls
          className="w-full max-h-[70vh] bg-black"
          preload="metadata"
        />
      );

    case "audio":
      return (
        <div className="p-6 bg-ink-100 flex items-center justify-center">
          <audio ref={ref} src={url} controls className="w-full max-w-xl" />
        </div>
      );

    case "pdf":
      return (
        <iframe
          src={url}
          title="PDF"
          className="w-full h-[80vh] bg-white border-0"
        />
      );

    default:
      return (
        <div className="p-6 text-ink-500">
          Unbekannter Typ: <code>{item.type}</code>
        </div>
      );
  }
});

export default MediaRenderer;

/**
 * Text wird aus der Datei (falls file_path gesetzt) oder aus metadata.text
 * gerendert. Wir bleiben bewusst einfach: <pre> plus leichtes Styling.
 * Wer Markdown braucht, kann hier einen MD-Parser einhängen.
 *
 * Im editMode (nur wenn kein file_path, d.h. Text kommt aus Metadata) wird
 * statt des <pre> ein <textarea> angezeigt, das über onTextChange nach oben
 * kommuniziert.
 */
function TextRenderer({ url, fallbackText, editMode = false, editedText = "", onTextChange }) {
  const [content, setContent] = useState(fallbackText || "");
  const [err, setErr] = useState("");

  useEffect(() => {
    let aborted = false;
    setErr("");
    if (!url) {
      setContent(fallbackText || "");
      return;
    }
    fetch(url)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`${r.status}`))))
      .then((t) => !aborted && setContent(t))
      .catch((e) => !aborted && setErr(String(e)));
    return () => { aborted = true; };
  }, [url, fallbackText]);

  if (editMode && !url) {
    return (
      <textarea
        className="w-full p-6 bg-amber-50 min-h-[220px] max-h-[70vh] text-sm
                   font-mono text-ink-900 resize-y border-0 border-t-4
                   border-amber-400 focus:outline-none focus:ring-0
                   leading-relaxed"
        value={editedText}
        onChange={(e) => onTextChange?.(e.target.value)}
        autoFocus
        placeholder="Text eingeben…"
      />
    );
  }

  if (err && !content) {
    return (
      <div className="p-6 text-ink-500 flex items-center gap-2">
        <FileText size={16} /> Konnte Text nicht laden: {err}
      </div>
    );
  }
  return (
    <pre className="p-6 bg-white max-h-[70vh] overflow-auto text-sm
                    whitespace-pre-wrap font-mono text-ink-800">
      {content || "…"}
    </pre>
  );
}

function metadataTextFallback(metadata = {}) {
  return (
    metadata.text ||
    metadata.tweet_text ||
    metadata.post_text ||
    metadata.caption ||
    metadata.content ||
    ""
  );
}
