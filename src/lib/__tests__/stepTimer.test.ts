import { describe, expect, it } from "vitest";
import {
  extractTimeInSeconds,
  extractTimerActionLabel,
  formatTimerDurationWords,
  formatTimerFinishTime,
  formatTimerSeconds,
  hashStepText,
} from "../stepTimer";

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

describe("extractTimerActionLabel", () => {
  it("extracts exact culinary verbs for common cooking and storage steps", () => {
    expect(extractTimerActionLabel("Bake for 25 minutes until golden.")).toBe("Bake");
    expect(extractTimerActionLabel("Cover and refrigerate for 2 hours.")).toBe("Refrigerate");
    expect(extractTimerActionLabel("Chill in the fridge for 30 minutes.")).toBe("Chill");
    expect(extractTimerActionLabel("Simmer 10-15 minutes until thickened.")).toBe("Simmer");
    expect(extractTimerActionLabel("Marinate for 4 hours.")).toBe("Marinate");
    expect(extractTimerActionLabel("Marinate in the fridge for 4 hours.")).toBe("Marinate");
    expect(extractTimerActionLabel("Place in the fridge for 2 hours.")).toBe("Refrigerate");
    expect(extractTimerActionLabel("Let the dough rise in a warm spot for 1 hour.")).toBe("Rise");
    expect(extractTimerActionLabel("Proof for 45 minutes until puffy.")).toBe("Proof");
    expect(extractTimerActionLabel("Freeze for 20 minutes to firm up.")).toBe("Freeze");
    expect(extractTimerActionLabel("Braise for 1.5 hours until tender.")).toBe("Braise");
    expect(extractTimerActionLabel("Air fry at 400°F for 12 minutes.")).toBe("Air fry");
  });

  it("picks the action closest to the duration in multi-clause steps", () => {
    expect(
      extractTimerActionLabel("Transfer to a wire rack and let rest for 15 minutes.")
    ).toBe("Rest");
    expect(
      extractTimerActionLabel("Remove from heat and let cool for 10 minutes before slicing.")
    ).toBe("Cool");
    expect(
      extractTimerActionLabel("Turn off heat and let stand, covered, for 10 minutes.")
    ).toBe("Rest");
    expect(
      extractTimerActionLabel("Pressure cook on high for 8 minutes, then natural release for 10 minutes.")
    ).toBe("Pressure cook");
  });

  it("ignores past participles like preheated when another action verb governs the duration", () => {
    expect(extractTimerActionLabel("Bake in a preheated oven for 25 minutes.")).toBe("Bake");
    expect(extractTimerActionLabel("Roast in the preheated skillet for 18 minutes.")).toBe("Roast");
  });

  it("falls back to Step N or Timer when no culinary verb is found", () => {
    expect(extractTimerActionLabel("Wait 5 minutes.", 3)).toBe("Step 3");
    expect(extractTimerActionLabel("Hold for 2 minutes.")).toBe("Timer");
  });
});

describe("formatTimerFinishTime", () => {
  it("formats same-day, tomorrow, and later-day timestamps cleanly", () => {
    const base = new Date(2026, 11, 20, 18, 0, 0).getTime();
    const sameDay = new Date(2026, 11, 20, 18, 42, 0).getTime();
    const tomorrow = new Date(2026, 11, 21, 8, 0, 0).getTime();
    const twoDays = new Date(2026, 11, 22, 9, 15, 0).getTime();

    expect(formatTimerFinishTime(sameDay, base)).toMatch(/6:42/);
    expect(formatTimerFinishTime(tomorrow, base)).toMatch(/^Tomorrow at /);
    expect(formatTimerFinishTime(twoDays, base)).toMatch(/ at /);
    expect(formatTimerFinishTime(twoDays, base)).not.toMatch(/^Tomorrow/);
  });
});

describe("formatTimerDurationWords", () => {
  it("formats seconds, minutes, and compound hours concisely", () => {
    expect(formatTimerDurationWords(45)).toBe("45 sec");
    expect(formatTimerDurationWords(1500)).toBe("25 min");
    expect(formatTimerDurationWords(150)).toBe("2 min 30 sec");
    expect(formatTimerDurationWords(3600)).toBe("1 hr");
    expect(formatTimerDurationWords(5400)).toBe("1 hr 30 min");
  });
});

describe("hashStepText", () => {
  it("produces stable hashes invariant to extra whitespace and changes when text changes", () => {
    expect(hashStepText("Bake for 20 minutes")).toBe(hashStepText("  Bake  for   20 minutes "));
    expect(hashStepText("Bake for 20 minutes")).not.toBe(hashStepText("Bake for 30 minutes"));
  });
});

describe("extractAllStepTimers & multi-clause / cross-unit regressions", () => {
  it("never sums unrelated durations across separate clauses and extracts all phases", async () => {
    const { extractAllStepTimers } = await import("../stepTimer");

    const bakeAndCool = "Bake for 20 minutes, then cool for 1 hour before slicing.";
    expect(extractTimeInSeconds(bakeAndCool)).toBe(1200);
    expect(extractAllStepTimers(bakeAndCool)).toEqual([
      { label: "Bake", seconds: 1200 },
      { label: "Cool", seconds: 3600 },
    ]);

    const hummusStep1 =
      "Combine the tahini and fresh lemon juice in a food processor and process for 1 minute. Scrape down the sides and bottom of the bowl, then process for 30 seconds more until whipped and creamy.";
    expect(extractTimeInSeconds(hummusStep1)).toBe(60);
    expect(extractAllStepTimers(hummusStep1).map((t) => t.seconds)).toEqual([60, 30]);

    const biryaniStep =
      "Seal the foil tray tightly with aluminum foil, bake at 450°F (230°C) for 40 minutes, then turn off the oven and leave the tray inside for 10 minutes to steam before serving.";
    expect(extractAllStepTimers(biryaniStep).map((t) => t.seconds)).toEqual([2400, 600]);
  });

  it("handles cross-unit ranges, hyphenated fractions, word numbers, compact durations, days, and storage masking", () => {
    expect(extractTimeInSeconds("Simmer for 45 minutes to 1 hour until tender.")).toBe(2700);
    expect(extractTimeInSeconds("Process for 30 seconds to 1 minute until smooth.")).toBe(30);
    expect(extractTimeInSeconds("Braise for 1-1/2 hours until tender.")).toBe(5400);
    expect(extractTimeInSeconds("Let rise for an hour in a warm spot.")).toBe(3600);
    expect(extractTimeInSeconds("Proof for half an hour.")).toBe(1800);
    expect(extractTimeInSeconds("Cook for 1h 30m until tender.")).toBe(5400);
    expect(extractTimeInSeconds("Allow a 10-minute rest before slicing.")).toBe(600);
    expect(extractTimeInSeconds("Cold ferment in the refrigerator for 2 days.")).toBe(172800);
    expect(extractTimeInSeconds("Will last up to 5 days in the fridge.")).toBeNull();
  });
});
