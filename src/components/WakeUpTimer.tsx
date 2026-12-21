import { useCallback, useEffect, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { SoundPicker } from "@/components/SoundPicker";
import { WheelColumn, range } from "@/components/WheelPicker";
import {
  cancelWakeUp,
  clampShakes,
  DEFAULT_SHAKES,
  failureText,
  formatClock,
  formatCountdown,
  getWakeUpPermissions,
  getWakeUpStatus,
  joinDuration,
  MAX_SHAKES,
  MIN_SHAKES,
  onWakeUpChange,
  openAlarmScreen,
  openBatterySettings,
  openExactAlarmSettings,
  openFullScreenIntentSettings,
  saveRequiredShakes,
  splitDuration,
  startWakeUp,
  wakeUpSupported,
  type WakeUpPermissions,
  type WakeUpStatus,
} from "@/lib/wakeup";

const labelCls = "text-[11px] uppercase tracking-[0.18em] text-muted-foreground";
const DEFAULT_DURATION_MS = 8 * 3600 * 1000;

const HOURS = range(24);
const MINUTES = range(60);
const SECONDS = range(60);

/** Countdown wake-up timer: pick a time, choose a sound, start. The alarm runs in the Android service. */
export function WakeUpTimer() {
  const [supported, setSupported] = useState(false);
  const [status, setStatus] = useState<WakeUpStatus | null>(null);
  const [perms, setPerms] = useState<WakeUpPermissions | null>(null);
  const [wheels, setWheels] = useState(splitDuration(DEFAULT_DURATION_MS));
  const [wheelsKey, setWheelsKey] = useState(0);
  const [soundTitle, setSoundTitle] = useState("");
  const [soundUri, setSoundUri] = useState("");
  const [shakes, setShakes] = useState(DEFAULT_SHAKES);
  const [message, setMessage] = useState("");
  const [needsExact, setNeedsExact] = useState(false);
  const [done, setDone] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [s, p] = await Promise.all([getWakeUpStatus(), getWakeUpPermissions()]);
      // A stored DISMISSED only means "finished earlier"; the celebration comes from live events.
      setStatus(s.state === "DISMISSED" ? { ...s, state: "IDLE" } : s);
      setPerms(p);
      setSoundTitle(s.soundTitle);
      setSoundUri(s.soundUri);
      setShakes(clampShakes(s.requiredShakes));
      if (s.soundFallback)
        setMessage("O som escolhido não está mais disponível. Usei o padrão do sistema.");
      return s;
    } catch {
      return null;
    }
  }, []);

  // First load: restore the last duration and show whatever is already running.
  useEffect(() => {
    if (!wakeUpSupported()) return;
    setSupported(true);
    void refresh().then((s) => {
      if (s && s.lastDurationMs > 0) {
        setWheels(splitDuration(s.lastDurationMs));
        setWheelsKey((k) => k + 1); // wheels only read their value on mount
      }
    });
  }, [refresh]);

  // Live updates from the service, plus a refresh whenever the app comes back to the screen.
  useEffect(() => {
    if (!supported) return;
    const off = onWakeUpChange((s) => {
      setStatus(s);
      if (s.state === "DISMISSED") setDone(true);
      else if (s.state !== "IDLE") setDone(false);
      if (s.soundUri !== undefined) {
        setSoundUri(s.soundUri);
        setSoundTitle(s.soundTitle);
      }
    });
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      off();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [supported, refresh]);

  const state = status?.state ?? "IDLE";
  const active = state === "RINGING" || state === "SHAKING";

  // Live countdown. The target is stored natively, so this is only a display.
  useEffect(() => {
    if (state !== "ARMED") return;
    setNow(Date.now());
    const i = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(i);
  }, [state]);

  // While the alarm is going off, the dismissal view must be in front.
  useEffect(() => {
    if (active) void openAlarmScreen().catch(() => undefined);
  }, [active]);

  const start = async () => {
    setMessage("");
    setNeedsExact(false);
    setDone(false);
    setBusy(true);
    const result = await startWakeUp(joinDuration(wheels.h, wheels.m, wheels.s));
    setBusy(false);
    if (!result.ok) {
      setMessage(failureText[result.code]);
      setNeedsExact(result.code === "exact_alarm_denied");
      void refresh();
      return;
    }
    // Optimistic: the service's "stateChange" confirms it a moment later.
    setStatus((s) => ({
      remainingShakes: shakes,
      requiredShakes: shakes,
      lastDurationMs: joinDuration(wheels.h, wheels.m, wheels.s),
      soundUri,
      soundTitle,
      ...s,
      state: "ARMED",
      targetAt: result.targetAt,
    }));
    setNow(Date.now());
    void refresh();
  };

  /** Saves the amount on the phone; the alarm reads it when it rings. */
  const commitShakes = async (n: number) => {
    const next = clampShakes(n);
    setShakes(next);
    try {
      const res = await saveRequiredShakes(next);
      setShakes(clampShakes(res.requiredShakes));
    } catch {
      setMessage("Não consegui salvar a quantidade de chacoalhadas.");
    }
  };

  const cancel = async () => {
    setBusy(true);
    try {
      await cancelWakeUp();
      setStatus((s) => (s ? { ...s, state: "IDLE", targetAt: 0 } : s));
    } catch {
      setMessage("Não consegui cancelar. Tente de novo.");
    }
    setBusy(false);
  };

  if (!supported) {
    return (
      <p className="rounded-lg border border-border p-3 text-xs text-muted-foreground">
        O despertar só funciona no app instalado no celular, porque usa o alarme e os sensores do
        Android.
      </p>
    );
  }

  const remainingMs = status ? Math.max(0, status.targetAt - now) : 0;
  const total = joinDuration(wheels.h, wheels.m, wheels.s);

  return (
    <div className="space-y-6">
      {done && state === "IDLE" && (
        <div className="rounded-lg border border-border p-4 text-center">
          <p className="text-lg font-medium">Bom dia! ☀️</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Você acordou. O alarme foi desligado.
          </p>
        </div>
      )}

      {state === "ARMED" && status && (
        <div className="space-y-5 text-center">
          <p className={labelCls}>Despertando em</p>
          <p className="text-5xl font-light tabular-nums tracking-tight">
            {formatCountdown(remainingMs)}
          </p>
          <p className="text-xs text-muted-foreground">Toca às {formatClock(status.targetAt)}</p>
          <Button
            variant="outline"
            className="w-full"
            disabled={busy}
            onClick={() => void cancel()}
          >
            Cancelar
          </Button>
        </div>
      )}

      {active && status && (
        <div className="space-y-4 text-center">
          <p className="text-lg font-medium">O alarme está tocando</p>
          <p className="text-xs text-muted-foreground">
            {state === "RINGING"
              ? "Chacoalhe o celular para silenciar."
              : `Faltam ${status.remainingShakes} chacoalhadas.`}
          </p>
          <Button className="w-full" onClick={() => void openAlarmScreen()}>
            Abrir tela do alarme
          </Button>
        </div>
      )}

      {state === "IDLE" && (
        <>
          <div key={wheelsKey} className="flex items-center rounded-lg border border-border px-2">
            <WheelColumn
              values={HOURS}
              value={wheels.h}
              suffix="h"
              onChange={(h) => setWheels((w) => ({ ...w, h }))}
            />
            <WheelColumn
              values={MINUTES}
              value={wheels.m}
              suffix="min"
              onChange={(m) => setWheels((w) => ({ ...w, m }))}
            />
            <WheelColumn
              values={SECONDS}
              value={wheels.s}
              suffix="s"
              onChange={(s) => setWheels((w) => ({ ...w, s }))}
            />
          </div>

          <SoundPicker
            title={soundTitle}
            uri={soundUri}
            onChange={(uri, title) => {
              setSoundUri(uri);
              setSoundTitle(title);
            }}
          />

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
                  disabled={shakes <= MIN_SHAKES}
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
                  disabled={shakes >= MAX_SHAKES}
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
              value={[shakes]}
              onValueChange={([v]) => setShakes(clampShakes(v ?? shakes))}
              onValueCommit={([v]) => void commitShakes(v ?? shakes)}
              aria-label="Quantidade de chacoalhadas"
            />
          </section>

          <Button className="w-full" disabled={busy || total < 1000} onClick={() => void start()}>
            Iniciar despertar
          </Button>
        </>
      )}

      {message && (
        <div className="rounded-lg border border-border p-3 text-xs">
          <p>{message}</p>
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

      {perms && state === "IDLE" && <Hints perms={perms} />}
    </div>
  );
}

/** Quiet reminders for settings that make the alarm more (or less) reliable. */
function Hints({ perms }: { perms: WakeUpPermissions }) {
  const items: { text: string; action: string; run: () => void }[] = [];
  if (!perms.exactAlarm) {
    items.push({
      text: "Permita “Alarmes e lembretes” para o despertar tocar na hora certa.",
      action: "Permitir",
      run: () => void openExactAlarmSettings(),
    });
  }
  if (!perms.fullScreenIntent) {
    items.push({
      text: "Permita notificações em tela cheia para o alarme aparecer com a tela bloqueada.",
      action: "Permitir",
      run: () => void openFullScreenIntentSettings(),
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
