import React, { useState, useEffect } from "react";
import { AnimatePresence, motion } from "motion/react";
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

          {/* Full-Width Animated Morphing Pill Step Timer */}
          {initialTime !== null && !isCompleted && (() => {
            const isIdleFresh = timerState === "idle" && timeLeft === initialTime;
            const progress =
              initialTime > 0
                ? Math.min(1, Math.max(0, (initialTime - timeLeft) / initialTime))
                : 0;

            return (
              <div
                className={`relative h-11 w-full rounded-full border overflow-hidden select-none transition-colors duration-300 ${
                  isIdleFresh
                    ? "border-primary-dark dark:border-primary bg-primary-dark dark:bg-primary"
                    : isTimerRed
                    ? "border-red-300 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-400"
                    : isTimerYellow
                    ? "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-400"
                    : timerState === "running"
                    ? "border-primary/50 bg-card text-foreground"
                    : "border-border bg-card text-foreground"
                }`}
                onClick={(e) => e.stopPropagation()}
              >
                {/* Live elapsed progress wash */}
                {!isIdleFresh && (
                  <motion.div
                    aria-hidden="true"
                    className={`absolute inset-y-0 left-0 pointer-events-none ${
                      isTimerRed
                        ? "bg-gradient-to-r from-red-200/55 via-red-200/35 to-transparent dark:from-red-900/35 dark:via-red-900/20 dark:to-transparent"
                        : isTimerYellow
                        ? "bg-gradient-to-r from-amber-200/50 via-amber-200/30 to-transparent dark:from-amber-900/35 dark:via-amber-900/20 dark:to-transparent"
                        : "bg-gradient-to-r from-primary/16 via-primary/10 to-transparent dark:from-primary/20 dark:via-primary/12 dark:to-transparent"
                    }`}
                    initial={{ width: "0%" }}
                    animate={{ width: `${progress * 100}%` }}
                    transition={{ duration: 0.6, ease: "linear" }}
                  />
                )}

                {/* Left: Reset button appears once active */}
                <AnimatePresence>
                  {!isIdleFresh && (
                    <motion.button
                      key="reset-btn"
                      type="button"
                      initial={{ opacity: 0, scale: 0.7, x: -8 }}
                      animate={{ opacity: 1, scale: 1, x: 0 }}
                      exit={{ opacity: 0, scale: 0.7, x: -8 }}
                      transition={{ type: "spring", stiffness: 450, damping: 30 }}
                      onClick={handleStop}
                      className="absolute left-1.5 top-1/2 -translate-y-1/2 z-10 w-8 h-8 rounded-full text-muted-foreground hover:text-foreground hover:bg-secondary/80 flex items-center justify-center transition-colors cursor-pointer"
                      title="Reset timer"
                      aria-label="Reset timer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </motion.button>
                  )}
                </AnimatePresence>

                {/* Center: Countdown readout */}
                <motion.div
                  aria-hidden={isIdleFresh}
                  initial={false}
                  animate={{
                    opacity: isIdleFresh ? 0 : 1,
                    scale: isIdleFresh ? 0.92 : 1,
                  }}
                  transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  className="absolute inset-0 flex items-center justify-center pointer-events-none z-10"
                >
                  <div className="flex items-center gap-2">
                    <Clock
                      className={`w-4 h-4 shrink-0 ${
                        timerState === "running"
                          ? isTimerRed
                            ? "text-red-600 dark:text-red-400 animate-pulse"
                            : isTimerYellow
                            ? "text-amber-600 dark:text-amber-400 animate-pulse"
                            : "text-primary-dark dark:text-primary animate-pulse"
                          : "text-muted-foreground"
                      }`}
                    />
                    <span className="font-mono text-sm font-semibold tabular-nums">
                      {formatTime(timeLeft)}
                    </span>
                  </div>
                </motion.div>

                {/* Single-color full-width Start pill -> shrinks horizontally to right-side Pause/Resume pill at the same height */}
                <motion.button
                  type="button"
                  onClick={timerState === "running" ? handlePause : handleStart}
                  initial={false}
                  animate={{
                    width: isIdleFresh ? "100%" : "5.75rem",
                  }}
                  transition={{
                    type: "spring",
                    stiffness: 380,
                    damping: 32,
                    mass: 0.85,
                  }}
                  whileTap={{ scale: 0.985 }}
                  className={`absolute right-0 inset-y-0 z-20 rounded-full flex items-center justify-center gap-2 text-xs font-semibold cursor-pointer transition-colors duration-250 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-[-2px] ${
                    timerState === "running"
                      ? "bg-foreground text-background hover:opacity-90"
                      : "bg-primary-dark text-primary-foreground dark:bg-primary dark:text-primary-foreground hover:brightness-95"
                  }`}
                  title={
                    timerState === "running"
                      ? "Pause timer"
                      : isIdleFresh
                      ? "Start timer"
                      : timeLeft === 0
                      ? "Restart timer"
                      : "Resume timer"
                  }
                  aria-label={
                    timerState === "running"
                      ? "Pause timer"
                      : isIdleFresh
                      ? "Start timer"
                      : timeLeft === 0
                      ? "Restart timer"
                      : "Resume timer"
                  }
                >
                  <AnimatePresence mode="wait" initial={false}>
                    {isIdleFresh ? (
                      <motion.span
                        key="idle-label"
                        initial={{ opacity: 0, scale: 0.94 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.92 }}
                        transition={{ duration: 0.16 }}
                        className="flex items-center justify-center gap-2"
                      >
                        <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                        <span className="font-mono text-sm font-semibold tabular-nums">
                          {formatTime(timeLeft)}
                        </span>
                      </motion.span>
                    ) : timerState === "running" ? (
                      <motion.span
                        key="pause-label"
                        initial={{ opacity: 0, scale: 0.9 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.9 }}
                        transition={{ duration: 0.16 }}
                        className="flex items-center justify-center gap-1.5"
                      >
                        <Pause className="w-3.5 h-3.5 fill-current shrink-0" />
                        <span>Pause</span>
                      </motion.span>
                    ) : (
                      <motion.span
                        key="resume-label"
                        initial={{ opacity: 0, scale: 0.9 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.9 }}
                        transition={{ duration: 0.16 }}
                        className="flex items-center justify-center gap-1.5"
                      >
                        <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                        <span>{timeLeft === 0 ? "Restart" : "Resume"}</span>
                      </motion.span>
                    )}
                  </AnimatePresence>
                </motion.button>
              </div>
            );
          })()}
        </div>
      </div>
    </motion.div>
  );
}
