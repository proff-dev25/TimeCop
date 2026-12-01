import { readFileSync } from "node:fs";
import { SURFACE_KINDS } from "../types";
import type { SurfaceKind, TimeSurface } from "../types";
import type { WalkFile } from "../walk";

const SCAN_EXTS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);

interface CallPattern {
  re: RegExp;
  kind: SurfaceKind;
  /** capture the balanced call slice (needed by rules T001/T002/T004) */
  slice: boolean;
}

const CALL_PATTERNS: CallPattern[] = [
  { re: /new\s+Date\s*\(/g, kind: "new Date()", slice: true },
  { re: /Date\.now\s*\(\s*\)/g, kind: "Date.now()", slice: false },
  { re: /Date\.parse\s*\(/g, kind: "Date.parse()", slice: false },
  { re: /\.toISOString\s*\(\s*\)/g, kind: ".toISOString()", slice: false },
  { re: /\.toLocaleString\s*\(/g, kind: ".toLocaleString()", slice: true },
  { re: /\.toLocaleDateString\s*\(/g, kind: ".toLocaleDateString()", slice: true },
  { re: /\.toLocaleTimeString\s*\(/g, kind: ".toLocaleTimeString()", slice: true },
  { re: /\.setHours\s*\(/g, kind: ".setHours()", slice: true },
  { re: /\.setUTCHours\s*\(/g, kind: ".setUTCHours()", slice: false },
  { re: /\.getTimezoneOffset\s*\(\s*\)/g, kind: ".getTimezoneOffset()", slice: false },
  { re: /(?:new\s+)?Intl\.DateTimeFormat\s*\(/g, kind: "Intl.DateTimeFormat", slice: false },
  { re: /moment\s*\(/g, kind: "moment()", slice: false },
  { re: /\.(?:get|set)Year\s*\(/g, kind: ".getYear()/.setYear()", slice: false },
];

/** A quoted string whose content contains a Region/City-ish fragment. */
const RE_TZ_STRING = /(['"])([^'"\n]*[A-Za-z_]+\/[A-Za-z_]+[^'"\n]*)\1/g;

export interface SurfaceScanResult {
  surfaces: TimeSurface[];
  filesScanned: number;
}

export function isCodeFile(rel: string): boolean {
  const dot = rel.lastIndexOf(".");
  if (dot <= rel.lastIndexOf("/")) return false; // no extension
  return SCAN_EXTS.has(rel.slice(dot).toLowerCase());
}

/**
 * Find the balanced-paren slice that starts at `openIdx` (the `(` itself),
 * skipping string literals so `("a(b")` does not confuse the depth counter.
 * Returns null when the parens never balance (defensive; keeps scans total).
 */
function callSlice(text: string, openIdx: number): string | null {
  let depth = 0;
  for (let i = openIdx; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      i += 1;
      while (i < text.length && text[i] !== quote) {
        if (text[i] === "\\") i += 1;
        i += 1;
      }
      if (i >= text.length) return null; // unterminated string — bail out
      continue;
    }
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return text.slice(openIdx, i + 1);
    }
  }
  return null;
}

/**
 * Extract time-API SURFACES from code files.
 * Regex-based (not AST): fast, dependency-free, deterministic. See
 * docs/DOCS.md §13 for the known limitations of the heuristic approach.
 */
export function scanSurfaces(files: WalkFile[]): SurfaceScanResult {
  const surfaces: TimeSurface[] = [];
  let filesScanned = 0;

  for (const f of files) {
    if (!isCodeFile(f.rel)) continue;
    let text: string;
    try {
      text = readFileSync(f.abs, "utf8");
    } catch {
      continue;
    }
    filesScanned += 1;

    const lineStarts: number[] = [0];
    for (let i = 0; i < text.length; i += 1) {
      if (text.charCodeAt(i) === 10) lineStarts.push(i + 1);
    }
    const lineOf = (idx: number): number => {
      let lo = 0;
      let hi = lineStarts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (lineStarts[mid] <= idx) lo = mid;
        else hi = mid - 1;
      }
      return lo + 1;
    };

    const add = (kind: SurfaceKind, idx: number, extra: Partial<TimeSurface> = {}): void => {
      const line = lineOf(idx);
      const start = lineStarts[line - 1] ?? 0;
      const nextStart = line < lineStarts.length ? (lineStarts[line] as number) : text.length + 1;
      const end = Math.min(nextStart - 1, text.length); // exclude the newline
      surfaces.push({ kind, file: f.rel, line, text: text.slice(start, end).trim(), ...extra });
    };

    for (const p of CALL_PATTERNS) {
      for (const m of text.matchAll(p.re)) {
        const idx = m.index ?? 0;
        const extra: Partial<TimeSurface> = {};
        if (p.slice) {
          const openIdx = idx + m[0].length - 1; // the `(` that ends the pattern
          const slice = callSlice(text, openIdx);
          if (slice !== null) extra.callText = slice;
        }
        add(p.kind, idx, extra);
      }
    }

    for (const m of text.matchAll(RE_TZ_STRING)) {
      const idx = m.index ?? 0;
      const literal = m[2] ?? "";
      const line = lineOf(idx);
      const start = lineStarts[line - 1] ?? 0;
      const prefix = text.slice(start, idx);
      const inTimeZoneOption = /timeZone\s*:\s*$/.test(prefix);
      add("tz literal", idx, { literal, inTimeZoneOption });
    }
  }

  const kindOrder = new Map<string, number>(SURFACE_KINDS.map((k, i) => [k, i]));
  surfaces.sort((a, b) => {
    if (a.file !== b.file) return a.file < b.file ? -1 : 1;
    if (a.line !== b.line) return a.line - b.line;
    return (kindOrder.get(a.kind) ?? 99) - (kindOrder.get(b.kind) ?? 99);
  });

  return { surfaces, filesScanned };
}
