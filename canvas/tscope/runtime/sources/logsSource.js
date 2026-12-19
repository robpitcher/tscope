"use strict";
/**
 * LogsDataSource — wraps the existing events.jsonl parser.
 *
 * Discovers all session directories under ~/.copilot/session-state, applies
 * a date predicate to each (via the session.start timestamp), then parses the
 * matching ones with parseEventsFile. Returns NormalizedSession[] with
 * source:"logs", no modelCosts/extended metrics, and totalCost when events
 * include session.shutdown.data.totalNanoAiu.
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
exports.LogsDataSource = void 0;
const fs = __importStar(require("fs"));
const discovery_1 = require("../discovery");
const parser_1 = require("../parser");
const filter_1 = require("../filter");
const FILTER_CONCURRENCY = 16;
const PARSE_CONCURRENCY = 16;
/**
 * Resolve a session's local date string for date filtering.
 * Reads the events.jsonl start time; falls back to file mtime; returns null on failure.
 */
async function resolveSessionLocalDate(ref) {
    const startTime = await (0, parser_1.readSessionStartOrFirstEventTime)(ref.eventsPath);
    if (startTime !== null) {
        return (0, filter_1.utcToLocalDateString)(startTime);
    }
    try {
        const stat = fs.statSync(ref.eventsPath);
        return (0, filter_1.utcToLocalDateString)(stat.mtime.toISOString());
    }
    catch {
        process.stderr.write(`Warning: could not determine date for session ${ref.sessionId} — skipping\n`);
        return null;
    }
}
/** Filter refs concurrently using the date predicate. */
async function filterRefsByDate(refs, predicate, concurrency) {
    if (refs.length === 0)
        return [];
    const keep = new Array(refs.length).fill(false);
    const workerCount = Math.min(Math.max(1, concurrency), refs.length);
    let nextIndex = 0;
    async function worker() {
        while (nextIndex < refs.length) {
            const index = nextIndex;
            nextIndex += 1;
            const ref = refs[index];
            const localDate = await resolveSessionLocalDate(ref);
            if (localDate !== null && predicate(localDate, ref.sessionId)) {
                keep[index] = true;
            }
        }
    }
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    return refs.filter((_, i) => keep[i]);
}
/** Parse session files concurrently using a worker pool, preserving input order. */
async function parseSessionsConcurrently(refs, concurrency, strictReads = false) {
    if (refs.length === 0)
        return [];
    const results = new Array(refs.length);
    const workerCount = Math.min(Math.max(1, concurrency), refs.length);
    let nextIndex = 0;
    async function worker() {
        while (nextIndex < refs.length) {
            const index = nextIndex;
            nextIndex += 1;
            const ref = refs[index];
            try {
                const parsed = await (0, parser_1.parseEventsFile)(ref.sessionId, ref.eventsPath);
                results[index] = { ok: true, ref, parsed };
            }
            catch (err) {
                if (strictReads)
                    throw err;
                process.stderr.write(`Warning: failed to parse session ${ref.sessionId}: ${String(err)}\n`);
                results[index] = { ok: false };
            }
        }
    }
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    return results;
}
class LogsDataSource {
    constructor(sessionStateDir) {
        this.sessionStateDir = sessionStateDir;
    }
    async loadSessions(predicate) {
        const dir = this.sessionStateDir ?? (0, discovery_1.getSessionStateDir)();
        const allRefs = (0, discovery_1.discoverSessions)(dir);
        const filteredRefs = predicate
            ? await filterRefsByDate(allRefs, predicate, FILTER_CONCURRENCY)
            : allRefs;
        const sessions = [];
        const parsed = await parseSessionsConcurrently(filteredRefs, PARSE_CONCURRENCY);
        for (const result of parsed) {
            if (result.ok && !result.parsed.inProgress) {
                sessions.push({ ...result.parsed, source: "logs" });
            }
        }
        return sessions;
    }
    async loadInProgressSessions(predicate) {
        const dir = this.sessionStateDir ?? (0, discovery_1.getSessionStateDir)();
        const allRefs = (0, discovery_1.discoverSessions)(dir);
        const filteredRefs = predicate
            ? await filterRefsByDate(allRefs, predicate, FILTER_CONCURRENCY)
            : allRefs;
        const inProgress = [];
        const parsed = await parseSessionsConcurrently(filteredRefs, PARSE_CONCURRENCY);
        for (const result of parsed) {
            if (result.ok && result.parsed.inProgress) {
                inProgress.push(result.parsed);
            }
        }
        return inProgress;
    }
    /**
     * Load both completed and in-progress sessions in a single pass (more efficient
     * than calling loadSessions + loadInProgressSessions separately, since each
     * would read every qualifying file twice).
     */
    async loadAll(predicate, strictReads = false) {
        const dir = this.sessionStateDir ?? (0, discovery_1.getSessionStateDir)();
        const allRefs = (0, discovery_1.discoverSessions)(dir, undefined, strictReads);
        const filteredRefs = predicate
            ? await filterRefsByDate(allRefs, predicate, FILTER_CONCURRENCY)
            : allRefs;
        const completed = [];
        const inProgress = [];
        const parsed = await parseSessionsConcurrently(filteredRefs, PARSE_CONCURRENCY, strictReads);
        for (const result of parsed) {
            if (!result.ok)
                continue;
            if (result.parsed.inProgress) {
                inProgress.push(result.parsed);
            }
            else {
                completed.push({ ...result.parsed, source: "logs" });
            }
        }
        return { completed, inProgress };
    }
}
exports.LogsDataSource = LogsDataSource;
//# sourceMappingURL=logsSource.js.map