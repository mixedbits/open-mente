import { describe, expect, it } from "vitest";
import { finishShift, lengthLabel, overlaps, shareHours, validSlot } from "./studyPlan.ts";

describe("sharing study time by course (CAL14)", () => {
  const courses = [{ id: "a", hours: 4 }, { id: "b", hours: 2 }];

  it("gives added study time to every course in proportion, and leaves an exact share alone", () => {
    expect(shareHours(6, courses, {})).toEqual({ a: 4, b: 2 });
    expect(shareHours(9, courses, {})).toEqual({ a: 6, b: 3 });
  });

  it("keeps a course's own hours, pauses one at 0, and the others share the rest", () => {
    expect(shareHours(6, [...courses, { id: "c", hours: 2 }], { a: 1 })).toEqual({ a: 1, b: 2.5, c: 2.5 });
    expect(shareHours(6, courses, { a: 0 })).toEqual({ a: 0, b: 6 });
  });

  it("adds up to the study time, whatever the hours were, and never lowers a course when time is added", () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ id: `${i}`, hours: [2, 3, 5, 10][i % 4]! }));
    let before = shareHours(17, many, {});
    for (let total = 17.25; total <= 30; total += 0.25) {
      const now = shareHours(total, many, {});
      expect(Object.values(now).reduce((s, h) => s + h, 0)).toBe(total);
      for (const c of many) expect(now[c.id]!).toBeGreaterThanOrEqual(before[c.id]!);
      before = now;
    }
  });

  it("leaves every course a quarter hour when there isn't enough, and stops at 80", () => {
    expect(shareHours(0.25, courses, {})).toEqual({ a: 0.25, b: 0.25 });
    expect(shareHours(100, [courses[0]!], {})).toEqual({ a: 80 });
  });

  it("takes any length from 5 minutes to 12 hours, in words too, and sees an overlap", () => {
    const at = (start: string, minutes: number, weekday = 1) => ({ weekday, start, minutes });
    expect([5, 50, 200, 720].every((m) => validSlot(at("19:00", m)))).toBe(true);
    expect([4, 721, NaN, 30.5].some((m) => validSlot(at("19:00", m)))).toBe(false);
    expect([45, 60, 200, NaN].map(lengthLabel)).toEqual(["", "1 h", "3 h 20 min", ""]);
    expect(overlaps([at("19:00", 60), at("19:30", 60)], 0)).toBe(true);
    expect(overlaps([at("19:00", 60), at("20:00", 60), at("19:00", 60, 2)], 0)).toBe(false);
  });

  it("says how far a course's end moves", () => {
    expect(finishShift("2026-03-20", "2026-03-06")).toBe("2 weeks sooner");
    expect(finishShift("2026-03-06", "2026-03-07")).toBe("1 day later");
    expect(finishShift("2026-03-06", "2026-03-06")).toBe("");
    expect(finishShift(null, "2026-03-06")).toBe("");
  });
});
