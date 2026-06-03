import {
  FileText,
  Film,
  Image as ImageIcon,
  FileAudio,
  FileType2,
  MessageSquare,
  History,
  Archive as ArchiveIcon,
  Layers,
} from "lucide-react";
import { formatDateTime, statusClass, statusLabel } from "../lib/format.js";
import { mediaUrl } from "../api/client.js";

/**
 * Kachel in der Grid-Ansicht. Preview ist bewusst klein und schnell –
 * das schwere Rendering passiert in der Detail-Ansicht.
 */
export default function ItemCard({ item, onClick }) {
  const icon = typeIcon(item.type);

  return (
    <button
      onClick={onClick}
      className="card text-left overflow-hidden hover:border-ink-300
                 transition-colors focus:outline-none focus:ring-2 focus:ring-accent"
    >
      {/* Preview-Fläche */}
      <div className="aspect-video bg-ink-100 flex items-center justify-center relative">
        <Preview item={item} />
        <span className={`absolute top-2 left-2 ${statusClass(item.status)}`}>
          {statusLabel(item.status)}
        </span>
        {/* Stufe + Versions-Badge */}
        {(item.multi_step || item.version > 1) && (
          <span
            className="absolute top-2 right-2 inline-flex items-center gap-1
                       px-1.5 py-0.5 rounded-full text-[10px] font-mono
                       bg-white/90 text-ink-700 border border-ink-200"
            title={
              item.multi_step
                ? `Stufe ${item.step}${item.version > 1 ? ` · v${item.version}` : ""}`
                : `${item.version} Revisionen`
            }
          >
            {item.multi_step && (
              <>
                <Layers size={10} />
                <span>S{item.step}</span>
              </>
            )}
            {item.multi_step && item.version > 1 && (
              <span className="opacity-40">·</span>
            )}
            {item.version > 1 && (
              <>
                <History size={10} />
                <span>v{item.version}</span>
              </>
            )}
          </span>
        )}
        {item.archived && (
          <span
            className="absolute bottom-2 right-2 inline-flex items-center gap-1
                       px-1.5 py-0.5 rounded-full text-[10px]
                       bg-white/90 text-ink-700 border border-ink-200"
          >
            <ArchiveIcon size={10} /> Archiv
          </span>
        )}
      </div>

      {/* Metadaten */}
      <div className="p-3">
        <div className="flex items-center justify-between gap-2 text-xs text-ink-500 mb-1">
          <span className="inline-flex items-center gap-1">
            {icon}
            <span className="uppercase tracking-wider">{item.type}</span>
          </span>
          <span className="truncate">{formatDateTime(item.created_at)}</span>
        </div>
        <div className="font-medium text-ink-900 truncate">
          {item.project || "—"}
        </div>
        <div className="mt-1 flex items-center justify-between text-xs text-ink-500">
          <span className="truncate">{item.platform}</span>
          {item.comments?.length > 0 && (
            <span className="inline-flex items-center gap-1">
              <MessageSquare size={12} />
              {item.comments.length}
            </span>
          )}
        </div>
      </div>
    </button>
  );
}

function typeIcon(t) {
  const p = { size: 14 };
  switch (t) {
    case "video": return <Film {...p} />;
    case "image": return <ImageIcon {...p} />;
    case "audio": return <FileAudio {...p} />;
    case "pdf":   return <FileType2 {...p} />;
    default:      return <FileText {...p} />;
  }
}

function Preview({ item }) {
  const url = mediaUrl(item.file_path);
  if (!url) return <div className="text-ink-400 text-sm">kein Medium</div>;

  if (item.type === "image") {
    return (
      <img
        src={url}
        alt=""
        className="w-full h-full object-cover"
        loading="lazy"
      />
    );
  }
  if (item.type === "video") {
    return (
      <video
        src={url}
        className="w-full h-full object-cover"
        preload="metadata"
        muted
      />
    );
  }
  // text/pdf/audio: generisches Placeholder
  return (
    <div className="flex flex-col items-center text-ink-500 text-xs gap-1">
      {typeIcon(item.type)}
      <span className="uppercase">{item.type}</span>
    </div>
  );
}
