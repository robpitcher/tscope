# Development

## Project Structure

```
tscope/
├── src/
│   ├── index.ts              # CLI entry point, argument parsing
│   ├── discovery.ts          # Session discovery logic
│   ├── parser.ts             # events.jsonl parsing
│   ├── jsonlReader.ts        # Shared JSONL stream reader (used by parser and OTel source)
│   ├── filter.ts             # Date filtering and recency limiting
│   ├── tokens.ts             # Token math / aggregation helpers
│   ├── types.ts              # TypeScript types
│   ├── otel.ts               # `tscope otel` subcommand (enable/disable/status)
│   ├── render/
│   │   ├── Renderer.ts       # Renderer interface
│   │   ├── index.ts          # Renderer registry and factory
│   │   ├── style.ts          # ANSI text styling (bold/dim; respects NO_COLOR and TTY)
│   │   ├── TextRenderer.ts   # Text output implementation
│   │   ├── JsonRenderer.ts   # JSON output (schema v5)
│   │   └── HtmlRenderer.ts   # HTML dashboard
│   ├── sources/
│   │   ├── logsSource.ts     # Log-file data source (events.jsonl)
│   │   ├── otelSource.ts     # OTel data source (otel.jsonl)
│   │   └── merge.ts          # OTel + logs merge helpers
│   └── __tests__/            # Unit and integration tests
│       └── helpers/          # Shared test infrastructure
│           ├── fixtures.ts   # Canonical Report/Session constants
│           ├── fs.ts         # Filesystem helpers (tmp dirs, event files)
│           └── render.ts     # Renderer capture helpers
├── scripts/
│   ├── build-canvas.mjs          # Builds the standalone canvas into canvas/tscope/
│   ├── test-canvas-bundle.mjs    # Tests the standalone canvas from a temporary directory
│   └── screenshot-dashboard.mjs  # Generates synthetic HTML preview for CI screenshots
├── canvas/tscope/            # Published standalone Copilot app canvas (generated)
├── .github/extensions/tscope/  # Project Copilot app canvas source
├── docs/                     # Documentation (you are here)
├── package.json              # Dependencies, scripts, metadata
├── tsconfig.json             # TypeScript config
└── README.md                 # Project overview
```

## Build

```bash
npm run build
```

Compiles TypeScript to the `dist/` directory.

## Copilot App Canvas

To use the canvas without cloning tscope, open **Customize → Add from URL** in
the GitHub Copilot app and paste
`https://github.com/robpitcher/tscope/tree/main/canvas/tscope`. To use the
project copy instead, open a tscope checkout in a GitHub Copilot app session
that supports project extensions and canvases. Either way, ask Copilot to
**open the tscope usage canvas** and approve the extension launch if prompted.
If the project extension isn't listed after updating the checkout, start a new
session.

The canvas opens on **Current session**. It reads running token and AI-credit
totals from Copilot without waiting for a shutdown record or requiring OTel.
Select **Refresh** to update the displayed numbers. A partial credit amount is
a reported subtotal, not the complete charge. The canvas uses the HTML report's
summary cards and charts for model usage and recent token totals.

**Recent sessions** reads up to 20 sessions from the session host. For the
project canvas, run `npm ci` and `npm run build` in the checkout on that host first.
The standalone bundle already includes the build. The canvas uses
the same report sources as `tscope --json`, with automatic OTel rotation turned
off. It does not enable telemetry, modify source data, or report account-wide
billing. Missing token totals are shown as unavailable, not zero. If the
history sources cannot be read, the canvas shows an error instead of an empty list.

Search by session name or repository, or use the **Repository** filter. These
controls narrow the recent list, summary totals, and chart to matching sessions;
they do not search beyond the loaded history. **Sort by** reorders session cards
without changing the chart's chronological order. Select a **Tokens over time**
bar to jump to its session card.

Credit totals and per-model credits in recent session cards are displayed to the
nearest tenth. Expand **Usage details** on a
session card to see tokens, cache usage, and credits by model. Hover over a
segment of a model's token bar to see the token type and exact count.

After building, run `node --test .github/extensions/tscope/usage.test.mjs` to
test the canvas's usage adapters, sorting, and filters.

### Published standalone canvas

`canvas/tscope/` is the published standalone bundle that users install from
`https://github.com/robpitcher/tscope/tree/main/canvas/tscope`. It is generated;
don't edit it by hand. Change `.github/extensions/tscope/` or `src/`, then run
`npm ci` and `npm run build:canvas` (Node.js 22.11 or newer) to regenerate it and
commit the result with your change. The bundle contains plain JavaScript, HTML,
and JSON only, with no dependencies or native binaries.

