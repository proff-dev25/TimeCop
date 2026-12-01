# TimeCop — the time & timezone correctness auditor for TypeScript

> Every `new Date(...)`, every local-midnight boundary, every `toLocaleString()` and every hardcoded zone in your repo — scored for DST/ambiguity risk, in one census, one severity-ranked report, one CI gate, one web UI.

## 1. What is TimeCop?

TimeCop is a standalone, open-source **time & timezone correctness auditor**. It scans a project for the classic local-time/DST/parsing bugs — ambiguous date parsing, local-midnight boundaries, offset arithmetic, locale drift, ISO-string equality, malformed and hardcoded IANA zones, legacy `moment`/`getYear` APIs — and flags each with a one-line fix:

- a **time-surface census** — one row per tracked API kind: occurrences vs. how many produced a finding,
- **severity-scored findings** (T001–T008) with stable, diff-friendly ids,
- a **CI audit gate** with baseline files for incremental adoption,
- **`safe-time.ts` codegen** — four documented helpers that close the flagged pitfalls.

It ships as a CLI (`timecop scan | rules | audit | baseline | codegen | demo`) and a small Express web UI with full CLI ⇄ UI parity. No test framework, no build step, regex-based and deterministic.

## 2. The problem

Dates and timezones are the most silently-shipped correctness bug in web development. The bugs don't crash — they produce *plausible wrong values* that survive every test written on a developer machine in UTC:

| Failure mode | Typical symptom |
| --- | --- |
| Ambiguous parsing `new Date("12/01/2024")` | December 1st on one machine, January 12th (or `Invalid Date`) on another |
| DST off-by-one: `setHours(0,0,0,0)` day boundaries | "Start of day" lands at 23:00 or 01:00 on transition days — reports double-count or skip an hour |
| Offset arithmetic with `getTimezoneOffset()` | Hand-rolled epoch math drifts twice a year, in the opposite direction per hemisphere |
| Locale drift: `toLocaleString()` without `timeZone` | Server-rendered timestamps disagree with what the user's device shows |
| ISO-string equality `a.toISOString() === b.toISOString()` | Equal instants compare unequal on millisecond drift; the `if` never fires |
| Hardcoded / malformed zone literals `'america/new york'` | `RangeError` at runtime, or a zone assumption that dies on the next deployment |

Code review catches none of this reliably. TimeCop makes every time-API surface visible in one census and testable in one gate.

## 3. Features — CLI ⇄ UI

| Feature | CLI | Web UI |
| --- | --- | --- |
| Time-surface census (API kind × occurrences × flagged) | `scan` | Overview tab (census table) |
| Severity-scored findings | `scan` | Findings tab (+ severity filters) |
| JSON report | `scan --json` / `--out` | `GET /api/report` |
| Rule catalog | `rules` | Docs tab (rules reference) |
| CI audit gate + baselines | `audit` / `baseline` | — (the gate belongs in CI) |
| `safe-time.ts` codegen | `codegen` | Codegen tab + copy button |
| Full documentation | — | Docs tab (`GET /api/docs`) |
| Re-scan on demand | re-run the command | Re-scan button (`POST /api/scan`) |
| **Analyze any project (input)** | `scan /path/to/project` | **Analyze any project** card (Overview) + `POST /api/scan {"path": …}` |
| Scan history | re-run per target | Recent scans card (`GET /api/history`) |
| Report export | `scan --json --out <file>` | `⬇ JSON` / `⬇ MD` buttons (`GET /api/export`) |

## 4. Architecture

