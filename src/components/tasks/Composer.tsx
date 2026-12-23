import { useState } from "react";
import { motion } from "framer-motion";
import { X } from "lucide-react";
import { GoalPicker } from "@/components/GoalPicker";
import {
  useStore,
  type Recurrence,
  type TrackingType,
  localDate,
  type WeeklyGoal,
} from "@/lib/store";
import { recurrenceLabel, typeLabel } from "@/lib/labels";
import { cleanGoal } from "@/lib/stats";

export function Composer({ onClose }: { onClose: () => void }) {
  const addGlobalTask = useStore((s) => s.addGlobalTask);
  const globalTasks = useStore((s) => s.globalTasks);
  const [title, setTitle] = useState("");
  const [recurrence, setRecurrence] = useState<Recurrence>("Once");
  const [baseType, setBaseType] = useState<TrackingType>("Simple");
  const [parentId, setParentId] = useState<string>("");
  const [goal, setGoal] = useState<WeeklyGoal | null>(null);
  const [hasExpiration, setHasExpiration] = useState(false);
  const [expiresAt, setExpiresAt] = useState(localDate());

  const parentOptions = globalTasks.filter(
    (g) => g.recurrence === "Repetitive" && !g.parentId && !g.isGloballyCompleted,
  );

  const submit = () => {
    if (!title.trim()) return;
    addGlobalTask({
      title: title.trim(),
      recurrence,
      baseType,
      parentId: recurrence === "Repetitive" && parentId ? parentId : null,
      ...(recurrence === "Once" && hasExpiration && expiresAt ? { expiresAt } : {}),
      ...(recurrence === "Repetitive" && cleanGoal(goal, baseType)
        ? { weeklyGoal: cleanGoal(goal, baseType) }
        : {}),
    });
    onClose();
  };

  const Chip = ({ on, children, ...p }: React.ComponentProps<"button"> & { on: boolean }) => (
    <button
      {...p}
      className={`rounded-full border px-3 py-1.5 text-xs transition-colors ${
        on
          ? "border-foreground bg-foreground text-background"
          : "border-border text-muted-foreground"
      }`}
    >
      {children}
    </button>
  );

  return (
    <motion.div
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      className="mb-4 rounded-lg border border-border bg-card p-4"
    >
      <div className="flex items-center gap-2">
        <input
          autoFocus
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && submit()}
          placeholder="Título da tarefa"
          className="w-full bg-transparent text-[15px] outline-none placeholder:text-muted-foreground"
        />
        <button onClick={onClose} aria-label="Fechar">
          <X className="size-4 text-muted-foreground" />
        </button>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {(["Once", "Repetitive"] as const).map((r) => (
          <Chip key={r} on={recurrence === r} onClick={() => setRecurrence(r)}>
            {recurrenceLabel[r]}
          </Chip>
        ))}
        <span className="mx-1 w-px bg-border" />
        {(["Simple", "Time", "Count"] as const).map((t) => (
          <Chip key={t} on={baseType === t} onClick={() => setBaseType(t)}>
            {typeLabel[t]}
          </Chip>
        ))}
      </div>
      {recurrence === "Repetitive" && parentOptions.length > 0 && (
        <select
          value={parentId}
          onChange={(e) => setParentId(e.target.value)}
          aria-label="Parte de uma tarefa principal"
          className="mt-3 w-full rounded-lg border border-border bg-transparent px-2 py-1.5 text-xs text-muted-foreground outline-none"
        >
          <option value="">Tarefa avulsa</option>
          {parentOptions.map((p) => (
            <option key={p.id} value={p.id}>
              Parte de: {p.title}
            </option>
          ))}
        </select>
      )}
      {recurrence === "Repetitive" && (
        <div className="mt-3">
          <GoalPicker baseType={baseType} value={goal} onChange={setGoal} />
        </div>
      )}
      {recurrence === "Once" && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <Chip on={hasExpiration} onClick={() => setHasExpiration(true)}>
            Vence em
          </Chip>
          <Chip on={!hasExpiration} onClick={() => setHasExpiration(false)}>
            Sem vencimento
          </Chip>
          {hasExpiration && (
            <input
              type="date"
              value={expiresAt}
              onChange={(e) => setExpiresAt(e.target.value)}
              className="ml-auto min-w-0 bg-transparent text-xs text-muted-foreground outline-none"
            />
          )}
        </div>
      )}
      <button
        onClick={submit}
        className="mt-4 w-full rounded-xl bg-foreground py-2.5 text-sm font-medium text-background"
      >
        Adicionar tarefa
      </button>
    </motion.div>
  );
}
