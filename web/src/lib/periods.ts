import type { getT } from "../i18n";

// The periods of the profile and the statistics (Replay): ready ones, the calendar's (today, this week from Monday,
// this month, this year), all time, or a number of hours, days, weeks, months or years (never further back than the
// first play on record).

export type Preset = "7d" | "1m" | "3m" | "12m";
/** Since the start of the day, week (Monday), month or year, in this device's time. */
export type Calendar = "today" | "week" | "month" | "year";
export type PeriodId = Calendar | Preset | "all" | "custom";
export type Unit = "hours" | "days" | "weeks" | "months" | "years";

export const DAY = 86_400_000;
export const PRESET_MS: Record<Preset, number> = { "7d": 7 * DAY, "1m": 30 * DAY, "3m": 91 * DAY, "12m": 365 * DAY };
export const UNIT_MS: Record<Unit, number> = { hours: 3600_000, days: DAY, weeks: 7 * DAY, months: 30.44 * DAY, years: 365.25 * DAY };
export const PERIODS: PeriodId[] = ["today", "week", "month", "year", "7d", "1m", "3m", "12m", "all", "custom"];
const CALENDAR: Calendar[] = ["today", "week", "month", "year"];
export const isCalendar = (id: PeriodId): id is Calendar => (CALENDAR as string[]).includes(id);

/** When the day, the week (Monday), the month or the year began, in this device's time. */
export function startOf(id: Calendar, now = Date.now()): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  if (id === "week") d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  if (id === "month") d.setDate(1);
  if (id === "year") d.setMonth(0, 1);
  return d.getTime();
}
/** What the profile can open on (Settings). */
export const DEFAULT_PERIODS: PeriodId[] = ["7d", "1m", "3m", "12m", "all"];

export const isPeriod = (v: unknown): v is PeriodId => typeof v === "string" && (PERIODS as string[]).includes(v);

export function periodName(t: ReturnType<typeof getT>, id: PeriodId): string {
  const p = t.stats.periods;
  return {
    today: p.today,
    week: p.week,
    month: p.month,
    year: p.year,
    "7d": p.days7,
    "1m": p.month1,
    "3m": p.months3,
    "12m": p.months12,
    all: p.all,
    custom: t.profile.custom,
  }[id];
}

/** A custom period: how many, of what. */
export interface Custom {
  amount: number;
  unit: Unit;
}

/** The most a custom period's number can be, for its unit: back to the first play on record. */
export function maxAmount(unit: Unit, first: number | null, now = Date.now()): number {
  return Math.max(1, Math.ceil((first ? now - first : 0) / UNIT_MS[unit]));
}

/** Where the period starts (ms); 0 for all time. */
export function sinceOf(id: PeriodId, custom: Custom, first: number | null, now = Date.now()): number {
  if (id === "all") return 0;
  if (isCalendar(id)) return Math.max(first ?? 0, startOf(id, now));
  const span = id === "custom" ? Math.min(Math.max(1, custom.amount), maxAmount(custom.unit, first, now)) * UNIT_MS[custom.unit] : PRESET_MS[id];
  return Math.max(first ?? 0, now - span);
}
