import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { walk } from "./walk";
import { scanSurfaces } from "./scanners/surface";
import { getVersion } from "./reporter";

/**
 * TimeCop v0.2.0 — Zone matrix.
 *
 * v0.1.0 only COUNTED tz literals (census + T006/T007). This module RESOLVES
 * them: every tz literal found in the scan target is checked against the
 * Intl/ICU zone database (Intl.supportedValuesOf("timeZone"), case-insensitive)
 * and its UTC offset is sampled at build time with Intl.DateTimeFormat
 * "longOffset" parsing — zero new dependencies.
 *
 * It performs its own lightweight READ-ONLY pass with the SAME exports scan()
 * uses (walk + the surface scanner); the report shape and scan() are untouched.
 */

export interface ZoneRow {
  /** Canonical IANA name for valid zones; the raw literal for invalid ones. */
  zone: string;
  valid: boolean;
  occurrences: number;
  files: string[];
  /** UTC offset in minutes at sampleUtcIso (null for invalid zones). */
  offsetMinutes: number | null;
  /** Normalized "GMT±HH:MM" label (null for invalid zones). */
  offsetLabel: string | null;
  /** The sampleUtcIso instant formatted in this zone, ISO-like (null when invalid). */
  sampleLocalIso: string | null;
}

export interface ZoneMatrix {
  meta: { tool: "timecop"; version: string; generatedAt: string; dir: string };
  sampleUtcIso: string;
  totals: { distinctZones: number; invalidLiterals: number; occurrences: number };
  zones: ZoneRow[]; // sorted occurrences desc, then zone asc
  advice: string[]; // deterministic guidance lines
}

// ── Intl zone resolution (zero deps) ────────────────────────────────────────

type SupportedValuesOf = (key: string) => string[];

/** Case-insensitive lookup table: lowercase zone name → canonical IANA name. */
let supportedZones: Map<string, string> | null = null;

function timeZoneLookup(): Map<string, string> {
  if (supportedZones !== null) return supportedZones;
  const map = new Map<string, string>();
  try {
    const fn = (Intl as unknown as { supportedValuesOf?: SupportedValuesOf }).supportedValuesOf;
    if (typeof fn === "function") {
      for (const name of fn("timeZone")) map.set(name.toLowerCase(), name);
    }
  } catch {
    // older ICU without supportedValuesOf — the resolvedOptions fallback still works
  }
  supportedZones = map;
  return map;
}

/**
 * Resolve a tz literal to its canonical IANA name via Intl:
 * case-insensitive membership in Intl.supportedValuesOf("timeZone") first,
 * then a resolvedOptions() fallback that also covers CLDR aliases
 * (e.g. Asia/Calcutta → Asia/Kolkata). Returns null when unresolvable.
 */
function canonicalZone(literal: string): string | null {
  const hit = timeZoneLookup().get(literal.toLowerCase());
  if (hit !== undefined) return hit;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: literal }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

const RE_LONG_OFFSET = /^GMT([+-])(\d{1,2}):(\d{2})$/;
const RE_SHORT_OFFSET = /^GMT([+-])(\d{1,2})(?::(\d{2}))?$/; // short-offset fallback

function offsetMinutesFromParts(sign: string, hh: string, mm: string): number {
  const n = Number(hh) * 60 + Number(mm);
  return sign === "-" ? -n : n;
}

/** Normalize any parsed offset to a deterministic "GMT±HH:MM" label. */
function offsetLabelFromMinutes(minutes: number): string {
  const sign = minutes < 0 ? "-" : "+";
  const abs = Math.abs(minutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  return `GMT${sign}${hh}:${mm}`;
}

/** Sample the UTC offset of `zone` at the `sample` instant ("longOffset" first). */
function zoneOffset(sample: Date, zone: string): { minutes: number | null; label: string | null } {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      timeZoneName: "longOffset",
    }).formatToParts(sample);
    const value = parts.find((p) => p.type === "timeZoneName")?.value ?? "";
    const long = RE_LONG_OFFSET.exec(value); // "GMT+06:00"
    if (long) {
      const minutes = offsetMinutesFromParts(long[1], long[2], long[3]);
      return { minutes, label: offsetLabelFromMinutes(minutes) };
    }
    if (value === "GMT") return { minutes: 0, label: offsetLabelFromMinutes(0) };
    const short = RE_SHORT_OFFSET.exec(value); // "GMT-5" / "GMT+5:30"
    if (short) {
      const minutes = offsetMinutesFromParts(short[1], short[2], short[3] ?? "00");
      return { minutes, label: offsetLabelFromMinutes(minutes) };
    }
    return { minutes: null, label: null };
  } catch {
    return { minutes: null, label: null };
  }
}

