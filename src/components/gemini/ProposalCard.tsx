import { Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatAmount, goalLabel } from "@/lib/stats";
import { type Proposal } from "@/lib/gemini";
import { recurrenceLabel, typeLabel } from "@/lib/labels";

const label = "mb-2 text-[11px] uppercase tracking-[0.18em] text-muted-foreground";

export function ProposalCard({
  proposal,
  onApply,
  onDiscard,
}: {
  proposal: Proposal;
  onApply: () => void;
  onDiscard: () => void;
}) {
  return (
    <div className="rounded-2xl border border-border p-4">
      <p className={label}>O Gemini quer alterar</p>

      {proposal.myDay.length > 0 && (
        <div className="mb-3">
          <p className="mb-1 text-xs text-muted-foreground">Adicionar ao Meu dia</p>
          <ul className="divide-y divide-border">
            {proposal.myDay.map((m) => (
              <li key={m.task.id} className="py-1.5 text-sm">
                {m.task.title}
                <span className="ml-2 text-xs text-muted-foreground">
                  {m.task.baseType === "Time"
                    ? `${m.targetValue} min`
                    : m.task.baseType === "Count"
                      ? `×${m.targetValue}`
                      : ""}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {proposal.newTasks.length > 0 && (
        <div className="mb-3">
          <p className="mb-1 text-xs text-muted-foreground">Novas tarefas</p>
          <ul className="divide-y divide-border">
            {proposal.newTasks.map((t, i) => (
              <li key={i} className="py-1.5 text-sm">
                {t.title}
                <span className="ml-2 text-xs text-muted-foreground">
                  {recurrenceLabel[t.recurrence]} · {typeLabel[t.baseType]}
                  {t.expiresAt ? ` · vence ${t.expiresAt}` : ""}
                  {t.plan ? " · + Meu dia" : ""}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {proposal.complete.length > 0 && (
        <div className="mb-3">
          <p className="mb-1 text-xs text-muted-foreground">Marcar como concluídas</p>
          <ul className="divide-y divide-border">
            {proposal.complete.map((t) => (
              <li key={t.id} className="py-1.5 text-sm">
                {t.title}
              </li>
            ))}
          </ul>
        </div>
      )}

      {proposal.removeFromDay.length > 0 && (
        <div className="mb-3">
          <p className="mb-1 text-xs text-muted-foreground">Tirar do Meu dia</p>
          <ul className="divide-y divide-border">
            {proposal.removeFromDay.map((x) => (
              <li key={x.task.id} className="py-1.5 text-sm">
                {x.task.title}
              </li>
            ))}
          </ul>
        </div>
      )}

      {(proposal.memoryAdd.length > 0 || proposal.memoryRemove.length > 0) && (
        <div className="mb-3">
          <p className="mb-1 text-xs text-muted-foreground">Memória</p>
          <ul className="divide-y divide-border">
            {proposal.memoryAdd.map((n) => (
              <li key={`a-${n}`} className="py-1.5 text-sm">
                <span className="mr-2 text-xs text-muted-foreground">Lembrar</span>
                {n}
              </li>
            ))}
            {proposal.memoryRemove.map((n) => (
              <li key={`r-${n}`} className="py-1.5 text-sm">
                <span className="mr-2 text-xs text-destructive">Esquecer</span>
                {n}
              </li>
            ))}
          </ul>
        </div>
      )}

      {proposal.setLogs.length > 0 && (
        <div className="mb-3">
          <p className="mb-1 text-xs text-muted-foreground">Histórico</p>
          <ul className="divide-y divide-border">
            {proposal.setLogs.map((x) => (
              <li key={`${x.task.id}${x.date}`} className="py-1.5 text-sm">
                {x.task.title}
                <span className="ml-2 text-xs text-muted-foreground">
                  {x.date.split("-").reverse().join("/")}:{" "}
                  {x.amount > 0 ? formatAmount(x.task.baseType, x.amount) || "feito" : "apagar dia"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {proposal.setGoals.length > 0 && (
        <div className="mb-3">
          <p className="mb-1 text-xs text-muted-foreground">Metas semanais</p>
          <ul className="divide-y divide-border">
            {proposal.setGoals.map((x) => (
              <li key={x.task.id} className="py-1.5 text-sm">
                {x.task.title}
                <span className="ml-2 text-xs text-muted-foreground">
                  {x.goal ? goalLabel(x.goal, x.task.baseType) : "remover meta"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {proposal.deleteTasks.length > 0 && (
        <div className="mb-3 rounded-lg border border-destructive/50 p-3">
          <p className="mb-1 text-xs font-medium text-destructive">
            Excluir definitivamente (sem desfazer)
          </p>
          <ul className="divide-y divide-border">
            {proposal.deleteTasks.map((x) => (
              <li key={x.task.id} className="py-1.5 text-sm">
                {x.task.title}
                <span className="ml-2 text-xs text-muted-foreground">
                  {x.subtaskCount > 0
                    ? `também exclui ${x.subtaskCount} subtarefa${x.subtaskCount > 1 ? "s" : ""} e o histórico`
                    : "e o histórico dela"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex gap-2">
        <Button
          onClick={onApply}
          variant={proposal.deleteTasks.length > 0 ? "destructive" : "default"}
          className="flex-1"
        >
          <Check className="size-4" />{" "}
          {proposal.deleteTasks.length > 0 ? "Aplicar e excluir" : "Aplicar"}
        </Button>
        <Button variant="outline" onClick={onDiscard}>
          <X className="size-4" /> Descartar
        </Button>
      </div>
    </div>
  );
}
