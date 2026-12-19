import { getSessionStateDir } from "../discovery";
import { selectMostRecentSessions } from "../filter";
import { maybeAutoRotate } from "../otelRotation";
import { hasTokenData } from "../tokens";
import { SessionDatePredicate } from "../types";
import { enrichSessionsWithWorkspace } from "../workspace";
import { LogsDataSource } from "./logsSource";
import { mergeSessions } from "./merge";
import { isOtelAvailable, OtelDataSource } from "./otelSource";

export async function loadAutoSessions(
  sessionStateDir: string,
  predicate?: SessionDatePredicate,
  options: { rotateOtel?: boolean; onLogsFallback?: () => void; strictReads?: boolean } = {},
) {
  const logs = new LogsDataSource(sessionStateDir);
  if (!isOtelAvailable(undefined, options.strictReads)) {
    options.onLogsFallback?.();
    return { ...await logs.loadAll(predicate, options.strictReads), otelAvailable: false };
  }

  if (options.rotateOtel) maybeAutoRotate();
  const otel = new OtelDataSource(undefined, options.strictReads);
  const [otelSessions, { completed, inProgress }] = await Promise.all([
    otel.loadSessions(predicate),
    logs.loadAll(predicate, options.strictReads),
  ]);
  return { completed: mergeSessions(otelSessions, completed), inProgress, otelAvailable: true };
}

export async function loadRecentSessions(limit: number) {
  const sessionStateDir = getSessionStateDir();
  const { completed } = await loadAutoSessions(sessionStateDir, undefined, { strictReads: true });
  const recent = selectMostRecentSessions(completed.filter((session) => hasTokenData(session.models)), limit);
  return enrichSessionsWithWorkspace(recent, sessionStateDir);
}
