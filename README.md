# TimeCop

![license](https://img.shields.io/badge/license-MIT-14b8a6)
![status](https://img.shields.io/badge/status-beta-orange)
![node](https://img.shields.io/badge/node-%3E%3D20-blue)
![bun](https://img.shields.io/badge/bun-tested-f472b6)
![golden](https://img.shields.io/badge/golden-11%20findings-14b8a6)

**The time & timezone correctness auditor for TypeScript.**

TimeCop scans a project for the classic local-time/DST/parsing bugs — ambiguous date parsing, local-midnight boundaries, offset arithmetic, locale drift, ISO-string equality, malformed and hardcoded IANA zones, legacy `moment`/`getYear` APIs — and flags each with a one-line fix: a time-surface census, severity-ranked findings, a CI audit gate with baselines, and `safe-time.ts` codegen — from one CLI and one web UI with full parity.

## Why

Time bugs don't crash — they produce plausible wrong values that survive every test written on a UTC developer machine:

- `new Date("12/01/2024")` → December 1st or January 12th, depending on the engine
- `setHours(0,0,0,0)` → "start of day" lands 23:00 or 01:00 on DST-transition days
- `getTimezoneOffset()` in epoch math → drifts twice a year, opposite per hemisphere
- `toLocaleString()` without `timeZone` → server render disagrees with the user's device
- `a.toISOString() === b.toISOString()` → equal instants compare unequal
- `'america/new york'` → `RangeError` at runtime

TimeCop makes every time-API surface visible and testable.

## 30-second quickstart

```bash
bun install
bun run cli -- scan fixtures/demo-app   # 11 findings: 0 critical / 3 high / 4 medium / 1 low / 3 info
bun run cli -- rules                    # the T001–T008 catalog
bun run cli -- audit fixtures/demo-app  # exit 1 — gate works
bun run cli -- baseline fixtures/demo-app --out /tmp/tc.json
bun run cli -- audit fixtures/demo-app --baseline /tmp/tc.json   # exit 0 — within baseline
bun run demo                            # golden gate — exit 1 on mismatch
PORT=3108 bun src/server/index.ts       # web UI → http://localhost:3108
```

## What you get

- **Time-surface census** — one row per tracked API kind (14 kinds, `new Date(` to tz literals): occurrences vs. how many produced a finding
- **Findings T001–T008** — stable ids (`T001:file:line`), severity-scored (critical → info), each with a one-line fix
- **CI audit gate** — `audit` exits 1 on any finding ≥ `--max-severity` that isn't excluded by a committed baseline
- **`safe-time.ts` codegen** — `startOfUtcDay`, `endOfUtcDay`, `compareIso`, `formatInTz`, each JSDoc naming the pitfall it prevents
- **Zone matrix** — every tz literal resolved via Intl: IANA validity, UTC offset sampled at build time, local-time sample, files per zone + advice (`timecop zones`, `GET /api/zones`)
- **Migration checklist** — T008 findings turned into a moment/`getYear` replacement plan with hotspots and verify steps (`timecop migration`, `GET /api/migration`)
- **CSV export** — one row per finding, from the Overview `⬇ CSV` button or `GET /api/export?format=csv` → `timecop-findings.csv`
- **Web UI** — Overview (stats + input card + history + census), Findings (severity filters), Toolkit (zone matrix + migration checklist), Codegen (copy button), Docs — no build step, no CDNs

## CLI

| Command | Flags | Exit codes |
| --- | --- | --- |
| `scan [dir]` | `--json`, `--out <file>` | 0 / 2 |
| `rules` | — | 0 |
| `audit [dir]` | `--max-severity <level>` (default high), `--baseline <file>` | 0 / 1 / 2 |
| `baseline [dir]` | `--out <file>` (default `.timecop-baseline.json`) | 0 / 2 |
| `codegen [dir]` | `--out <file>` | 0 / 2 |
| `zones [dir]` | `--json` | 0 / 2 |
| `migration [dir]` | `--out <file>`, `--json` | 0 / 2 |
| `demo` | — | 0 / 1 |

## Analyze any project

The web UI's Overview has an **Analyze any project** card: type any project folder path on this machine and press **Analyze** — the same deterministic engine the CLI runs audits that project's time handling and re-renders the census, findings and codegen. **Demo fixture** restores the bundled example at any time.

- API: `POST /api/scan {"path": "/path/to/project"}` · `POST /api/scan/reset`
- CLI parity: `timecop scan /path/to/project` runs the identical scan

## Pro features

- **Scan history** — the last 8 scans (boot, demo, custom targets) with one-click reopen (`GET /api/history`)
- **Report export** — `⬇ JSON` / `⬇ MD` / `⬇ CSV` downloads from the Overview (`GET /api/export?format=json|md|csv`)
- **Zone matrix & migration checklist** — `timecop zones` / `timecop migration` mirror `GET /api/zones` / `GET /api/migration` in the Toolkit tab
- **CLI additions** — `rules` catalog, `codegen` safe-time helpers, `demo` golden verification

## Findings reference

| Code | Severity | Meaning |
| --- | --- | --- |
| T001 | high | Ambiguous parsing — `new Date("12/01/2024")`, `"2024-12-01 10:00"` (no T, no zone) |
| T002 | medium | Local-midnight boundary — `setHours(0,0,0,0)` / `setHours(23,59,59,…)` |
| T003 | medium | Offset arithmetic — `getTimezoneOffset()` in `+`/`-` epoch math |
| T004 | medium | Locale drift — `toLocaleString()` without a `timeZone` option |
| T005 | high | ISO-string equality — comparing `.toISOString()` with `===`/`==` |
| T006 | low | Malformed tz literal — fails the IANA `Region/City` shape |
| T007 | info | Hardcoded tz literal — valid-shaped zone inline in code |
| T008 | info | Legacy APIs — `moment(`, `.getYear()`, `.setYear()` |

## Design notes

- **Deterministic** — same input directory ⇒ identical surfaces, findings, ids and ordering (sorted everywhere), within the regex scanner's documented limits.
- **Regex heuristics** — literal-only date strings (T001), same-line boundary/offset checks (T003/T005), shape-only tz validation (T006/T007); not an AST pass. See [`docs/DOCS.md`](docs/DOCS.md) § Limitations.
- **No build step** — TypeScript runs via tsx; the UI is vanilla HTML/CSS/JS; docs render with a tiny dependency-free Markdown engine.
- **cwd-independent** — every tool-owned path anchors to `import.meta.url`; the CLI behaves identically from any working directory.
- **Golden-verified** — the bundled fixture must always produce exactly 11 findings (0c / 3h / 4m / 1l / 3i); `timecop demo` proves it (exit 1 on mismatch).

## Learn more

- Full documentation: [`docs/DOCS.md`](docs/DOCS.md) (also served in the UI's Docs tab via `/api/docs`)
- Architecture, the three engineer scenarios (midnight double-count, locale drift, moment migration), HTTP API tables and limitations live there.

## License

MIT © Anik Paul — see [LICENSE](LICENSE).