```
timecop/
├── bin/timecop.mjs            # node launcher (tsx register → CLI)
├── src/
│   ├── cli/index.ts           # Commander CLI: scan / rules / audit / baseline / codegen / demo
│   ├── server/index.ts        # Express: /api/* + static UI (default port 3108)
│   ├── ui/                    # vanilla SPA: index.html, styles.css, app.js
│   ├── md.ts                  # dependency-free Markdown → HTML (Docs tab)
│   └── engine/
│       ├── walk.ts            # deterministic walker (skips junk dirs, >1MB files)
│       ├── scanners/
│       │   └── surface.ts     # time-API surface extraction (14 kinds, balanced-paren slices)
│       ├── rules.ts           # T001–T008, rule catalog, golden counts
│       ├── codegen.ts         # safe-time.ts generator
│       ├── reporter.ts        # version, JSON, ANSI tables, Markdown export
│       ├── index.ts           # scan() orchestration: walk → surfaces → rules → census
│       └── types.ts           # shared contracts (TimeSurface, Finding, CensusRow…)
├── fixtures/demo-app/         # deliberately broken demo repo (11 findings)
└── docs/DOCS.md               # this file
```

Data flow:

```
 ┌────────────────────────── sources ──────────────────────────┐
 │ code: .ts .tsx .js .jsx .mjs .cjs (≤1MB each)               │
 │ new Date(  Date.now(  Date.parse(  .toISOString(            │
 │ .toLocaleString(/Date/TimeString(  .setHours(  setUTCHours( │
 │ .getTimezoneOffset()  Intl.DateTimeFormat  moment(          │
 │ .getYear(/.setYear(   'Region/City' tz literals             │
 └────────────────────────────┬────────────────────────────────┘
                              ▼
              scanners/surface.ts — TimeSurface[]
              (kind, file, line, context, call slice)
                              ▼
              rules.ts — T001–T008,
              severity, stable ids, fix lines
                              ▼
        TimeCopReport { meta, census[], findings[], stats }
                              ▼
        ┌─────────────────────┴─────────────────────┐
        ▼                                           ▼
  CLI (tables / JSON / gate)                Express server → web UI
```

## 5. Quickstart (30 seconds)

```bash
bun install                                      # or npm install
bun run cli -- scan fixtures/demo-app            # human-readable report
bun run cli -- scan fixtures/demo-app --json     # machine-readable report
bun run demo                                     # golden gate — exit 1 on mismatch
PORT=3108 bun src/server/index.ts                # web UI on http://localhost:3108
```

The bundled fixture is deliberately broken: **11 findings — 0 critical, 3 high, 4 medium, 1 low, 3 info** across 26 time surfaces in 6 files.

## 6. CLI reference

| Command | Flags | What it does | Exit codes |
| --- | --- | --- | --- |
| `timecop scan [dir]` | `--json`, `--out <file>` | Print summary + findings + time-surface census (optionally JSON / write JSON) | 0, 2 |
| `timecop rules` | — | Print the T001–T008 rule catalog | 0 |
| `timecop audit [dir]` | `--max-severity <level>` (default `high`), `--baseline <file>` | Exit 1 if any finding at severity ≥ max survives the baseline | 0, 1, 2 |
| `timecop baseline [dir]` | `--out <file>` (default `.timecop-baseline.json`) | Write current finding ids as `{"ids":[…]}` | 0, 2 |
| `timecop codegen [dir]` | `--out <file>` | Generate `safe-time.ts` (stdout or file) | 0, 2 |
| `timecop zones [dir]` | `--json` | Resolve every tz literal in the target via Intl — IANA validity, occurrences, files, UTC offset sampled at build time, local-time sample + advice | 0, 2 |
| `timecop migration [dir]` | `--out <file>`, `--json` | Build the legacy moment/`getYear` migration checklist from a fresh scan — markdown to stdout, a file, or JSON | 0, 2 |
| `timecop demo` | — | Scan the fixture and verify the golden counts (exit 1 on mismatch) | 0, 1, 2 |

Exit codes: **0** clean / within gate / demo golden matched · **1** audit gate failed or demo golden mismatch · **2** usage error (bad dir, bad baseline, unknown flag).

A baseline is plain JSON — `{"ids": ["T001:src/orders.ts:11", …]}`. Commit one and the gate only fails on *new* drift. Ids are `CODE:file:line`, so they are stable for a given rule at a given location; moving code changes the id, which deliberately re-flags it during refactors.

