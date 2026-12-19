"use strict";
/**
 * Merge helpers for combining OTel and log-parser sessions into a single
 * unified NormalizedSession[].
 *
 * Dedup rule: if a session ID appears in both sources, OTel remains the base
 * record for tokens and extended detail, while the log record enriches exact
 * shutdown metrics and message-derived Chronicle insights.
 *
 * These helpers are stateless pure functions; all IO is the caller's
 * responsibility.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.mergeSessions = mergeSessions;
exports.computeSourceCoverage = computeSourceCoverage;
exports.computeReportSource = computeReportSource;
/**
 * Merge OTel and log-parser sessions into a single unified array.
 * OTel sessions remain the primary record on overlap. Log shutdown metrics
 * take priority for total/per-model credits and API duration when available,
 * and Chronicle tips come from the log because OTel has no message content.
 */
function mergeSessions(otelSessions, logsSessions) {
    const logsById = new Map(logsSessions.map((session) => [session.sessionId, session]));
    const otelIds = new Set(otelSessions.map((session) => session.sessionId));
    const mergedOtel = otelSessions.map((otel) => {
        const logs = logsById.get(otel.sessionId);
        if (!logs)
            return otel;
        const totalCost = logs.totalCost ?? otel.totalCost;
        const costSource = logs.totalCost !== undefined ? "logs" : otel.costSource;
        const partialCost = logs.totalCost !== undefined ? logs.partialCost : otel.partialCost;
        const modelCostSource = logs.modelCosts !== undefined ? logs : otel;
        const preferredModelCosts = modelCostSource.modelCosts;
        const modelCosts = costsReconcile(totalCost, preferredModelCosts)
            ? preferredModelCosts
            : undefined;
        return {
            ...otel,
            chronicleTips: [...logs.chronicleTips],
            ...(totalCost !== undefined ? { totalCost } : {}),
            ...(costSource !== undefined ? { costSource } : {}),
            ...(partialCost !== undefined || otel.partialCost !== undefined ? { partialCost } : {}),
            ...(modelCosts !== undefined ? { modelCosts: { ...modelCosts } } : { modelCosts: undefined }),
            ...(modelCostSource.partialModelCosts !== undefined || otel.partialModelCosts !== undefined
                ? { partialModelCosts: modelCosts && modelCostSource.partialModelCosts }
                : {}),
            ...(logs.apiDurationMs !== undefined
                ? {
                    apiDurationMs: logs.apiDurationMs,
                    apiDurationSource: logs.apiDurationSource ?? "logs",
                }
                : {}),
        };
    });
    const uniqueLogsSessions = logsSessions.filter((session) => !otelIds.has(session.sessionId));
    return [...mergedOtel, ...uniqueLogsSessions];
}
function costsReconcile(totalCost, modelCosts) {
    if (!modelCosts || Object.keys(modelCosts).length === 0)
        return false;
    if (totalCost === undefined)
        return true;
    const modelTotal = Object.values(modelCosts).reduce((sum, cost) => sum + cost, 0);
    return Math.abs(modelTotal - totalCost) <= 1e-9;
}
/**
 * Compute per-source session counts and cost-availability from a merged
 * session array (typically the final report sessions after any --max slice).
 */
function computeSourceCoverage(sessions) {
    let otelCount = 0;
    let logsCount = 0;
    for (const s of sessions) {
        if (s.source === "otel")
            otelCount++;
        else
            logsCount++;
    }
    const sessionsWithCost = sessions.filter((session) => session.totalCost !== undefined).length;
    const costCoverage = sessions.length > 0 && sessionsWithCost === sessions.length
        ? "all"
        : sessionsWithCost > 0
            ? "partial"
            : "none";
    return { otelCount, logsCount, costCoverage };
}
/**
 * Derive the report-level source label from a coverage object.
 * "mixed" when both sources contributed sessions; falls back to the
 * dominant source, or "logs" when the report is empty.
 */
function computeReportSource(coverage) {
    if (coverage.otelCount > 0 && coverage.logsCount > 0)
        return "mixed";
    if (coverage.otelCount > 0)
        return "otel";
    return "logs";
}
//# sourceMappingURL=merge.js.map