import type { MemberHome } from "@gs/api/shared";

// Pure helpers for the member dashboard: what the cards show, worked out from one member_home answer.
// No React, no browser APIs, so they are tested on their own (member-data.test.ts).

export const WEEKS = 8; // a "period" is 8 weeks; the API sends 16, so there is always the period before to compare with
export type Weekly = MemberHome["weekly"];

/** The last 8 weeks and the 8 before them, as plain numbers (oldest first). Short input is padded with zeros. */
export function periods(weekly: Weekly) {
  const counts = [...Array(Math.max(0, 2 * WEEKS - weekly.length)).fill(0), ...weekly.map((w) => w.count)];
  const weeks = [...Array(Math.max(0, 2 * WEEKS - weekly.length)).fill(""), ...weekly.map((w) => w.week)];
  return { before: counts.slice(0, WEEKS), now: counts.slice(WEEKS), beforeWeeks: weeks.slice(0, WEEKS), nowWeeks: weeks.slice(WEEKS) };
}

/** "2026-11-23" -> "23 Nov". The date has no time zone: it is already the Monday in company time. */
export const weekLabel = (week: string) =>
  week ? new Date(`${week}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short" }) : "";

/** The top of a chart's y axis: an even number of at least 4, so the three ticks (0, half, top) are whole numbers. */
export const niceMax = (max: number) => Math.max(4, Math.ceil(max / 2) * 2);
export const yTicks = (max: number) => [0, niceMax(max) / 2, niceMax(max)];

/** Points of a line inside a 100 by 100 box, y up. One value alone sits at the left edge. */
export function linePoints(values: number[], top: number): string {
  const step = values.length > 1 ? 100 / (values.length - 1) : 0;
  return values.map((v, i) => `${(i * step).toFixed(2)},${(100 - (v / top) * 100).toFixed(2)}`).join(" ");
}

/** What a screen reader gets instead of the drawing (playbook: Sky 04, "Text summary under every chart"). */
export function lineSummary(values: number[], weeks: string[], what: string): string {
  if (values.length === 0) return `No ${what} yet.`;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const at = (v: number) => weekLabel(weeks[values.indexOf(v)]);
  const total = values.reduce((a, b) => a + b, 0);
  return `${total} ${what} in total. Lowest ${lo} in the week of ${at(lo)}, highest ${hi} in the week of ${at(hi)}, latest ${values.at(-1)}.`;
}

/** Total people who joined at the end of each of the 8 weeks: what the area chart draws. */
export function running(home: Pick<MemberHome, "invited" | "weekly">): number[] {
  const { now } = periods(home.weekly);
  let sum = home.invited - now.reduce((a, b) => a + b, 0);
  return now.map((n) => (sum += n));
}

/** This week against last week, for the chip beside the big number. */
export function change(now: number[]): { delta: number; text: string; tone: "up" | "down" | "same" } {
  const delta = (now.at(-1) ?? 0) - (now.at(-2) ?? 0);
  if (delta === 0) return { delta, text: "No change vs last week", tone: "same" };
  return { delta, text: `${delta > 0 ? "+" : "−"}${Math.abs(delta)} vs last week`, tone: delta > 0 ? "up" : "down" };
}

/** Three goals that move up as the person passes them: 5, 10 and 25; then 25, 50 and 100; then 100, 250 and 500. */
export const goalsFor = (invited: number) => (invited < 25 ? [5, 10, 25] : invited < 100 ? [25, 50, 100] : [100, 250, 500]);

/** Good morning, afternoon or evening, from the hour in company time (UTC+8). */
export function greeting(date = new Date()): string {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: "Asia/Manila" }).format(date));
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

export const firstName = (full: string) => full.trim().split(/\s+/)[0] ?? "";

/** "Maria Clara Santos" -> "MS". Two letters at most, for the avatar when there is no photo. */
export function initials(full: string): string {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  const pick = parts.length > 1 ? [parts[0], parts.at(-1)!] : parts;
  return pick.map((p) => p[0]?.toUpperCase() ?? "").join("");
}

export const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-PH")} ${n === 1 ? one : many}`;

/** The person's own data as a file they can keep (right of access and portability). Only what they could already see. */
export function myData(home: MemberHome, site: string) {
  return {
    site,
    downloaded_at: new Date().toISOString(),
    details: home.me,
    people_who_joined_with_my_code: home.invited,
  };
}

/** "12 Nov 2026" in company time. en-GB on purpose: day first, as the playbook writes dates. */
export const dayLabel = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { timeZone: "Asia/Manila", day: "numeric", month: "short", year: "numeric" });
