"use strict";
/**
 * OtelDataSource — reads the Copilot CLI OTel file export.
 *
 * Parses ~/.copilot/tscope/otel.jsonl, extracts only "chat <model>" span
 * records, groups by gen_ai.conversation.id, and aggregates token counts and
 * cost per session+model. Returns NormalizedSession[] with source:"otel".
 *
 * Design rules:
 *   - NEVER uses metric records (no session scope on metric dataPoints).
 *   - NEVER double-counts invoke_agent spans (uses chat spans only).
 *   - Tolerates corrupt/partial lines (skip on JSON.parse failure).
 *   - No session-end marker in OTel; sessions with token data are "completed".
 *   - Token semantics identical to events.jsonl (inputTokens includes cache
 *     subsets); reuses addTokenCounts() from tokens.ts unchanged.
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.OtelDataSource = void 0;
exports.isOtelAvailable = isOtelAvailable;
const fs = __importStar(require("fs"));
const otel_1 = require("../otel");
const otelRotation_1 = require("../otelRotation");
const tokens_1 = require("../tokens");
const filter_1 = require("../filter");
const jsonlReader_1 = require("../jsonlReader");
/** Convert OTel [unixSeconds, nanoseconds] timestamp to milliseconds. */
function otelTimeToMs(t) {
    return t[0] * 1000 + Math.floor(t[1] / 1000000);
}
/** Convert OTel [unixSeconds, nanoseconds] timestamp to ISO 8601 string. */
function otelTimeToISO(t) {
    return new Date(otelTimeToMs(t)).toISOString();
}
/** Safe numeric attribute extraction — returns 0 on missing or non-number. */
function numAttr(attrs, key) {
    const v = attrs[key];
    return typeof v === "number" ? v : 0;
}
class OtelDataSource {
    constructor(otelPath, strictReads = false) {
        this.strictReads = strictReads;
        this.otelPath = otelPath ?? (0, otel_1.getOtelExportPath)();
    }
    async loadSessions(predicate) {
        // Load from current file and all archives (.1, .2, …)
        // Archives are older, so read them first, then current (newest data wins).
        // Reading is archive-aware: if the current file was just rotated away but
        // archives remain, we still surface their data.
        const filesToRead = (0, otelRotation_1.listOtelFiles)(this.otelPath, fs, this.strictReads).reverse(); // Oldest first
        if (filesToRead.length === 0) {
            return [];
        }
        const sessionMap = new Map();
        for (const filePath of filesToRead) {
            await (0, jsonlReader_1.readJsonlFile)(filePath, (trimmed) => {
                var _a, _b, _c;
                let record;
                try {
                    record = JSON.parse(trimmed);
                }
                catch {
                    return; // skip malformed lines silently
                }
                if (typeof record !== "object" ||
                    record === null ||
                    record.type !== "span") {
                    return;
                }
                const span = record;
                // Only process "chat <model>" spans — these are the authoritative per-request
                // token source. invoke_agent spans duplicate their child chat spans; skip them.
                if (typeof span.name !== "string" || !span.name.startsWith("chat "))
                    return;
                if (!Array.isArray(span.startTime) || span.startTime.length < 2)
                    return;
                const attrs = span.attributes ?? {};
                const conversationId = attrs["gen_ai.conversation.id"];
                if (typeof conversationId !== "string" || !conversationId)
                    return;
                // Get or create accumulator for this session
                let acc = sessionMap.get(conversationId);
                if (!acc) {
                    acc = {
                        sessionId: conversationId,
                        models: {},
                        modelCosts: {},
                        incompleteTokens: { input: false, output: false },
                        incompleteModelTokens: {},
                        missingCost: false,
                        partialModelCosts: new Set(),
                        earliestStartTimeMs: Infinity,
                        peakContextWindowSample: null,
                    };
                    sessionMap.set(conversationId, acc);
                }
                // Track earliest span start time as the session start time
                const spanMs = otelTimeToMs(span.startTime);
                if (spanMs < acc.earliestStartTimeMs) {
                    acc.earliestStartTimeMs = spanMs;
                }
                // Model name: prefer response model (set after the call completes) over request model
                const model = (typeof attrs["gen_ai.response.model"] === "string" && attrs["gen_ai.response.model"]) ||
                    (typeof attrs["gen_ai.request.model"] === "string" && attrs["gen_ai.request.model"]) ||
                    "unknown";
                // Accumulate token counts (same semantics as events.jsonl: input includes cache subsets)
                const modelIncomplete = (_a = acc.incompleteModelTokens)[model] ?? (_a[model] = { input: false, output: false });
                modelIncomplete.input || (modelIncomplete.input = !(0, tokens_1.isUsageCount)(attrs["gen_ai.usage.input_tokens"]));
                modelIncomplete.output || (modelIncomplete.output = !(0, tokens_1.isUsageCount)(attrs["gen_ai.usage.output_tokens"]));
                (_b = acc.incompleteTokens).input || (_b.input = modelIncomplete.input);
                (_c = acc.incompleteTokens).output || (_c.output = modelIncomplete.output);
                const counts = {
                    inputTokens: numAttr(attrs, "gen_ai.usage.input_tokens"),
                    outputTokens: numAttr(attrs, "gen_ai.usage.output_tokens"),
                    cacheReadTokens: numAttr(attrs, "gen_ai.usage.cache_read.input_tokens"),
                    cacheWriteTokens: numAttr(attrs, "gen_ai.usage.cache_creation.input_tokens"),
                    reasoningTokens: numAttr(attrs, "gen_ai.usage.reasoning.output_tokens"),
                };
                acc.models[model] = acc.models[model]
                    ? (0, tokens_1.addTokenCounts)(acc.models[model], counts)
                    : counts;
                // Accumulate server-side cost in credits (nano_aiu ÷ 1e9)
                const nanoAiu = attrs["github.copilot.nano_aiu"];
                if ((0, tokens_1.isUsageCount)(nanoAiu)) {
                    acc.modelCosts[model] = (acc.modelCosts[model] ?? 0) + nanoAiu / 1e9;
                }
                else {
                    acc.missingCost = true;
                    acc.partialModelCosts.add(model);
                }
                // Context window utilization from span events (bonus signal).
                // Track the peak (highest used-token count) across all samples so
                // near-capacity events are not silently overwritten by later, lower samples.
                if (Array.isArray(span.events)) {
                    for (const evt of span.events) {
                        const ea = evt.attributes ?? {};
                        const used = ea["github.copilot.current_tokens"];
                        const limit = ea["github.copilot.token_limit"];
                        if (typeof used === "number" && typeof limit === "number" && limit > 0) {
                            if (acc.peakContextWindowSample === null || used > acc.peakContextWindowSample.used) {
                                acc.peakContextWindowSample = { used, limit };
                            }
                        }
                    }
                }
            });
        }
        // Build NormalizedSessions, applying the date predicate and filtering zero-token sessions
        const sessions = [];
        for (const acc of sessionMap.values()) {
            if (!(0, tokens_1.hasTokenData)(acc.models))
                continue;
            if (!isFinite(acc.earliestStartTimeMs))
                continue;
            const startTimeISO = otelTimeToISO([Math.floor(acc.earliestStartTimeMs / 1000), (acc.earliestStartTimeMs % 1000) * 1000000]);
            const localDate = (0, filter_1.utcToLocalDateString)(startTimeISO);
            if (predicate && !predicate(localDate, acc.sessionId))
                continue;
            // Build extended metrics (v1: reasoning tokens + context window)
            const extended = {};
            let totalReasoning = 0;
            for (const t of Object.values(acc.models)) {
                totalReasoning += t.reasoningTokens;
            }
            if (totalReasoning > 0) {
                extended.reasoningTokens = totalReasoning;
            }
            if (acc.peakContextWindowSample !== null) {
                const sample = acc.peakContextWindowSample;
                extended.contextWindow = {
                    usedTokens: sample.used,
                    limitTokens: sample.limit,
                    utilizationRatio: sample.used / sample.limit,
                };
            }
            const hasExtended = extended.reasoningTokens !== undefined || extended.contextWindow !== undefined;
            // Total cost across all models
            const modelCosts = Object.fromEntries(Object.entries(acc.modelCosts).filter(([, cost]) => Number.isFinite(cost) && cost >= 0));
            const totalCost = Object.values(modelCosts).reduce((sum, cost) => sum + cost, 0);
            const hasCost = Object.keys(modelCosts).length > 0 && Number.isFinite(totalCost);
            sessions.push({
                sessionId: acc.sessionId,
                // OTel sessions share a single file; eventsPath points to the otel export
                eventsPath: this.otelPath,
                startTime: startTimeISO,
                models: acc.models,
                chronicleTips: [],
                inProgress: false,
                source: "otel",
                ...(acc.incompleteTokens.input || acc.incompleteTokens.output ? { incompleteTokens: acc.incompleteTokens } : {}),
                ...(Object.values(acc.incompleteModelTokens).some(({ input, output }) => input || output)
                    ? { incompleteModelTokens: acc.incompleteModelTokens }
                    : {}),
                ...(hasCost && acc.missingCost ? { partialCost: true } : {}),
                modelCosts: hasCost ? modelCosts : undefined,
                ...(hasCost && acc.partialModelCosts.size ? { partialModelCosts: [...acc.partialModelCosts] } : {}),
                totalCost: hasCost ? totalCost : undefined,
                costSource: hasCost ? "otel" : undefined,
                extended: hasExtended ? extended : undefined,
            });
        }
        return sessions;
    }
    /** OTel has no in-progress concept — always returns empty array. */
    async loadInProgressSessions() {
        return [];
    }
}
exports.OtelDataSource = OtelDataSource;
/**
 * Returns true if the OTel export file (current or any archive) exists and is non-empty.
 * Used by the auto source-selection logic in index.ts.
 * This ensures that after rotation, we still detect OTel data is available
 * (newly created current file is empty, but .1 has data).
 */
function isOtelAvailable(otelPath, strictReads = false) {
    const filePath = otelPath ?? (0, otel_1.getOtelExportPath)();
    let files;
    try {
        files = (0, otelRotation_1.listOtelFiles)(filePath, fs, strictReads);
    }
    catch (error) {
        if (strictReads)
            throw error;
        return false;
    }
    for (const file of files) {
        try {
            if (fs.statSync(file).size > 0) {
                return true;
            }
        }
        catch (error) {
            if (strictReads)
                throw error;
            // A single file may be mid-rotation or hit a transient fs error;
            // skip it and keep checking the remaining files.
            continue;
        }
    }
    return false;
}
//# sourceMappingURL=otelSource.js.map