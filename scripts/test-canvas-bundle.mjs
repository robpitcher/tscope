import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const temp = await mkdtemp(join(tmpdir(), "tscope-bundle-test-"));
try {
    const bundle = join(temp, "tscope");
    await cp(new URL("../.local/canvas/tscope/", import.meta.url), bundle, { recursive: true });
    const testFile = join(bundle, "usage.test.mjs");
    await copyFile(new URL("../.github/extensions/tscope/usage.test.mjs", import.meta.url), testFile);
    execFileSync(process.execPath, ["--test", testFile], { cwd: temp, stdio: "inherit" });

    // The app supplies this module at activation; only its host API is mocked.
    const sdk = join(temp, "node_modules", "@microsoft", "copilot-sdk");
    await mkdir(sdk, { recursive: true });
    await writeFile(join(sdk, "package.json"), '{"exports":{"./extension":"./extension.mjs"}}\n');
    await writeFile(join(sdk, "extension.mjs"), `
export const createCanvas = (definition) => definition;
export const joinSession = ({ canvases }) => { globalThis.testCanvas = canvases.definitions[0]; };
`);
    process.env.HOME = process.env.USERPROFILE = temp;
    await import(pathToFileURL(join(bundle, "extension.mjs")).href);
    const canvas = globalThis.testCanvas;
    const instanceId = "bundle-smoke-test";
    const session = { rpc: { usage: { getMetrics: async () => ({
        modelMetrics: { fixture: { usage: { inputTokens: 42, outputTokens: 7 } } },
    }) } } };
    const { url } = await canvas.open({ instanceId, session });
    try {
        for (const path of ["", "canvas.mjs", "recent-sessions.mjs"]) {
            const response = await fetch(`${url}${path}`);
            assert.equal(response.status, 200, path);
            assert.ok((await response.text()).length > 0, path);
        }
        assert.equal((await (await fetch(`${url}current`)).json()).input, 42);
        assert.deepEqual(await (await fetch(`${url}recent`)).json(), { sessions: [] });
    } finally {
        await canvas.onClose({ instanceId });
    }

    await rm(join(bundle, "runtime", "sources", "autoSource.js"));
    const { loadRecentUsage } = await import(pathToFileURL(join(bundle, "usage.mjs")).href);
    await assert.rejects(loadRecentUsage(), /canvas bundle is incomplete/);
} finally {
    await rm(temp, { recursive: true, force: true });
}
