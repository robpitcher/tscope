import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { filterRecentSessions, repositoryKey, sortRecentSessions } from "./recent-sessions.mjs";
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

test("recent search and repository filters combine without changing newest-first order", () => {
    const sessions = [
        { name: "Fix lint", repository: "Example/App" },
        { name: "Fix lint in docs", repository: "example/docs" },
        { name: "Add a feature", repository: "example/app" },
        { name: "Fix lint locally", repository: null },
        { name: "Fix lint tests", repository: "example/app" },
    ];
    const find = (query, repository = "") => filterRecentSessions(sessions, { query, repository });
    assert.deepEqual(find("  FIX lint ", repositoryKey("example/app")), [sessions[0], sessions[4]]);
    assert.deepEqual(find("EXAMPLE/APP"), [sessions[0], sessions[2], sessions[4]]);
    assert.deepEqual(find("fix", repositoryKey(null)), [sessions[3]]);
    assert.deepEqual(find("missing"), []);
});

test("recent metric sorts keep tied sessions newest first and unavailable totals below zero", () => {
    const sessions = [
        { input: 9, output: null, aiCredits: null },
        { input: 0, output: 0, aiCredits: 0 },
        { input: 3, output: 2, aiCredits: 2, partial: true },
        { input: 1, output: 4, aiCredits: 5 },
        { input: 2, output: 2, aiCredits: 2 },
    ];
    const expected = sessions.slice();
    assert.deepEqual(sortRecentSessions(sessions, "tokens"), [sessions[2], sessions[3], sessions[4], sessions[1], sessions[0]]);
    assert.deepEqual(sortRecentSessions(sessions, "credits"), [sessions[3], sessions[2], sessions[4], sessions[1], sessions[0]]);
    assert.deepEqual(sortRecentSessions(sessions, "date"), expected);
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
                modelMetrics: { first: { usage: index === 19
                    ? { inputTokens: index }
                    : { inputTokens: index, outputTokens: index === 18 ? 0 : 100,
                        cacheReadTokens: 5, cacheWriteTokens: 2 },
                    ...(index === 20 ? { totalNanoAiu: 0, aiCreditsStatus: "unavailable" } : {}),
                    ...(index === 18 ? { totalNanoAiu: 500_000_000, aiCreditsStatus: "partial" } : {}),
                    ...(index === 17 ? { totalNanoAiu: 0, aiCreditsStatus: "complete" } : {}),
                }, ...(index === 19 ? { second: { usage: { inputTokens: 8, outputTokens: 30 } } } : {}) },
                ...(index === 20 ? { totalNanoAiu: 0 } : {}),
                ...(index === 18 ? { totalNanoAiu: 500_000_000 } : {}),
                ...(index === 17 ? { totalNanoAiu: 0 } : {}),
            } },
        ];
        if (index === 18) {
            events.push({ type: "session.shutdown", timestamp, data: {
                modelMetrics: {}, totalNanoAiu: 0, aiCreditsStatus: "unavailable",
            } });
        }
        await mkdir(dir, { recursive: true });
        await writeFile(join(dir, "events.jsonl"), events.map((event) => JSON.stringify(event)).join("\n") + "\n");
        await writeFile(join(dir, "workspace.yaml"), `name: Example ${index}\nrepository: example/repo\n`);
    }));

    const { sessions } = await loadRecentUsage();
    assert.equal(sessions.length, 20);
    assert.deepEqual(sessions[0], {
        name: "Example 20", repository: "example/repo", startedAt: "2026-01-01T00:00:20.000Z",
        input: 20, output: 100, aiCredits: 0,
        models: [{ name: "first", input: 20, output: 100, cacheRead: 5, cacheWrite: 2, aiCredits: null, partial: undefined }],
    });
    assert.equal(sessions[1].aiCredits, null);
    assert.equal(sessions[1].output, null);
    assert.equal(sessions[1].models[0].output, null);
    assert.equal(sessions[1].models[1].output, 30);
    assert.equal(sessions[2].output, 0);
    assert.equal(sessions[2].aiCredits, 0.5);
    assert.equal(sessions[2].partial, true);
    assert.equal(sessions[2].models[0].partial, true);
    assert.equal(sessions[19].name, "Example 1");

    const otel = join(home, ".copilot", "tscope");
    await mkdir(otel);
    const span = (id, usage, cost, model = "first") => ({
        type: "span", name: `chat ${model}`, startTime: [1767312000, 0],
        attributes: { "gen_ai.conversation.id": id, "gen_ai.response.model": model, "gen_ai.usage.input_tokens": 50,
            ...usage, "github.copilot.nano_aiu": cost },
    });
    await writeFile(join(otel, "otel.jsonl"), [
        span("zero-otel", { "gen_ai.usage.output_tokens": 0 }, 0),
        span("partial-otel", { "gen_ai.usage.output_tokens": 2 }, 250_000_000),
        span("partial-otel", {}, undefined),
        span("partial-otel", { "gen_ai.usage.output_tokens": 2 }, 0, "second"),
        span("fixture-17", { "gen_ai.usage.output_tokens": 2 }, 0),
        span("fixture-17", { "gen_ai.usage.output_tokens": 2 }, undefined),
        span("fixture-20", {}, 250_000_000),
        span("fixture-20", {}, undefined),
    ].map((record) => JSON.stringify(record)).join("\n") + "\n");
    const merged = (await loadRecentUsage()).sessions;
    const zero = merged.find(({ name }) => name === "Session zero-ote");
    assert.equal(zero.aiCredits, 0);
    assert.equal(zero.output, 0);
    assert.equal(zero.models[0].aiCredits, 0);
    const partial = merged.find(({ name }) => name === "Session partial-");
    assert.equal(partial.aiCredits, 0.25);
    assert.equal(partial.partial, true);
    assert.equal(partial.output, null);
    assert.deepEqual(partial.models.map(({ name, aiCredits, partial }) => [name, aiCredits, partial]), [
        ["first", 0.25, true], ["second", 0, undefined],
    ]);
    assert.deepEqual(partial.models.map(({ name, output }) => [name, output]), [
        ["first", null], ["second", 2],
    ]);
    const reconciled = merged.find(({ name }) => name === "Example 17");
    assert.equal(reconciled.models[0].aiCredits, 0);
    assert.equal(reconciled.models[0].partial, undefined);
    const complete = merged.find(({ name }) => name === "Example 20");
    assert.equal(complete.aiCredits, 0);
    assert.equal(complete.partial, undefined);
    assert.equal(complete.output, null);

    const state = join(home, ".copilot", "session-state");
    const eventsPath = join(state, "fixture-20", "events.jsonl");
    await rm(eventsPath);
    await mkdir(eventsPath);
    await assert.rejects(loadRecentUsage, { code: "EISDIR" });
    await rm(state, { recursive: true });
    await rm(join(otel, "otel.jsonl"));
    assert.deepEqual(await loadRecentUsage(), { sessions: [] });
    await writeFile(state, "");
    await assert.rejects(loadRecentUsage, { code: "ENOTDIR" });
});