Paths: all tool-owned paths resolve via `import.meta.url` (never `process.cwd()`); relative arguments resolve against the TimeCop package directory, absolute paths audit external repositories.

## 7. HTTP API (default port 3108)

| Method | Path | Response |
| --- | --- | --- |
| GET | `/api/health` | `{ok: true, name: "timecop", version, uptimeSec, surfaceCount}` |
| GET | `/api/report` | Full `TimeCopReport` JSON (boot scan of `fixtures/demo-app`) |
| POST | `/api/scan` | Re-scan and return the fresh report — `{"path": "/any/project"}` audits any folder (omitting `path` rescans the current target) |
| POST | `/api/scan/reset` | Restore the bundled demo fixture as the scan target |
| GET | `/api/codegen` | `{file: "safe-time.ts", content}` |
| GET | `/api/history` | Last 8 scans, newest first (`{entries: [{id, at, target, summary, report}]}`) |
| GET | `/api/zones` | `ZoneMatrix` — every tz literal resolved against Intl: `{meta, sampleUtcIso, totals: {distinctZones, invalidLiterals, occurrences}, zones: [{zone, valid, occurrences, files, offsetMinutes, offsetLabel, sampleLocalIso}], advice}` |
| GET | `/api/migration` | `MigrationPlan` — T008 findings as a moment/`getYear` checklist + top-5 file hotspots + printable `markdown` |
| GET | `/api/export?format=json\|md\|csv` | Download the current report as an attachment (`timecop-report.json` / `timecop-report.md` / `timecop-findings.csv`) |
| GET | `/api/docs` | `{markdown, html}` — this document rendered |
| GET | `/` | The web UI (`__XT_PORT__` template placeholders replaced with the real port) |
| * | unknown `/api/*` | JSON 404 |

HTML and API responses carry `Cache-Control: no-store`. The port comes from `process.env.PORT` and defaults to 3108.

## 8. Web UI guide

Four tabs, vanilla JS, no build step, no CDN:

- **Overview** — four stat cards (Time surfaces / High findings / Medium findings / Info & low), a Re-scan button, ⬇ JSON / ⬇ MD export buttons, the **Analyze any project** card (path input + Analyze + Demo fixture restore), the **Recent scans** card (click to reopen a stored report), and the full **time-surface census** table: API kind × occurrences × flagged — flagged counts are highlighted amber, zero stays muted.
- **Findings** — severity filter chips (All / Critical / High / Medium / Low / Info) and one card per finding: severity-colored code chip, title, message, mono `file:line`, and a `→ Fix:` action line. An empty state appears when a filter matches nothing.
- **Codegen** — the generated `safe-time.ts` in a scrollable `<pre>` with a copy button (Clipboard API with a `textarea` fallback).
- **Docs** — `docs/DOCS.md`, rendered server-side by the dependency-free Markdown renderer.

Tab data is lazy-loaded on first open and cached in memory; skeletons show while loading; if the API is unreachable you get `⚠ API unreachable — is the TimeCop server running?`. The layout is responsive: stat cards go 4 → 2 columns under 900px and 1 column under 560px.

The **Toolkit** tab (new in v0.2.0 — a fifth tab between Findings and Codegen) holds two cards. **Zone matrix** resolves every tz literal in the current scan target against the Intl/ICU zone database: a table of ZONE | VALID | OCCURRENCES | UTC OFFSET (SAMPLED) | FILES — invalid rows show a red ✗ and render dimmed — plus deterministic advice lines (fix T006 literals, move hardcoded T007 zones to config, remember offsets change with DST). **Legacy migration checklist** renders the T008-derived migration plan as Markdown in a scrollable `<pre>` with a ⧉ Copy button (Clipboard API + `textarea` fallback). Both cards are lazy-loaded, cached, and invalidated whenever a new scan is applied. The Overview toolbar also gains a **⬇ CSV** button next to ⬇ JSON / ⬇ MD — it downloads the findings as `timecop-findings.csv` (`GET /api/export?format=csv`).

