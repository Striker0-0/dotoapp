import { FileText } from "lucide-react";
import { partImages, partText, type ChatTurn } from "@/lib/gemini";

export function Bubble({ turn }: { turn: ChatTurn }) {
  const text = partText(turn.parts);
  const media = partImages(turn.parts);
  // Tool results and tool-only turns have nothing to show.
  if (!text && media.length === 0) return null;
  const mine = turn.role === "user";
  return (
    <div className={`flex ${mine ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm ${
          mine ? "bg-primary text-primary-foreground" : "bg-muted text-foreground"
        }`}
      >
        {media.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-2">
            {media.map((m, i) =>
              m.mimeType.startsWith("image/") ? (
                <img
                  key={i}
                  src={`data:${m.mimeType};base64,${m.data}`}
                  alt="anexo"
                  className="max-h-40 rounded-lg"
                />
              ) : (
                <span key={i} className="flex items-center gap-1 text-xs opacity-80">
                  <FileText className="size-4" /> PDF
                </span>
              ),
            )}
          </div>
        )}
        {text && <p className="whitespace-pre-wrap break-words">{text}</p>}
      </div>
    </div>
  );
}
