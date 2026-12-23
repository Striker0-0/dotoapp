import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SoundPicker } from "@/components/SoundPicker";
import { WheelColumn } from "@/components/WheelPicker";
import { range } from "@/lib/range";
import {
  dayInitial,
  dayName,
  repeatSummary,
  weekOrder,
  type Alarm,
  type AlarmDraft,
} from "@/lib/alarms";

const labelCls = "text-[11px] uppercase tracking-[0.18em] text-muted-foreground";
const pad2 = (n: number) => String(n).padStart(2, "0");

const HOURS_24 = range(24);
const HOURS_12 = range(12, 1, 1); // 1..12
const MINUTES = range(60);

/** Create / edit one alarm: time of day, repeat days, sound and an optional label. */
export function AlarmEditor({
  alarm,
  is24Hour,
  firstDayOfWeek,
  busy,
  error,
  onSave,
  onCancel,
  onDelete,
}: {
  /** null = a new alarm (starts at the current time). */
  alarm: Alarm | null;
  is24Hour: boolean;
  firstDayOfWeek: number;
  busy: boolean;
  error: string;
  onSave: (draft: AlarmDraft) => void;
  onCancel: () => void;
  onDelete?: (() => void) | undefined;
}) {
  const [initial] = useState(() => {
    const now = new Date();
    return alarm ?? { hour: now.getHours(), minute: now.getMinutes() };
  });
  const [hour, setHour] = useState(initial.hour); // always 0-23
  const [minute, setMinute] = useState(initial.minute);
  const [days, setDays] = useState<number[]>(alarm?.repeatDays ?? []);
  const [label, setLabel] = useState(alarm?.label ?? "");
  const [sound, setSound] = useState({
    uri: alarm?.soundUri ?? "",
    title: alarm?.soundTitle ?? "",
  });
  const [confirmDelete, setConfirmDelete] = useState(false);

  const isPm = hour >= 12;
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  const setHour12 = (h: number) => setHour((h % 12) + (isPm ? 12 : 0));
  const setPeriod = (pm: boolean) => setHour((hour % 12) + (pm ? 12 : 0));

  const toggleDay = (d: number) =>
    setDays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d]));

  const save = () =>
    onSave({
      id: alarm?.id,
      hour,
      minute,
      repeatDays: [...days].sort((a, b) => a - b),
      label: label.trim(),
      soundUri: sound.uri,
      soundTitle: sound.title,
    });

  return (
    <div className="space-y-6">
      <h2 className="text-lg font-medium">{alarm ? "Editar alarme" : "Novo alarme"}</h2>

      {/* time of day */}
      <div className="flex items-center rounded-lg border border-border px-2">
        {is24Hour ? (
          <WheelColumn values={HOURS_24} value={hour} format={pad2} onChange={setHour} />
        ) : (
          <WheelColumn values={HOURS_12} value={hour12} onChange={setHour12} />
        )}
        <span className="text-lg text-muted-foreground">:</span>
        <WheelColumn values={MINUTES} value={minute} format={pad2} onChange={setMinute} />
        {!is24Hour && (
          <div className="flex flex-col gap-1 pl-2 pr-1" role="group" aria-label="AM ou PM">
            {[false, true].map((pm) => (
              <Button
                key={String(pm)}
                type="button"
                size="sm"
                variant={isPm === pm ? "default" : "ghost"}
                aria-pressed={isPm === pm}
                onClick={() => setPeriod(pm)}
              >
                {pm ? "PM" : "AM"}
              </Button>
            ))}
          </div>
        )}
      </div>

      {/* repeat days */}
      <section>
        <div className="mb-2 flex items-baseline justify-between">
          <p className={labelCls}>Repetir</p>
          <p className="text-xs text-muted-foreground">{repeatSummary(days, firstDayOfWeek)}</p>
        </div>
        <div className="flex justify-between gap-1">
          {weekOrder(firstDayOfWeek).map((d) => {
            const on = days.includes(d);
            return (
              <button
                key={d}
                type="button"
                aria-pressed={on}
                aria-label={dayName(d)}
                onClick={() => toggleDay(d)}
                className={`flex size-10 items-center justify-center rounded-full border text-sm transition-colors ${
                  on
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border text-muted-foreground"
                }`}
              >
                {dayInitial(d)}
              </button>
            );
          })}
        </div>
      </section>

      <SoundPicker
        title={sound.title}
        uri={sound.uri}
        onChange={(uri, title) => setSound({ uri, title })}
      />

      <div>
        <p className={`${labelCls} mb-2`}>Nome (opcional)</p>
        <Input
          value={label}
          maxLength={40}
          placeholder="Ex.: Acordar, Aula"
          onChange={(e) => setLabel(e.target.value)}
        />
      </div>

      {error && <p className="rounded-lg border border-border p-3 text-xs">{error}</p>}

      <div className="flex gap-3">
        <Button variant="outline" className="flex-1" disabled={busy} onClick={onCancel}>
          Cancelar
        </Button>
        <Button className="flex-1" disabled={busy} onClick={save}>
          Salvar
        </Button>
      </div>

      {alarm && onDelete && (
        <Button
          variant="ghost"
          className="w-full text-destructive"
          disabled={busy}
          onClick={() => (confirmDelete ? onDelete() : setConfirmDelete(true))}
        >
          {confirmDelete ? "Toque de novo para excluir" : "Excluir alarme"}
        </Button>
      )}
    </div>
  );
}