## 9. CLI ⇄ UI parity

| Data | CLI surface | UI surface | Same source |
| --- | --- | --- | --- |
| Full report | `scan` output | Overview + Findings | `scan()` |
| Time-surface census | census table | Overview table | `census[]` |
| Findings | findings table | Finding cards | `findings[]` |
| Rule catalog | `rules` | Docs tab rules table | `RULE_CATALOG` |
| Codegen | `codegen` | Codegen tab | `generateSafeTime()` |
| Docs | `docs/DOCS.md` | Docs tab | same file via `/api/docs` |
| Zone matrix | `zones` | Toolkit tab — zone matrix card | `buildZones()` via `GET /api/zones` |
| Migration checklist | `migration` | Toolkit tab — checklist card | `buildMigration()` via `GET /api/migration` |
| CSV findings download | — (JSON report via `scan --out`) | `⬇ CSV` button (Overview) | `reportToCsv()` via `GET /api/export?format=csv` |

## 10. How it helps engineers — three concrete scenarios

### Scenario A — the midnight report that double-counts

A billing job rolls up orders with `start.setHours(0, 0, 0, 0)` and twice a year (DST transition nights) the "start of day" lands an hour off, so the nightly report double-counts one order and skips another. Nobody can reproduce it in June. `timecop scan` surfaces **T002 (medium): Local-midnight boundary: .setHours(0, 0, 0, 0)** at the exact line, and `timecop codegen` hands you `startOfUtcDay()` — a UTC-anchored replacement with the pitfall documented in its JSDoc.

### Scenario B — server-rendered timestamps disagree with the user's device

Support tickets: "the email says 3:00 PM, the app says 15:00 the next day." The template calls `toLocaleString()` with no options, so the mail worker's container zone decides. TimeCop flags every such call as **T004 (medium): Locale drift** and the fix line says exactly what to pin: locale + `timeZone`. The census shows how much of the codebase formats dates the host-dependent way — a number you can drive to zero.

### Scenario C — migrating off moment / hardening a legacy codebase

An inherited service still calls `moment()` and stores zones like `'america/new york'`. Run the gate with a baseline:

```yaml
- run: bun run cli -- audit . --max-severity high
```

The first run fails with the high-severity parsing bugs, so you snapshot them once:

```bash
bun run cli -- baseline . --out .timecop-baseline.json
bun run cli -- audit . --baseline .timecop-baseline.json   # exit 0
```

Commit the baseline. From then on the gate is silent about known debt and turns red **only for new time bugs** — a fresh ambiguous `new Date("...")`, a hardcoded zone in a new file, a new `toISOString() ===` comparison. That is exactly the diff you want a reviewer to look at.

## 11. What it scans

| Source | Files | Extracts |
| --- | --- | --- |
| Code surfaces | `.ts` `.tsx` `.js` `.jsx` `.mjs` `.cjs` (≤1MB) | `new Date(`, `Date.now()`, `Date.parse(`, `.toISOString()`, `.toLocaleString(`, `.toLocaleDateString(`, `.toLocaleTimeString(`, `.setHours(`, `.setUTCHours(`, `.getTimezoneOffset()`, `new Intl.DateTimeFormat(`, `moment(`, `.getYear(`/`.setYear(`, and quoted `'Region/City'`-shaped tz literals |

For call surfaces TimeCop captures the balanced-paren call slice (string-aware), so multi-line option objects are visible to the rules. The walker skips `node_modules/`, `.git/`, `dist/`, `build/`, `.next/`, `coverage/` and any file larger than 1MB, and sorts deterministically so repeated scans produce identical output.

## 12. Rules reference

