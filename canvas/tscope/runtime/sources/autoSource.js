"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.loadAutoSessions = loadAutoSessions;
exports.loadRecentSessions = loadRecentSessions;
const discovery_1 = require("../discovery");
const filter_1 = require("../filter");
const otelRotation_1 = require("../otelRotation");
const tokens_1 = require("../tokens");
const workspace_1 = require("../workspace");
const logsSource_1 = require("./logsSource");
const merge_1 = require("./merge");
const otelSource_1 = require("./otelSource");
async function loadAutoSessions(sessionStateDir, predicate, options = {}) {
    const logs = new logsSource_1.LogsDataSource(sessionStateDir);
    if (!(0, otelSource_1.isOtelAvailable)(undefined, options.strictReads)) {
        options.onLogsFallback?.();
        return { ...await logs.loadAll(predicate, options.strictReads), otelAvailable: false };
    }
    if (options.rotateOtel)
        (0, otelRotation_1.maybeAutoRotate)();
    const otel = new otelSource_1.OtelDataSource(undefined, options.strictReads);
    const [otelSessions, { completed, inProgress }] = await Promise.all([
        otel.loadSessions(predicate),
        logs.loadAll(predicate, options.strictReads),
    ]);
    return { completed: (0, merge_1.mergeSessions)(otelSessions, completed), inProgress, otelAvailable: true };
}
async function loadRecentSessions(limit) {
    const sessionStateDir = (0, discovery_1.getSessionStateDir)();
    const { completed } = await loadAutoSessions(sessionStateDir, undefined, { strictReads: true });
    const recent = (0, filter_1.selectMostRecentSessions)(completed.filter((session) => (0, tokens_1.hasTokenData)(session.models)), limit);
    return (0, workspace_1.enrichSessionsWithWorkspace)(recent, sessionStateDir);
}
//# sourceMappingURL=autoSource.js.map