/** Format the `sample` instant in `zone` as a deterministic ISO-like local string. */
function localIsoAt(sample: Date, zone: string): string | null {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(sample);
    const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? "";
    const y = get("year");
    const mo = get("month");
    const d = get("day");
    const h = get("hour");
    const mi = get("minute");
    const s = get("second");
    if (!y || !mo || !d || !h || !mi || !s) return null;
    return `${y}-${mo}-${d}T${h}:${mi}:${s}`;
  } catch {
    return null;
  }
}

/**
 * buildZones(dir) → ZoneMatrix
 * Deterministic given the same directory and build instant: rows are sorted
 * occurrences desc then zone asc, files are sorted, advice lines are stable.
 */
export function buildZones(dirInput: string): ZoneMatrix {
  const dir = resolve(dirInput);
  if (!existsSync(dir)) throw new Error(`scan target does not exist: ${dir}`);
  if (!statSync(dir).isDirectory()) throw new Error(`scan target is not a directory: ${dir}`);

  const generatedAt = new Date().toISOString();
  const sample = new Date(generatedAt);

  // Lightweight read-only pass — the same walker + surface scanner scan() uses,
  // reduced to the "tz literal" kind. The report shape and scan() are untouched.
  const files = walk(dir);
  const { surfaces } = scanSurfaces(files);

  interface Group {
    canonical: string | null;
    occurrences: number;
    files: Set<string>;
    /** ≥1 occurrence is a plain hardcoded literal (not a timeZone: option value) starting uppercase — the T007 shape. */
    hardcoded: boolean;
  }
  const groups = new Map<string, Group>();
  const canonicalCache = new Map<string, string | null>();

  for (const s of surfaces) {
    if (s.kind !== "tz literal" || s.literal === undefined) continue;
    const literal = s.literal;
    let canonical = canonicalCache.get(literal);
    if (canonical === undefined) {
      canonical = canonicalZone(literal);
      canonicalCache.set(literal, canonical);
    }
    // Group valid literals under their canonical IANA name; invalid ones by raw text.
    const key = canonical ?? literal;
    let g = groups.get(key);
    if (g === undefined) {
      g = { canonical, occurrences: 0, files: new Set(), hardcoded: false };
      groups.set(key, g);
    }
    g.occurrences += 1;
    g.files.add(s.file);
    if (!s.inTimeZoneOption && /^[A-Z]/.test(literal)) g.hardcoded = true;
  }

  const rows: ZoneRow[] = [];
  let hardcodedZones = 0;
  for (const [key, g] of groups) {
    if (g.canonical !== null && g.hardcoded) hardcodedZones += 1;
    const off = g.canonical !== null ? zoneOffset(sample, g.canonical) : { minutes: null, label: null };
    rows.push({
      zone: g.canonical ?? key,
      valid: g.canonical !== null,
      occurrences: g.occurrences,
      files: [...g.files].sort(),
      offsetMinutes: off.minutes,
      offsetLabel: off.label,
      sampleLocalIso: g.canonical !== null ? localIsoAt(sample, g.canonical) : null,
    });
  }
  rows.sort(
    (a, b) => b.occurrences - a.occurrences || (a.zone < b.zone ? -1 : a.zone > b.zone ? 1 : 0),
  );

  const invalidLiterals = rows.filter((r) => !r.valid).length;

  const advice: string[] = [];
  if (invalidLiterals > 0) {
    advice.push(`${invalidLiterals} tz literal(s) are not valid IANA names — fix them (T006).`);
  }
  if (hardcodedZones > 0) {
    advice.push(`${hardcodedZones} hardcoded zone(s) — move to config (T007).`);
  }
  if (rows.length === 0) {
    advice.push("no tz literals found in this target — nothing to resolve.");
  }
  advice.push(`Offsets sampled at ${generatedAt} — they change with DST.`);

  return {
    meta: { tool: "timecop", version: getVersion(), generatedAt, dir },
    sampleUtcIso: generatedAt,
    totals: {
      distinctZones: rows.length,
      invalidLiterals,
      occurrences: rows.reduce((n, r) => n + r.occurrences, 0),
    },
    zones: rows,
    advice,
  };
}
