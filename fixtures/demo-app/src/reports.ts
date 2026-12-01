// Daily report rollups — buggy boundary math (TimeCop demo fixture).

export interface ReportRange {
  from: Date;
  to: Date;
}

// T002 — local midnight: during DST transitions this is off by one hour.
export function dayStart(d: Date): Date {
  const start = new Date(d.getTime());
  start.setHours(0, 0, 0, 0);
  return start;
}

// T003 — the offset flips with DST, so this epoch math drifts twice a year.
export function shiftToUtc(d: Date): number {
  const localOffset = d.getTimezoneOffset() + 60;
  return d.getTime() + localOffset * 60_000;
}

// Safe: UTC math only — setUTCHours never crosses a DST transition.
export function utcDayEnd(d: Date): Date {
  const end = new Date(d.getTime());
  end.setUTCHours(23, 59, 59, 999);
  return end;
}
