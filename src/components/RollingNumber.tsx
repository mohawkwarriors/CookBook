import React, { memo, useRef } from "react";
import { m, useReducedMotion } from "motion/react";
import { APPLE_EASE } from "../lib/motionPresets";

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

interface RollingNumberProps {
  /** String or numeric value to display (e.g. "04:58", 15, "1:05:00") */
  value: string | number;
  className?: string;
  reducedMotion?: boolean;
}

const DigitReel = memo(function DigitReel({ digit }: { digit: number }) {
  const reelRef = useRef<HTMLSpanElement>(null);

  return (
    <span
      aria-hidden="true"
      className="relative inline-block h-[1.25em] w-[0.64em] overflow-hidden text-center leading-[1.25em] align-bottom"
    >
      <m.span
        ref={reelRef}
        initial={false}
        animate={{ y: `${-digit * 1.25}em` }}
        transition={{ duration: 0.38, ease: APPLE_EASE }}
        onAnimationStart={() => {
          if (reelRef.current) reelRef.current.style.willChange = "transform";
        }}
        onAnimationComplete={() => {
          if (reelRef.current) reelRef.current.style.willChange = "auto";
        }}
        className="flex flex-col"
      >
        {DIGITS.map((d) => (
          <span key={d} className="block h-[1.25em] leading-[1.25em]">
            {d}
          </span>
        ))}
      </m.span>
    </span>
  );
});

/**
 * Apple StandBy / Clock-inspired per-digit vertical odometer reel.
 * Only changing digits roll smoothly inside a masked clip; separators stay anchored.
 */
const RollingNumber = memo(function RollingNumber({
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
        const rightSlot = text.length - 1 - idx;
        if (ch < "0" || ch > "9") {
          return (
            <span
              key={`sep-${rightSlot}-${ch}`}
              aria-hidden="true"
              className="inline-block px-[0.5px] leading-[1.25em]"
            >
              {ch}
            </span>
          );
        }
        return <DigitReel key={`slot-${rightSlot}`} digit={Number(ch)} />;
      })}
    </span>
  );
});

export default RollingNumber;

