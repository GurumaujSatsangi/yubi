import type { HourWindow } from "../types.js";

const IST_OFFSET_MIN = 5 * 60 + 30;
const DAY_MIN = 24 * 60;

/** Minutes since IST midnight for an ISO timestamp (any offset). */
export function istMinuteOfDay(iso: string): number {
  const utcMin = Math.floor(Date.parse(iso) / 60000);
  return (((utcMin + IST_OFFSET_MIN) % DAY_MIN) + DAY_MIN) % DAY_MIN;
}

/** IST calendar date (YYYY-MM-DD) of an ISO timestamp. */
export function istDate(iso: string): string {
  const shifted = new Date(Date.parse(iso) + IST_OFFSET_MIN * 60000);
  return shifted.toISOString().slice(0, 10);
}

/** start inclusive, end exclusive; supports windows that wrap past midnight (e.g. 20 -> 2). */
export function inWindow(minuteOfDay: number, w: HourWindow): boolean {
  const start = w.startHour * 60;
  const end = w.endHour * 60;
  if (start <= end) return minuteOfDay >= start && minuteOfDay < end;
  return minuteOfDay >= start || minuteOfDay < end;
}

export function fmtMinute(m: number): string {
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}
