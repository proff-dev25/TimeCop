import { Command, CommanderError } from "commander";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { scan } from "../engine/index";
import {
  censusTable,
  findingsTable,
  getVersion,
  reportToJson,
  rulesTable,
  summaryLines,
  zonesTable,
} from "../engine/reporter";
import { generateSafeTime } from "../engine/codegen";
import { buildZones } from "../engine/zones";
import { buildMigration } from "../engine/migration";
import { DEMO_GOLDEN } from "../engine/rules";
import { isSeverity, severityRank, SEVERITY_ORDER } from "../engine/types";
import type { Severity } from "../engine/types";

class UsageError extends Error {}

function failUsage(message: string): never {
  throw new UsageError(message);
}

/**
 * PATH RULE (hard requirement): every path TimeCop resolves — scan targets,
 * --out and --baseline files — is anchored to the package root via
 * import.meta.url, NEVER process.cwd(), so the CLI behaves identically no
 * matter where it is invoked from. Relative arguments resolve against the
 * TimeCop package directory; pass absolute paths to audit external repos.
 */
const PACKAGE_ROOT = fileURLToPath(new URL("../..", import.meta.url));

function resolveUserPath(input: string): string {
  return resolve(PACKAGE_ROOT, input);
}

function resolveScanDir(input: string): string {
  const abs = resolveUserPath(input);
  if (!existsSync(abs)) failUsage(`scan target does not exist: ${input}`);
  if (!statSync(abs).isDirectory()) failUsage(`scan target is not a directory: ${input}`);
  return abs;
}

function resolveOutFile(file: string): string {
  return resolveUserPath(file);
}

function loadBaselineIds(file: string): string[] {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(resolveUserPath(file), "utf8"));
  } catch {
    failUsage(`cannot read baseline file (expected a JSON array of ids or {"ids":[...]}): ${file}`);
  }
  if (Array.isArray(raw)) return raw.map((id) => String(id));
  if (raw && typeof raw === "object" && Array.isArray((raw as { ids?: unknown }).ids)) {
    return (raw as { ids: unknown[] }).ids.map((id) => String(id));
  }
  failUsage(`baseline file format invalid (expected array of ids or {"ids":[...]}): ${file}`);
}

const VERSION = getVersion();

const program = new Command();

program
  .name("timecop")
  .description(
    "Time & timezone correctness auditor for TypeScript — ambiguous parsing, local-midnight boundaries, offset arithmetic, locale drift and ISO-string equality, flagged with fixes.",
  )
  .version(VERSION, "-V, --version", "output the version number")
  .exitOverride();

program.addHelpText(
  "after",
  `
Examples:
  $ timecop scan .
  $ timecop scan fixtures/demo-app --json
  $ timecop scan . --out report.json
  $ timecop rules
  $ timecop audit . --max-severity high
  $ timecop audit . --baseline .timecop-baseline.json
  $ timecop baseline fixtures/demo-app --out /tmp/tc-baseline.json
  $ timecop codegen . --out src/safe-time.ts
  $ timecop zones fixtures/demo-app --json
  $ timecop migration fixtures/demo-app --out MIGRATION.md
  $ timecop demo

Exit codes:
  0  clean / within gate / demo golden matched
  1  audit gate failed / demo golden mismatch
  2  usage error
`,
);

program
  .command("scan")
  .description("scan a directory and print the time-correctness report (always exits 0)")
  .argument("[dir]", "directory to scan", ".")
  .option("--json", "print the full report as JSON instead of tables")
  .option("--out <file>", "write the report JSON to this file")
  .action((dir: string, opts: { json?: boolean; out?: string }) => {
    const report = scan(resolveScanDir(dir));
    if (opts.out) {
      const outPath = resolveOutFile(opts.out);
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, reportToJson(report));
    }
    if (opts.json) {
      process.stdout.write(reportToJson(report));
      return;
    }
    for (const line of summaryLines(report)) console.log(line);
    console.log("");
    console.log("Findings");
    console.log(findingsTable(report).join("\n"));
    console.log("");
    console.log("Time-surface census");
    console.log(censusTable(report).join("\n"));
    if (opts.out) console.log(`\nreport written to ${resolveOutFile(opts.out)}`);
  });

program
  .command("rules")
  .description("print the rule catalog (T001–T008)")
  .action(() => {
    console.log(rulesTable().join("\n"));
  });

program
  .command("audit")
  .description("scan, then exit 1 if any finding at severity >= --max-severity survives the baseline")
  .argument("[dir]", "directory to scan", ".")
  .option("--max-severity <level>", "severity that fails the gate: critical|high|medium|low|info", "high")
  .option("--baseline <file>", "baseline JSON (array of ids or {ids:[...]}) to exclude")
  .action((dir: string, opts: { maxSeverity?: string; baseline?: string }) => {
    const level = opts.maxSeverity ?? "high";
    if (!isSeverity(level)) failUsage(`invalid --max-severity "${level}" (use critical|high|medium|low|info)`);
    const gate = severityRank(level);
    const report = scan(resolveScanDir(dir));
    const baselineIds = new Set<string>(opts.baseline ? loadBaselineIds(opts.baseline) : []);
    const failing = report.findings.filter((f) => severityRank(f.severity) <= gate && !baselineIds.has(f.id));
    if (failing.length > 0) {
      console.log(findingsTable(report, failing).join("\n"));
      console.error(`\n✗ audit gate failed: ${failing.length} finding(s) at severity >= ${level}`);
      process.exitCode = 1;
      return;
    }
    const excluded = report.findings.filter((f) => severityRank(f.severity) <= gate && baselineIds.has(f.id)).length;
    const note = excluded > 0 ? ` (${excluded} excluded by baseline)` : "";
    console.log(
      `✓ audit passed: 0 finding(s) at severity >= ${level}${note} · ${report.stats.total} total finding(s) in report`,
    );
  });

