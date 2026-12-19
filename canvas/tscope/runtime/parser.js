"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseEventsFile = parseEventsFile;
exports.readSessionStartOrFirstEventTime = readSessionStartOrFirstEventTime;
const tokens_1 = require("./tokens");
const jsonlReader_1 = require("./jsonlReader");
/**
 * Match a /chronicle tips or /chronicle cost-tips command. Returns the variant
 * or null. "cost-tips" is tried first so it isn't shadowed by "tips".
 */
function matchChronicleCommand(content) {
    const m = content.trim().match(/^\/chronicle\s+(cost-tips|tips)\s*$/);
    return m ? m[1] : null;
}
/**
 * Build the chronological list of chronicle tips by pairing each detected
 * invocation with the last non-empty assistant message that shares its
 * interactionId (the final rendered tips, after any tool/intermediate turns).
 */
function buildChronicleTips(invocations, lastAssistantByInteraction) {
    const tips = [];
    for (const inv of invocations) {
        const markdown = lastAssistantByInteraction.get(inv.interactionId);
        if (typeof markdown === "string" && markdown.trim() !== "") {
            tips.push({ variant: inv.variant, timestamp: inv.timestamp, markdown });
        }
    }
    tips.sort((a, b) => (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0));
    return tips;
}
/** Parse a single line of JSONL, returning null on failure */
function parseLine(line) {
    const trimmed = line.trim();
    if (!trimmed)
        return null;
    try {
        const obj = JSON.parse(trimmed);
        if (typeof obj === "object" && obj !== null && "type" in obj) {
            return obj;
        }
        return null;
    }
    catch {
        return null;
    }
}
/** Extract a normalized TokenCounts from raw model usage */
function extractTokenCounts(raw) {
    return {
        inputTokens: raw?.inputTokens ?? 0,
        outputTokens: raw?.outputTokens ?? 0,
        cacheReadTokens: raw?.cacheReadTokens ?? 0,
        cacheWriteTokens: raw?.cacheWriteTokens ?? 0,
        reasoningTokens: raw?.reasoningTokens ?? 0,
    };
}
/**
 * Parse an events.jsonl file asynchronously.
 *
 * Strategy:
 * 1. Scan the entire file collecting EVERY session.shutdown event.
 *    A resumed session emits one shutdown per run, and each run's
 *    modelMetrics is reset (per-run, not cumulative), so the true session
 *    totals are the SUM of all shutdowns' per-model usage.
 * 2. If no shutdown found: return InProgressSession.
 * 3. Always scan for session.start to get startTime.
 *
 * Note: if a session was resumed and the latest run has not shut down yet,
 * the file still contains earlier shutdown(s). We report the summed
 * completed-run totals as a parsed session; tokens from the still-running
 * final run are not yet recorded in any shutdown and are therefore omitted.
 *
 * Malformed lines are silently skipped.
 * Throws when the file cannot be read or the stream errors mid-read.
 */
