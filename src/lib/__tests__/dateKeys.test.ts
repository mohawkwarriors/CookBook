import { describe, expect, it } from "vitest";
import { formatLocalDateKey } from "../dateKeys";

describe("formatLocalDateKey", () => {
  it("formats local calendar year, month, and day with zero padding", () => {
    expect(formatLocalDateKey(new Date(2026, 0, 5, 23, 45, 0))).toBe("2026-01-05");
    expect(formatLocalDateKey(new Date(2026, 10, 28, 22, 30, 0))).toBe("2026-11-28");
  });
});
