import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DayEditor } from "@/components/DayEditor";
import { GoalProgress } from "@/components/GoalProgress";
import { Heatmap } from "@/components/Heatmap";
import {
  aggregatedHistory,
  dayKey,
  formatMinutes,
  type GlobalTask,
  type HistoryEntry,
} from "@/lib/store";
import { dailyTotals, formatAmount } from "@/lib/stats";

type StatsPeriod = "Total" | "Yearly" | "Monthly" | "Weekly";

const PERIOD_LABEL: Record<StatsPeriod, string> = {
  Total: "Total",
  Yearly: "Anual",
  Monthly: "Mensal",
  Weekly: "Semanal",
};

function localDateParts(value: string) {
  const [year = 0, month = 0, day = 0] = value.split("-").map(Number);
  return { year, month, day, date: new Date(year, month - 1, day) };
}

function entriesForPeriod(history: HistoryEntry[], period: StatsPeriod) {
  if (period === "Total") return history;
  const now = localDateParts(dayKey()).date;
  if (period === "Yearly")
    return history.filter((entry) => localDateParts(entry.date).year === now.getFullYear());
  if (period === "Monthly") {
    return history.filter((entry) => {
      const { year, month } = localDateParts(entry.date);
      return year === now.getFullYear() && month === now.getMonth() + 1;
    });
  }
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  const end = new Date(start);
  end.setDate(end.getDate() + 7);
  return history.filter((entry) => {
    const date = localDateParts(entry.date).date;
    return date >= start && date < end;
  });
}

export function TaskStats({
  task,
  allTasks,
  onClose,
}: {
  task: GlobalTask | null;
  allTasks: GlobalTask[];
  onClose: () => void;
}) {
  const periods: StatsPeriod[] = ["Total", "Yearly", "Monthly", "Weekly"];
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  useEffect(() => setSelectedDay(null), [task?.id]);
  const children = task ? allTasks.filter((g) => g.parentId === task.id) : [];
  const isParent = children.length > 0;
  const history = task ? aggregatedHistory(task, allTasks) : [];

  const parentDaysDone = (entries: HistoryEntry[]) => {
    const dayCounts = new Map<string, Set<string>>();
    children.forEach((child) => {
      child.history.forEach((entry) => {
        if (!entries.includes(entry)) return;
        if (!dayCounts.has(entry.date)) dayCounts.set(entry.date, new Set());
        dayCounts.get(entry.date)!.add(child.id);
      });
    });
    return [...dayCounts.values()].filter((set) => set.size === children.length).length;
  };

  return (
    <Dialog open={Boolean(task)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85vh] max-w-sm overflow-y-auto rounded-lg border-border bg-card">
        <DialogHeader>
          <DialogTitle>{task?.title}</DialogTitle>
          <DialogDescription>
            {isParent ? "Progresso combinado das subtarefas" : "Histórico de progresso"}
          </DialogDescription>
        </DialogHeader>
        {task && (
          <>
            {!isParent && task.recurrence === "Repetitive" && task.weeklyGoal && (
              <GoalProgress task={task} />
            )}
            <div>
              <p className="mb-2 text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
                Diário
              </p>
              <Heatmap
                values={dailyTotals(history)}
                format={(n) =>
                  formatAmount(
                    isParent
                      ? children.some((c) => c.baseType === "Time")
                        ? "Time"
                        : "Count"
                      : task.baseType,
                    n,
                  )
                }
                selected={selectedDay}
                onSelect={(d) => setSelectedDay((cur) => (cur === d ? null : d))}
              />
              {selectedDay && !isParent && <DayEditor task={task} date={selectedDay} />}
              {selectedDay && isParent && (
                <p className="mt-2 text-xs text-muted-foreground">
                  Abra uma subtarefa para editar os dias.
                </p>
              )}
            </div>
            <div className="divide-y divide-border">
              {periods.map((period) => {
                const entries = entriesForPeriod(history, period);
                const daysDone = isParent
                  ? parentDaysDone(entries)
                  : new Set(entries.map((entry) => entry.date)).size;
                const amount = entries.reduce((total, entry) => total + entry.amountLogged, 0);
                const hasTime = isParent
                  ? children.some((c) => c.baseType === "Time")
                  : task.baseType === "Time";
                const showAmount = isParent ? hasTime : task.baseType !== "Simple";
                return (
                  <div key={period} className="flex items-center justify-between py-4">
                    <span className="text-sm text-muted-foreground">{PERIOD_LABEL[period]}</span>
                    <div className="text-right">
                      <p className="text-sm font-medium tabular-nums">
                        {daysDone} {daysDone === 1 ? "dia" : "dias"} feito
                        {daysDone === 1 ? "" : "s"}
                      </p>
                      {showAmount && (
                        <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
                          {hasTime ? formatMinutes(amount) : `${amount} no total`}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
