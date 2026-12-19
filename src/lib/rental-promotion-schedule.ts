/**
 * Weekly Bangkok-time schedule helpers shared by promotion pricing and rules.
 *
 * Bangkok is a fixed UTC+07:00 zone (no daylight saving), so shifting by seven
 * hours and reading UTC fields gives the local weekday/minute without relying
 * on the runtime's timezone database.
 */

export const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1_000;
export const DAY_MS = 24 * 60 * 60 * 1_000;
export const HOUR_MS = 60 * 60 * 1_000;

export type WeeklySchedule = {
  daysMask: number;
  startMinute: number;
  endMinute: number;
};

/** Monday = 0 ... Sunday = 6, matching the bits used by `daysMask`. */
export function bangkokDayAndMinute(utcMs: number) {
  const local = new Date(utcMs + BANGKOK_OFFSET_MS);
  const day = (local.getUTCDay() + 6) % 7;
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  return { day, minute };
}

export function scheduleMatchesAt(schedule: WeeklySchedule, utcMs: number) {
  if (
    !Number.isFinite(utcMs) ||
    !Number.isInteger(schedule.daysMask) ||
    !Number.isInteger(schedule.startMinute) ||
    !Number.isInteger(schedule.endMinute) ||
    schedule.daysMask <= 0 ||
    schedule.startMinute < 0 ||
    schedule.endMinute > 1_440 ||
    schedule.startMinute >= schedule.endMinute
  )
    return false;
  const { day, minute } = bangkokDayAndMinute(utcMs);
  return (
    (schedule.daysMask & (1 << day)) !== 0 &&
    minute >= schedule.startMinute &&
    minute < schedule.endMinute
  );
}

/**
 * First occurrence strictly after `utcMs` of a weekly timestamp (selected
 * weekday + local minute-of-day). Minute 1440 means the following midnight.
 */
export function nextWeeklyOccurrenceMs(
  utcMs: number,
  daysMask: number,
  minuteOfDay: number,
) {
  const local = new Date(utcMs + BANGKOK_OFFSET_MS);
  const currentDay = (local.getUTCDay() + 6) % 7;
  const localMidnightShifted = Date.UTC(
    local.getUTCFullYear(),
    local.getUTCMonth(),
    local.getUTCDate(),
  );
  const mondayShifted = localMidnightShifted - currentDay * DAY_MS;
  let next = Number.POSITIVE_INFINITY;
  for (let weekOffset = 0; weekOffset <= 2; weekOffset += 1) {
    for (let day = 0; day < 7; day += 1) {
      if ((daysMask & (1 << day)) === 0) continue;
      const candidateShifted =
        mondayShifted +
        weekOffset * 7 * DAY_MS +
        day * DAY_MS +
        minuteOfDay * 60_000;
      const candidateUtc = candidateShifted - BANGKOK_OFFSET_MS;
      if (candidateUtc > utcMs && candidateUtc < next) next = candidateUtc;
    }
  }
  return Number.isFinite(next) ? next : null;
}

export type ScheduleChangeSource = WeeklySchedule & { id: string };

/**
 * Next local schedule boundary strictly after `afterUtcMs` among these rules.
 * `null` means no rule ever changes state again (only possible for no rules).
 */
export function nextScheduleChangeMs(
  rules: ScheduleChangeSource[],
  afterUtcMs: number,
) {
  let next = Number.POSITIVE_INFINITY;
  for (const rule of rules) {
    const starts = nextWeeklyOccurrenceMs(
      afterUtcMs,
      rule.daysMask,
      rule.startMinute,
    );
    const ends = nextWeeklyOccurrenceMs(
      afterUtcMs,
      rule.daysMask,
      rule.endMinute,
    );
    if (starts !== null && starts < next) next = starts;
    if (ends !== null && ends < next) next = ends;
  }
  return Number.isFinite(next) ? next : null;
}