program
  .command("baseline")
  .description("write the current finding ids as a baseline file")
  .argument("[dir]", "directory to scan", ".")
  .option("--out <file>", "baseline output path", ".timecop-baseline.json")
  .action((dir: string, opts: { out?: string }) => {
    const report = scan(resolveScanDir(dir));
    const ids = report.findings.map((f) => f.id).sort();
    const outPath = resolveOutFile(opts.out ?? ".timecop-baseline.json");
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${JSON.stringify({ ids }, null, 2)}\n`);
    console.log(`baseline written: ${outPath} (${ids.length} finding id(s))`);
  });

program
  .command("codegen")
  .description("generate a safe-time.ts helper module for the scanned project")
  .argument("[dir]", "directory to scan", ".")
  .option("--out <file>", "write safe-time.ts to this file instead of stdout")
  .action((dir: string, opts: { out?: string }) => {
    const report = scan(resolveScanDir(dir));
    const helpers = generateSafeTime(report);
    if (opts.out) {
      const outPath = resolveOutFile(opts.out);
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, helpers);
      console.log(`safe-time.ts written: ${outPath}`);
    } else {
      process.stdout.write(helpers);
    }
  });

program
  .command("zones")
  .description("resolve every tz literal in the scan target via Intl — IANA validity, UTC offset, local sample")
  .argument("[dir]", "directory to scan", ".")
  .option("--json", "print the ZoneMatrix as JSON instead of a table")
  .action((dir: string, opts: { json?: boolean }) => {
    const matrix = buildZones(resolveScanDir(dir));
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(matrix, null, 2)}\n`);
      return;
    }
    console.log(`TimeCop v${matrix.meta.version} — zone matrix for ${matrix.meta.dir}`);
    console.log(
      `distinct zones: ${matrix.totals.distinctZones} · invalid: ${matrix.totals.invalidLiterals} · occurrences: ${matrix.totals.occurrences}`,
    );
    console.log("");
    console.log(zonesTable(matrix).join("\n"));
    console.log("");
    console.log("Advice");
    for (const line of matrix.advice) console.log(`- ${line}`);
  });

program
  .command("migration")
  .description("build the legacy moment/getYear migration checklist from a fresh scan of the target")
  .argument("[dir]", "directory to scan", ".")
  .option("--out <file>", "write the checklist markdown to this file instead of stdout")
  .option("--json", "print the MigrationPlan as JSON")
  .action((dir: string, opts: { out?: string; json?: boolean }) => {
    const report = scan(resolveScanDir(dir));
    const plan = buildMigration(report);
    if (opts.out) {
      const outPath = resolveOutFile(opts.out);
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, plan.markdown);
      console.log(`migration checklist written: ${outPath}`);
      return;
    }
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
      return;
    }
    process.stdout.write(plan.markdown);
  });

program
  .command("demo")
  .description("scan the bundled demo fixture and verify the golden counts (exit 1 on mismatch)")
  .action(() => {
    const fixture = resolve(PACKAGE_ROOT, "fixtures", "demo-app");
    const report = scan(fixture);
    for (const line of summaryLines(report)) console.log(line);
    console.log("");

    const checks: Array<[string, number, number]> = [
      ["total", report.stats.total, DEMO_GOLDEN.total],
      ...(SEVERITY_ORDER as readonly Severity[]).map(
        (sev) =>
          [sev, report.stats.bySeverity[sev], DEMO_GOLDEN.bySeverity[sev]] as [string, number, number],
      ),
      ...Object.entries(DEMO_GOLDEN.byCode).map(
        ([code, want]) => [code, report.stats.byCode[code] ?? 0, want] as [string, number, number],
      ),
    ];

    let ok = true;
    for (const [name, got, want] of checks) {
      const good = got === want;
      if (!good) ok = false;
      console.log(`${good ? "✓" : "✗"} ${name}: ${got} (golden ${want})`);
    }
    console.log(
      ok
        ? "\n✓ golden verified — the demo fixture is stable"
        : "\n✗ golden DRIFT — update the fixture and DEMO_GOLDEN in src/engine/rules.ts together",
    );
    process.exitCode = ok ? 0 : 1;
  });

async function main(): Promise<void> {
  try {
    await program.parseAsync(process.argv);
  } catch (err) {
    if (err instanceof CommanderError) {
      process.exitCode = err.code === "commander.helpDisplayed" || err.code === "commander.version" ? 0 : 2;
      return;
    }
    const message = err instanceof UsageError ? err.message : err instanceof Error ? err.message : String(err);
    console.error(`timecop: ${message}`);
    process.exitCode = 2;
  }
}

void main();