The **Canvas bundle** workflow (`.github/workflows/canvas-bundle.yml`) rebuilds
and tests the bundle on every pull request that touches its inputs. On
pull requests from branches in this repository, it commits a stale bundle to
the PR branch automatically. Commits pushed with the default `GITHUB_TOKEN`
don't trigger CI or CodeQL, so push another commit afterward, or add a
`CANVAS_BUNDLE_TOKEN` repository secret (a fine-grained token or GitHub App token
with **Contents: write**) so the bot commit triggers them. Fork pull requests and
pushes to `main` fail if the bundle is stale instead. Copies installed from the
published URL don't update automatically.

Run `npm run test:canvas-bundle` to build and test the bundle from a temporary
directory outside the checkout. When testing a user-installed copy in the app,
use a session outside this checkout so the project extension doesn't shadow it.

## Test

```bash
npm test
```

Runs tests via Jest.

## Lint

```bash
npm run lint
```

Runs ESLint on TypeScript source.

## Shared Utilities

### `jsonlReader.ts` — JSONL stream reader

`jsonlReader.ts` provides the shared `readJsonlFile` function used by both `parser.ts`
and `otelSource.ts` to stream JSONL files line by line. Both sources import it directly:

```typescript
import { readJsonlFile, JsonlReadControl } from "./jsonlReader";
// or, from a subdirectory:
import { readJsonlFile } from "../jsonlReader";
```

#### `readJsonlFile(filePath, onLine): Promise<void>`

Streams non-empty lines from `filePath`. For each non-empty, trimmed line, calls
`onLine(trimmedLine, control)` synchronously.

- **Resolves** after all lines have been delivered (triggered by `readline.close`).
- **Rejects** if the file cannot be opened or if a stream/readline error occurs.
- Errors thrown from inside `onLine` are caught and forwarded as rejections.
- Always destroys the underlying `ReadStream` and closes the `readline.Interface` on
  both normal completion and error — no handles are left open.

#### `JsonlReadControl`

The `control` object passed as the second argument to every `onLine` call exposes one
method for early termination:

| Method | Description |
|---|---|
| `control.stop()` | Closes the readline interface and destroys the stream immediately. The promise resolves normally (not as an error). Subsequent `onLine` calls are not made. |

**Example — read the first non-empty record and stop:**

```typescript
let firstRecord: unknown = null;
await readJsonlFile(filePath, (line, control) => {
  firstRecord = JSON.parse(line);
  control.stop();
});
```

`control.stop()` is used in `parser.ts` to terminate the scan early once the
`session.start` timestamp has been found.

### `tokens.ts` — token math helpers

`tokens.ts` is the single source of truth for all token arithmetic across the renderers
and the test suite. Import the functions you need:

```typescript
import {
  tokenPartition,
  totalTokens,
  freshInputTokens,
  emptyTokenCounts,
  addTokenCounts,
  hasTokenData,
} from "./tokens";
```

**Key invariant** — Copilot's `inputTokens` is the grand total of all input and already
**includes** `cacheReadTokens` and `cacheWriteTokens` as subsets (not separate additive
buckets). The only non-overlapping session total is therefore `inputTokens + outputTokens`.

#### `TokenPartition`

The interface returned by `tokenPartition`:

| Field | Type | Description |
|---|---|---|
| `freshInput` | `number` | `inputTokens − cacheRead − cacheWrite`, clamped at 0 — genuinely new (uncached) input. |
| `cacheRead` | `number` | Cache-read tokens (subset of input). |
| `cacheWrite` | `number` | Cache-write tokens (subset of input). |
| `output` | `number` | Output tokens. |
| `total` | `number` | `inputTokens + outputTokens` — the only non-double-counted grand total. |
| `anomalous` | `boolean` | `true` when `cacheRead + cacheWrite` exceeds `inputTokens` beyond a 16-token rounding tolerance. |

#### Functions

| Function | Returns | Description |
|---|---|---|
| `totalTokens(t)` | `number` | `t.inputTokens + t.outputTokens` — the correct grand total. |
| `freshInputTokens(t)` | `number` | `inputTokens − cacheRead − cacheWrite`, clamped at 0. |
| `tokenPartition(t)` | `TokenPartition` | Splits usage into the disjoint `[freshInput, cacheRead, cacheWrite, output]` segments used by all renderers for stacked bars and totals. |
| `emptyTokenCounts()` | `TokenCounts` | Returns a zeroed `TokenCounts` object — use as an accumulator seed. |
| `addTokenCounts(a, b)` | `TokenCounts` | Field-by-field sum of two `TokenCounts`. |
| `hasTokenData(models)` | `boolean` | Returns `true` when at least one model has non-zero `inputTokens` or `outputTokens`. Used by all three renderers to silently exclude zero-activity sessions. |

**Example — accumulate totals across models:**

```typescript
import { emptyTokenCounts, addTokenCounts, tokenPartition } from "./tokens";

const zero = emptyTokenCounts();
const total = Object.values(session.models).reduce(addTokenCounts, zero);
const { freshInput, cacheRead, cacheWrite, output, total: grand } = tokenPartition(total);
```

## Writing Tests

### Shared Test Helpers

