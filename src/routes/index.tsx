import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { Plus } from "lucide-react";
import { BottomNav } from "@/components/BottomNav";
import { AddToDaySheet } from "@/components/AddToDaySheet";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useDailyReset } from "@/components/useDailyReset";
import { useHydrated } from "@/components/useHydrated";
import { useStore, type GlobalTask } from "@/lib/store";
import { Composer } from "@/components/tasks/Composer";
import { TaskRow } from "@/components/tasks/TaskRow";
import { TaskStats } from "@/components/tasks/TaskStats";
import { EditTaskDialog } from "@/components/tasks/EditTaskDialog";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Tarefas · Slate" },
      {
        name: "description",
        content: "Uma lista calma e minimalista. Segure uma tarefa para planejá-la no seu dia.",
      },
      { property: "og:title", content: "Tarefas · Slate" },
      {
        property: "og:description",
        content: "Uma lista calma e minimalista. Segure uma tarefa para planejá-la no seu dia.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AllTasks,
});

function AllTasks() {
  useDailyReset();
  const hydrated = useHydrated();
  const globalTasks = useStore((s) => s.globalTasks);
  const dailyTasks = useStore((s) => s.dailyTasks);
  const removeGlobalTask = useStore((s) => s.removeGlobalTask);
  const [selected, setSelected] = useState<GlobalTask | null>(null);
  const [statsTaskId, setStatsTaskId] = useState<string | null>(null);
  const statsTask = globalTasks.find((g) => g.id === statsTaskId) ?? null;
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const pendingDelete = globalTasks.find((g) => g.id === pendingDeleteId) ?? null;
  const [pendingEditId, setPendingEditId] = useState<string | null>(null);
  const pendingEdit = globalTasks.find((g) => g.id === pendingEditId) ?? null;
  const [composing, setComposing] = useState(false);

  const { expiringOnce, nonExpiringOnce, repetitive, childrenOf, parentIds } = useMemo(() => {
    const active = globalTasks.filter((t) => !t.isGloballyCompleted);
    const parents = new Set(active.map((t) => t.parentId).filter(Boolean) as string[]);
    const once = active.filter((t) => t.recurrence === "Once");
    return {
      expiringOnce: once
        .filter((t) => Boolean(t.expiresAt))
        .sort((a, b) => (a.expiresAt ?? "9999").localeCompare(b.expiresAt ?? "9999")),
      nonExpiringOnce: once.filter((t) => !t.expiresAt),
      repetitive: active.filter((t) => t.recurrence === "Repetitive" && !t.parentId),
      childrenOf: (id: string) => active.filter((t) => t.parentId === id),
      parentIds: parents,
    };
  }, [globalTasks]);

  const plannedToday = new Set(dailyTasks.map((d) => d.globalTaskId));

  const tryPlan = (task: GlobalTask) => {
    if (parentIds.has(task.id) || plannedToday.has(task.id)) return;
    setSelected(task);
  };

  const rowProps = (task: GlobalTask) => ({
    task,
    isParent: parentIds.has(task.id),
    onPrimaryClick: () => {
      if (parentIds.has(task.id)) {
        setStatsTaskId(task.id);
      } else {
        tryPlan(task);
      }
    },
    onLongPress: () => setStatsTaskId(task.id),
    onRequestEdit: () => setPendingEditId(task.id),
    onRequestDelete: () => setPendingDeleteId(task.id),
  });

  return (
    <div className="mx-auto min-h-screen max-w-md px-6 pb-28 pt-12">
      <header className="mb-8 flex items-end justify-between">
        <div>
          <h1 className="text-[28px] font-medium tracking-tight">Tarefas</h1>
        </div>
        <button
          onClick={() => setComposing((v) => !v)}
          aria-label="Nova tarefa"
          className="grid size-9 place-items-center rounded-full border border-border transition-colors hover:bg-muted"
        >
          <Plus className="size-4" />
        </button>
      </header>

      <AnimatePresence>
        {composing && <Composer onClose={() => setComposing(false)} />}
      </AnimatePresence>

      {hydrated && repetitive.length > 0 && (
        <section className="mb-8">
          <p className="mb-1 text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
            Recorrentes
          </p>
          <ul>
            {repetitive.map((t) => (
              <div key={t.id}>
                <TaskRow {...rowProps(t)} />
                {childrenOf(t.id).map((child) => (
                  <TaskRow key={child.id} {...rowProps(child)} nested />
                ))}
              </div>
            ))}
          </ul>
        </section>
      )}

      {hydrated && (expiringOnce.length > 0 || nonExpiringOnce.length > 0) && (
        <section className="mb-8">
          {expiringOnce.length > 0 && (
            <div className="mb-6">
              <p className="mb-1 text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
                Única · Com vencimento
              </p>
              <ul>
                {expiringOnce.map((t) => (
                  <TaskRow key={t.id} {...rowProps(t)} />
                ))}
              </ul>
            </div>
          )}

          {nonExpiringOnce.length > 0 && (
            <div>
              <p className="mb-1 text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
                Única · Sem vencimento
              </p>
              <ul>
                {nonExpiringOnce.map((t) => (
                  <TaskRow key={t.id} {...rowProps(t)} />
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {hydrated &&
        expiringOnce.length === 0 &&
        nonExpiringOnce.length === 0 &&
        repetitive.length === 0 && (
          <p className="mt-24 text-center text-sm text-muted-foreground">Nada por aqui ainda.</p>
        )}

      <AddToDaySheet task={selected} onClose={() => setSelected(null)} />
      <TaskStats task={statsTask} allTasks={globalTasks} onClose={() => setStatsTaskId(null)} />

      <AlertDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => !open && setPendingDeleteId(null)}
      >
        <AlertDialogContent className="max-w-sm rounded-lg border-border bg-card">
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir tarefa?</AlertDialogTitle>
            <AlertDialogDescription>
              Tem certeza de que quer excluir esta tarefa? Esta ação não pode ser desfeita.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2 sm:gap-0">
            <AlertDialogCancel className="border-border bg-transparent">Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (pendingDeleteId) removeGlobalTask(pendingDeleteId);
                setPendingDeleteId(null);
              }}
            >
              Excluir
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <EditTaskDialog task={pendingEdit} onClose={() => setPendingEditId(null)} />
      <BottomNav />
    </div>
  );
}
