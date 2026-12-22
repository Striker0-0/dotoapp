import { useCallback, useEffect, useRef, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { AlarmEditor } from "@/components/AlarmEditor";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import {
  alarmsSupported,
  clampShakes,
  deleteAlarm,
  failureText,
  formatAlarmTime,
  getAlarmPermissions,
  getAlarms,
  MAX_SHAKES,
  MIN_SHAKES,
  onAlarmsChanged,
  onRingChange,
  openAlarmScreen,
  openBatterySettings,
  openExactAlarmSettings,
  openFullScreenIntentSettings,
  openNotificationSettings,
  openOverlaySettings,
  repeatSummary,
  saveAlarm,
  saveRequiredShakes,
  setAlarmEnabled,
  timeUntilText,
  type Alarm,
  type AlarmDraft,
  type AlarmFailure,
  type AlarmPermissions,
  type AlarmsSnapshot,
} from "@/lib/alarms";

const labelCls = "text-[11px] uppercase tracking-[0.18em] text-muted-foreground";

type Editing = null | "new" | Alarm;

/** The alarm clock: a list of saved alarms with on/off switches, plus the editor. */
export function AlarmList() {
  const [supported, setSupported] = useState(false);
  const [snap, setSnap] = useState<AlarmsSnapshot | null>(null);
  const [perms, setPerms] = useState<AlarmPermissions | null>(null);
  const [editing, setEditing] = useState<Editing>(null);
  const [shakes, setShakes] = useState(30);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [needsExact, setNeedsExact] = useState(false);
  const [busy, setBusy] = useState(false);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [s, p] = await Promise.all([getAlarms(), getAlarmPermissions()]);
      setSnap(s);
      setPerms(p);
      setShakes(clampShakes(s.requiredShakes));
    } catch {
      /* native side not ready yet; the next event or visibility change retries */
    }
  }, []);

  useEffect(() => {
    if (!alarmsSupported()) return;
    setSupported(true);
    void refresh();
  }, [refresh]);

  // Live updates from the native side, plus a refresh whenever the app comes back on screen.
  useEffect(() => {
    if (!supported) return;
    const offAlarms = onAlarmsChanged(() => void refresh());
    const offRing = onRingChange((r) => setSnap((s) => (s ? { ...s, ...r } : s)));
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      offAlarms();
      offRing();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [supported, refresh]);

  const ringing = snap?.state === "RINGING" || snap?.state === "SHAKING";

  // While an alarm is going off, the dismissal view must be in front.
  useEffect(() => {
    if (ringing) void openAlarmScreen().catch(() => undefined);
  }, [ringing]);

  useEffect(
    () => () => {
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    },
    [],
  );

  const showNotice = (text: string) => {
    setNotice(text);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(""), 5000);
  };

  const explain = (code: AlarmFailure) => {
    setError(failureText[code]);
    setNeedsExact(code === "exact_alarm_denied");
  };

  const toggle = async (alarm: Alarm, enabled: boolean) => {
    setError("");
    setNeedsExact(false);
    // Optimistic: flip the switch now; the result (or a refresh) settles it.
    setSnap((s) =>
      s ? { ...s, alarms: s.alarms.map((a) => (a.id === alarm.id ? { ...a, enabled } : a)) } : s,
    );
    const r = await setAlarmEnabled(alarm.id, enabled);
    if (!r.ok) explain(r.code);
    else if (enabled) showNotice(timeUntilText(r.untilMs));
    void refresh();
  };

  const save = async (draft: AlarmDraft) => {
    setError("");
    setNeedsExact(false);
    setBusy(true);
    const r = await saveAlarm(draft);
    setBusy(false);
    if (!r.ok) {
      explain(r.code);
      return;
    }
    setEditing(null);
    showNotice(timeUntilText(r.untilMs));
    void refresh();
  };

  const remove = async (alarm: Alarm) => {
    setBusy(true);
    const r = await deleteAlarm(alarm.id);
    setBusy(false);
    if (!r.ok) {
      explain(r.code);
      return;
    }
    setEditing(null);
    void refresh();
  };

  /** Saves the amount on the phone; an alarm reads it when it rings. */
  const commitShakes = async (n: number) => {
    const next = clampShakes(n);
    setShakes(next);
    try {
      const res = await saveRequiredShakes(next);
      setShakes(clampShakes(res.requiredShakes));
    } catch {
      setError("Não consegui salvar a quantidade de chacoalhadas.");
    }
  };

  if (!supported) {
    return (
      <p className="rounded-lg border border-border p-3 text-xs text-muted-foreground">
        O alarme só funciona no app instalado no celular, porque usa o alarme e os sensores do
        Android.
      </p>
    );
  }
  if (!snap) return null;

  if (editing) {
    return (
      <AlarmEditor
        alarm={editing === "new" ? null : editing}
        is24Hour={snap.is24Hour}
        firstDayOfWeek={snap.firstDayOfWeek}
        busy={busy}
        error={error}
        onSave={(d) => void save(d)}
        onCancel={() => {
          setError("");
          setEditing(null);
        }}
        onDelete={editing === "new" ? undefined : () => void remove(editing)}
      />
    );
  }

  return (
    <div className="space-y-6">
      {notice && (
        <p
          role="status"
          className="rounded-lg border border-border bg-muted/60 p-3 text-center text-xs"
        >
          {notice}
        </p>
      )}

      {ringing && (
        <div className="space-y-3 rounded-lg border border-border p-4 text-center">
          <p className="text-lg font-medium">O alarme está tocando</p>
          <p className="text-xs text-muted-foreground">
            {snap.state === "RINGING"
              ? "Chacoalhe o celular para silenciar."
              : `Faltam ${snap.remainingShakes} chacoalhadas.`}
          </p>
          <Button className="w-full" onClick={() => void openAlarmScreen()}>
            Abrir tela do alarme
          </Button>
        </div>
      )}

      {snap.alarms.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
          Nenhum alarme ainda. Toque em + para criar o primeiro.
        </p>
      ) : (
        <ul className="space-y-3">
          {snap.alarms.map((a) => {
            const t = formatAlarmTime(a.hour, a.minute, snap.is24Hour);
            const details = [a.label, a.soundTitle || "Som padrão"].filter(Boolean).join(" · ");
            return (
              <li key={a.id}>
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => setEditing(a)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") setEditing(a);
                  }}
                  className={`flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-border p-4 ${
                    a.enabled ? "" : "opacity-60"
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-4xl font-light tabular-nums tracking-tight">
                      {t.text}
                      {t.period && (
                        <span className="ml-1 text-base text-muted-foreground">{t.period}</span>
                      )}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {repeatSummary(a.repeatDays, snap.firstDayOfWeek)}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">{details}</p>
                  </div>
                  <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                    <Switch
                      checked={a.enabled}
                      disabled={ringing}
                      aria-label={`${a.enabled ? "Desligar" : "Ligar"} alarme das ${t.text} ${t.period}`}
                      onCheckedChange={(v) => void toggle(a, v)}
                    />
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {error && (
        <div className="rounded-lg border border-border p-3 text-xs">
          <p>{error}</p>
          {needsExact && (
            <Button
              size="sm"
              variant="outline"
              className="mt-2"
              onClick={() => void openExactAlarmSettings()}
            >
              Abrir ajustes
            </Button>
          )}
        </div>
      )}

      <section className="rounded-lg border border-border p-3">
        <div className="flex items-center justify-between">
          <span className={labelCls}>Chacoalhadas para desligar</span>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="size-8"
              aria-label="Menos uma chacoalhada"
              disabled={ringing || shakes <= MIN_SHAKES}
              onClick={() => void commitShakes(shakes - 1)}
            >
              <Minus />
            </Button>
            <span className="w-10 text-center text-lg font-medium tabular-nums">{shakes}</span>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="size-8"
              aria-label="Mais uma chacoalhada"
              disabled={ringing || shakes >= MAX_SHAKES}
              onClick={() => void commitShakes(shakes + 1)}
            >
              <Plus />
            </Button>
          </div>
        </div>
        <Slider
          className="mt-3"
          min={MIN_SHAKES}
          max={MAX_SHAKES}
          step={1}
          disabled={ringing}
          value={[shakes]}
          onValueChange={([v]) => setShakes(clampShakes(v ?? shakes))}
          onValueCommit={([v]) => void commitShakes(v ?? shakes)}
          aria-label="Quantidade de chacoalhadas"
        />
      </section>

      {perms && <Hints perms={perms} />}

      <Button
        type="button"
        size="icon"
        aria-label="Novo alarme"
        disabled={ringing}
        onClick={() => {
          setError("");
          setEditing("new");
        }}
        className="fixed bottom-24 right-6 size-14 rounded-full shadow-lg"
      >
        <Plus className="size-6" />
      </Button>
    </div>
  );
}

/** Quiet reminders for settings that make alarms more (or less) reliable. */
function Hints({ perms }: { perms: AlarmPermissions }) {
  const items: { text: string; action: string; run: () => void }[] = [];
  if (!perms.notifications) {
    items.push({
      text: "Ative as notificações do app: sem elas o alarme não consegue aparecer na tela bloqueada.",
      action: "Ativar",
      run: () => void openNotificationSettings(),
    });
  }
  if (!perms.exactAlarm) {
    items.push({
      text: "Permita “Alarmes e lembretes” para os alarmes tocarem na hora certa.",
      action: "Permitir",
      run: () => void openExactAlarmSettings(),
    });
  }
  if (!perms.fullScreenIntent) {
    items.push({
      text: "Permita notificações em tela cheia. Sem isso o Android mostra só um aviso, em vez de abrir o alarme sobre a tela bloqueada.",
      action: "Permitir",
      run: () => void openFullScreenIntentSettings(),
    });
  }
  if (!perms.overlay) {
    items.push({
      text: "Opcional: permita “Aparecer sobre outros apps” para o alarme abrir na hora, mesmo com o celular em uso.",
      action: "Permitir",
      run: () => void openOverlaySettings(),
    });
  }
  if (!perms.batteryUnrestricted) {
    items.push({
      text: "Em Samsung, Xiaomi e similares, defina a bateria do app como “Sem restrições” para o alarme não ser adiado.",
      action: "Ajustar",
      run: () => void openBatterySettings(),
    });
  }
  if (items.length === 0) return null;
  return (
    <section>
      <p className={`${labelCls} mb-2`}>Para funcionar melhor</p>
      <ul className="space-y-2">
        {items.map((it) => (
          <li
            key={it.text}
            className="flex items-center justify-between gap-3 rounded-lg border border-border p-3"
          >
            <span className="text-xs text-muted-foreground">{it.text}</span>
            <Button size="sm" variant="outline" onClick={it.run}>
              {it.action}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
