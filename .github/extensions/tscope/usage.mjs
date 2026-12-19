import { access } from "node:fs/promises";
import { missingSourceMessage, recentSource } from "./recent-source.mjs";

export class UsageError extends Error {}

function reported(value) {
    return Number.isFinite(value) && value >= 0 ? value : null;
}

function credits(nano, status) {
    const count = status === "unavailable" ? null : reported(nano);
    return count === null ? null : count / 1e9;
}

function sum(models, key) {
    return models.some((model) => model[key] === null)
        ? null
        : models.reduce((total, model) => total + model[key], 0);
}

export function currentUsage(metrics) {
    if (!metrics?.modelMetrics || typeof metrics.modelMetrics !== "object") {
        throw new UsageError("Copilot did not provide running usage metrics.");
    }
    const models = Object.entries(metrics.modelMetrics).map(([name, metric]) => ({
        name,
        input: reported(metric?.usage?.inputTokens),
        output: reported(metric?.usage?.outputTokens),
        aiCredits: credits(metric?.totalNanoAiu, metric?.aiCreditsStatus),
        partial: metric?.aiCreditsStatus === "partial",
    }));
    return {
        input: sum(models, "input"),
        output: sum(models, "output"),
        aiCredits: credits(metrics.totalNanoAiu, metrics.aiCreditsStatus),
        partial: metrics.aiCreditsStatus === "partial",
        models,
    };
}

export async function loadRecentUsage() {
    try {
        await access(recentSource);
    } catch (error) {
        if (error.code !== "ENOENT") throw error;
        throw new UsageError(missingSourceMessage);
    }
    const { loadRecentSessions } = await import(recentSource.href);
    const sessions = await loadRecentSessions(20);
    return {
        sessions: sessions.map((session) => {
            const models = Object.values(session.models);
            const { input: missingInput, output: missingOutput } = session.incompleteTokens ?? {};
            return {
                name: session.sessionName || `Session ${session.sessionId.slice(0, 8)}`,
                repository: session.repository ?? null,
                startedAt: session.startTime,
                input: missingInput ? null : models.reduce((total, model) => total + model.inputTokens, 0),
                output: missingOutput ? null : models.reduce((total, model) => total + model.outputTokens, 0),
                aiCredits: reported(session.totalCost),
                ...(session.partialCost ? { partial: true } : {}),
                models: Object.entries(session.models).map(([name, tokens]) => {
                    const modelIncomplete = session.incompleteModelTokens?.[name] ?? {};
                    const aiCredits = reported(session.modelCosts && Object.hasOwn(session.modelCosts, name)
                        ? session.modelCosts[name] : undefined);
                    return {
                        name,
                        input: modelIncomplete.input ? null : tokens.inputTokens,
                        output: modelIncomplete.output ? null : tokens.outputTokens,
                        cacheRead: tokens.cacheReadTokens,
                        cacheWrite: tokens.cacheWriteTokens,
                        aiCredits,
                        partial: aiCredits !== null ? session.partialModelCosts?.includes(name) || undefined : undefined,
                    };
                }),
            };
        }),
    };
}
