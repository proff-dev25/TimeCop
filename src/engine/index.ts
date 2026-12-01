import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { walk } from "./walk";
import { scanSurfaces } from "./scanners/surface";
import { applyRules } from "./rules";
import { getVersion, surfaceTotal } from "./reporter";
import { SURFACE_KINDS } from "./types";
import type { CensusRow, TimeCopReport } from "./types";

/**
 * scan(dir) → TimeCopReport
 * Orchestrates: walk → surface extraction → rules → census → stats.
 * Deterministic: same input directory ⇒ same surfaces, findings, ids, order.
 * (meta.generatedAt is the only wall-clock field, by design.)
 */
export function scan(dirInput: string): TimeCopReport {
  const dir = resolve(dirInput);
  if (!existsSync(dir)) throw new Error(`scan target does not exist: ${dir}`);
  const st = statSync(dir);
  if (!st.isDirectory()) throw new Error(`scan target is not a directory: ${dir}`);

  const files = walk(dir);
  const { surfaces, filesScanned } = scanSurfaces(files);
  const findings = applyRules(surfaces);

  const flaggedSet = new Set<string>();
  for (const f of findings) {
    if (f.kind && f.file !== undefined && f.line !== undefined) {
      flaggedSet.add(`${f.kind}|${f.file}|${f.line}`);
    }
  }
  const occurrencesByKind = new Map<string, number>();
  for (const s of surfaces) occurrencesByKind.set(s.kind, (occurrencesByKind.get(s.kind) ?? 0) + 1);

  const census: CensusRow[] = SURFACE_KINDS.map((kind) => {
    const occurrences = occurrencesByKind.get(kind) ?? 0;
    const flagged = surfaces.filter(
      (s) => s.kind === kind && flaggedSet.has(`${s.kind}|${s.file}|${s.line}`),
    ).length;
    return { kind, occurrences, flagged };
  });

  const bySeverity = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  const byCode: Record<string, number> = {};
  for (const f of findings) {
    bySeverity[f.severity] += 1;
    byCode[f.code] = (byCode[f.code] ?? 0) + 1;
  }

  return {
    meta: {
      tool: "timecop",
      version: getVersion(),
      generatedAt: new Date().toISOString(),
      dir,
      filesScanned,
    },
    census,
    findings,
    stats: { total: findings.length, bySeverity, byCode },
  };
}

export { surfaceTotal };
