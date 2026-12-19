import { ParsedSession, InProgressSession, Session, TokenCounts, ChronicleTip } from "./types";
import { addTokenCounts, isUsageCount } from "./tokens";
import { readJsonlFile } from "./jsonlReader";

interface RawUserMessage {
  type: "user.message";
  data?: {
    content?: string;
    interactionId?: string;
  };
  timestamp?: string;
}

interface RawAssistantMessage {
  type: "assistant.message";
  data?: {
    content?: string;
    interactionId?: string;
  };
  timestamp?: string;
}

interface RawSessionStart {
  type: "session.start";
  data: {
    sessionId?: string;
    startTime?: string;
  };
  timestamp?: string;
}

interface RawModelUsage {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  reasoningTokens?: number;
}

interface RawModelMetrics {
  usage?: RawModelUsage;
  totalNanoAiu?: number;
  aiCreditsStatus?: "complete" | "partial" | "unavailable";
}

interface RawSessionShutdown {
  type: "session.shutdown";
  data: {
    sessionStartTime?: number;
    modelMetrics?: Record<string, RawModelMetrics>;
    totalApiDurationMs?: number;
    totalNanoAiu?: number;
    aiCreditsStatus?: "complete" | "partial" | "unavailable";
  };
  timestamp?: string;
}

type RawEvent = RawSessionStart | RawSessionShutdown | RawUserMessage | RawAssistantMessage | { type: string };

/** A detected /chronicle command invocation, pending its assistant response */
interface ChronicleInvocation {
  variant: "tips" | "cost-tips";
  timestamp: string;
  interactionId: string;
}

/**
 * Match a /chronicle tips or /chronicle cost-tips command. Returns the variant
 * or null. "cost-tips" is tried first so it isn't shadowed by "tips".
 */
function matchChronicleCommand(content: string): "tips" | "cost-tips" | null {
  const m = content.trim().match(/^\/chronicle\s+(cost-tips|tips)\s*$/);
  return m ? (m[1] as "tips" | "cost-tips") : null;
}

/**
 * Build the chronological list of chronicle tips by pairing each detected
 * invocation with the last non-empty assistant message that shares its
 * interactionId (the final rendered tips, after any tool/intermediate turns).
 */
function buildChronicleTips(
  invocations: ChronicleInvocation[],
  lastAssistantByInteraction: Map<string, string>
): ChronicleTip[] {
  const tips: ChronicleTip[] = [];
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
function parseLine(line: string): RawEvent | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  try {
    const obj = JSON.parse(trimmed) as unknown;
    if (typeof obj === "object" && obj !== null && "type" in obj) {
      return obj as RawEvent;
    }
    return null;
  } catch {
    return null;
  }
}

