import React, { memo, useEffect, useRef, useState } from "react";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { Check, CheckCircle2, Clock, Pause, Play, Plus, RotateCcw } from "lucide-react";
import { formatTimerSeconds } from "../lib/stepTimer";
import {
  APPLE_EASE,
  APPLE_POP_SPRING,
} from "../lib/motionPresets";
import RollingNumber from "./RollingNumber";

interface StepTimerPillProps {
  initialTime: number;
  /** Current total duration (may exceed initialTime after +1m/+5m adjustments) */
  durationSeconds?: number;
  timeLeft: number;
  timerState: "idle" | "running" | "paused";
  isDone?: boolean;
  label?: string;
  size?: "default" | "lg";
  onStart: (e: React.MouseEvent) => void;
  onPause: (e: React.MouseEvent) => void;
  onReset: (e: React.MouseEvent) => void;
  onAdjust?: (deltaSeconds: number, e?: React.MouseEvent) => void;
}

const RESET_SPRING = APPLE_POP_SPRING;
const DIGIT_EASE = APPLE_EASE;

const StepTimerPill = memo(function StepTimerPill({
  initialTime,
  durationSeconds,
  timeLeft,
  timerState,
  isDone: explicitIsDone,
  label,
  size = "default",
  onStart,
  onPause,
  onReset,
  onAdjust,
}: StepTimerPillProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const [confirmingReset, setConfirmingReset] = useState(false);
  const confirmTimerRef = useRef<number | null>(null);

  const isDone = explicitIsDone ?? (timerState === "idle" && timeLeft === 0 && initialTime > 0);
  const isIdleFresh = timerState === "idle" && !isDone && timeLeft === initialTime;
  const isTimerActive = !isIdleFresh;
  const isTimerRed = isTimerActive && timeLeft <= 5 && !isDone;
  const isTimerYellow = isTimerActive && timeLeft <= 30 && !isTimerRed && !isDone;

  const totalDuration = Math.max(initialTime, durationSeconds ?? initialTime, timeLeft, 1);
  const progress = isDone
    ? 1
    : Math.min(1, Math.max(0, (totalDuration - timeLeft) / totalDuration));
  const formattedTime = formatTimerSeconds(timeLeft);

  const isLg = size === "lg";
  const heightClass = isLg ? "min-h-12" : "min-h-11";
  const timeTextClass = isLg ? "text-base" : "text-sm";

  useEffect(() => {
    if (timerState !== "running" && confirmingReset) {
      setConfirmingReset(false);
    }
  }, [timerState, confirmingReset]);

  useEffect(() => {
    return () => {
      if (confirmTimerRef.current !== null) {
        window.clearTimeout(confirmTimerRef.current);
      }
    };
  }, []);

  const handleResetClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    // Require two taps to wipe an actively running timer with >10s left (prevents messy-hand loss)
    if (timerState === "running" && timeLeft > 10 && !confirmingReset) {
      setConfirmingReset(true);
      if (confirmTimerRef.current !== null) {
        window.clearTimeout(confirmTimerRef.current);
      }
      confirmTimerRef.current = window.setTimeout(() => {
        setConfirmingReset(false);
        confirmTimerRef.current = null;
      }, 3000);
      return;
    }
    if (confirmTimerRef.current !== null) {
      window.clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = null;
    }
    setConfirmingReset(false);
    onReset(e);
  };

  return (
    <div
      className="w-full space-y-2 print:hidden"
      onClick={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
    >
      <div
        className={`relative @container ${heightClass} w-full rounded-full border overflow-hidden select-none transition-colors duration-300 flex items-center ${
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
      >
        {/* GPU-composited scaleX time visualization: fill wash + bottom progress rim */}
        {!isIdleFresh && (
          <>
            <m.div
              aria-hidden="true"
              className={`absolute inset-0 origin-left pointer-events-none ${
                isDone
                  ? "bg-gradient-to-r from-emerald-300/35 via-emerald-200/25 to-emerald-200/10 dark:from-emerald-700/30 dark:via-emerald-800/20 dark:to-transparent"
                  : isTimerRed
                  ? "bg-gradient-to-r from-red-300/45 via-red-200/30 to-red-200/10 dark:from-red-800/40 dark:via-red-900/25 dark:to-transparent"
                  : isTimerYellow
                  ? "bg-gradient-to-r from-amber-300/40 via-amber-200/25 to-amber-200/10 dark:from-amber-800/35 dark:via-amber-900/20 dark:to-transparent"
                  : "bg-gradient-to-r from-primary/20 via-primary/14 to-primary/6 dark:from-primary/24 dark:via-primary/14 dark:to-primary/5"
              }`}
              initial={false}
              animate={{ scaleX: progress }}
              transition={
                prefersReducedMotion
                  ? { duration: 0.1 }
                  : { duration: timerState === "running" ? 0.96 : 0.3, ease: "linear" }
              }
            />
            <m.div
              aria-hidden="true"
              className={`absolute bottom-0 inset-x-0 h-[2.5px] origin-left pointer-events-none ${
                isDone
                  ? "bg-emerald-500/80 dark:bg-emerald-400/80"
                  : isTimerRed
                  ? "bg-red-500/80 dark:bg-red-400/80"
                  : isTimerYellow
                  ? "bg-amber-500/80 dark:bg-amber-400/80"
                  : "bg-primary-dark/75 dark:bg-primary/85"
              }`}
              initial={false}
              animate={{ scaleX: progress }}
              transition={
                prefersReducedMotion
                  ? { duration: 0.1 }
                  : { duration: timerState === "running" ? 0.96 : 0.3, ease: "linear" }
              }
            />
          </>
        )}

        {isIdleFresh ? (
          <m.button
            type="button"
            onClick={onStart}
            whileTap={prefersReducedMotion ? undefined : { scale: 0.985 }}
            className={`relative z-10 w-full ${heightClass} px-4 rounded-full bg-primary-dark text-primary-foreground dark:bg-primary dark:text-primary-foreground hover:brightness-95 flex items-center justify-center gap-2 text-xs font-semibold cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-[-2px]`}
            title={label ? `Start ${label} timer (${formattedTime})` : `Start timer (${formattedTime})`}
            aria-label={label ? `Start ${label} timer for ${formattedTime}` : `Start timer for ${formattedTime}`}
          >
            <Play className="w-3.5 h-3.5 fill-current shrink-0" />
            {label && (
              <span className="truncate max-w-[45%] opacity-90">{label}</span>
            )}
            <span className={`font-mono ${timeTextClass} font-semibold tabular-nums shrink-0`}>
              {formattedTime}
            </span>
          </m.button>
        ) : (
          /* Non-overlapping 3-column flex layout: Reset | Countdown | Pause/Resume */
          <div className="relative z-10 flex items-center justify-between gap-1 w-full p-0.5">
            {/* Left: Reset button (>=44px on touch, 2-tap confirm when actively running) */}
            <button
              type="button"
              onClick={handleResetClick}
              className={`shrink-0 rounded-full flex items-center justify-center gap-1 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-1 ${
                confirmingReset
                  ? "min-h-11 lg:min-h-0 lg:h-9 [@media(pointer:coarse)]:min-h-11 px-2.5 bg-red-600 text-white text-[11px] font-semibold"
                  : "min-w-11 min-h-11 lg:min-w-9 lg:min-h-9 [@media(pointer:coarse)]:min-w-11 [@media(pointer:coarse)]:min-h-11 text-muted-foreground hover:text-foreground hover:bg-secondary/80"
              }`}
              title={confirmingReset ? "Tap again to reset timer" : "Reset timer"}
              aria-label={confirmingReset ? "Confirm reset timer" : "Reset timer"}
            >
              <RotateCcw className="w-3.5 h-3.5 shrink-0" />
              {confirmingReset && <span className="whitespace-nowrap">Reset?</span>}
            </button>

            {/* Center: Countdown / Done badge (flex-1 so it never collides under right CTA) */}
            <div className="flex-1 min-w-0 flex items-center justify-center gap-1.5 px-1">
              {isDone ? (
                <m.span
                  key="done-badge"
                  role="status"
                  aria-live="assertive"
                  initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.78 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={prefersReducedMotion ? { duration: 0.15 } : RESET_SPRING}
                  className={`inline-flex items-center gap-1.5 font-semibold truncate ${timeTextClass}`}
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>Done</span>
                </m.span>
              ) : (
                <>
                  <Clock
                    aria-hidden="true"
                    className={`hidden @[210px]:block w-4 h-4 shrink-0 transition-colors duration-300 ${
                      timerState === "running"
                        ? isTimerRed
                          ? "text-red-600 dark:text-red-400"
                          : isTimerYellow
                          ? "text-amber-600 dark:text-amber-400"
                          : "text-primary-dark dark:text-primary"
                        : "text-muted-foreground"
                    }`}
                  />
                  <RollingNumber
                    value={formattedTime}
                    reducedMotion={prefersReducedMotion}
                    className={`font-mono ${timeTextClass} font-semibold tabular-nums`}
                  />
                </>
              )}
            </div>

            {/* Right: Pause / Resume / Restart pill (icon-only below 260px container width) */}
            <m.button
              type="button"
              onClick={timerState === "running" ? onPause : onStart}
              whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
              className={`relative shrink-0 overflow-hidden rounded-full min-w-11 min-h-11 lg:min-h-9 [@media(pointer:coarse)]:min-h-11 @[260px]:min-w-[5.75rem] @[260px]:px-3.5 flex items-center justify-center gap-1.5 text-xs font-semibold cursor-pointer transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-[-2px] ${
                timerState === "running"
                  ? "bg-foreground text-background hover:opacity-90"
                  : "bg-primary-dark text-primary-foreground dark:bg-primary dark:text-primary-foreground hover:brightness-95"
              }`}
              title={
                timerState === "running"
                  ? "Pause timer"
                  : isDone
                  ? "Restart timer"
                  : "Resume timer"
              }
              aria-label={
                timerState === "running"
                  ? "Pause timer"
                  : isDone
                  ? "Restart timer"
                  : "Resume timer"
              }
            >
              <AnimatePresence mode="wait" initial={false}>
                {timerState === "running" ? (
                  <m.span
                    key="pause-label"
                    initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
                    animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }}
                    exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
                    transition={{ duration: prefersReducedMotion ? 0.12 : 0.18, ease: DIGIT_EASE }}
                    className="relative z-10 flex items-center justify-center gap-1.5"
                  >
                    <Pause className="w-3.5 h-3.5 fill-current shrink-0" />
                    <span className="hidden @[260px]:inline">Pause</span>
                  </m.span>
                ) : (
                  <m.span
                    key="resume-label"
                    initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
                    animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }}
                    exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
                    transition={{ duration: prefersReducedMotion ? 0.12 : 0.18, ease: DIGIT_EASE }}
                    className="relative z-10 flex items-center justify-center gap-1.5"
                  >
                    <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                    <span className="hidden @[260px]:inline">
                      {isDone ? "Restart" : "Resume"}
                    </span>
                  </m.span>
                )}
              </AnimatePresence>
            </m.button>
          </div>
        )}
      </div>

      {/* Quick +1m / +5m adjustments & Done dismiss bar */}
      {!isIdleFresh && (onAdjust || isDone) && (
        <div className="flex flex-wrap items-center justify-center gap-1.5">
          {onAdjust && (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onAdjust(60, e);
                }}
                className="min-h-11 lg:min-h-0 lg:h-7 [@media(pointer:coarse)]:min-h-11 px-3 rounded-full border border-border bg-secondary/70 hover:bg-secondary text-xs font-mono font-medium text-foreground inline-flex items-center gap-1 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-1"
                aria-label="Add 1 minute to timer"
              >
                <Plus className="w-3 h-3" />
                <span>1m</span>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onAdjust(300, e);
                }}
                className="min-h-11 lg:min-h-0 lg:h-7 [@media(pointer:coarse)]:min-h-11 px-3 rounded-full border border-border bg-secondary/70 hover:bg-secondary text-xs font-mono font-medium text-foreground inline-flex items-center gap-1 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-1"
                aria-label="Add 5 minutes to timer"
              >
                <Plus className="w-3 h-3" />
                <span>5m</span>
              </button>
            </>
          )}
          {isDone && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onReset(e);
              }}
              className="min-h-11 lg:min-h-0 lg:h-7 [@media(pointer:coarse)]:min-h-11 px-3.5 rounded-full border border-emerald-400/70 dark:border-emerald-700/70 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 hover:opacity-90 text-xs font-medium inline-flex items-center gap-1 transition-opacity cursor-pointer focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-1"
            >
              <Check className="w-3 h-3" strokeWidth={2.5} />
              <span>Dismiss</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
});

export default StepTimerPill;

