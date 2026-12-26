import React, { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { hashStepText } from "../lib/stepTimer";
import {
  adjustTimer,
  buildRecipeKey,
  buildTimerId,
  computeRemainingSeconds,
  getTimerSnapshot,
  pauseTimer,
  resetTimer,
  startTimer,
  subscribeTimer,
} from "../lib/timerStore";
import {
  getNotificationSupportState,
  NotificationSupportState,
  requestNotificationPermissionFromGesture,
} from "../lib/timerNotifications";

interface UseStepTimerParams {
  recipeId?: string;
  recipeTitle?: string;
  recipePath?: string;
  stepIdx: number;
  stepNumber: number;
  stepText: string;
  initialTime: number | null;
  /** Optional sub-timer index for multi-timer steps (0 uses default step timerId) */
  timerSubIdx?: number;
  /** Optional explicit action label override for multi-phase timers */
  actionLabel?: string;
}

export interface UseStepTimerResult {
  timeLeft: number;
  durationSeconds: number;
  timerState: "idle" | "running" | "paused";
  isActiveOrPaused: boolean;
  isDone: boolean;
  notificationSupport: NotificationSupportState;
  onStart: (e: React.MouseEvent) => void;
  onPause: (e: React.MouseEvent) => void;
  onReset: (e: React.MouseEvent) => void;
  onAdjust: (deltaSeconds: number, e?: React.MouseEvent) => void;
}

const getServerSnapshot = () => undefined;

export function useStepTimer({
  recipeId,
  recipeTitle = "Cookbook",
  recipePath = "/",
  stepIdx,
  stepNumber,
  stepText,
  initialTime,
  timerSubIdx = 0,
  actionLabel,
}: UseStepTimerParams): UseStepTimerResult {
  const isEligible = Boolean(initialTime && initialTime > 0);
  const { recipeKey, isPersisted } = useMemo(
    () => buildRecipeKey(recipeId, recipeTitle),
    [recipeId, recipeTitle]
  );
  const baseTimerId = buildTimerId(recipeKey, stepIdx);
  const timerId = timerSubIdx > 0 ? `${baseTimerId}#${timerSubIdx}` : baseTimerId;
  const expectedHash = useMemo(
    () => (isEligible ? hashStepText(stepText) : ""),
    [isEligible, stepText]
  );

  const subscribe = useCallback(
    (listener: () => void) => {
      if (!isEligible) return () => {};
      return subscribeTimer(timerId, listener);
    },
    [isEligible, timerId]
  );

  const getSnapshot = useCallback(
    () => (isEligible ? getTimerSnapshot(timerId) : undefined),
    [isEligible, timerId]
  );

  const rawStored = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  // Invalidate cleanly if the recipe step text was edited underneath an old timer
  const stored =
    isEligible &&
    rawStored &&
    (!rawStored.stepHash || rawStored.stepHash === expectedHash)
      ? rawStored
      : null;

  const [notificationSupport, setNotificationSupport] = useState<NotificationSupportState>(() =>
    getNotificationSupportState()
  );

  const timeLeft = stored ? computeRemainingSeconds(stored) : initialTime || 0;
  const durationSeconds = stored
    ? Math.max(stored.durationSeconds, initialTime || 0)
    : initialTime || 0;
  const isDone = Boolean(stored && stored.state === "done");
  const timerState: "idle" | "running" | "paused" = !stored
    ? "idle"
    : stored.state === "done"
    ? "idle"
    : stored.state;
  const isActiveOrPaused = timerState === "running" || timerState === "paused";

  const onStart = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!initialTime || initialTime <= 0) return;
      // Trigger permission prompt synchronously inside the direct user gesture (required by iOS 16.4+)
      const permissionPromise = requestNotificationPermissionFromGesture();
      void permissionPromise.then(() => {
        setNotificationSupport(getNotificationSupportState());
      });
      startTimer({
        recipeKey,
        recipeTitle,
        recipePath,
        stepIdx,
        stepIndex: stepIdx,
        stepNumber,
        stepText,
        durationSeconds: initialTime,
        ...(timerSubIdx > 0 ? { timerId } : {}),
        ...(actionLabel ? { actionLabel } : {}),
        allowPush: isPersisted,
        permissionPromise,
      });
    },
    [
      actionLabel,
      initialTime,
      isPersisted,
      recipeKey,
      recipePath,
      recipeTitle,
      stepIdx,
      stepNumber,
      stepText,
      timerId,
      timerSubIdx,
    ]
  );

  const onPause = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      pauseTimer(timerId);
    },
    [timerId]
  );

  const onReset = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      resetTimer(timerId);
    },
    [timerId]
  );

  const onAdjust = useCallback(
    (deltaSeconds: number, e?: React.MouseEvent) => {
      e?.stopPropagation();
      if (!deltaSeconds) return;
      adjustTimer(timerId, deltaSeconds);
    },
    [timerId]
  );

  return {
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
  };
}

