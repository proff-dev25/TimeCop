// Locale formatting — output drifts between server and user device.

// T007 — a hardcoded zone constant: deployments change zones, code doesn't.
const DEFAULT_TZ = "America/Chicago";
// T007 — same smell: the zone belongs in config.
const USER_TZ = "America/Los_Angeles";

// T004 — no timeZone option: the host zone decides the label.
export function badgeLabel(epochMs: number): string {
  return new Date(epochMs).toLocaleDateString("en-US");
}

// Safe: Intl with an explicit timeZone — identical output on every host.
export function stampLabel(d: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: DEFAULT_TZ,
    dateStyle: "medium",
    timeStyle: "short",
  }).format(d);
}
