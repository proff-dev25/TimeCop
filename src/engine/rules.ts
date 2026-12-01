import type { Finding, Severity, TimeSurface } from "./types";

export interface RuleSpec {
  code: string;
  severity: Severity;
  title: string;
  what: string;
  fix: string;
}

/** The full rule catalog — printed by `timecop rules` and rendered in docs. */
export const RULE_CATALOG: RuleSpec[] = [
  {
    code: "T001",
    severity: "high",
    title: "Ambiguous date parsing",
    what:
      'new Date("…") with a non-ISO string literal — contains "/", or a date-like string without a T separator and without a timezone ("12/01/2024", "2024-12-01 10:00").',
    fix: "Use ISO 8601 strings or explicit field construction — engines parse '12/01/2024' differently.",
  },
  {
    code: "T002",
    severity: "medium",
    title: "Local-midnight boundary",
    what:
      ".setHours(0, 0, 0, 0) or .setHours(23, 59, 59, …) — DST makes local midnight land 23:00 or 01:00 once a year.",
    fix: "Do UTC math or use a date-only type — local midnight is missing one hour a year.",
  },
  {
    code: "T003",
    severity: "medium",
    title: "Offset arithmetic",
    what: ".getTimezoneOffset() mixed with + / - epoch math.",
    fix: "Offsets flip with DST — never hand-roll epoch math with them.",
  },
  {
    code: "T004",
    severity: "medium",
    title: "Locale drift",
    what:
      "toLocaleString()/toLocaleDateString()/toLocaleTimeString() without a timeZone option inside the call parens.",
    fix: "Pin locale + timeZone — server render differs from the user's device otherwise.",
  },
  {
    code: "T005",
    severity: "high",
    title: "ISO-string equality",
    what: "a .toISOString()/.toLocaleString() result compared with === or ==.",
    fix: "Compare epochs or truncated fields — ms-precision strings never match reliably.",
  },
  {
    code: "T006",
    severity: "low",
    title: "Malformed tz literal",
    what:
      "a quoted timezone-like string failing the IANA /^[A-Za-z_]+\\/[A-Za-z_]+$/ shape (e.g. 'america/new york').",
    fix: "Fix the IANA name — bad zones throw RangeError at runtime.",
  },
  {
    code: "T007",
    severity: "info",
    title: "Hardcoded tz literal",
    what:
      "a valid-shaped IANA zone literal inline in code (literals passed as timeZone: options are exempt).",
    fix: "Move timezones to config — deployments change zones, code doesn't.",
  },
  {
    code: "T008",
    severity: "info",
    title: "Legacy time APIs",
    what: "moment( or deprecated .getYear()/.setYear().",
    fix: "moment is in maintenance mode; getYear is Y2K-era — use Intl/temporal-polyfill.",
  },
];

/**
 * Golden counts for the bundled fixtures/demo-app. `timecop demo` verifies the
 * scan output against these and documents engine stability — change the
 * fixture and this table together, never one without the other.
 */
export const DEMO_GOLDEN: {
  total: number;
  bySeverity: Record<Severity, number>;
  byCode: Record<string, number>;
} = {
  total: 11,
  bySeverity: { critical: 0, high: 3, medium: 4, low: 1, info: 3 },
  byCode: { T001: 2, T002: 1, T003: 1, T004: 2, T005: 1, T006: 1, T007: 2, T008: 1 },
};

/** Known IANA-ish segments — keeps tz-literal detection precise on real repos. */
const ZONE_HINTS = new Set([
  // regions / offsets
  "africa", "america", "antarctica", "arctic", "asia", "atlantic", "australia",
  "brazil", "canada", "chile", "etc", "europe", "indian", "mexico", "pacific",
  "us", "utc", "gmt",
  // legacy / military-ish abbreviations that appear in real code
  "est", "edt", "cst", "cdt", "mst", "mdt", "pst", "pdt", "cet", "met", "wet",
  "eet", "gst", "hkt", "ist", "jst", "krat",
  // common cities (only needed for malformed-literal detection)
  "abidjan", "addis_ababa", "adelaide", "almaty", "amsterdam", "anchorage",
  "athens", "atlanta", "auckland", "baghdad", "bangalore", "bangkok", "beijing",
  "berlin", "bogota", "boston", "brisbane", "brussels", "bucharest", "budapest",
  "buenos_aires", "cairo", "calcutta", "calgary", "caracas", "casablanca",
  "chicago", "colombo", "copenhagen", "dhaka", "doha", "dubai", "dublin",
  "edmonton", "frankfurt", "geneva", "guangzhou", "halifax", "helsinki",
  "hong_kong", "honolulu", "houston", "islamabad", "istanbul", "jakarta",
  "johannesburg", "kabul", "karachi", "kathmandu", "kolkata", "kyiv", "lima",
  "lisbon", "london", "los_angeles", "luxembourg", "madrid", "manila",
  "melbourne", "mexico_city", "miami", "minsk", "montreal", "moscow", "mumbai",
  "nairobi", "new_delhi", "new_york", "nice", "osaka", "oslo", "paris", "perth",
  "philadelphia", "phoenix", "prague", "reykjavik", "rio_branco", "rio",
  "sao_paulo", "santiago", "seattle", "seoul", "shanghai", "singapore",
  "stockholm", "sydney", "taipei", "tehran", "tel_aviv", "tokyo", "toronto",
  "vancouver", "vienna", "warsaw", "winnipeg", "yangon", "zurich",
]);

