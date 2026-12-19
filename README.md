# tscope

[![npm version](https://img.shields.io/npm/v/tscope?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/tscope)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![License: MIT](https://img.shields.io/github/license/robpitcher/tscope?style=flat-square&color=blue)](LICENSE)
[![CI status](https://img.shields.io/github/actions/workflow/status/robpitcher/tscope/ci.yml?branch=main&style=flat-square&logo=githubactions&logoColor=white&label=CI)](https://github.com/robpitcher/tscope/actions/workflows/ci.yml)
[![Node.js version](https://img.shields.io/node/v/tscope?style=flat-square&logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![npm provenance](https://img.shields.io/badge/provenance-SLSA%20v1-brightgreen?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/tscope#provenance)

**GitHub Copilot session token usage analyzer.**

`tscope` is a command-line tool that reads your local Copilot CLI session files, measures tokens used per model (input, output, cache read, cache write), and displays a clear report — in the terminal, as JSON, or as an interactive HTML dashboard.

> [!TIP]
> **New: tscope canvas for the GitHub Copilot app.** See running token and AI-credit usage for your current session, and browse recent sessions, in a side panel of the Copilot app. No clone or build needed. In the Copilot app, open **Customize → Add from URL** and paste:
>
> ```text
> https://github.com/robpitcher/tscope/tree/main/canvas/tscope
> ```
>
> Then ask Copilot to **open the tscope usage canvas**. [Learn more](docs/development.md#copilot-app-canvas).

## Quick Start

```bash
npm install -g tscope
tscope --html # generate and open an HTML dashboard
```

Requires **Node.js 18+**.

## HTML Dashboard Preview

The `--html` dashboard follows your system's light/dark theme:

<!-- The two images below use GitHub's theme-aware suffixes so only the one matching your theme renders. -->
<a href="docs/images/dashboard-dark.png">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/dashboard-dark.png">
    <img alt="tscope HTML dashboard" src="docs/images/dashboard-light.png">
  </picture>
</a>

<sub>Click the image to view it full size.</sub>

> _Generated from synthetic sample data._

## Features

- 📊 **Local-only analysis** — no network calls, no credentials needed; OTel data is read from `~/.copilot/tscope/otel.jsonl`
- 🔍 **Per-session breakdown** — view token usage by session and model
- 💰 **Per-session cost** — uses complete shutdown totals and per-model credits when available, while retaining OTel token and trace detail
- 📅 **Recent-by-default** — shows the 20 most recent sessions by default
- 📈 **HTML dashboard** — friendly session names, click-to-copy resume commands, token charts, sort controls, CSV export, and system light/dark theme
- 🖼️ **Copilot app canvas** — see running usage for the current session and switch to recent sessions; [install it from a URL](#tscope) without cloning
- 💡 **Chronicle Insights** — if a session ran `/chronicle tips` or `/chronicle cost-tips`, the recommendations are surfaced in the HTML dashboard
- 📤 **JSON output** — machine-readable schema (`tscope/report/v9`) for scripting, including per-session GitHub repo metadata when available

## Data Sources

tscope reads from local sources with intelligent merging in default mode:

| Mode | Behavior | Cost |
|---|---|---|
| **`--source auto`** (default) | Reads OTel (`~/.copilot/tscope/otel.jsonl`) and log-parser sessions (`~/.copilot/session-state/`) into a **merged report**. On overlap, OTel supplies tokens/traces while the matching shutdown log supplies complete session/per-model credits and exact API time when present. | ✅ Complete shutdown credits with OTel detail |
| **`--source otel`** | Reads only OTel data; exits with a helpful error if the file is absent or empty. | ✅ Server-side credits per session/model |
| **`--source logs`** | Reads only log-parser sessions. Shows session/per-model credits and exact API time when shutdown fields are present. | ✅ Shutdown credits (Copilot CLI 1.0+) |

When OTel is not configured, `auto` falls back gracefully and prints a notice:

```
No OpenTelemetry data found — falling back to log-file parsing.
Run 'tscope otel enable' to use OTel.
```

OTel data is read entirely from disk — **no network calls** are made.

## Command-Line Parameters

| Parameter | Values | Description | Required |
| --- | --- | --- | --- |
| `--all` | _(none)_ | Include all sessions (disables the default 20-session cap). | No |
| `--date` | `YYYY-MM-DD` | Show sessions that started on the given local date. | No |
| `--help`, `-h` | _(none)_ | Show usage and options, then exit. | No |
| `--html` | `[FILE]` (optional path) | Write a self-contained HTML dashboard to `FILE` (or a default filename) and open it. | No |
| `--json` | _(none)_ | Emit the report as JSON (`tscope/report/v9`) to stdout instead of formatted text, including per-session repository metadata when `workspace.yaml` records it. | No |
| `--lastdays` | `N` (positive integer) | Show sessions from the last `N` days (today plus the previous `N − 1`). | No |
| `--max` | `N` (positive integer) | After date filtering, keep only the `N` most recent sessions (ordered by start time, newest first). | No |
| `--range` | `START END` (two `YYYY-MM-DD` values) | Show sessions in the given local-date range, inclusive. | No |
| `--source` | `auto` \| `otel` \| `logs` | Data source. `auto` (default): merges OTel and logs field-by-field on overlap. `otel`: OTel only; exits with error if unavailable. `logs`: log parser only. | No |
| `--version`, `-v` | _(none)_ | Print the installed version and exit. | No |

With no flags, `tscope` reports the 20 most recent sessions in formatted text. Date filters (`--date`, `--range`, `--lastdays`, `--all`) are mutually exclusive, and explicit `--max` overrides the default cap. See [Usage](docs/usage.md) for full details.

## Documentation

Full documentation lives in the [`docs/`](docs/) folder:

- [Installation](docs/installation.md)
- [Usage](docs/usage.md) — CLI flags, date filtering, output formats, sample output
- [How It Works](docs/how-it-works.md) — session discovery, token accounting, resumed sessions
- [JSON Output](docs/json-output.md) — `tscope/report/v9` schema reference
- [HTML Dashboard](docs/html-dashboard.md) — dashboard features, Chronicle Insights, sort controls, CSV export
- [OTel Setup](docs/otel.md) — enable, disable, and inspect the OpenTelemetry file exporter
- [Development](docs/development.md) — build, test, lint, project structure
- [Contributing](docs/contributing.md) — roadmap, license

## License

MIT.

---

Built with ❤️ for developers optimizing their Copilot CLI usage.
