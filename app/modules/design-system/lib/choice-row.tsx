import type { ReactNode } from "react";
import { useCallback } from "react";

interface ChoiceRowParts {
  readonly label: string;
  readonly name: string;
  readonly value: string;
  readonly chosen: boolean;
  readonly onChoose: (value: string) => void;
}

export function ChoiceRow(parts: ChoiceRowParts): ReactNode {
  const { onChoose, value } = parts;
  const handleChange = useCallback(() => {
    onChoose(value);
  }, [onChoose, value]);
  return (
    <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-hover">
      <input
        checked={parts.chosen}
        className="shrink-0 accent-foreground"
        name={parts.name}
        onChange={handleChange}
        type="radio"
        value={value}
      />
      <span className="truncate">{parts.label}</span>
    </label>
  );
}
