// Order lifecycle — deliberately buggy time handling (TimeCop demo fixture).

export interface Order {
  id: string;
  createdAtLocal: string;
  windowDays: number;
}

// T001 — ambiguous: 12/01/2024 is December 1st in the US and January 12th elsewhere.
export function parseOrderDate(): Date {
  return new Date("12/01/2024");
}

export function orderWindowStart(order: Order): Date {
  const base = new Date(order.createdAtLocal);
  // Safe: UTC boundary — setUTCHours is immune to DST shifts.
  base.setUTCHours(0, 0, 0, 0);
  return base;
}

// T004 — no options object: the output follows the host locale and zone.
export function describeOrder(order: Order): string {
  return order.createdAtLocal.toLocaleString();
}

// Safe: full ISO 8601 with a T separator and Z — identical everywhere.
export function isoTimestamp(d: Date): string {
  return new Date(d.getTime()).toISOString();
}

// T005 — ms-precision strings only match for the exact same instant.
export function sameInstant(a: Date, b: Date): boolean {
  return a.toISOString() === b.toISOString();
}

// Safe: pure epoch arithmetic — no local time involved.
export function isRecent(epochMs: number): boolean {
  return epochMs > Date.now() - 86_400_000;
}
