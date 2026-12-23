import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";

/**
 * A number input that can be typed into freely. A value is saved as soon as it is inside the
 * range; leaving the field brings an empty or out-of-range entry back to a valid number.
 */
export function NumberField({
  value,
  min,
  max,
  onChange,
  className,
  label,
}: {
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  className?: string;
  label: string;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);

  return (
    <Input
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      aria-label={label}
      value={draft}
      onChange={(e) => {
        setDraft(e.target.value);
        const n = Number(e.target.value);
        if (Number.isInteger(n) && n >= min && n <= max) onChange(n);
      }}
      onBlur={() => {
        const n = Math.round(Number(draft));
        const next = draft && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : value;
        setDraft(String(next));
        onChange(next);
      }}
      className={className}
    />
  );
}
