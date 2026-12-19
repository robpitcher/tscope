"use strict";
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
exports.isValidDateString = isValidDateString;
exports.utcToLocalDateString = utcToLocalDateString;
exports.todayLocalDateString = todayLocalDateString;
exports.localDateNDaysAgo = localDateNDaysAgo;
exports.makeDateFilter = makeDateFilter;
exports.makeRangeDateFilter = makeRangeDateFilter;
exports.sortSessionsByRecency = sortSessionsByRecency;
exports.selectMostRecentSessions = selectMostRecentSessions;
const parser_1 = require("./parser");
/**
 * Validates that a string is a well-formed, calendar-valid YYYY-MM-DD date.
 * Rejects malformed strings and impossible dates (e.g. 2026-02-30, 2026-13-01).
 */
function isValidDateString(s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s))
        return false;
    const [year, month, day] = s.split("-").map(Number);
    const d = new Date(year, month - 1, day);
    return (d.getFullYear() === year &&
        d.getMonth() + 1 === month &&
        d.getDate() === day);
}
/**
 * Returns the local date string (YYYY-MM-DD) for a given ISO 8601 UTC timestamp.
 * Uses the system's local timezone.
 */
function utcToLocalDateString(utcIso) {
    const d = new Date(utcIso);
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
}
/**
 * Returns today's local date string (YYYY-MM-DD).
 */
function todayLocalDateString() {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const day = String(now.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
}
/**
 * Returns the local date string (YYYY-MM-DD) for `n` days before today.
 * `n = 0` yields today; `n = 6` yields the date six days ago.
 */
function localDateNDaysAgo(n) {
    const now = new Date();
    now.setDate(now.getDate() - n);
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const day = String(now.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
}
/**
 * Resolves the best-available ISO timestamp for a SessionRef, preferring the
 * session.start (or first event) timestamp from events.jsonl, then falling
 * back to file mtime. Returns null only when neither source is available.
 * Emits a stderr warning on the terminal failure case.
 *
 * Shared by date-filter predicates and recency-based selection so that the
 * two stay in sync about how a session's time is determined.
 */
async function resolveSessionIsoTime(ref) {
    const startTime = await (0, parser_1.readSessionStartOrFirstEventTime)(ref.eventsPath);
    if (startTime !== null) {
        return startTime;
    }
    try {
        const { statSync } = await Promise.resolve().then(() => __importStar(require("fs")));
        const stat = statSync(ref.eventsPath);
        return stat.mtime.toISOString();
    }
    catch {
        process.stderr.write(`Warning: could not determine date for session ${ref.sessionId} — skipping\n`);
        return null;
    }
}
/**
 * Resolves the local date string for a SessionRef, built on top of
 * resolveSessionIsoTime so date filtering and recency selection agree on
 * which timestamp represents a session.
 */
async function resolveSessionLocalDate(ref) {
    const iso = await resolveSessionIsoTime(ref);
    if (iso === null)
        return null;
    return utcToLocalDateString(iso);
}
/**
 * Async date-filter predicate factory.
 * Returns a function that, given a SessionRef, resolves to true if the session
 * started on the given local date.
 *
 * Architecture seam: phase 1 uses "today"; future phases can pass any date string.
 */
function makeDateFilter(localDate) {
    return async (ref) => {
        const sessionDate = await resolveSessionLocalDate(ref);
        if (sessionDate === null)
            return false;
        return sessionDate === localDate;
    };
}
/**
 * Async date-range filter predicate factory (inclusive on both ends).
 * Returns a function that resolves to true if the session's local date falls
 * within [startDate, endDate] inclusive.
 *
 * Precondition: startDate <= endDate (validated by caller).
 */
function makeRangeDateFilter(startDate, endDate) {
    return async (ref) => {
        const sessionDate = await resolveSessionLocalDate(ref);
        if (sessionDate === null)
            return false;
        return sessionDate >= startDate && sessionDate <= endDate;
    };
}
/**
 * Returns a new array sorted by recency: startTime descending (newest first),
 * with deterministic sessionId ascending tie-breaks. Sessions with
 * unparseable startTime values are placed at the end.
 */
function sortSessionsByRecency(sessions) {
    const compareSessionIds = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    return [...sessions].sort((a, b) => {
        const ta = Date.parse(a.startTime);
        const tb = Date.parse(b.startTime);
        const aValid = Number.isFinite(ta);
        const bValid = Number.isFinite(tb);
        if (!aValid && !bValid) {
            return compareSessionIds(a.sessionId, b.sessionId);
        }
        if (!aValid)
            return 1;
        if (!bValid)
            return -1;
        if (tb !== ta)
            return tb - ta;
        return compareSessionIds(a.sessionId, b.sessionId);
    });
}
/**
 * Returns the `max` most recent ParsedSessions ordered by startTime
 * descending (most recent first). Ties (and sessions with unparseable
 * startTimes) are broken deterministically by sessionId ascending so output
 * is stable across runs.
 *
 * Pure and synchronous — caller is expected to pre-filter to the set of
 * sessions that should count toward the limit (e.g. those with token data).
 */
function selectMostRecentSessions(sessions, max) {
    if (max <= 0 || sessions.length === 0)
        return [];
    return sortSessionsByRecency(sessions).slice(0, max);
}
//# sourceMappingURL=filter.js.map