| Code | Severity | Meaning |
| --- | --- | --- |
| T001 | high | `new Date("…")` with a non-ISO literal — contains `/`, or date-like without a `T` separator and without a timezone (`"12/01/2024"`, `"2024-12-01 10:00"`) |
| T002 | medium | Local-midnight boundary — `.setHours(0, 0, 0, 0)` or `.setHours(23, 59, 59, …)`; `.setUTCHours` is exempt (UTC math is safe) |
| T003 | medium | `.getTimezoneOffset()` mixed with `+`/`-` arithmetic on the same line |
| T004 | medium | `toLocaleString()/toLocaleDateString()/toLocaleTimeString(` without a `timeZone:` option inside the call parens |
| T005 | high | A `.toISOString()`/`.toLocaleString()` result compared with `===`/`==` on the same line |
| T006 | low | Quoted tz-like string failing the IANA `/^[A-Za-z_]+\/[A-Za-z_]+$/` shape (e.g. `'america/new york'`) |
| T007 | info | Valid-shaped IANA zone literal inline in code — literals passed as `timeZone:` options are exempt |
| T008 | info | Legacy APIs — `moment(` or deprecated `.getYear()`/`.setYear()` |

Severity order: critical > high > medium > low > info. No rule emits `critical` in v0.1 — the level exists in the enum (and in the audit gate) so future rules slot in without breaking parity.

## 13. Limitations & roadmap

**Known limitations**

- The surface scan is **regex-based, not AST**: variables holding date strings (`new Date(userInput)`) cannot be judged, so only *string literal* arguments are classified for T001.
- T003/T005 are same-line heuristics — a comparison or arithmetic split across lines escapes them (and a stray `+`/`-`/`==` in a comment on the same line can over-flag).
- tz-literal validation is **shape-only** (`Region/City` word characters); a nonsense-but-well-shaped zone like `Foo/Bar` passes as T007, and detection relies on a known-zone hint list to avoid mime-type false positives (`image/png`).
- No **Temporal API** awareness yet — Temporal.Instant/PlainDate usage is not tracked.
- Comments are not stripped before matching; a tz-shaped quoted string inside a comment counts as a surface.

**Roadmap**

- Temporal API rules (mixed calendar/instant arithmetic, `Temporal.now()` misuse).
- AST pass (ts-morph) for cross-line T003/T005 and constructor inference.
- tz-literal validation against the full IANA database.
- Editor inline warnings via a VS Code extension.

## 14. FAQ

**Why regex instead of an AST?** Zero dependencies, millisecond scans on large repos, deterministic ids. The documented same-line and literal-only trade-offs are the price; an AST pass is on the roadmap.

**Why is `.setUTCHours(0,0,0,0)` not flagged?** UTC days are always exactly 24 hours — `setUTCHours` cannot land inside a DST transition. The census still tracks it so you can see how much of your boundary math is already DST-safe.

**Why does T007 skip `timeZone: "America/New_York"` literals?** Passing a zone explicitly to `Intl.DateTimeFormat` is the *correct* pattern; the smell is a zone constant floating free in code where a deployment can't reach it. The literal-as-option-value is exempt.

**Does the web server only audit the fixture?** No. It boots on the bundled `fixtures/demo-app` so the demo is self-contained, but the Overview's **Analyze any project** card (or `POST /api/scan {"path": …}`) points it at any folder on this machine — the same deterministic engine the CLI runs. `POST /api/scan/reset` returns to the demo fixture at any time.

**Windows?** Yes. All report paths are posix-normalized for stability across platforms.

## 15. Contributing

```bash
bun install
bunx tsc --noEmit                              # typecheck must stay clean
bun run demo                                   # golden gate — exit 1 on mismatch (11 findings: 0c / 3h / 4m / 1l / 3i)
bun run cli -- scan fixtures/demo-app --json   # machine-readable golden
```

