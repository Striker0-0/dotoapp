import { useEffect, useRef, useState } from "react";
import { Copy, FileText, Loader2, Paperclip, Send, Square, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BackupPanel } from "@/components/BackupPanel";
import { CloudSync } from "@/components/CloudSync";
import { CalendarSettings } from "@/components/CalendarSettings";
import { NotificationSettings } from "@/components/NotificationSettings";
import { MemoryPanel } from "@/components/MemoryPanel";
import { Textarea } from "@/components/ui/textarea";
import { useStore } from "@/lib/store";
import { toStoreKey } from "@/lib/stats";
import {
  buildPayload,
  fileToAttachment,
  isProposalEmpty,
  MODEL_ORDER,
  getSpeed,
  saveSpeed,
  sendChat,
  type Attachment,
  type ChatTurn,
  type Proposal,
  type Speed,
} from "@/lib/gemini";
import { ApiKeySection } from "@/components/gemini/ApiKeySection";
import { Bubble } from "@/components/gemini/Bubble";
import { copyText } from "@/lib/clipboard";
import { ProposalCard } from "@/components/gemini/ProposalCard";

const MAX_ATTACHMENTS = 4;

export function GeminiSync() {
  const globalTasks = useStore((s) => s.globalTasks);
  const dailyTasks = useStore((s) => s.dailyTasks);

  const [apiKey, setApiKey] = useState("");
  const [history, setHistory] = useState<ChatTurn[]>([]);
  const [draft, setDraft] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [busy, setBusy] = useState(false);
  const [speed, setSpeed] = useState<Speed>("smart");
  const [status, setStatus] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [meta, setMeta] = useState<{ model: string; ms: number; calls: number } | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [proposal, setProposal] = useState<Proposal | null>(null);

  const abort = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const bottom = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setSpeed(getSpeed());
    return () => abort.current?.abort();
  }, []);

  useEffect(() => {
    if (!busy) return;
    const t0 = Date.now();
    setElapsed(0);
    const i = setInterval(() => setElapsed(Math.floor((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(i);
  }, [busy]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [history, busy, proposal]);

  const flash = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(""), 5000);
  };

  const onCopy = async () => {
    const ok = await copyText(
      JSON.stringify(buildPayload(globalTasks, dailyTasks, useStore.getState().memory), null, 2),
    );
    flash(ok ? "Tarefas copiadas como JSON." : "Não consegui copiar.");
  };

  const onPickFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setError("");
    const room = MAX_ATTACHMENTS - attachments.length;
    const chosen = Array.from(files).slice(0, Math.max(0, room));
    if (files.length > chosen.length) flash(`Até ${MAX_ATTACHMENTS} arquivos por mensagem.`);
    try {
      const added = await Promise.all(chosen.map(fileToAttachment));
      setAttachments((prev) => [...prev, ...added]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui adicionar esse arquivo.");
    }
    if (fileInput.current) fileInput.current.value = "";
  };

  const onSend = async () => {
    if (busy || !apiKey.trim() || (!draft.trim() && attachments.length === 0)) return;
    setError("");
    setStatus("");
    setMeta(null);
    setBusy(true);
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;

    const text = draft;
    const sent = attachments;
    setDraft("");
    setAttachments([]);
    try {
      const { globalTasks: g, dailyTasks: d } = useStore.getState();
      const result = await sendChat({
        apiKey: apiKey.trim(),
        history,
        text,
        attachments: sent,
        globalTasks: g,
        dailyTasks: d,
        memory: useStore.getState().memory,
        speed,
        signal: controller.signal,
        onStatus: setStatus,
      });
      setHistory(result.history);
      setMeta({ model: result.model, ms: result.ms, calls: result.calls });
      const first = MODEL_ORDER[speed][0];
      if (first && result.model !== first)
        flash(`${first} estava ocupado; respondido por ${result.model}.`);
      // A reply with no changes must not throw away suggestions not yet applied.
      if (!isProposalEmpty(result.proposal)) setProposal(result.proposal);
    } catch (e) {
      // Stopped by the user: give the message back, say nothing. New chat clears abort.current.
      if (controller.signal.aborted) {
        if (abort.current === controller) {
          setDraft(text);
          setAttachments(sent);
        }
        return;
      }
      setError(e instanceof Error ? e.message : "Algo deu errado.");
      // Give the message back so nothing is lost.
      setDraft(text);
      setAttachments(sent);
    } finally {
      setBusy(false);
      setStatus("");
    }
  };

  const onApply = () => {
    if (!proposal) return;
    const s = useStore.getState();
    proposal.complete.forEach((t) => s.completeGlobalTask(t.id));
    proposal.newTasks.forEach((t) => {
      const id = s.addGlobalTask({
        title: t.title,
        recurrence: t.recurrence,
        baseType: t.baseType,
        parentId: null,
        ...(t.expiresAt ? { expiresAt: t.expiresAt } : {}),
      });
      if (t.plan) s.addToMyDay(id, t.baseType, t.plan);
    });
    proposal.memoryAdd.forEach((n) => s.addMemory(n));
    proposal.memoryRemove.forEach((n) => s.removeMemory(n));
    proposal.myDay.forEach((m) => s.addToMyDay(m.task.id, m.task.baseType, m.targetValue));
    proposal.setLogs.forEach((x) => s.setHistoryForDay(x.task.id, toStoreKey(x.date), x.amount));
    proposal.setGoals.forEach((x) => s.updateGlobalTask(x.task.id, { weeklyGoal: x.goal }));
    proposal.removeFromDay.forEach((x) => s.removeDailyTask(x.dailyId));
    proposal.deleteTasks.forEach((x) => s.removeGlobalTask(x.task.id));
    setProposal(null);
    flash("Aplicado. Veja Tarefas e Meu dia.");
  };

  const onStop = () => abort.current?.abort();

  const onNewChat = () => {
    abort.current?.abort();
    abort.current = null;
    setHistory([]);
    setProposal(null);
    setAttachments([]);
    setDraft("");
    setError("");
    setBusy(false);
  };

  return (
    <div className="space-y-8">
      <ApiKeySection onKeyChange={setApiKey} />

      <CalendarSettings />
      <NotificationSettings />
      <MemoryPanel />
      <CloudSync />
      <BackupPanel />

      <section>
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <p className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
              Conversa
            </p>
            <div className="flex overflow-hidden rounded-full border border-border text-[11px]">
              {(["smart", "fast"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => {
                    setSpeed(v);
                    saveSpeed(v);
                  }}
                  title={
                    v === "fast"
                      ? "Modelo mais leve: mais rápido, menos cuidadoso com fotos e planejamento"
                      : "Melhores respostas, pode ser mais lento"
                  }
                  className={`px-2.5 py-1 ${
                    speed === v ? "bg-foreground text-background" : "text-muted-foreground"
                  }`}
                >
                  {v === "fast" ? "Rápido" : "Inteligente"}
                </button>
              ))}
            </div>
          </div>
          <div className="flex gap-1">
            <Button
              variant="ghost"
              size="sm"
              onClick={onCopy}
              aria-label="Copiar tarefas como JSON"
            >
              <Copy className="size-4" />
            </Button>
            {history.length > 0 && (
              <Button variant="ghost" size="sm" onClick={onNewChat} aria-label="Nova conversa">
                <Trash2 className="size-4" />
              </Button>
            )}
          </div>
        </div>

        <div className="space-y-3">
          {history.length === 0 && !busy && (
            <p className="py-8 text-center text-sm text-muted-foreground">
              Pergunte qualquer coisa. Envie a foto de uma lista ou um PDF. Diga &ldquo;planeje meu
              dia&rdquo; e o Gemini sugere mudanças que você pode aprovar.
            </p>
          )}
          {history.map((turn, i) => (
            <Bubble key={i} turn={turn} />
          ))}
          {busy && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Pensando… {elapsed}s
              {status ? ` · ${status}` : ""}
            </div>
          )}
          {meta && !busy && (
            <p className="text-[11px] text-muted-foreground">
              {meta.model} · {(meta.ms / 1000).toFixed(1)}s
              {meta.calls > 1 ? ` · ${meta.calls} etapas` : ""}
            </p>
          )}
          {proposal && !busy && (
            <ProposalCard
              proposal={proposal}
              onApply={onApply}
              onDiscard={() => setProposal(null)}
            />
          )}
          {error && <p className="text-sm text-destructive">{error}</p>}
          {notice && <p className="text-sm text-muted-foreground">{notice}</p>}
          <div ref={bottom} />
        </div>

        {attachments.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {attachments.map((a, i) => (
              <div key={i} className="relative">
                {a.mimeType.startsWith("image/") ? (
                  <img
                    src={`data:${a.mimeType};base64,${a.data}`}
                    alt={a.name}
                    className="size-16 rounded-lg object-cover"
                  />
                ) : (
                  <div className="flex size-16 flex-col items-center justify-center rounded-lg bg-muted text-[10px]">
                    <FileText className="size-5" />
                    PDF
                  </div>
                )}
                <button
                  onClick={() => setAttachments((prev) => prev.filter((_, j) => j !== i))}
                  className="absolute -right-1.5 -top-1.5 rounded-full bg-foreground p-0.5 text-background"
                  aria-label="Remover anexo"
                >
                  <X className="size-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="mt-3 flex items-end gap-2">
          <input
            ref={fileInput}
            type="file"
            accept="image/*,application/pdf"
            multiple
            className="hidden"
            onChange={(e) => onPickFiles(e.target.files)}
          />
          <Button
            variant="outline"
            size="icon"
            onClick={() => fileInput.current?.click()}
            disabled={busy || attachments.length >= MAX_ATTACHMENTS}
            aria-label="Anexar imagem ou PDF"
          >
            <Paperclip className="size-4" />
          </Button>
          <Textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Mensagem para o Gemini"
            rows={1}
            className="min-h-10 flex-1 resize-none"
          />
          {busy ? (
            <Button size="icon" variant="outline" onClick={onStop} aria-label="Parar">
              <Square className="size-4" />
            </Button>
          ) : (
            <Button
              size="icon"
              onClick={onSend}
              disabled={!apiKey.trim() || (!draft.trim() && attachments.length === 0)}
              aria-label="Enviar"
            >
              <Send className="size-4" />
            </Button>
          )}
        </div>
      </section>
    </div>
  );
}
