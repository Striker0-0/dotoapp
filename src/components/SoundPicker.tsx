import { useEffect, useRef, useState } from "react";
import { Check, ChevronRight, Pause, Play } from "lucide-react";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import {
  listSounds,
  onPreviewEnded,
  previewSound,
  saveSound,
  stopPreview,
  type WakeUpSound,
} from "@/lib/wakeup";

const labelCls = "text-[11px] uppercase tracking-[0.18em] text-muted-foreground";

const DEFAULT_SOUND: WakeUpSound = { uri: "", title: "Padrão do sistema", category: "alarm" };

const GROUPS: { key: WakeUpSound["category"]; label: string }[] = [
  { key: "alarm", label: "Alarmes" },
  { key: "ringtone", label: "Toques" },
  { key: "notification", label: "Notificações" },
];

/**
 * Picks the wake-up sound from the phone's own library. Tapping the play button previews it
 * (one at a time); the preview stops when you choose a sound, close the list or leave the screen.
 */
export function SoundPicker({
  title,
  uri,
  disabled,
  onChange,
}: {
  title: string;
  uri: string;
  disabled?: boolean;
  onChange: (uri: string, title: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [sounds, setSounds] = useState<WakeUpSound[]>([]);
  const [selected, setSelected] = useState(uri);
  const [playing, setPlaying] = useState<string | null>(null);
  const [error, setError] = useState("");
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    const off = onPreviewEnded(() => alive.current && setPlaying(null));
    return () => {
      alive.current = false;
      off();
      void stopPreview();
    };
  }, []);

  useEffect(() => setSelected(uri), [uri]);

  const close = () => {
    setOpen(false);
    setPlaying(null);
    void stopPreview();
  };

  const openList = async () => {
    setError("");
    setOpen(true);
    try {
      const res = await listSounds();
      if (!alive.current) return;
      setSounds(res.sounds);
      setSelected(res.selectedUri);
    } catch {
      setError("Não consegui carregar os sons do aparelho.");
    }
  };

  const togglePreview = async (s: WakeUpSound) => {
    setError("");
    if (playing === s.uri) {
      setPlaying(null);
      await stopPreview();
      return;
    }
    try {
      setPlaying(s.uri);
      await previewSound(s.uri);
    } catch {
      setPlaying(null);
      setError("Não consegui tocar este som.");
    }
  };

  const choose = async (s: WakeUpSound) => {
    await stopPreview(); // never keep a preview running after a selection
    setPlaying(null);
    try {
      await saveSound(s.uri, s.title);
      setSelected(s.uri);
      onChange(s.uri, s.title);
      setOpen(false);
    } catch {
      setError("Não consegui salvar o som.");
    }
  };

  const row = (s: WakeUpSound) => {
    const isSelected = s.uri === selected;
    const isPlaying = s.uri === playing;
    return (
      <li key={s.uri || "default"} className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => void choose(s)}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm hover:bg-muted/60"
        >
          <span className="flex size-4 shrink-0 items-center justify-center">
            {isSelected && <Check className="size-4" />}
          </span>
          <span className={`truncate ${isSelected ? "font-medium" : ""}`}>{s.title}</span>
        </button>
        <button
          type="button"
          aria-label={isPlaying ? `Parar ${s.title}` : `Ouvir ${s.title}`}
          onClick={() => void togglePreview(s)}
          className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted/60 hover:text-foreground"
        >
          {isPlaying ? <Pause className="size-4" /> : <Play className="size-4" />}
        </button>
      </li>
    );
  };

  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => void openList()}
        className="flex w-full items-center justify-between rounded-lg border border-border px-3 py-2.5 text-left disabled:opacity-50"
      >
        <span className={labelCls}>
          Som
          <span className="ml-2 normal-case tracking-normal text-foreground">
            {title || DEFAULT_SOUND.title}
          </span>
        </span>
        <ChevronRight className="size-4 text-muted-foreground" />
      </button>

      <Drawer open={open} onOpenChange={(o) => (o ? setOpen(true) : close())}>
        <DrawerContent className="max-h-[80vh]">
          <DrawerHeader className="text-left">
            <DrawerTitle>Som do despertar</DrawerTitle>
            <DrawerDescription>
              Sons do próprio aparelho. Toque em ▶ para ouvir e no nome para escolher.
            </DrawerDescription>
          </DrawerHeader>
          <div className="overflow-y-auto px-3 pb-8">
            {error && <p className="px-3 pb-2 text-xs text-destructive">{error}</p>}
            <ul>{row(DEFAULT_SOUND)}</ul>
            {GROUPS.map(({ key, label }) => {
              const list = sounds.filter((s) => s.category === key);
              if (list.length === 0) return null;
              return (
                <section key={key} className="mt-4">
                  <p className={`${labelCls} px-3 pb-1`}>{label}</p>
                  <ul>{list.map(row)}</ul>
                </section>
              );
            })}
          </div>
        </DrawerContent>
      </Drawer>
    </>
  );
}
