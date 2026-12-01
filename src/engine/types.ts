/**
 * TimeCop — shared types for the scanning engine.
 * Everything the scanners, rules, reporter, CLI and server exchange lives here.
 */

export type Severity = "critical" | "high" | "medium" | "low" | "info";

export const SEVERITY_ORDER: readonly Severity[] = ["critical", "high", "medium", "low", "info"] as const;

/** Lower rank = worse severity. Deterministic ordering helper. */
export function severityRank(sev: Severity): number {
  return SEVERITY_ORDER.indexOf(sev);
}

export function isSeverity(v: string): v is Severity {
  return (SEVERITY_ORDER as readonly string[]).includes(v);
}

/**
 * Every time-API surface TimeCop tracks. Each kind gets one census row
 * (occurrences vs. how many produced a finding).
 */
export const SURFACE_KINDS = [
  "new Date()",
  "Date.now()",
  "Date.parse()",
  ".toISOString()",
  ".toLocaleString()",
  ".toLocaleDateString()",
  ".toLocaleTimeString()",
  ".setHours()",
  ".setUTCHours()",
  ".getTimezoneOffset()",
  "Intl.DateTimeFormat",
  "moment()",
  ".getYear()/.setYear()",
  "tz literal",
] as const;

export type SurfaceKind = (typeof SURFACE_KINDS)[number];

export interface TimeSurface {
  kind: SurfaceKind;
  /** Path relative to the scanned root (posix separators). */
  file: string;
  line: number;
  /** Trimmed source line — the context window shown in findings. */
  text: string;
  /** Balanced-paren call slice for call surfaces, e.g. `("12/01/2024")`. */
  callText?: string;
  /** Quoted content for tz-literal surfaces. */
  literal?: string;
  /** The tz literal appears as the value of a `timeZone:` option (exempt from T007). */
  inTimeZoneOption?: boolean;
}

export interface Finding {
  /** Stable id, e.g. "T001:src/orders.ts:11" */
  id: string;
  code: string;
  severity: Severity;
  title: string;
  message: string;
  fix: string;
  /** Surface kind the finding came from (drives the census "flagged" column). */
  kind?: string;
  file?: string;
  line?: number;
}

export interface CensusRow {
  kind: SurfaceKind;
  occurrences: number;
  flagged: number;
}

export interface TimeCopReport {
  meta: {
    tool: "timecop";
    version: string;
    generatedAt: string;
    dir: string;
    filesScanned: number;
  };
  census: CensusRow[];
  findings: Finding[];
  stats: {
    total: number;
    bySeverity: { critical: number; high: number; medium: number; low: number; info: number };
    byCode: Record<string, number>;
  };
}
