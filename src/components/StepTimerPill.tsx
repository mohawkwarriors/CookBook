import React from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { CheckCircle2, Clock, Pause, Play, RotateCcw } from "lucide-react";
import { formatTimerSeconds } from "../lib/stepTimer";

interface StepTimerPillProps {
  initialTime: number;
  timeLeft: number;
  timerState: "idle" | "running" | "paused";
  size?: "default" | "lg";
  onStart: (e: React.MouseEvent) => void;
  onPause: (e: React.MouseEvent) => void;
  onReset: (e: React.MouseEvent) => void;
}

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

// Apple HIG critically damped weighted spring (~520ms settle, zero bounce)
const CURTAIN_SPRING = {
  type: "spring" as const,
  stiffness: 200,
  damping: 28,
  mass: 1.05,
};

const RESET_SPRING = {
  type: "spring" as const,
  stiffness: 260,
  damping: 25,
};

const DIGIT_EASE = [0.22, 1, 0.36, 1] as const;

function RollingTimerDigits({
  value,
  reducedMotion,
  textClassName = "text-sm",
}: {
  value: string;
  reducedMotion: boolean;
  textClassName?: string;
}) {
  if (reducedMotion) {
    return (
      <span className={`font-mono ${textClassName} font-semibold tabular-nums`}>
        {value}
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center font-mono ${textClassName} font-semibold tabular-nums`}
      aria-label={value}
    >
      {value.split("").map((ch, idx) => {
        if (ch === ":") {
          return (
            <span
              key={`sep-${idx}`}
              aria-hidden="true"
              className="inline-block px-[0.5px] leading-[1.25em]"
            >
              :
            </span>
          );
        }
        const digit = Number(ch);
        if (!Number.isFinite(digit)) {
          return (
            <span key={`ch-${idx}`} aria-hidden="true">
              {ch}
            </span>
          );
        }
        return (
          <span
            key={`slot-${value.length}-${idx}`}
            aria-hidden="true"
            className="relative inline-block h-[1.25em] w-[0.64em] overflow-hidden text-center leading-[1.25em] align-bottom"
          >
            <motion.span
              initial={false}
              animate={{ y: `${-digit * 1.25}em` }}
              transition={{ duration: 0.38, ease: DIGIT_EASE }}
              className="flex flex-col will-change-transform"
            >
              {DIGITS.map((d) => (
                <span key={d} className="block h-[1.25em] leading-[1.25em]">
                  {d}
                </span>
              ))}
            </motion.span>
          </span>
        );
      })}
    </span>
  );
}

export default function StepTimerPill({
  initialTime,
  timeLeft,
  timerState,
  size = "default",
  onStart,
  onPause,
  onReset,
}: StepTimerPillProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());

  const isIdleFresh = timerState === "idle" && timeLeft === initialTime;
  const isDone = !isIdleFresh && timeLeft === 0;
  const isTimerActive = !isIdleFresh;
  const isTimerRed = isTimerActive && timeLeft <= 5 && !isDone;
  const isTimerYellow = isTimerActive && timeLeft <= 30 && !isTimerRed && !isDone;
  const progress =
    initialTime > 0
      ? Math.min(1, Math.max(0, (initialTime - timeLeft) / initialTime))
      : 0;
  const formattedTime = formatTimerSeconds(timeLeft);

  const isLg = size === "lg";
  const heightClass = isLg ? "h-12" : "h-11";
  const timeTextClass = isLg ? "text-base" : "text-sm";
  const shrunkWidth = isLg ? "6.25rem" : "5.75rem";

  const actionTransition = prefersReducedMotion
    ? { duration: 0.15 }
    : CURTAIN_SPRING;

  return (
    <div
      className={`relative ${heightClass} w-full rounded-full border overflow-hidden select-none transition-colors duration-300 ${
        isIdleFresh
          ? "border-primary-dark dark:border-primary bg-primary-dark dark:bg-primary"
          : isDone
          ? "border-emerald-400/70 bg-emerald-50 text-emerald-800 dark:border-emerald-700/70 dark:bg-emerald-950/40 dark:text-emerald-300"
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
      {/* Full-bar time visualization: silky continuous fill wash + crisp bottom progress rim */}
      {!isIdleFresh && (
        <>
          <motion.div
            aria-hidden="true"
            className={`absolute inset-y-0 left-0 pointer-events-none ${
              isDone
                ? "bg-gradient-to-r from-emerald-300/35 via-emerald-200/25 to-emerald-200/10 dark:from-emerald-700/30 dark:via-emerald-800/20 dark:to-transparent"
                : isTimerRed
                ? "bg-gradient-to-r from-red-300/45 via-red-200/30 to-red-200/10 dark:from-red-800/40 dark:via-red-900/25 dark:to-transparent"
                : isTimerYellow
                ? "bg-gradient-to-r from-amber-300/40 via-amber-200/25 to-amber-200/10 dark:from-amber-800/35 dark:via-amber-900/20 dark:to-transparent"
                : "bg-gradient-to-r from-primary/20 via-primary/14 to-primary/6 dark:from-primary/24 dark:via-primary/14 dark:to-primary/5"
            }`}
            initial={{ width: "0%" }}
            animate={{ width: `${progress * 100}%` }}
            transition={
              prefersReducedMotion
                ? { duration: 0.1 }
                : { duration: timerState === "running" ? 0.96 : 0.35, ease: "linear" }
            }
          />
          <motion.div
            aria-hidden="true"
            className={`absolute bottom-0 left-0 h-[2.5px] pointer-events-none ${
              isDone
                ? "bg-emerald-500/80 dark:bg-emerald-400/80"
                : isTimerRed
                ? "bg-red-500/80 dark:bg-red-400/80"
                : isTimerYellow
                ? "bg-amber-500/80 dark:bg-amber-400/80"
                : "bg-primary-dark/75 dark:bg-primary/85"
            }`}
            initial={{ width: "0%" }}
            animate={{ width: `${progress * 100}%` }}
            transition={
              prefersReducedMotion
                ? { duration: 0.1 }
                : { duration: timerState === "running" ? 0.96 : 0.35, ease: "linear" }
            }
          />
        </>
      )}

      {/* Left: Reset button enters with weighted counter-clockwise spin */}
      <AnimatePresence>
        {!isIdleFresh && (
          <motion.button
            key="reset-btn"
            type="button"
            initial={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, scale: 0.65, x: -10, rotate: -65 }
            }
            animate={
              prefersReducedMotion
                ? { opacity: 1 }
                : { opacity: 1, scale: 1, x: 0, rotate: 0 }
            }
            exit={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, scale: 0.65, x: -10, rotate: -65 }
            }
            transition={
              prefersReducedMotion
                ? { duration: 0.15 }
                : { ...RESET_SPRING, delay: 0.08 }
            }
            onClick={onReset}
            className="absolute left-1.5 top-1/2 -translate-y-1/2 z-10 w-8 h-8 rounded-full text-muted-foreground hover:text-foreground hover:bg-secondary/80 flex items-center justify-center transition-colors cursor-pointer"
            title="Reset timer"
            aria-label="Reset timer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </motion.button>
        )}
      </AnimatePresence>

      {/* Center: Rolling odometer countdown revealed smoothly as the curtain retracts */}
      <motion.div
        aria-hidden={isIdleFresh}
        initial={false}
        animate={{
          opacity: isIdleFresh ? 0 : 1,
          scale: isIdleFresh ? 0.94 : 1,
        }}
        transition={
          prefersReducedMotion
            ? { duration: 0.15 }
            : {
                duration: 0.32,
                delay: isIdleFresh ? 0 : 0.07,
                ease: DIGIT_EASE,
              }
        }
        className="absolute inset-0 flex items-center justify-center pointer-events-none z-10"
      >
        <div className="flex items-center gap-2">
          {isDone ? (
            <motion.span
              key="done-badge"
              initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.75 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={prefersReducedMotion ? { duration: 0.15 } : RESET_SPRING}
              className={`inline-flex items-center gap-1.5 font-semibold ${timeTextClass}`}
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>Done</span>
            </motion.span>
          ) : (
            <>
              <Clock
                className={`w-4 h-4 shrink-0 transition-colors duration-300 ${
                  timerState === "running"
                    ? isTimerRed
                      ? "text-red-600 dark:text-red-400"
                      : isTimerYellow
                      ? "text-amber-600 dark:text-amber-400"
                      : "text-primary-dark dark:text-primary"
                    : "text-muted-foreground"
                }`}
              />
              <RollingTimerDigits
                value={formattedTime}
                reducedMotion={prefersReducedMotion}
                textClassName={timeTextClass}
              />
            </>
          )}
        </div>
      </motion.div>

      {/* Single-color full-width Start pill -> weighted Apple spring retract to right-side Pause/Resume pill */}
      <motion.button
        type="button"
        onClick={timerState === "running" ? onPause : onStart}
        initial={false}
        animate={{
          width: isIdleFresh ? "100%" : shrunkWidth,
        }}
        transition={actionTransition}
        whileTap={prefersReducedMotion ? undefined : { scale: 0.98 }}
        className={`absolute right-0 inset-y-0 z-20 rounded-full overflow-hidden flex items-center justify-center gap-2 text-xs font-semibold cursor-pointer transition-colors duration-300 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-[-2px] ${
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
        {/* Soft one-shot sheen sweep on start */}
        {!prefersReducedMotion && timerState === "running" && (
          <motion.span
            key="start-sheen"
            aria-hidden="true"
            initial={{ x: "-130%", opacity: 0 }}
            animate={{ x: "260%", opacity: [0, 0.35, 0] }}
            transition={{ duration: 0.65, ease: DIGIT_EASE }}
            className="pointer-events-none absolute inset-y-0 left-0 w-1/2 -skew-x-12 bg-white/30"
          />
        )}

        <AnimatePresence mode="wait" initial={false}>
          {isIdleFresh ? (
            <motion.span
              key="idle-label"
              initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94 }}
              animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.92 }}
              transition={{ duration: prefersReducedMotion ? 0.12 : 0.2, ease: DIGIT_EASE }}
              className="relative z-10 flex items-center justify-center gap-2"
            >
              <Play className="w-3.5 h-3.5 fill-current shrink-0" />
              <span className={`font-mono ${timeTextClass} font-semibold tabular-nums`}>
                {formattedTime}
              </span>
            </motion.span>
          ) : timerState === "running" ? (
            <motion.span
              key="pause-label"
              initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
              animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
              transition={{ duration: prefersReducedMotion ? 0.12 : 0.2, ease: DIGIT_EASE }}
              className="relative z-10 flex items-center justify-center gap-1.5"
            >
              <Pause className="w-3.5 h-3.5 fill-current shrink-0" />
              <span>Pause</span>
            </motion.span>
          ) : (
            <motion.span
              key="resume-label"
              initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
              animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
              transition={{ duration: prefersReducedMotion ? 0.12 : 0.2, ease: DIGIT_EASE }}
              className="relative z-10 flex items-center justify-center gap-1.5"
            >
              <Play className="w-3.5 h-3.5 fill-current shrink-0" />
              <span>{timeLeft === 0 ? "Restart" : "Resume"}</span>
            </motion.span>
          )}
        </AnimatePresence>
      </motion.button>
    </div>
  );
}
