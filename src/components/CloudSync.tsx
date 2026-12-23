import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  configFromEnv,
  getConfig,
  getSession,
  getStatus,
  saveConfig,
  signIn,
  signOut,
  startSync,
  SYNC_EVENT,
  syncNow,
} from "@/lib/sync";

const labelCls = "text-[11px] uppercase tracking-[0.18em] text-muted-foreground";

/** Account + cloud sync (Supabase). Same account on every device = same data. */
export function CloudSync() {
  const [open, setOpen] = useState(false);
  const [, force] = useState(0);
  const [url, setUrl] = useState("");
  const [anonKey, setAnonKey] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const cfg = getConfig();
    if (cfg) {
      setUrl(cfg.url);
      setAnonKey(cfg.anonKey);
    }
    const refresh = () => force((n) => n + 1);
    window.addEventListener(SYNC_EVENT, refresh);
    return () => window.removeEventListener(SYNC_EVENT, refresh);
  }, []);

  const session = getSession();
  const { status, error } = getStatus();
  const fromEnv = configFromEnv();

  const submit = async (create: boolean) => {
    setBusy(true);
    setMessage("");
    try {
      if (!fromEnv) saveConfig({ url, anonKey });
      const note = await signIn(email.trim(), password, create);
      setMessage(note);
      setPassword("");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Não consegui entrar.");
    }
    setBusy(false);
    force((n) => n + 1);
  };

  const statusText =
    status === "syncing"
      ? "Sincronizando…"
      : status === "error"
        ? `Erro: ${error}`
        : session
          ? "Sincronizado"
          : "Desligado";

  return (
    <section>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center justify-between rounded-lg border border-border px-3 py-2.5 text-left"
      >
        <span className={labelCls}>Sincronizar na nuvem</span>
        <span className="flex items-center gap-2 text-xs text-muted-foreground">
          {session ? statusText : ""}
          <ChevronDown className={`size-4 transition-transform ${open ? "rotate-180" : ""}`} />
        </span>
      </button>

      {open && (
        <div className="mt-3 space-y-3 px-1">
          {session ? (
            <>
              <p className="text-xs text-muted-foreground">
                Conectado como {session.email}. {statusText}. Entre com esta mesma conta no
                navegador e no celular. A chave do Gemini não é enviada.
              </p>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => void syncNow()}>
                  Sincronizar agora
                </Button>
                <Button size="sm" variant="ghost" onClick={signOut}>
                  Sair
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">
                Entre com a mesma conta em cada aparelho. No primeiro aparelho os dados daqui sobem
                para a nuvem; nos outros, os dados da nuvem substituem os locais.
              </p>
              {!fromEnv && (
                <>
                  <Input
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="URL do projeto Supabase"
                    autoCapitalize="none"
                  />
                  <Input
                    value={anonKey}
                    onChange={(e) => setAnonKey(e.target.value)}
                    placeholder="Chave anon (pública)"
                    autoCapitalize="none"
                  />
                </>
              )}
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="E-mail"
                autoCapitalize="none"
              />
              <Input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Senha (mín. 6 caracteres)"
              />
              <div className="flex gap-2">
                <Button
                  size="sm"
                  disabled={busy || !email || !password}
                  onClick={() => submit(false)}
                >
                  Entrar
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || !email || !password}
                  onClick={() => submit(true)}
                >
                  Criar conta
                </Button>
              </div>
            </>
          )}
          {message && <p className="text-sm text-muted-foreground">{message}</p>}
        </div>
      )}
    </section>
  );
}

/** Starts background sync on app launch when an account is saved. Renders nothing. */
export function CloudSyncStarter() {
  useEffect(() => {
    startSync();
  }, []);
  return null;
}
