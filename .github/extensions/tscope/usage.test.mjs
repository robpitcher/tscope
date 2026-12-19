import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { currentUsage, loadRecentUsage } from "./usage.mjs";

test("current usage sums across models and preserves partial and unavailable credits", () => {
    const result = currentUsage({
        totalNanoAiu: 250_000_000,
        aiCreditsStatus: "partial",
        modelMetrics: {
            first: { usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 80 }, totalNanoAiu: 250_000_000 },
            second: { usage: { inputTokens: 50, outputTokens: 10 }, totalNanoAiu: 0, aiCreditsStatus: "unavailable" },
            third: { usage: { inputTokens: 1, outputTokens: 2 }, totalNanoAiu: 0, aiCreditsStatus: "complete" },
        },
    });
    assert.equal(result.input, 151);
    assert.equal(result.output, 32);
    assert.equal(result.aiCredits, 0.25);
    assert.equal(result.partial, true);
    assert.deepEqual(result.models.map(({ aiCredits }) => aiCredits), [0.25, null, 0]);
});

test("unreported current usage never appears as zero credits", () => {
    assert.deepEqual(currentUsage({ modelMetrics: {}, totalNanoAiu: 0, aiCreditsStatus: "unavailable" }), {
        input: 0, output: 0, aiCredits: null, partial: false, models: [],
    });
    assert.throws(() => currentUsage({}), /did not provide running usage metrics/);
});

test("recent usage reads the latest 20 sessions without sending local paths", async (t) => {
    const home = await mkdtemp(join(tmpdir(), "tscope-canvas-test-"));
    const previousHome = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
    process.env.HOME = process.env.USERPROFILE = home;
    t.after(async () => {
        for (const [key, value] of Object.entries(previousHome)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
        await rm(home, { recursive: true });
    });
    await Promise.all(Array.from({ length: 21 }, async (_, index) => {
        const id = `fixture-${index}`;
        const dir = join(home, ".copilot", "session-state", id);
        const timestamp = new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString();
        const events = [
            { type: "session.start", timestamp, data: { sessionId: id, startTime: timestamp } },
            { type: "session.shutdown", timestamp, data: {
                modelMetrics: { first: { usage: { inputTokens: index, outputTokens: 100 } } },
                ...(index === 20 ? { totalNanoAiu: 0 } : {}),
            } },
        ];
        await mkdir(dir, { recursive: true });
        await writeFile(join(dir, "events.jsonl"), events.map((event) => JSON.stringify(event)).join("\n") + "\n");
        await writeFile(join(dir, "workspace.yaml"), `name: Example ${index}\nrepository: example/repo\n`);
    }));

    const { sessions } = await loadRecentUsage();
    assert.equal(sessions.length, 20);
    assert.deepEqual(sessions[0], {
        name: "Example 20", repository: "example/repo", startedAt: "2026-01-01T00:00:20.000Z",
        input: 20, output: 100, aiCredits: 0,
    });
    assert.equal(sessions[1].aiCredits, null);
    assert.equal(sessions[19].name, "Example 1");
});