/** Extract a normalized TokenCounts from raw model usage */
function extractTokenCounts(raw: RawModelUsage | undefined): TokenCounts {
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
export async function parseEventsFile(
  sessionId: string,
  eventsPath: string
): Promise<Session> {
  let startEvent: RawSessionStart | null = null;

  // Use a container to hold mutable scan results so TypeScript control flow
  // doesn't narrow variables to `never` after the async scan completes.
  const scanResult: {
    startEvent: RawSessionStart | null;
    shutdownEvents: RawSessionShutdown[];
    chronicleInvocations: ChronicleInvocation[];
    chronicleInteractionIds: Set<string>;
    lastAssistantByInteraction: Map<string, string>;
  } = {
    startEvent: null,
    shutdownEvents: [],
    chronicleInvocations: [],
    chronicleInteractionIds: new Set<string>(),
    lastAssistantByInteraction: new Map<string, string>(),
  };

  await readJsonlFile(eventsPath, (line) => {
    const event = parseLine(line);
    if (!event) return;

    if (event.type === "session.start" && scanResult.startEvent === null) {
      scanResult.startEvent = event as RawSessionStart;
    }

    if (event.type === "session.shutdown") {
      scanResult.shutdownEvents.push(event as RawSessionShutdown);
    }

    if (event.type === "user.message") {
      const um = event as RawUserMessage;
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
      const am = event as RawAssistantMessage;
      const interactionId = am.data?.interactionId;
      const content = am.data?.content;
      if (
        typeof interactionId === "string" &&
        scanResult.chronicleInteractionIds.has(interactionId) &&
        typeof content === "string" &&
        content.trim() !== ""
      ) {
        // Last non-empty assistant message for a chronicle interaction wins
        // (the final rendered tips). The command always precedes its response,
        // so its interactionId is already registered by this point.
        scanResult.lastAssistantByInteraction.set(interactionId, content);
      }
    }
  });

  startEvent = scanResult.startEvent;
  const shutdownEvents = scanResult.shutdownEvents;

  const chronicleTips = buildChronicleTips(
    scanResult.chronicleInvocations,
    scanResult.lastAssistantByInteraction
  );

  // Determine start time
  const startTime: string | undefined =
    startEvent?.data?.startTime ??
    startEvent?.timestamp ??
    undefined;

  if (shutdownEvents.length === 0) {
    // Session is in-progress — no shutdown event found
    const inProgress: InProgressSession = {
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
  const models: Record<string, TokenCounts> = {};
  const modelNanoAiu: Record<string, number> = {};
  const partialModelCosts = new Set<string>();
  // Cumulative API call time across runs. `totalApiDurationMs` is per-run
  // (each shutdown reports only that run's compute time), so summing gives
  // total compute time across resumed runs. Undefined if no shutdown
  // reported the field (e.g., older CLI versions).
  let apiDurationMs: number | undefined = undefined;
  let totalNanoAiu: number | undefined = undefined;
  const incompleteTokens = { input: false, output: false };
  const incompleteModelTokens: NonNullable<ParsedSession["incompleteModelTokens"]> = {};
  let missingCost = false;

  for (const shutdown of shutdownEvents) {
    const rawMetrics = shutdown.data?.modelMetrics;
    if (!rawMetrics || typeof rawMetrics !== "object") {
      incompleteTokens.input = incompleteTokens.output = true;
    }
    for (const [modelName, metrics] of Object.entries(rawMetrics ?? {})) {
      if (typeof modelName === "string" && metrics && typeof metrics === "object") {
        const modelIncomplete = incompleteModelTokens[modelName] ??= { input: false, output: false };
        modelIncomplete.input ||= !isUsageCount(metrics.usage?.inputTokens);
        modelIncomplete.output ||= !isUsageCount(metrics.usage?.outputTokens);
        incompleteTokens.input ||= modelIncomplete.input;
        incompleteTokens.output ||= modelIncomplete.output;
        const counts = extractTokenCounts(metrics.usage);
        models[modelName] = models[modelName]
          ? addTokenCounts(models[modelName], counts)
          : counts;
        const modelCost = metrics.totalNanoAiu;
        if (metrics.aiCreditsStatus !== "unavailable" && isUsageCount(modelCost)) {
          modelNanoAiu[modelName] = (modelNanoAiu[modelName] ?? 0) + modelCost;
          if (metrics.aiCreditsStatus === "partial") partialModelCosts.add(modelName);
        } else {
          partialModelCosts.add(modelName);
        }
      } else {
        incompleteTokens.input = incompleteTokens.output = true;
      }
    }
    const runDuration = shutdown.data?.totalApiDurationMs;
    if (typeof runDuration === "number" && isFinite(runDuration) && runDuration >= 0) {
      apiDurationMs = (apiDurationMs ?? 0) + runDuration;
    }
    const runNanoAiu = shutdown.data?.totalNanoAiu;
    const status = shutdown.data?.aiCreditsStatus;
    if (status !== "unavailable" && isUsageCount(runNanoAiu)) {
      totalNanoAiu = (totalNanoAiu ?? 0) + runNanoAiu;
      missingCost ||= status === "partial";
    } else {
      missingCost = true;
    }
  }

  const totalCost = totalNanoAiu !== undefined ? totalNanoAiu / 1e9 : undefined;
  const modelCosts = Object.fromEntries(
    Object.entries(modelNanoAiu).map(([model, nanoAiu]) => [model, nanoAiu / 1e9])
  );
  const modelCostTotal = Object.values(modelCosts).reduce((sum, cost) => sum + cost, 0);
  const hasModelCosts =
    Object.keys(modelCosts).length > 0 &&
    (totalCost === undefined || Math.abs(modelCostTotal - totalCost) <= 1e-9);

  const session: ParsedSession = {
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
    ...(apiDurationMs !== undefined ? { apiDurationSource: "logs" as const } : {}),
    ...(totalCost !== undefined ? { totalCost } : {}),
    ...(totalCost !== undefined ? { costSource: "logs" as const } : {}),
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
export async function readSessionStartOrFirstEventTime(
  eventsPath: string
): Promise<string | null> {
  let startTime: string | null = null;
  let firstEventTime: string | null = null;

  try {
    await readJsonlFile(eventsPath, (line, control) => {
      if (startTime !== null) return;
      const event = parseLine(line);
      if (!event) return;

      if (event.type === "session.start") {
        const se = event as RawSessionStart;
        startTime = se.data?.startTime ?? se.timestamp ?? null;
        if (startTime !== null) {
          control.stop();
        }
        return;
      }

      if (firstEventTime === null) {
        const ts = (event as { timestamp?: string }).timestamp;
        if (typeof ts === "string") firstEventTime = ts;
      }
    });
  } catch {
    return null;
  }

  return startTime ?? firstEventTime;
}
