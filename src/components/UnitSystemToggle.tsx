import React from "react";
import type { MeasurementSystem } from "../types";

interface UnitSystemToggleProps {
  value: MeasurementSystem;
  onChange: (next: MeasurementSystem) => void;
  defaultSystem?: MeasurementSystem;
  size?: "sm" | "md";
  className?: string;
}

const OPTIONS: Array<{ id: MeasurementSystem; label: string }> = [
  { id: "volume", label: "Cups" },
  { id: "grams", label: "Grams" },
];

export default function UnitSystemToggle({
  value,
  onChange,
  defaultSystem,
  size = "md",
  className = "",
}: UnitSystemToggleProps) {
  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      onChange(value === "volume" ? "grams" : "volume");
    }
  };

  return (
    <div
      role="radiogroup"
      aria-label="Ingredient measurement units"
      onKeyDown={handleKeyDown}
      className={`inline-flex items-center rounded-full border border-border bg-secondary/60 p-0.5 print:hidden ${className}`}
    >
      {OPTIONS.map((opt) => {
        const active = value === opt.id;
        const isOriginal = defaultSystem === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            role="radio"
            aria-checked={active}
            title={
              isOriginal
                ? `${opt.label} (original recipe units)`
                : `Switch ingredients to ${opt.label.toLowerCase()}`
            }
            onClick={() => onChange(opt.id)}
            className={`rounded-full font-medium transition-all cursor-pointer whitespace-nowrap select-none focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-1 ${
              size === "sm"
                ? "h-6 px-2.5 text-[11px]"
                : "h-7 px-3 text-xs"
            } ${
              active
                ? "bg-foreground text-background shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
