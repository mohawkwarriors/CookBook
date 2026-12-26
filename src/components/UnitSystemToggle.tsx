import React, { memo, useId, useRef } from "react";
import { m, useReducedMotion } from "motion/react";
import type { MeasurementSystem } from "../types";
import { APPLE_SEGMENT_SPRING, REDUCED_MOTION_TRANSITION } from "../lib/motionPresets";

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

const UnitSystemToggle = memo(function UnitSystemToggle({
  value,
  onChange,
  defaultSystem,
  size = "md",
  className = "",
}: UnitSystemToggleProps) {
  const toggleId = useId();
  const prefersReducedMotion = Boolean(useReducedMotion());
  const buttonRefs = useRef<Record<MeasurementSystem, HTMLButtonElement | null>>({
    volume: null,
    grams: null,
  });

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (
      e.key === "ArrowLeft" ||
      e.key === "ArrowRight" ||
      e.key === "ArrowUp" ||
      e.key === "ArrowDown"
    ) {
      e.preventDefault();
      const next: MeasurementSystem = value === "volume" ? "grams" : "volume";
      onChange(next);
      buttonRefs.current[next]?.focus();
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
            ref={(el) => {
              buttonRefs.current[opt.id] = el;
            }}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            title={
              isOriginal
                ? `${opt.label} (original recipe units)`
                : `Switch ingredients to ${opt.label.toLowerCase()}`
            }
            onClick={() => onChange(opt.id)}
            className={`relative rounded-full font-medium transition-colors duration-200 cursor-pointer whitespace-nowrap select-none focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-1 ${
              size === "sm"
                ? "min-h-11 px-3 text-xs lg:min-h-0 lg:h-6 lg:px-2.5 lg:text-[11px] [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:px-3"
                : "min-h-11 px-3.5 text-xs lg:min-h-0 lg:h-7 lg:px-3 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:px-3.5"
            } ${
              active
                ? "text-background"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {active && (
              <m.span
                layoutId={`unit-toggle-pill-${toggleId}`}
                transition={prefersReducedMotion ? REDUCED_MOTION_TRANSITION : APPLE_SEGMENT_SPRING}
                className="absolute inset-0 rounded-full bg-foreground shadow-xs"
                aria-hidden="true"
              />
            )}
            <span className="relative z-10">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
});

export default UnitSystemToggle;