The `src/__tests__/helpers/` directory provides shared infrastructure to keep test files DRY and prevent fixture drift.

#### `helpers/fixtures.ts` — Canonical fixture constants

Import shared `Report` and `NormalizedSession` constants from here instead of defining them inline:

```typescript
import {
  EMPTY_REPORT,        // logs source, no sessions, costAvailable=false
  OTEL_EMPTY_REPORT,   // otel source, no sessions, costAvailable=true
  SAMPLE_SESSION,      // two models (claude-sonnet-4-5, claude-haiku-4-5), source="logs"
  OTEL_SESSION,        // single model with totalCost, modelCosts, and extended metrics
  SAMPLE_IN_PROGRESS,  // in-progress session (no cost/token data)
} from "./helpers/fixtures";
```

**Authoritative token values for `SAMPLE_SESSION`:**

| model | inputTokens | outputTokens | cacheReadTokens | cacheWriteTokens | reasoningTokens |
|---|---|---|---|---|---|
| `claude-sonnet-4-5` | 1000 | 500 | **700** | 100 | 50 |
| `claude-haiku-4-5` | 300 | 100 | 0 | 0 | 0 |

> **Rule:** If a new test needs `cacheReadTokens` for `claude-sonnet-4-5`, the value must be `700`. Do not copy-paste the constant and change this field — that caused silent test drift before the helpers module existed.

#### `helpers/fs.ts` — Filesystem utilities

```typescript
import { makeTmpDir, writeTempEvents, writeLine, writeEventsWithStart, writeLogsSession } from "./helpers/fs";
```

- `makeTmpDir(prefix?)` — creates a `mkdtempSync` temp dir (default prefix `"tscope-test-"`)
- `writeTempEvents(dir, lines)` — writes a JSONL events file to `dir/events.jsonl`
- `writeLine(filePath, obj)` — appends one JSON line to a file
- `writeEventsWithStart(dir, startTime)` — minimal events file with a single `session.start` event
- `writeLogsSession(dir, sessionId, startTime, inputTokens?, outputTokens?)` — full logs session with `session.start` + `session.shutdown`

#### `helpers/render.ts` — Renderer capture utilities

```typescript
import { captureText, renderHtml, captureJson } from "./helpers/render";
```

- `captureText(report)` — captures `TextRenderer` stdout output as a string
- `renderHtml(report, filename)` — renders HTML to a temp file and returns its content
- `captureJson(report)` — captures `JsonRenderer` stdout and parses as JSON

### Testing the `otel` module

`src/otel.ts` mutates shell profile files and calls PowerShell to locate its profile path — both are external side effects that tests must not trigger. The module uses **dependency injection** for every injectable boundary, making it fully unit-testable without touching the real filesystem or running subprocesses.

#### `resolveProfileTarget` — injecting the PowerShell resolver

`resolveProfileTarget` accepts four parameters, all with defaults that match production behavior:

```typescript
resolveProfileTarget(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir(),
  resolvePowerShellProfilePath: () => string | null = resolvePowerShellProfile
): ProfileTarget
```

Pass the last parameter to avoid the real `pwsh`/`powershell` subprocess call in tests:

```typescript
// PowerShell profile successfully resolved
resolveProfileTarget("win32", {}, "C:\\Users\\u", () => "C:\\Users\\u\\Documents\\PowerShell\\profile.ps1");

// Simulate failure / OneDrive redirect absent — falls back to default path
resolveProfileTarget("win32", {}, "C:\\Users\\u", () => null);

// Non-Windows: drive from env.SHELL; resolver is not called
resolveProfileTarget("linux", { SHELL: "/bin/zsh" }, "/home/u");
```

#### `otelEnable` / `otelDisable` — injecting the confirmation prompt

Both commands preview a change and ask `[y/N]` before writing. The `confirm` parameter (type `Confirm`) is injectable for tests:

```typescript
type Confirm = (question: string) => Promise<boolean>;

// Always confirm
await otelEnable(() => Promise.resolve(true));

// Always cancel
await otelDisable(() => Promise.resolve(false));
```

The default `confirm` implementation reads a single line from `stdin`, so any test that doesn't inject a replacement would hang waiting for user input.

#### Pure string helpers

`hasBlock`, `upsertBlock`, `removeBlock`, and `renderBlock` are pure functions with no I/O — test them directly without any injection.

### Conventions

- **Prefer importing shared helpers** over defining inline duplicates. If you need a variant, extend the helpers module rather than copy-pasting.
- **Prefer using `makeTmpDir`** over calling `fs.mkdtempSync` + `path.join(os.tmpdir(), ...)` directly. Always pair it with `afterEach(() => fs.rmSync(tmpDir, { recursive: true, force: true }))`.
- **Integration tests** (those that spawn the CLI as a subprocess) require `dist/index.js` — run `npm run build` before executing them.

## Development Mode

```bash
npm run dev
```

Runs directly via `ts-node` (no build step).
