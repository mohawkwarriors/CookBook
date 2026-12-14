import React from "react";
import { motion, useReducedMotion } from "motion/react";
import { APPLE_EASE, APPLE_POP_SPRING, REDUCED_MOTION_TRANSITION } from "../lib/motionPresets";

interface AnimatedCheckCircleProps {
  checked: boolean;
  className?: string;
  iconClassName?: string;
}

/**
 * Apple Reminders-inspired circular checkbox with micro-spring pop
 * and SVG stroke pathLength checkmark draw.
 */
export default function AnimatedCheckCircle({
  checked,
  className = "w-[18px] h-[18px] sm:w-4 sm:h-4 mt-[2px]",
  iconClassName = "w-3 h-3 sm:w-2.5 sm:h-2.5",
}: AnimatedCheckCircleProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());

  return (
    <motion.span
      initial={false}
      animate={
        prefersReducedMotion
          ? { scale: 1 }
          : { scale: checked ? [0.85, 1.14, 1] : 1 }
      }
      transition={prefersReducedMotion ? REDUCED_MOTION_TRANSITION : APPLE_POP_SPRING}
      className={`${className} rounded-full shrink-0 flex items-center justify-center border transition-colors duration-200 ${
        checked
          ? "bg-primary border-primary text-primary-foreground"
          : "border-neutral-300 dark:border-neutral-600 group-hover:border-foreground"
      }`}
    >
      <svg
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth={2.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={iconClassName}
        aria-hidden="true"
      >
        <motion.path
          d="M3 8.5 L6.5 12 L13 4.5"
          initial={false}
          animate={{
            pathLength: checked ? 1 : 0,
            opacity: checked ? 1 : 0,
          }}
          transition={
            prefersReducedMotion
              ? REDUCED_MOTION_TRANSITION
              : { duration: checked ? 0.24 : 0.14, ease: APPLE_EASE }
          }
        />
      </svg>
    </motion.span>
  );
}