`fixtures/demo-app` is the golden test: it must always produce exactly **0 critical / 3 high / 4 medium / 1 low / 3 info** findings — 2× T001, 1× T002, 1× T003, 2× T004, 1× T005, 1× T006, 2× T007, 1× T008. If you change the engine, make the fixture and `DEMO_GOLDEN` in `src/engine/rules.ts` agree — and keep the no-build-step, no-test-framework, no-CDN philosophy intact. PRs welcome.

## 16. License

MIT © Anik Paul — see `LICENSE`.

## Analyze any project from the UI

The Overview has an **Analyze any project** card. Type any project folder path on this machine
(absolute, or relative to the TimeCop root) and press **Analyze** — the same deterministic engine
the CLI runs will audit that project's time handling and render its census, findings and codegen.
**Demo fixture** restores the bundled example at any time.

- API: `POST /api/scan` with `{"path": "/path/to/project"}` (400 with an actionable message when the path is missing/not a directory); `POST /api/scan/reset` returns to the demo fixture.
- CLI parity: `timecop scan /path/to/project` does exactly the same scan.

## Pro features

### Scan history

Every scan — boot, demo restore or "analyze any project" — is recorded in an in-memory
ring buffer (last 8). The Overview's **Recent scans** card lists them (target, time,
finding summary); clicking an entry reopens that full report instantly.

- API: `GET /api/history` → `{ entries: [{ id, at, target, summary, report }] }` (newest first).

### Report export

Download the current report as a standalone file from the Overview toolbar.

- `⬇ JSON` → `timecop-report.json` — the full machine-readable report.
- `⬇ MD` → `timecop-report.md` — a GitHub-ready Markdown document (summary table,
  findings table, time-surface census).
- `⬇ CSV` → `timecop-findings.csv` — one row per finding (`code,severity,title,file,line,message,fix`, RFC-style escaping).
- API: `GET /api/export?format=json`, `GET /api/export?format=md` or `GET /api/export?format=csv`
  (served with `Content-Disposition: attachment`).

### CLI additions

```bash
timecop rules                              # print the T001–T008 catalog
timecop codegen . --out src/safe-time.ts   # drop the safe-time helpers next to your code
timecop demo                               # golden gate — exit 1 on mismatch
timecop zones fixtures/demo-app --json     # resolve every tz literal via Intl
timecop migration fixtures/demo-app --out MIGRATION.md
```

## What's new in v0.2.0

v0.1.0 *counted* tz literals; v0.2.0 *resolves* them. Knowing a codebase says "America/Chicago" five times is trivia — knowing whether each zone is a real IANA name and what UTC offset it sits at right now is actionable.

- **Zone matrix** (`timecop zones` / `GET /api/zones`, new `src/engine/zones.ts`) — a lightweight read-only pass with the existing walker + surface scanner collects every tz literal and resolves it against `Intl.supportedValuesOf("timeZone")` case-insensitively (canonical IANA name, alias fallback) — zero new dependencies. Offsets are sampled at build time via `Intl.DateTimeFormat` `longOffset` parsing, each zone gets a local-time sample of the build instant, and deterministic advice lines call out T006/T007 cleanup.
- **Migration checklist** (`timecop migration` / `GET /api/migration`, new `src/engine/migration.ts`) — T008 findings become a ready-to-execute plan: moment call sites → Temporal/dayjs/date-fns, `getYear`/`setYear` → `getFullYear`/`setFullYear`, the five highest-risk files, and verify steps. Printable markdown (`--out`), machine JSON (`--json`).
- **Toolkit tab** — both artifacts in the web UI (zone matrix table + checklist viewer with ⧉ Copy), lazily loaded, cached, and invalidated on every new scan.
- **CSV export** — `GET /api/export?format=csv` → `timecop-findings.csv` (header `code,severity,title,file,line,message,fix`, one row per finding, RFC-style escaping) + a `⬇ CSV` button in the Overview, so findings land in spreadsheets and CI dashboards.
- CLI ⇄ UI parity holds on every new endpoint; scan rules, fixtures and the golden demo are untouched — JSON/MD exports stay byte-identical.

