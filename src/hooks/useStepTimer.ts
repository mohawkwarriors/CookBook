import React, { useCallback, useSyncExternalStore } from "react";
import {
  buildRecipeKey,
  buildTimerId,
  computeRemainingSeconds,
  getTimersSnapshot,
  getValidatedTimer,
  pauseTimer,
  resetTimer,
  startTimer,
  subscribeTimerStore,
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
}

export interface UseStepTimerResult {
  timeLeft: number;
  timerState: "idle" | "running" | "paused";
  isActiveOrPaused: boolean;
  isDone: boolean;
  notificationSupport: NotificationSupportState;
  onStart: (e: React.MouseEvent) => void;
  onPause: (e: React.MouseEvent) => void;
  onReset: (e: React.MouseEvent) => void;
}

export function useStepTimer({
  recipeId,
  recipeTitle = "Cookbook",
  recipePath = "/",
  stepIdx,
  stepNumber,
  stepText,
  initialTime,
}: UseStepTimerParams): UseStepTimerResult {
  const snapshot = useSyncExternalStore(
    subscribeTimerStore,
    getTimersSnapshot,
    () => new Map()
  );

  const { recipeKey, isPersisted } = buildRecipeKey(recipeId, recipeTitle);
  const timerId = buildTimerId(recipeKey, stepIdx);
  const stored = getValidatedTimer(snapshot, recipeKey, stepIdx, stepText, initialTime);

  const timeLeft = stored ? computeRemainingSeconds(stored) : initialTime || 0;
  const isDone = Boolean(stored && stored.state === "done");
  const timerState: "idle" | "running" | "paused" = !stored
    ? "idle"
    : stored.state === "done"
    ? "idle"
    : stored.state;
  const isActiveOrPaused = timerState === "running" || timerState === "paused";
  const notificationSupport = getNotificationSupportState();

  const onStart = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!initialTime || initialTime <= 0) return;
      // Trigger permission prompt synchronously inside the direct user gesture (required by iOS 16.4+)
      const permissionPromise = requestNotificationPermissionFromGesture();
      startTimer({
        recipeKey,
        recipeTitle,
        recipePath,
        stepIdx,
        stepNumber,
        stepText,
        durationSeconds: initialTime,
        allowPush: isPersisted,
        permissionPromise,
      });
    },
    [initialTime, isPersisted, recipeKey, recipePath, recipeTitle, stepIdx, stepNumber, stepText]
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

  return {
    timeLeft,
    timerState,
    isActiveOrPaused,
    isDone,
    notificationSupport,
    onStart,
    onPause,
    onReset,
  };
}
