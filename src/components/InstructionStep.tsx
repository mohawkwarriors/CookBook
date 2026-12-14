import React, { useState, useEffect } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Clock } from "lucide-react";
import { ComputedStepTiming, formatDurationShort } from "../lib/stepScheduler";
import { extractTimeInSeconds, playTimerChime, primeTimerChime } from "../lib/stepTimer";
import { APPLE_EASE, APPLE_POP_SPRING, REDUCED_MOTION_TRANSITION } from "../lib/motionPresets";
import StepTimerPill from "./StepTimerPill";

interface InstructionStepProps {
  key?: React.Key;
  step: string;
  idx: number;
  stepNumber?: number;
  inCard?: boolean;
  isCompleted: boolean;
  isParallel: boolean;
  scheduledTiming?: (ComputedStepTiming & { isNextUp?: boolean }) | null;
  onToggleComplete: () => void;
}

export default function InstructionStep({
  step,
  idx,
  stepNumber,
  inCard = false,
  isCompleted,
  isParallel,
  scheduledTiming,
  onToggleComplete,
}: InstructionStepProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const initialTime = extractTimeInSeconds(step);

  const [timeLeft, setTimeLeft] = useState(initialTime || 0);
  const [timerState, setTimerState] = useState<"idle" | "running" | "paused">("idle");

  useEffect(() => {
    setTimeLeft(initialTime || 0);
    setTimerState("idle");
  }, [step, initialTime]);

  useEffect(() => {
    if (timerState !== "running") return;
    const interval = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          setTimerState("idle");
          playTimerChime();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [timerState]);

  const handleStart = (e: React.MouseEvent) => {
    e.stopPropagation();
    primeTimerChime();
    if (timeLeft === 0 && initialTime) {
      setTimeLeft(initialTime);
    }
    setTimerState("running");
  };

  const handlePause = (e: React.MouseEvent) => {
    e.stopPropagation();
    setTimerState("paused");
  };

  const handleStop = (e: React.MouseEvent) => {
    e.stopPropagation();
    setTimerState("idle");
    setTimeLeft(initialTime || 0);
  };

  return (
    <motion.div
      role="button"
      tabIndex={0}
      aria-pressed={isCompleted}
      className={`group cursor-pointer rounded-2xl transition-colors focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2 ${
        isParallel
          ? "w-full p-4 border border-border bg-secondary/40 hover:bg-secondary/70"
          : inCard
          ? "w-full py-3.5 px-3 hover:bg-secondary/50"
          : "py-4 px-3 -mx-3 hover:bg-secondary/50"
      }`}
      onClick={() => {
        if (window.getSelection()?.toString()) return;
        onToggleComplete();
      }}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          onToggleComplete();
        }
      }}
      whileTap={prefersReducedMotion ? undefined : { scale: 0.996 }}
    >
      <div className="flex items-start gap-4">
        {/* Step Number / Completed SVG Check Circle */}
        <motion.div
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
              <motion.path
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
        </motion.div>

        <div className="flex-1 min-w-0 space-y-3">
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
                <span className="inline-block text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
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
            {step}
          </p>

          {/* Full-Width Apple Fluid Morphing Pill Step Timer */}
          {initialTime !== null && !isCompleted && (
            <StepTimerPill
              initialTime={initialTime}
              timeLeft={timeLeft}
              timerState={timerState}
              onStart={handleStart}
              onPause={handlePause}
              onReset={handleStop}
            />
          )}
        </div>
      </div>
    </motion.div>
  );
}
