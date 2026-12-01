// Widget labels — genuinely safe time code (no findings expected here).

export function formatStamp(d, userTz) {
  return new Intl.DateTimeFormat("en-GB", { timeZone: userTz }).format(d);
}

export function safeIso(d) {
  return d.toISOString();
}
