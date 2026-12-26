import React, { memo, useEffect, useMemo, useState } from "react";
import { m, useReducedMotion } from "motion/react";
import { Clock } from "lucide-react";
import type { MeasurementSystem } from "../types";
import { ComputedStepTiming, formatDurationShort } from "../lib/stepScheduler";
import {
  extractAllStepTimers,
  ExtractedStepTimer,
  formatTimerSeconds,
} from "../lib/stepTimer";
import { convertStepTemperatures } from "../lib/ingredientMeasurements";
import { APPLE_EASE, APPLE_POP_SPRING, REDUCED_MOTION_TRANSITION } from "../lib/motionPresets";
import { useStepTimer } from "../hooks/useStepTimer";
import StepTimerPill from "./StepTimerPill";

interface StepTimerContainerProps {
  recipeId?: string;
  recipeTitle?: string;
  recipePath?: string;
  stepIdx: number;
  stepNumber: number;
  stepText: string;
  timers: ExtractedStepTimer[];
  isStepCompleted: boolean;
  size?: "default" | "lg";
}

export const StepTimerContainer = memo(function StepTimerContainer({
  recipeId,
  recipeTitle,
  recipePath,
  stepIdx,
  stepNumber,
  stepText,
  timers,
  isStepCompleted,
  size = "default",
}: StepTimerContainerProps) {
  const [selectedIdx, setSelectedIdx] = useState(0);

  useEffect(() => {
    setSelectedIdx(0);
  }, [stepIdx]);

  const safeIdx = selectedIdx < timers.length ? selectedIdx : 0;
  const activePreset = timers[safeIdx] ?? timers[0];
  const initialTime = activePreset ? activePreset.seconds : null;

  const {
    timeLeft,
    durationSeconds,
    timerState,
    isActiveOrPaused,
    isDone,
    notificationSupport,
    onStart,
    onPause,
    onReset,
    onAdjust,
  } = useStepTimer({
    recipeId,
    recipeTitle,
    recipePath,
    stepIdx,
    stepNumber,
    stepText,
    initialTime,
    timerSubIdx: safeIdx,
    actionLabel: timers.length > 1 ? activePreset?.label : undefined,
  });

  if (initialTime === null) return null;
  if (isStepCompleted && !isActiveOrPaused && !isDone) return null;

  return (
    <div
      className="space-y-2 print:hidden"
      onClick={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
    >
      {timers.length > 1 && (
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="Step timer phases"
        >
          {timers.map((preset, idx) => {
            const active = idx === safeIdx;
            return (
              <button
                key={`${preset.label}-${preset.seconds}-${idx}`}
                type="button"
                aria-pressed={active}
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedIdx(idx);
                }}
                className={`min-h-11 lg:min-h-0 lg:h-7 [@media(pointer:coarse)]:min-h-11 px-3 rounded-full border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-1 ${
                  active
                    ? "bg-foreground text-background border-foreground"
                    : "bg-secondary/70 text-foreground border-border hover:bg-secondary"
                }`}
              >
                <span className="truncate max-w-[10rem]">{preset.label}</span>
                <span className="font-mono text-[11px] opacity-80 tabular-nums">
                  {formatTimerSeconds(preset.seconds)}
                </span>
              </button>
            );
          })}
        </div>
      )}

      <StepTimerPill
        initialTime={initialTime}
        durationSeconds={durationSeconds}
        timeLeft={timeLeft}
        timerState={timerState}
        isDone={isDone}
        label={timers.length > 1 ? activePreset?.label : undefined}
        size={size}
        onStart={onStart}
        onPause={onPause}
        onReset={onReset}
        onAdjust={onAdjust}
      />

      {timerState === "running" && notificationSupport === "ios-needs-install" && (
        <p className="text-xs text-muted-foreground px-1">
          Add Cookbook to your Home Screen to get alerts when your phone is locked.
        </p>
      )}
      {timerState === "running" && notificationSupport === "denied" && (
        <p className="text-xs text-amber-700 dark:text-amber-400 px-1" role="status">
          Browser notifications are blocked — enable them in site settings for locked-screen timer alerts.
        </p>
      )}
    </div>
  );
});

interface InstructionStepProps {
  key?: React.Key;
  recipeId?: string;
  recipeTitle?: string;
  recipePath?: string;
  step: string;
  idx: number;
  stepNumber?: number;
  /** Global 1-based step number for timer notifications */
  globalStepNumber?: number;
  unitSystem?: MeasurementSystem;
  inCard?: boolean;
  isCompleted: boolean;
  isParallel: boolean;
  scheduledTiming?: (ComputedStepTiming & { isNextUp?: boolean }) | null;
  onToggleComplete?: () => void;
  onToggleStep?: (idx: number) => void;
}

