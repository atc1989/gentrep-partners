import { describe, expect, test } from "bun:test";
import type { MemberHome } from "@gs/api/shared";
import { change, firstName, goalsFor, greeting, initials, lineSummary, linePoints, niceMax, periods, plural, running, weekLabel, yTicks } from "./member-data";

const weekly = (counts: number[]): MemberHome["weekly"] =>
  counts.map((count, i) => ({ week: new Date(Date.UTC(2026, 7, 10 + i * 7)).toISOString().slice(0, 10), count }));

describe("member dashboard helpers", () => {
  test("periods: the last 8 weeks and the 8 before; short input is padded with zeros", () => {
    const p = periods(weekly([1, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 3, 4]));
    expect(p.before).toEqual([1, 0, 0, 0, 0, 0, 0, 2]);
    expect(p.now).toEqual([0, 0, 0, 0, 0, 0, 3, 4]);
    expect(periods(weekly([5])).now).toEqual([0, 0, 0, 0, 0, 0, 0, 5]);
    expect(periods([]).now).toEqual(Array(8).fill(0));
  });

  test("week labels are the Monday's date, with no time zone shift", () => {
    expect(weekLabel("2026-11-23")).toBe("23 Nov");
    expect(weekLabel("2026-01-05")).toBe("5 Jan");
    expect(weekLabel("")).toBe("");
  });

  test("axis: the top is even and at least 4, ticks are whole numbers", () => {
    expect(niceMax(0)).toBe(4);
    expect(niceMax(3)).toBe(4);
    expect(niceMax(5)).toBe(6);
    expect(yTicks(5)).toEqual([0, 3, 6]);
    expect(yTicks(0)).toEqual([0, 2, 4]);
  });

  test("line points run left to right and keep the top at the top", () => {
    expect(linePoints([0, 4], 4)).toBe("0.00,100.00 100.00,0.00");
    expect(linePoints([2], 4)).toBe("0.00,50.00");
  });

  test("the text summary says lowest, highest and latest", () => {
    const text = lineSummary([0, 3, 1], ["2026-10-05", "2026-10-12", "2026-10-19"], "invites");
    expect(text).toBe("4 invites in total. Lowest 0 in the week of 5 Oct, highest 3 in the week of 12 Oct, latest 1.");
    expect(lineSummary([], [], "invites")).toBe("No invites yet.");
  });

  test("running total ends on the member's total and starts from what they had before the 8 weeks", () => {
    const w = weekly([4, 0, 0, 0, 0, 0, 0, 0, 1, 0, 2, 0, 0, 0, 0, 1]);
    expect(running({ invited: 8, weekly: w })).toEqual([5, 5, 7, 7, 7, 7, 7, 8]);
  });

  test("change: this week against last", () => {
    expect(change([0, 0, 0, 0, 0, 0, 1, 4])).toEqual({ delta: 3, text: "+3 vs last week", tone: "up" });
    expect(change([0, 0, 0, 0, 0, 0, 4, 1])).toEqual({ delta: -3, text: "−3 vs last week", tone: "down" });
    expect(change([0, 0, 0, 0, 0, 0, 2, 2]).tone).toBe("same");
    expect(change([]).tone).toBe("same");
  });

  test("goals move up as they are passed", () => {
    expect(goalsFor(0)).toEqual([5, 10, 25]);
    expect(goalsFor(24)).toEqual([5, 10, 25]);
    expect(goalsFor(25)).toEqual([25, 50, 100]);
    expect(goalsFor(100)).toEqual([100, 250, 500]);
  });

  test("greeting follows company time (UTC+8), not the visitor's own zone", () => {
    expect(greeting(new Date("2026-11-28T00:30:00Z"))).toBe("Good morning"); // 08:30 in Manila
    expect(greeting(new Date("2026-11-28T05:00:00Z"))).toBe("Good afternoon"); // 13:00
    expect(greeting(new Date("2026-11-28T11:00:00Z"))).toBe("Good evening"); // 19:00
    expect(greeting(new Date("2026-11-28T16:30:00Z"))).toBe("Good morning"); // 00:30 next day
  });

  test("names", () => {
    expect(firstName("  Maria Clara Santos ")).toBe("Maria");
    expect(initials("Maria Clara Santos")).toBe("MS");
    expect(initials("Maria")).toBe("M");
    expect(initials("")).toBe("");
    expect(plural(1, "person", "people")).toBe("1 person");
    expect(plural(1200, "person", "people")).toBe("1,200 people");
  });
});
