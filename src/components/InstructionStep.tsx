import React, { useState, useEffect } from "react";
import { motion } from "motion/react";
import { Check, Play, Pause, RotateCcw, Clock } from "lucide-react";
import { ComputedStepTiming, formatDurationShort } from "../lib/stepScheduler";
import { extractTimeInSeconds, formatTimerSeconds } from "../lib/stepTimer";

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

const formatTime = formatTimerSeconds;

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
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [timerState]);

  const handleStart = (e: React.MouseEvent) => {
    e.stopPropagation();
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

  const isTimerActive = timerState !== "idle" || timeLeft !== initialTime;
  const isTimerRed = isTimerActive && timeLeft <= 5;
  const isTimerYellow = isTimerActive && timeLeft <= 30 && !isTimerRed;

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
      whileTap={{ scale: 0.996 }}
    >
      <div className="flex items-start gap-4">
        {/* Step Number / Completed Check Circle */}
        <motion.div
          animate={{ scale: isCompleted ? [1, 1.18, 1] : 1 }}
          transition={{ duration: 0.2 }}
          className={`mt-0.5 w-7 h-7 rounded-full shrink-0 select-none flex items-center justify-center text-xs font-semibold tabular-nums transition-all ${
            isCompleted
              ? "bg-primary text-primary-foreground border border-primary"
              : "bg-foreground text-background border border-foreground"
          }`}
        >
          {isCompleted ? (
            <Check className="w-3.5 h-3.5" strokeWidth={3} />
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

          {/* Full-Width Pill Step Timer */}
          {initialTime !== null && !isCompleted && (
            <div
              className={`grid w-full grid-cols-[1fr_auto_1fr] items-center gap-2 py-1.5 px-2 rounded-full border text-xs transition-all ${
                isTimerRed
                  ? "border-red-300 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-400"
                  : isTimerYellow
                  ? "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-400"
                  : timerState === "running"
                  ? "border-primary/60 bg-accent-50 text-foreground dark:bg-accent-900/20"
                  : "border-border bg-card text-foreground"
              }`}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-start">
                {timeLeft !== initialTime && (
                  <button
                    type="button"
                    onClick={handleStop}
                    className="w-8 h-8 rounded-full text-muted-foreground hover:text-foreground hover:bg-secondary flex items-center justify-center transition-colors cursor-pointer"
                    title="Reset timer"
                    aria-label="Reset timer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center justify-center gap-2">
                <Clock
                  className={`w-4 h-4 shrink-0 ${
                    timerState === "running"
                      ? "text-primary-dark dark:text-primary animate-pulse"
                      : "text-muted-foreground"
                  }`}
                />
                <span className="font-mono text-sm font-semibold tabular-nums">
                  {formatTime(timeLeft)}
                </span>
              </div>

              <div className="flex items-center justify-end">
                {timerState === "running" ? (
                  <button
                    type="button"
                    onClick={handlePause}
                    className="h-8 px-3.5 rounded-full bg-foreground text-background text-xs font-semibold flex items-center justify-center gap-1.5 hover:opacity-85 transition-opacity cursor-pointer"
                    title="Pause timer"
                    aria-label="Pause timer"
                  >
                    <Pause className="w-3.5 h-3.5 fill-current" />
                    <span>Pause</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleStart}
                    className="h-8 px-3.5 rounded-full bg-primary-dark text-primary-foreground dark:bg-primary dark:text-primary-foreground text-xs font-semibold flex items-center justify-center gap-1.5 hover:brightness-95 transition-all cursor-pointer"
                    title={timeLeft === initialTime ? "Start timer" : "Resume timer"}
                    aria-label={timeLeft === initialTime ? "Start timer" : "Resume timer"}
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>
                      {timeLeft === 0 ? "Restart" : timeLeft < initialTime ? "Resume" : "Start"}
                    </span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </motion.div>
  );
}
