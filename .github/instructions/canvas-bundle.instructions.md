---
applyTo: ".github/extensions/tscope/**,canvas/tscope/**,scripts/build-canvas.mjs,src/discovery.ts,src/filter.ts,src/jsonlReader.ts,src/otel.ts,src/otelRotation.ts,src/parser.ts,src/tokens.ts,src/workspace.ts,src/sources/**"
---

# Rebuild the published canvas bundle

`canvas/tscope/` is the generated standalone Copilot app canvas that users install from `https://github.com/robpitcher/tscope/tree/main/canvas/tscope`. It is built from `.github/extensions/tscope/` and the compiled `src/` modules listed in `scripts/build-canvas.mjs`.

- Never edit files under `canvas/tscope/` by hand. Change the sources instead.
- After changing any of these sources, run `npm run build:canvas` (Node.js 22.11 or newer) and commit the changes under `canvas/tscope/` in the same PR.
- Run `npm run test:canvas-bundle` to build the bundle and test it from a temporary directory.
- If you add a `src/` module that the bundled modules import, add it to `historyModules` in `scripts/build-canvas.mjs` and to this file's `applyTo`.
- The **Canvas bundle** workflow only checks the bundle and fails the PR if it is stale. It does not commit fixes.
