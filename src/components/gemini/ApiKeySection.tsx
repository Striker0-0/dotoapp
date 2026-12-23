import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { clearApiKey, getApiKey, saveApiKey } from "@/lib/gemini";

/** Collapsible panel where the Gemini API key is saved, changed or removed. */
export function ApiKeySection({ onKeyChange }: { onKeyChange: (key: string) => void }) {
  /** What is in the input (or the saved key while not editing). */
  const [apiKey, setApiKey] = useState("");
  const [hasKey, setHasKey] = useState(false);
  const [keyOpen, setKeyOpen] = useState(false);
  const [editingKey, setEditingKey] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    void getApiKey().then((k) => {
      setApiKey(k);
      setHasKey(Boolean(k));
      setKeyOpen(!k);
      onKeyChange(k);
    });
  }, [onKeyChange]);

  const onSaveKey = async () => {
    if (!apiKey.trim()) return;
    await saveApiKey(apiKey);
    onKeyChange(apiKey);
    setHasKey(true);
    setEditingKey(false);
    setKeyOpen(false);
    setSaved(true);
    setTimeout(() => setSaved(false), 5000);
  };

  const onClearKey = async () => {
    await clearApiKey();
    onKeyChange("");
    setApiKey("");
    setHasKey(false);
    setEditingKey(false);
    setConfirmRemove(false);
    setKeyOpen(true);
  };

  const maskedKey =
    apiKey.length > 8 ? `${apiKey.slice(0, 4)}••••••••${apiKey.slice(-3)}` : "••••••••";

  return (
    <section>
      <button
        type="button"
        onClick={() => {
          setKeyOpen((o) => !o);
          setConfirmRemove(false);
        }}
        aria-expanded={keyOpen}
        className="flex w-full items-center justify-between rounded-lg border border-border px-3 py-2.5 text-left"
      >
        <span className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
          Chave da API do Gemini
          <span className="ml-2 normal-case tracking-normal text-foreground">
            {hasKey ? "Salva ✓" : "Não definida"}
          </span>
        </span>
        <ChevronDown
          className={`size-4 text-muted-foreground transition-transform ${keyOpen ? "rotate-180" : ""}`}
        />
      </button>

      {keyOpen && (
        <div className="mt-3 px-1">
          {hasKey && !editingKey ? (
            <>
              <p className="rounded-md border border-border px-3 py-2 font-mono text-sm text-muted-foreground">
                {maskedKey}
              </p>
              <div className="mt-3 flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setApiKey("");
                    setEditingKey(true);
                    setConfirmRemove(false);
                  }}
                >
                  Alterar
                </Button>
                <Button
                  variant={confirmRemove ? "destructive" : "outline"}
                  size="sm"
                  onClick={() => (confirmRemove ? onClearKey() : setConfirmRemove(true))}
                >
                  {confirmRemove ? "Toque de novo para remover" : "Remover"}
                </Button>
              </div>
            </>
          ) : (
            <div className="flex gap-2">
              <Input
                type="password"
                autoComplete="off"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="AIza…"
              />
              <Button onClick={onSaveKey} disabled={!apiKey.trim()}>
                Salvar
              </Button>
              {editingKey && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    getApiKey().then(setApiKey);
                    setEditingKey(false);
                  }}
                >
                  Cancelar
                </Button>
              )}
            </div>
          )}
          <p className="mt-2 text-xs text-muted-foreground">
            Guardada só neste aparelho. Mensagens, fotos e suas tarefas são enviadas ao Google.
          </p>
        </div>
      )}
      {saved && (
        <p className="mt-2 px-1 text-sm text-muted-foreground">
          Chave da API salva neste aparelho.
        </p>
      )}
    </section>
  );
}