const InstructionStep = memo(function InstructionStep({
  recipeId,
  recipeTitle,
  recipePath,
  step,
  idx,
  stepNumber,
  globalStepNumber,
  unitSystem,
  inCard = false,
  isCompleted,
  isParallel,
  scheduledTiming,
  onToggleComplete,
  onToggleStep,
}: InstructionStepProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const extractedTimers = useMemo(() => extractAllStepTimers(step), [step]);
  const displayStep = useMemo(
    () => (unitSystem ? convertStepTemperatures(step, unitSystem) : step),
    [step, unitSystem]
  );

  const handleToggle = () => {
    if (typeof window !== "undefined" && window.getSelection()?.toString()) return;
    if (onToggleStep) {
      onToggleStep(idx);
    } else if (onToggleComplete) {
      onToggleComplete();
    }
  };

  return (
    <div
      className={`group rounded-2xl transition-colors ${
        isParallel
          ? "w-full p-4 border border-border bg-secondary/40 hover:bg-secondary/70"
          : inCard
          ? "w-full py-3.5 px-3 hover:bg-secondary/50"
          : "py-4 px-3 -mx-3 hover:bg-secondary/50"
      }`}
    >
      <button
        type="button"
        aria-pressed={isCompleted}
        onClick={handleToggle}
        className="w-full text-left cursor-pointer rounded-xl focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2 active:scale-[0.996] transition-transform"
      >
        <div className="flex items-start gap-4">
          {/* Step Number / Completed SVG Check Circle */}
          <m.span
            animate={
              prefersReducedMotion
                ? { scale: 1 }
                : { scale: isCompleted ? [0.88, 1.16, 1] : 1 }
            }
            transition={prefersReducedMotion ? REDUCED_MOTION_TRANSITION : APPLE_POP_SPRING}
            className={`mt-0.5 w-7 h-7 rounded-full shrink-0 select-none flex items-center justify-center text-xs font-semibold tabular-nums transition-colors duration-200 ${
              isCompleted
                ? "bg-primary text-primary-foreground border border-primary"
                : "bg-foreground text-background border border-foreground"
            }`}
          >
            {isCompleted ? (
              <svg
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth={2.75}
                strokeLinecap="round"
                strokeLinejoin="round"
                className="w-3.5 h-3.5"
                aria-hidden="true"
              >
                <m.path
                  d="M3 8.5 L6.5 12 L13 4.5"
                  initial={prefersReducedMotion ? false : { pathLength: 0, opacity: 0 }}
                  animate={{ pathLength: 1, opacity: 1 }}
                  transition={
                    prefersReducedMotion
                      ? REDUCED_MOTION_TRANSITION
                      : { duration: 0.24, ease: APPLE_EASE }
                  }
                />
              </svg>
            ) : (
              stepNumber ?? idx + 1
            )}
          </m.span>

          <div className="flex-1 min-w-0 space-y-2">
            {(isParallel || scheduledTiming) && (
              <div className="flex flex-wrap items-center gap-2">
                {scheduledTiming && (
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-mono font-medium tabular-nums transition-colors ${
                      isCompleted
                        ? "border-border/60 bg-secondary/40 text-muted-foreground line-through"
                        : scheduledTiming.isNextUp
                        ? "border-primary/40 bg-primary/15 text-primary-dark dark:text-primary font-semibold"
                        : "border-border bg-card text-foreground"
                    }`}
                  >
                    <Clock className="w-3 h-3 shrink-0 opacity-75" />
                    <span>
                      {scheduledTiming.isServeStep
                        ? `Ready · ${scheduledTiming.dayPrefix ? `${scheduledTiming.dayPrefix} · ` : ""}${scheduledTiming.formattedStart}`
                        : `Start ${scheduledTiming.dayPrefix ? `${scheduledTiming.dayPrefix} · ` : ""}${scheduledTiming.formattedStart}`}
                    </span>
                    {scheduledTiming.durationMinutes > 0 && (
                      <span className="opacity-80">
                        · {scheduledTiming.isExplicit && !scheduledTiming.isOvernightEstimate ? "" : "~"}
                        {formatDurationShort(scheduledTiming.durationMinutes)}
                      </span>
                    )}
                  </span>
                )}
                {isParallel && (
                  <span className="inline-block text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                    In Parallel
                  </span>
                )}
              </div>
            )}
            <p
              className={`text-[15px] leading-relaxed break-words transition-colors ${
                isCompleted
                  ? "text-muted-foreground line-through"
                  : "text-foreground/90"
              }`}
            >
              {displayStep}
            </p>
          </div>
        </div>
      </button>

      {/* Isolated Step Timer sibling (prevents nested-interactive violation & isolates 1s ticks) */}
      {extractedTimers.length > 0 && (
        <div className="mt-3 pl-11 print:hidden">
          <StepTimerContainer
            recipeId={recipeId}
            recipeTitle={recipeTitle}
            recipePath={recipePath}
            stepIdx={idx}
            stepNumber={globalStepNumber ?? idx + 1}
            stepText={step}
            timers={extractedTimers}
            isStepCompleted={isCompleted}
          />
        </div>
      )}
    </div>
  );
});

export default InstructionStep;

