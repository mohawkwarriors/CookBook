import { describe, expect, it } from "vitest";
import { extractTimeInSeconds, formatTimerSeconds } from "../stepTimer";

describe("extractTimeInSeconds", () => {
  it("parses integer hours, minutes, and seconds", () => {
    expect(extractTimeInSeconds("Bake for 2 hours")).toBe(7200);
    expect(extractTimeInSeconds("Simmer for 25 minutes")).toBe(1500);
    expect(extractTimeInSeconds("Toast for 45 seconds")).toBe(45);
  });

  it("parses decimal durations accurately without truncating the leading digit", () => {
    expect(extractTimeInSeconds("Braise for 1.5 hours until tender.")).toBe(5400);
    expect(extractTimeInSeconds("Rest for 0.5 hr.")).toBe(1800);
    expect(extractTimeInSeconds("Sear for 2.5 mins per side.")).toBe(150);
  });

  it("parses ASCII and unicode fractions", () => {
    expect(extractTimeInSeconds("Chill for 1/2 hour")).toBe(1800);
    expect(extractTimeInSeconds("Roast for 1 1/2 hours")).toBe(5400);
    expect(extractTimeInSeconds("Proof for ½ hour")).toBe(1800);
    expect(extractTimeInSeconds("Simmer for 1½ hrs")).toBe(5400);
  });

  it("picks the lower bound for ranges so cooks check early", () => {
    expect(extractTimeInSeconds("Roast for 45-50 mins, flipping once.")).toBe(2700);
    expect(extractTimeInSeconds("Simmer 10–15 minutes until thickened.")).toBe(600);
    expect(extractTimeInSeconds("Bake for 10 to 12 minutes.")).toBe(600);
    expect(extractTimeInSeconds("Slow cook for 1.5-2 hours.")).toBe(5400);
  });

  it("combines compound hour + minute + second phrases", () => {
    expect(extractTimeInSeconds("Roast for 1 hour 30 minutes")).toBe(5400);
    expect(extractTimeInSeconds("Microwave for 2 min 30 sec")).toBe(150);
  });

  it("returns null when no duration is present", () => {
    expect(extractTimeInSeconds("Mince the garlic and season with salt.")).toBeNull();
    expect(extractTimeInSeconds("")).toBeNull();
  });
});

describe("formatTimerSeconds", () => {
  it("formats mm:ss and h:mm:ss cleanly", () => {
    expect(formatTimerSeconds(0)).toBe("00:00");
    expect(formatTimerSeconds(65)).toBe("01:05");
    expect(formatTimerSeconds(3661)).toBe("1:01:01");
    expect(formatTimerSeconds(-10)).toBe("00:00");
  });
});