async function parseEventsFile(sessionId, eventsPath) {
    let startEvent = null;
    // Use a container to hold mutable scan results so TypeScript control flow
    // doesn't narrow variables to `never` after the async scan completes.
    const scanResult = {
        startEvent: null,
        shutdownEvents: [],
        chronicleInvocations: [],
        chronicleInteractionIds: new Set(),
        lastAssistantByInteraction: new Map(),
    };
    await (0, jsonlReader_1.readJsonlFile)(eventsPath, (line) => {
        const event = parseLine(line);
        if (!event)
            return;
        if (event.type === "session.start" && scanResult.startEvent === null) {
            scanResult.startEvent = event;
        }
        if (event.type === "session.shutdown") {
            scanResult.shutdownEvents.push(event);
        }
        if (event.type === "user.message") {
            const um = event;
            const content = um.data?.content;
            const interactionId = um.data?.interactionId;
            if (typeof content === "string" && typeof interactionId === "string") {
                const variant = matchChronicleCommand(content);
                if (variant) {
                    scanResult.chronicleInvocations.push({
                        variant,
                        timestamp: um.timestamp ?? "",
                        interactionId,
                    });
                    scanResult.chronicleInteractionIds.add(interactionId);
                }
            }
        }
        if (event.type === "assistant.message") {
            const am = event;
            const interactionId = am.data?.interactionId;
            const content = am.data?.content;
            if (typeof interactionId === "string" &&
                scanResult.chronicleInteractionIds.has(interactionId) &&
                typeof content === "string" &&
                content.trim() !== "") {
                // Last non-empty assistant message for a chronicle interaction wins
                // (the final rendered tips). The command always precedes its response,
                // so its interactionId is already registered by this point.
                scanResult.lastAssistantByInteraction.set(interactionId, content);
            }
        }
    });
    startEvent = scanResult.startEvent;
    const shutdownEvents = scanResult.shutdownEvents;
    const chronicleTips = buildChronicleTips(scanResult.chronicleInvocations, scanResult.lastAssistantByInteraction);
    // Determine start time
    const startTime = startEvent?.data?.startTime ??
        startEvent?.timestamp ??
        undefined;
    if (shutdownEvents.length === 0) {
        // Session is in-progress — no shutdown event found
        const inProgress = {
            sessionId,
            eventsPath,
            startTime,
            chronicleTips,
            inProgress: true,
        };
        return inProgress;
    }
    // Sum per-model usage across ALL shutdowns. A resumed session has one
    // shutdown per run, each reporting only that run's metrics, so the
    // cumulative session totals are the sum across runs.
    const models = {};
    const modelNanoAiu = {};
    const partialModelCosts = new Set();
    // Cumulative API call time across runs. `totalApiDurationMs` is per-run
    // (each shutdown reports only that run's compute time), so summing gives
    // total compute time across resumed runs. Undefined if no shutdown
    // reported the field (e.g., older CLI versions).
    let apiDurationMs = undefined;
    let totalNanoAiu = undefined;
    const incompleteTokens = { input: false, output: false };
    const incompleteModelTokens = {};
    let missingCost = false;
    for (const shutdown of shutdownEvents) {
        const rawMetrics = shutdown.data?.modelMetrics;
        if (!rawMetrics || typeof rawMetrics !== "object") {
            incompleteTokens.input = incompleteTokens.output = true;
        }
        for (const [modelName, metrics] of Object.entries(rawMetrics ?? {})) {
            if (typeof modelName === "string" && metrics && typeof metrics === "object") {
                const modelIncomplete = incompleteModelTokens[modelName] ?? (incompleteModelTokens[modelName] = { input: false, output: false });
                modelIncomplete.input || (modelIncomplete.input = !(0, tokens_1.isUsageCount)(metrics.usage?.inputTokens));
                modelIncomplete.output || (modelIncomplete.output = !(0, tokens_1.isUsageCount)(metrics.usage?.outputTokens));
                incompleteTokens.input || (incompleteTokens.input = modelIncomplete.input);
                incompleteTokens.output || (incompleteTokens.output = modelIncomplete.output);
                const counts = extractTokenCounts(metrics.usage);
                models[modelName] = models[modelName]
                    ? (0, tokens_1.addTokenCounts)(models[modelName], counts)
                    : counts;
                const modelCost = metrics.totalNanoAiu;
                if (metrics.aiCreditsStatus !== "unavailable" && (0, tokens_1.isUsageCount)(modelCost)) {
                    modelNanoAiu[modelName] = (modelNanoAiu[modelName] ?? 0) + modelCost;
                    if (metrics.aiCreditsStatus === "partial")
                        partialModelCosts.add(modelName);
                }
                else {
                    partialModelCosts.add(modelName);
                }
            }
            else {
                incompleteTokens.input = incompleteTokens.output = true;
            }
        }
        const runDuration = shutdown.data?.totalApiDurationMs;
        if (typeof runDuration === "number" && isFinite(runDuration) && runDuration >= 0) {
            apiDurationMs = (apiDurationMs ?? 0) + runDuration;
        }
        const runNanoAiu = shutdown.data?.totalNanoAiu;
        const status = shutdown.data?.aiCreditsStatus;
        if (status !== "unavailable" && (0, tokens_1.isUsageCount)(runNanoAiu)) {
            totalNanoAiu = (totalNanoAiu ?? 0) + runNanoAiu;
            missingCost || (missingCost = status === "partial");
        }
        else {
            missingCost = true;
        }
    }
    const totalCost = totalNanoAiu !== undefined ? totalNanoAiu / 1e9 : undefined;
    const modelCosts = Object.fromEntries(Object.entries(modelNanoAiu).map(([model, nanoAiu]) => [model, nanoAiu / 1e9]));
    const modelCostTotal = Object.values(modelCosts).reduce((sum, cost) => sum + cost, 0);
    const hasModelCosts = Object.keys(modelCosts).length > 0 &&
        (totalCost === undefined || Math.abs(modelCostTotal - totalCost) <= 1e-9);
    const session = {
        sessionId,
        eventsPath,
        startTime: startTime ?? shutdownEvents[0].timestamp ?? new Date(0).toISOString(),
        models,
        chronicleTips,
        inProgress: false,
        ...(incompleteTokens.input || incompleteTokens.output ? { incompleteTokens } : {}),
        ...(Object.values(incompleteModelTokens).some(({ input, output }) => input || output)
            ? { incompleteModelTokens }
            : {}),
        ...(totalCost !== undefined && missingCost ? { partialCost: true } : {}),
        ...(apiDurationMs !== undefined ? { apiDurationMs } : {}),
        ...(apiDurationMs !== undefined ? { apiDurationSource: "logs" } : {}),
        ...(totalCost !== undefined ? { totalCost } : {}),
        ...(totalCost !== undefined ? { costSource: "logs" } : {}),
        ...(hasModelCosts ? { modelCosts } : {}),
        ...(hasModelCosts && partialModelCosts.size ? { partialModelCosts: [...partialModelCosts] } : {}),
    };
    return session;
}
/**
 * Read the best-effort start timestamp for date filtering. Prefers the
 * `session.start` event's startTime (or its timestamp); when no session.start
 * event exists (e.g. imported conversations), falls back to the timestamp of
 * the first event that carries one. Returns null only when the file has no
 * usable timestamp at all (callers may then fall back to file mtime).
 * Never throws; read errors are treated as "timestamp unknown" and return null.
 */
async function readSessionStartOrFirstEventTime(eventsPath) {
    let startTime = null;
    let firstEventTime = null;
    try {
        await (0, jsonlReader_1.readJsonlFile)(eventsPath, (line, control) => {
            if (startTime !== null)
                return;
            const event = parseLine(line);
            if (!event)
                return;
            if (event.type === "session.start") {
                const se = event;
                startTime = se.data?.startTime ?? se.timestamp ?? null;
                if (startTime !== null) {
                    control.stop();
                }
                return;
            }
            if (firstEventTime === null) {
                const ts = event.timestamp;
                if (typeof ts === "string")
                    firstEventTime = ts;
            }
        });
    }
    catch {
        return null;
    }
    return startTime ?? firstEventTime;
}
//# sourceMappingURL=parser.js.map