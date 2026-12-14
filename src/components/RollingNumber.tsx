import React from "react";
import { motion, useReducedMotion } from "motion/react";
import { APPLE_EASE } from "../lib/motionPresets";

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

interface RollingNumberProps {
  /** String or numeric value to display (e.g. "04:58", 15, "1:05:00") */
  value: string | number;
  className?: string;
  reducedMotion?: boolean;
}

/**
 * Apple StandBy / Clock-inspired per-digit vertical odometer reel.
 * Only changing digits roll smoothly inside a masked clip; separators stay anchored.
 */
export default function RollingNumber({
  value,
  className = "font-mono text-sm font-semibold tabular-nums",
  reducedMotion,
}: RollingNumberProps) {
  const osReduced = Boolean(useReducedMotion());
  const isReduced = reducedMotion ?? osReduced;
  const text = String(value);

  if (isReduced) {
    return <span className={className}>{text}</span>;
  }

  return (
    <span className={`inline-flex items-center ${className}`} aria-label={text}>
      {text.split("").map((ch, idx) => {
        if (ch < "0" || ch > "9") {
          return (
            <span
              key={`sep-${idx}-${ch}`}
              aria-hidden="true"
              className="inline-block px-[0.5px] leading-[1.25em]"
            >
              {ch}
            </span>
          );
        }
        const digit = Number(ch);
        return (
          <span
            key={`slot-${text.length}-${idx}`}
            aria-hidden="true"
            className="relative inline-block h-[1.25em] w-[0.64em] overflow-hidden text-center leading-[1.25em] align-bottom"
          >
            <motion.span
              initial={false}
              animate={{ y: `${-digit * 1.25}em` }}
              transition={{ duration: 0.38, ease: APPLE_EASE }}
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
