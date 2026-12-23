import { motion } from "framer-motion";
import { ChevronDown, ChevronUp, Pencil, Trash2 } from "lucide-react";
import { useLongPress } from "@/components/useLongPress";
import { formatMinutes, useStore, type GlobalTask } from "@/lib/store";
import { typeLabel } from "@/lib/labels";
import { progressLabel, weekProgress } from "@/lib/stats";
import { formatDateDDMMYYYY } from "@/lib/format";

export function TaskRow({
  task,
  isParent,
  nested,
  onPrimaryClick,
  onLongPress,
  onRequestEdit,
  onRequestDelete,
}: {
  task: GlobalTask;
  isParent: boolean;
  nested?: boolean;
  onPrimaryClick: () => void;
  onLongPress: () => void;
  onRequestEdit: () => void;
  onRequestDelete: () => void;
}) {
  const moveGlobalTask = useStore((s) => s.moveGlobalTask);
  const { pressing, handlers, consumeLongPress } = useLongPress(onLongPress);
  const loggedTime =
    task.baseType === "Time"
      ? task.history.reduce((total, entry) => total + entry.amountLogged, 0)
      : 0;

  const wp =
    !isParent && task.recurrence === "Repetitive" && task.weeklyGoal ? weekProgress(task) : null;
  const goalText = wp ? `${progressLabel(task, wp)} nesta semana${wp.met ? " ✓" : ""}` : "";

  const subtitle =
    task.recurrence === "Once"
      ? `${typeLabel[task.baseType]} · ${formatDateDDMMYYYY(task.expiresAt)}${loggedTime > 0 ? ` · ${formatMinutes(loggedTime)} registrados` : ""}`
      : isParent
        ? "Tarefa principal"
        : goalText
          ? `${typeLabel[task.baseType]} · ${goalText}`
          : typeLabel[task.baseType];

  return (
    <motion.li
      layout
      {...handlers}
      onClick={() => {
        if (consumeLongPress()) return;
        onPrimaryClick();
      }}
      animate={{ scale: pressing ? 0.96 : 1, opacity: pressing ? 0.7 : 1 }}
      transition={{ duration: pressing ? 0.45 : 0.18 }}
      className={`flex select-none items-center justify-between border-b border-border py-4 ${
        nested ? "pl-4" : ""
      }`}
    >
      <div className="min-w-0">
        <p className="truncate text-[15px]">{task.title}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>
      </div>

      <div className="ml-3 flex shrink-0 items-center gap-3">
        <button
          onClick={(e) => {
            e.stopPropagation();
            moveGlobalTask(task.id, -1);
          }}
          aria-label="Mover para cima"
          className="p-1.5 text-muted-foreground/60 transition-colors hover:text-foreground"
        >
          <ChevronUp className="size-4" />
        </button>
        <button
          onClick={(e) => {
            e.stopPropagation();
            moveGlobalTask(task.id, 1);
          }}
          aria-label="Mover para baixo"
          className="p-1.5 text-muted-foreground/60 transition-colors hover:text-foreground"
        >
          <ChevronDown className="size-4" />
        </button>

        <button
          onClick={(e) => {
            e.stopPropagation();
            onRequestEdit();
          }}
          aria-label="Editar tarefa"
          className="p-1.5 text-muted-foreground/60 transition-colors hover:text-foreground"
        >
          <Pencil className="size-4" />
        </button>

        <button
          onClick={(e) => {
            e.stopPropagation();
            onRequestDelete();
          }}
          aria-label="Excluir tarefa"
          className="p-1.5 text-muted-foreground/60 transition-colors hover:text-destructive"
        >
          <Trash2 className="size-4" />
        </button>
      </div>
    </motion.li>
  );
}
