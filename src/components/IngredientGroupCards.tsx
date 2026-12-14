import React, { useId } from "react";
import { motion, AnimatePresence, useReducedMotion } from "motion/react";
import { Check, ChevronDown } from "lucide-react";
import type { Ingredient } from "../types";
import { IngredientGroup } from "../lib/recipeComponents";
import { APPLE_EASE, REDUCED_MOTION_TRANSITION } from "../lib/motionPresets";
import AnimatedCheckCircle from "./AnimatedCheckCircle";

interface IngredientGroupCardsProps {
  groups: IngredientGroup[];
  completedIngredients: Set<number>;
  collapsedGroups: Set<string>;
  onToggleGroupCollapsed: (groupId: string) => void;
  onToggleIngredient: (originalIdx: number) => void;
  formatAmount: (amount: number) => string;
  formatIngredientQty?: (ingredient: Ingredient) => string;
  formatDisplayName?: (name: string, ingredient: Ingredient) => string;
  compact?: boolean;
}

export default function IngredientGroupCards({
  groups,
  completedIngredients,
  collapsedGroups,
  onToggleGroupCollapsed,
  onToggleIngredient,
  formatAmount,
  formatIngredientQty,
  formatDisplayName,
  compact = false,
}: IngredientGroupCardsProps) {
  const instanceId = useId();
  const prefersReducedMotion = Boolean(useReducedMotion());

  return (
    <div className={compact ? "space-y-3" : "space-y-3.5"}>
      {groups.map((group) => {
        const doneCount = group.items.filter((item) =>
          completedIngredients.has(item.originalIdx)
        ).length;
        const isGroupDone =
          group.items.length > 0 && doneCount === group.items.length;
        const isCollapsed = collapsedGroups.has(group.id);
        const panelId = `${instanceId}-${group.id}`;

        return (
          <section
            key={group.id}
            data-ing-group-id={group.id}
            className={`rounded-2xl border overflow-hidden transition-colors duration-300 ${
              isGroupDone
                ? "border-primary/40 bg-secondary/30"
                : "border-border bg-card/70"
            }`}
          >
            {/* Tinted Collapsible Section Header */}
            <button
              type="button"
              aria-expanded={!isCollapsed}
              aria-controls={panelId}
              onClick={() => onToggleGroupCollapsed(group.id)}
              className="w-full px-3.5 py-2.5 bg-secondary/55 hover:bg-secondary/85 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-[-2px]"
            >
              <span
                className={`text-sm font-semibold tracking-tight transition-colors duration-200 ${
                  isGroupDone
                    ? "text-muted-foreground line-through"
                    : "text-foreground"
                }`}
              >
                {group.title}
              </span>

              <span className="flex items-center gap-2 shrink-0">
                <span
                  className={`inline-flex items-center gap-1 text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-full border transition-colors duration-200 ${
                    isGroupDone
                      ? "bg-primary/15 text-primary-dark dark:text-primary border-primary/30 font-semibold"
                      : "bg-card/80 text-muted-foreground border-border/70"
                  }`}
                >
                  {isGroupDone ? (
                    <>
                      <Check className="w-3 h-3" strokeWidth={3} />
                      <span>Done</span>
                    </>
                  ) : (
                    <span>
                      {doneCount} / {group.items.length}
                    </span>
                  )}
                </span>
                <ChevronDown
                  className={`w-4 h-4 text-muted-foreground transition-transform duration-250 print:hidden ${
                    isCollapsed ? "-rotate-90" : ""
                  }`}
                />
              </span>
            </button>

            {/* Collapsible Ingredient Rows */}
            <AnimatePresence initial={false}>
              {!isCollapsed && (
                <motion.div
                  id={panelId}
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={
                    prefersReducedMotion
                      ? REDUCED_MOTION_TRANSITION
                      : { duration: 0.24, ease: APPLE_EASE }
                  }
                  className="overflow-hidden border-t border-border/70 bg-card/40 print:!h-auto print:!opacity-100"
                >
                  <ul className="divide-y divide-border/60">
                    {group.items.map((item) => {
                      const isCompleted = completedIngredients.has(item.originalIdx);
                      const label = formatDisplayName
                        ? formatDisplayName(item.displayName, item.ingredient)
                        : item.displayName;
                      const qtyText = formatIngredientQty
                        ? formatIngredientQty(item.ingredient)
                        : [formatAmount(item.ingredient.amount), item.ingredient.unit]
                            .filter(Boolean)
                            .join(" ");

                      return (
                        <li key={item.originalIdx}>
                          <button
                            type="button"
                            aria-pressed={isCompleted}
                            onClick={() => onToggleIngredient(item.originalIdx)}
                            className={`w-full flex items-start justify-between gap-3 ${
                              compact ? "px-3.5 py-3 sm:py-2.5" : "px-3.5 py-3 sm:py-2.5"
                            } text-left group hover:bg-secondary/45 active:scale-[0.995] transition-all duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-[-2px]`}
                          >
                            <span className="flex items-start gap-3 min-w-0 flex-1">
                              <AnimatedCheckCircle checked={isCompleted} />
                              <span
                                className={`text-[15px] sm:text-sm leading-snug break-words transition-all duration-300 ${
                                  isCompleted
                                    ? "line-through text-muted-foreground opacity-70"
                                    : "text-foreground opacity-100"
                                }`}
                              >
                                {label}
                              </span>
                            </span>

                            {qtyText && (
                              <motion.span
                                key={qtyText}
                                initial={prefersReducedMotion ? false : { opacity: 0.45, y: -3 }}
                                animate={{ opacity: isCompleted ? 0.55 : 1, y: 0 }}
                                transition={
                                  prefersReducedMotion
                                    ? REDUCED_MOTION_TRANSITION
                                    : { duration: 0.22, ease: APPLE_EASE }
                                }
                                className={`font-mono text-sm leading-snug mt-[1px] font-semibold tabular-nums text-right whitespace-nowrap shrink-0 transition-colors duration-200 ${
                                  isCompleted
                                    ? "text-muted-foreground"
                                    : "text-foreground/85"
                                }`}
                              >
                                {qtyText}
                              </motion.span>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </motion.div>
              )}
            </AnimatePresence>
          </section>
        );
      })}
    </div>
  );
}