function hasZoneHint(literal: string): boolean {
  return literal
    .split("/")
    .some((seg) => ZONE_HINTS.has(seg.trim().toLowerCase()));
}

const RE_FIRST_STRING_ARG = /^\(\s*(['"])([^'"\n]*)\1/;
const RE_LOCAL_MIDNIGHT = /^\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0\s*\)/;
const RE_LATE_NIGHT = /^\(\s*23\s*,\s*59\s*,\s*59/;
const RE_HAS_TZ_OPTION = /timeZone\s*:/;
const RE_COMPARISON = /[=!]==?/;
const RE_TO_STRING_SOURCE = /\.toISOString\s*\(|\.toLocaleString\s*\(/;
const RE_ISO_PREFIX = /^\d{4}-\d{2}-\d{2}/;
const RE_TZ_MARKER = /(?:[Zz]|[+-]\d{2}:?\d{2})\s*$/;
const RE_TZ_SHAPE = /^[A-Za-z_]+\/[A-Za-z_]+$/;
const RE_STRIP_OFFSET_CALL = /\.getTimezoneOffset\s*\(\s*\)/;
const RE_PLUS_MINUS = /[+\-]/;

/**
 * T001 helper — a `new Date(<literal>)` argument is ambiguous when it is
 * non-ISO: it contains "/", or it starts with a YYYY-MM-DD prefix without a
 * `T` separator and without a trailing timezone marker (Z / ±hh:mm / ±hhmm).
 */
function isAmbiguousDateLiteral(literal: string): boolean {
  if (literal.includes("/")) return true;
  if (!RE_ISO_PREFIX.test(literal)) return false;
  if (literal.includes("T")) return false;
  if (RE_TZ_MARKER.test(literal.trim())) return false;
  return true;
}

function sameLine(id: string, s: TimeSurface): string {
  return `${id}:${s.file}:${s.line}`;
}

/**
 * All finding rules — pure functions over the extracted surfaces.
 * Same input ⇒ same findings, same ids, same order (code → file → line).
 * Ids are `T0XX:file:line`, so at most one finding per rule per line.
 */
export function applyRules(surfaces: TimeSurface[]): Finding[] {
  const byId = new Map<string, Finding>();
  const push = (f: Finding): void => {
    if (!byId.has(f.id)) byId.set(f.id, f);
  };

  for (const s of surfaces) {
    const loc = `${s.file}:${s.line}`;

    // ── T001 — ambiguous parsing (high) ────────────────────────────────────
    if (s.kind === "new Date()" && s.callText) {
      const m = RE_FIRST_STRING_ARG.exec(s.callText);
      const literal = m?.[2];
      if (literal !== undefined && isAmbiguousDateLiteral(literal)) {
        push({
          id: sameLine("T001", s),
          code: "T001",
          severity: "high",
          title: `Ambiguous date parsing: new Date("${literal}")`,
          message:
            `new Date("${literal}") at ${loc} is a non-ISO string — JS engines disagree on month/day order ` +
            `("12/01/2024") and on local vs UTC (or NaN) when the T separator and zone are missing.`,
          fix: RULE_CATALOG[0].fix,
          kind: s.kind,
          file: s.file,
          line: s.line,
        });
      }
    }

    // ── T002 — local-midnight boundary (medium) ────────────────────────────
    if (s.kind === ".setHours()" && s.callText) {
      if (RE_LOCAL_MIDNIGHT.test(s.callText) || RE_LATE_NIGHT.test(s.callText)) {
        const args = s.callText.replace(/[()]/g, "").replace(/\s+/g, " ").trim();
        push({
          id: sameLine("T002", s),
          code: "T002",
          severity: "medium",
          title: `Local-midnight boundary: .setHours(${args})`,
          message:
            `.setHours(${args}) at ${loc} anchors to LOCAL midnight — on DST-transition days that instant ` +
            `is 23:00 or 01:00 the next day, so "start/end of day" math is off by an hour once a year.`,
          fix: RULE_CATALOG[1].fix,
          kind: s.kind,
          file: s.file,
          line: s.line,
        });
      }
    }

    // ── T003 — offset arithmetic (medium) ──────────────────────────────────
    if (s.kind === ".getTimezoneOffset()") {
      const rest = s.text.replace(RE_STRIP_OFFSET_CALL, "");
      if (RE_PLUS_MINUS.test(rest)) {
        push({
          id: sameLine("T003", s),
          code: "T003",
          severity: "medium",
          title: "Offset arithmetic: getTimezoneOffset() in hand-rolled epoch math",
          message:
            `getTimezoneOffset() is mixed with +/- arithmetic at ${loc} — the offset flips with DST and ` +
            `carries historical quirks, so hand-rolled epoch conversion silently drifts twice a year.`,
          fix: RULE_CATALOG[2].fix,
          kind: s.kind,
          file: s.file,
          line: s.line,
        });
      }
    }

    // ── T004 — locale drift (medium) ───────────────────────────────────────
    if (
      s.kind === ".toLocaleString()" ||
      s.kind === ".toLocaleDateString()" ||
      s.kind === ".toLocaleTimeString()"
    ) {
      if (!s.callText || !RE_HAS_TZ_OPTION.test(s.callText)) {
        push({
          id: sameLine("T004", s),
          code: "T004",
          severity: "medium",
          title: `Locale drift: ${s.kind} without a timeZone option`,
          message:
            `${s.kind} at ${loc} is called without a timeZone option — the output follows the host's ` +
            `locale and zone, so a server render and the user's device format the same instant differently.`,
          fix: RULE_CATALOG[3].fix,
          kind: s.kind,
          file: s.file,
          line: s.line,
        });
      }
    }

    // ── T005 — ISO-string equality (high) ──────────────────────────────────
    if (RE_TO_STRING_SOURCE.test(s.text) && RE_COMPARISON.test(s.text)) {
      push({
        id: sameLine("T005", s),
        code: "T005",
        severity: "high",
        title: "ISO-string equality: toISOString()/toLocaleString() compared with ==/===",
        message:
          `A formatted date string is compared with ==/=== at ${loc} — ms-precision strings only match ` +
          `when both sides come from the exact same instant, so equal moments compare unequal.`,
        fix: RULE_CATALOG[4].fix,
        kind: s.kind,
        file: s.file,
        line: s.line,
      });
    }

    // ── T006 / T007 — tz literals (low / info) ─────────────────────────────
    if (s.kind === "tz literal" && s.literal !== undefined) {
      const literal = s.literal;
      if (!RE_TZ_SHAPE.test(literal) && hasZoneHint(literal)) {
        push({
          id: sameLine("T006", s),
          code: "T006",
          severity: "low",
          title: `Malformed timezone literal: '${literal}'`,
          message:
            `'${literal}' at ${loc} does not match the IANA Region/City shape — invalid zone names throw ` +
            `RangeError at runtime the first time they reach Intl or a tz library.`,
          fix: RULE_CATALOG[5].fix,
          kind: s.kind,
          file: s.file,
          line: s.line,
        });
      } else if (
        RE_TZ_SHAPE.test(literal) &&
        /^[A-Z]/.test(literal) &&
        !s.inTimeZoneOption
      ) {
        push({
          id: sameLine("T007", s),
          code: "T007",
          severity: "info",
          title: `Hardcoded timezone literal: '${literal}'`,
          message:
            `'${literal}' is inline in code at ${loc} — deployments change zones, and a constant buried ` +
            `here will outlive the assumption that made it true.`,
          fix: RULE_CATALOG[6].fix,
          kind: s.kind,
          file: s.file,
          line: s.line,
        });
      }
    }

    // ── T008 — legacy APIs (info) ──────────────────────────────────────────
    if (s.kind === "moment()" || s.kind === ".getYear()/.setYear()") {
      push({
        id: sameLine("T008", s),
        code: "T008",
        severity: "info",
        title: `Legacy time API: ${s.kind}`,
        message:
          s.kind === "moment()"
            ? `moment() at ${loc} — moment.js is in maintenance mode and freezes projects into its tz pitfalls.`
            : `${s.kind} at ${loc} — Y2K-era APIs (getYear() returns year-1900 in legacy engines).`,
        fix: RULE_CATALOG[7].fix,
        kind: s.kind,
        file: s.file,
        line: s.line,
      });
    }
  }

  return [...byId.values()].sort((a, b) => {
    if (a.code !== b.code) return a.code < b.code ? -1 : 1;
    const fa = a.file ?? "";
    const fb = b.file ?? "";
    if (fa !== fb) return fa < fb ? -1 : 1;
    return (a.line ?? 0) - (b.line ?? 0);
  });
}
