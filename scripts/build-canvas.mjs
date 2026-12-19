import { copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const extension = new URL(".github/extensions/tscope/", root);
const bundle = new URL(".local/canvas/tscope/", root);
const assets = [
    "extension.json", "extension.mjs", "canvas.html", "canvas.mjs", "recent-sessions.mjs", "usage.mjs",
];
const historyModules = [
    "discovery.js", "filter.js", "jsonlReader.js", "otel.js", "otelRotation.js", "parser.js",
    "tokens.js", "workspace.js", "sources/autoSource.js", "sources/logsSource.js",
    "sources/merge.js", "sources/otelSource.js",
];

await rm(bundle, { recursive: true, force: true });
await mkdir(new URL("runtime/sources/", bundle), { recursive: true });
await Promise.all([
    ...assets.map((asset) => copyFile(new URL(asset, extension), new URL(asset, bundle))),
    ...historyModules.map((module) => copyFile(new URL(`dist/${module}`, root), new URL(`runtime/${module}`, bundle))),
    copyFile(new URL("LICENSE", root), new URL("LICENSE", bundle)),
    writeFile(new URL("runtime/package.json", bundle), '{"type":"commonjs"}\n'),
    writeFile(new URL("recent-source.mjs", bundle), [
        'export const recentSource = new URL("./runtime/sources/autoSource.js", import.meta.url);',
        'export const missingSourceMessage = "The tscope canvas bundle is incomplete. Reinstall it from the complete bundle folder.";',
        "",
    ].join("\n")),
]);
console.log(`Canvas bundle: ${fileURLToPath(bundle)}`);
