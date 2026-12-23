import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { GoalPicker } from "@/components/GoalPicker";
import {
  useStore,
  type GlobalTask,
  type TrackingType,
  localDate,
  type WeeklyGoal,
} from "@/lib/store";
import { cleanGoal } from "@/lib/stats";

export function EditTaskDialog({
  task,
  onClose,
}: {
  task: GlobalTask | null;
  onClose: () => void;
}) {
  const updateGlobalTask = useStore((s) => s.updateGlobalTask);
  const [title, setTitle] = useState("");
  const [hasExpiration, setHasExpiration] = useState(false);
  const [expiresAt, setExpiresAt] = useState("");
  const [baseType, setBaseType] = useState<TrackingType>("Simple");
  const [goal, setGoal] = useState<WeeklyGoal | null>(null);
  const hasChildren = useStore((s) =>
    task ? s.globalTasks.some((g) => g.parentId === task.id) : false,
  );

  useMemo(() => {
    if (task) {
      setGoal(task.weeklyGoal ?? null);
      setTitle(task.title);
      setHasExpiration(Boolean(task.expiresAt));
      setExpiresAt(task.expiresAt || localDate());
      setBaseType(task.baseType);
    }
  }, [task]);

  if (!task) return null;

  const submit = () => {
    if (!title.trim()) return;
    updateGlobalTask(task.id, {
      title: title.trim(),
      baseType,
      expiresAt: task.recurrence === "Once" && hasExpiration && expiresAt ? expiresAt : undefined,
      ...(task.recurrence === "Repetitive" && !hasChildren
        ? { weeklyGoal: cleanGoal(goal, baseType) }
        : {}),
    });
    onClose();
  };

  return (
    <Dialog open={Boolean(task)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-w-sm rounded-lg border-border bg-card"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>Editar tarefa</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-4">
          <div>
            <label className="mb-1 block text-xs text-muted-foreground">Título</label>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>

          <div>
            <label className="mb-1 block text-xs text-muted-foreground">Tipo de tarefa</label>
            <select
              value={baseType}
              onChange={(e) => setBaseType(e.target.value as TrackingType)}
              className="w-full rounded-md border border-border bg-transparent px-3 py-2 text-sm text-foreground outline-none"
            >
              <option value="Simple" className="bg-card text-foreground">
                Simples
              </option>
              <option value="Time" className="bg-card text-foreground">
                Tempo
              </option>
              <option value="Count" className="bg-card text-foreground">
                Contagem
              </option>
            </select>
          </div>

          {task.recurrence === "Repetitive" && !hasChildren && (
            <GoalPicker baseType={baseType} value={goal} onChange={setGoal} />
          )}

          {task.recurrence === "Once" && (
            <div>
              <label className="mb-1 block text-xs text-muted-foreground">Vencimento</label>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  variant={hasExpiration ? "default" : "outline"}
                  size="sm"
                  onClick={() => setHasExpiration(true)}
                >
                  Vence em
                </Button>
                <Button
                  type="button"
                  variant={!hasExpiration ? "default" : "outline"}
                  size="sm"
                  onClick={() => setHasExpiration(false)}
                >
                  Sem vencimento
                </Button>
                {hasExpiration && (
                  <input
                    type="date"
                    value={expiresAt}
                    onChange={(e) => setExpiresAt(e.target.value)}
                    className="min-w-0 flex-1 rounded-md border border-border bg-transparent px-3 py-2 text-sm outline-none"
                  />
                )}
              </div>
            </div>
          )}
        </div>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="ghost" onClick={onClose} className="border border-border">
            Cancelar
          </Button>
          <Button onClick={submit} className="bg-foreground text-background">
            Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
