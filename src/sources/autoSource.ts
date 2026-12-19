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
  options: { rotateOtel?: boolean; onLogsFallback?: () => void } = {},
) {
  const logs = new LogsDataSource(sessionStateDir);
  if (!isOtelAvailable()) {
    options.onLogsFallback?.();
    return { ...await logs.loadAll(predicate), otelAvailable: false };
  }

  if (options.rotateOtel) maybeAutoRotate();
  const otel = new OtelDataSource();
  const [otelSessions, { completed, inProgress }] = await Promise.all([
    otel.loadSessions(predicate),
    logs.loadAll(predicate),
  ]);
  return { completed: mergeSessions(otelSessions, completed), inProgress, otelAvailable: true };
}

export async function loadRecentSessions(limit: number) {
  const sessionStateDir = getSessionStateDir();
  const { completed } = await loadAutoSessions(sessionStateDir);
  const recent = selectMostRecentSessions(completed.filter((session) => hasTokenData(session.models)), limit);
  return enrichSessionsWithWorkspace(recent, sessionStateDir);
}
