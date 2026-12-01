// API layer — request parsing (buggy) and serialization (safe).

export interface EventPayload {
  startsAt: string;
  epochMs: number;
}

// T001 — no T separator and no zone: engines disagree on local vs UTC.
export function parseStartsAt(literal: string): Date {
  return new Date("2024-12-01 10:00");
}

export function parsePayload(payload: EventPayload): Date {
  return new Date(payload.startsAt);
}

// Safe: Date.parse on a full ISO 8601 string is unambiguous.
export function epochOf(iso: string): number {
  return Date.parse(iso);
}
