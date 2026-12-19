import { filterRecentSessions, repositoryKey, sortRecentSessions, totalTokens } from "./recent-sessions.mjs";

const current = document.getElementById("current");
const recent = document.getElementById("recent");
const refresh = document.getElementById("refresh");
const recentControls = document.getElementById("recent-controls");
const search = document.getElementById("session-search");
const repositoryFilter = document.getElementById("session-repository");
const sort = document.getElementById("session-sort");
const clearFilters = document.getElementById("clear-filters");
const status = document.getElementById("status");
const usage = document.getElementById("usage");
const integer = new Intl.NumberFormat();
const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
const decimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 9 });
const creditTenths = new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });
const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
let view = "current";
let pending;
let recentUsage;

function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
}

const format = (value, formatter) => value === null ? "Unavailable" : formatter.format(value);

function fields(entries, className) {
    const list = element("dl", undefined, className);
    for (const [label, value, tone, note] of entries) {
        const pair = element("div");
        pair.append(element("dt", label), element("dd", value, tone));
        if (note) pair.append(element("dd", note, "note"));
        list.append(pair);
    }
    return list;
}

function freshInput({ input, cacheRead, cacheWrite }) {
    const fresh = input === null ? -1 : input - cacheRead - cacheWrite;
    return fresh >= 0 ? fresh : null;
}

function metrics(model, creditFormat = decimal) {
    const { input, output, aiCredits, partial, cacheRead, cacheWrite } = model;
    const entries = [
        ["Input tokens", format(input, integer)],
        ["Output tokens", format(output, integer)],
    ];
    if (cacheRead !== undefined) {
        entries.push(
            ["Fresh input", format(freshInput(model), integer)],
            ["Cache read", integer.format(cacheRead)],
            ["Cache write", integer.format(cacheWrite)],
            ["Cached input", input > 0 && cacheRead <= input ? percent.format(cacheRead / input) : "Unavailable"],
        );
    }
    entries.push([partial ? "AI credits (partial)" : "AI credits", format(aiCredits, creditFormat), "credits"]);
    return fields(entries, "metrics");
}

function panel(title) {
    const section = element("section", undefined, "panel");
    section.append(element("h2", title));
    return section;
}

function renderCurrent(data) {
    const tokens = totalTokens(data);
    usage.append(fields([
        ["AI credits", format(data.aiCredits, creditTenths), "credits", data.partial ? "Reported subtotal" : null],
        ["Total tokens", format(tokens, compact), "tokens", tokens === null ? null : `${integer.format(tokens)} tokens`],
        ["Input tokens", format(data.input, integer)],
        ["Output tokens", format(data.output, integer), "output"],
    ], "summary"));

    const chart = panel("Token usage by model");
    appendModelUsage(chart, data.models);
    usage.append(chart);
}

function appendModelUsage(container, models, isRecent = false) {
    if (!models.length) {
        container.append(element("p", "No model usage recorded yet.", "empty"));
        return;
    }

    const segments = isRecent
        ? [["Fresh input", "tokens"], ["Cache read", "cache-read"], ["Cache write", "cache-write"], ["Output tokens", "output"]]
        : [["Input tokens", "tokens"], ["Output tokens", "output"]];
    const legend = element("div", undefined, "legend");
    legend.append(...segments.map(([label, tone]) => element("span", label, tone)));
    const list = element("ul", undefined, "models");
    list.setAttribute("role", "list");
    const max = Math.max(1, ...models.map((model) => totalTokens(model) ?? 0));
    for (const model of models) {
        const row = element("li");
        row.append(element("strong", model.name));
        const fresh = isRecent ? freshInput(model) : model.input;
        if (totalTokens(model) !== null && fresh !== null) {
            const track = element("div", undefined, "track");
            track.setAttribute("aria-hidden", "true");
            const values = isRecent ? [fresh, model.cacheRead, model.cacheWrite, model.output] : [model.input, model.output];
            for (const [index, value] of values.entries()) {
                const [label, tone] = segments[index];
                const bar = element("span", undefined, tone);
                bar.title = `${label}: ${integer.format(value)}`;
                bar.style.width = `${value / max * 100}%`;
                track.append(bar);
            }
            row.append(track);
        }
        row.append(metrics(model, isRecent ? creditTenths : decimal));
        list.append(row);
    }
    container.append(legend, list);
}

function sessionDetails(session) {
    const disclosure = element("details", undefined, "session-details");
    const summary = element("summary", "Usage details");
    summary.setAttribute("aria-label", `Usage details for ${session.name}`);
    const body = element("div", undefined, "detail-body");
    body.append(element("h4", "Token usage by model"));
    appendModelUsage(body, session.models, true);
    disclosure.append(summary, body);
    return disclosure;
}

function sumReported(values) {
    const known = values.filter((value) => value !== null);
    return known.length ? known.reduce((sum, value) => sum + value, 0) : null;
}

function renderRecent(sessions, sortOrder) {
    const counts = sessions.map(totalTokens);
    const tokens = sumReported(counts);
    const credits = sumReported(sessions.map(({ aiCredits }) => aiCredits));
    const incompleteCredits = sessions.some(({ aiCredits, partial }) => aiCredits === null || partial);
    usage.append(fields([
        ["Total credits", format(credits, creditTenths), "credits",
            credits !== null && incompleteCredits ? "Reported subtotal" : null],
        ["Total tokens", format(tokens, compact), "tokens", tokens === null ? null :
            `${integer.format(tokens)} ${counts.includes(null) ? "reported tokens" : "tokens"}`],
        ["Sessions", integer.format(sessions.length)],
    ], "summary"));

    const cards = new Map();
    const chart = panel("Tokens over time");
    if (tokens === null) {
        chart.append(element("p", "Token totals are unavailable for these sessions.", "empty"));
    } else {
        const timeline = element("ol", undefined, "timeline");
        timeline.setAttribute("role", "list");
        timeline.setAttribute("aria-label", "Sessions, oldest to newest");
        const max = Math.max(1, ...counts.map((count) => count ?? 0));
        for (const session of [...sessions].reverse()) {
            const count = totalTokens(session);
            const column = element("li");
            const label = `${session.name}: ${count === null ? "token total unavailable" : `${integer.format(count)} tokens`}`;
            const jump = element("button");
            jump.type = "button";
            jump.title = label;
            jump.setAttribute("aria-label", `Jump to session ${label}`);
            jump.addEventListener("click", () => {
                const card = cards.get(session);
                card.focus({ preventScroll: true });
                card.scrollIntoView({ block: "start" });
            });
            const bar = element("span", undefined, count === null ? "missing" : undefined);
            if (count !== null) bar.style.height = `${count / max * 100}%`;
            jump.append(bar);
            column.append(jump);
            timeline.append(column);
        }
        const note = "Oldest to newest · Select a bar to jump to its session";
        chart.append(timeline, element("p", counts.includes(null)
            ? `${note} · Gray marks unavailable totals`
            : note, "note"));
    }
    usage.append(chart);

    const list = element("ul", undefined, "sessions");
    list.setAttribute("role", "list");
    list.setAttribute("aria-label", "Recent sessions");
    for (const session of sortRecentSessions(sessions, sortOrder)) {
        const row = element("li", undefined, "panel");
        row.tabIndex = -1;
        cards.set(session, row);
        row.append(element("h3", session.name));
        const timestamp = Date.parse(session.startedAt);
        const detail = [Number.isFinite(timestamp) ? date.format(timestamp) : null, session.repository]
            .filter(Boolean).join(" · ");
        if (detail) row.append(element("p", detail, "meta"));
        row.append(metrics(session, creditTenths), sessionDetails(session));
        list.append(row);
    }
    usage.append(list);
}

function updateRepositoryOptions(sessions) {
    const selection = repositoryFilter.value;
    const repositories = new Map(sessions.map(({ repository }) =>
        [repositoryKey(repository), repository ?? "No repository"]));
    if (selection && !repositories.has(selection)) {
        // Keep an active filter if its repository drops out of the recent window.
        repositories.set(selection, repositoryFilter.selectedOptions[0].textContent);
    }
    const options = [...repositories].sort(([, a], [, b]) => a.localeCompare(b))
        .map(([key, label]) => new Option(label, key));
    repositoryFilter.replaceChildren(new Option("All repositories", ""), ...options);
    repositoryFilter.value = selection;
}

function renderRecentResults() {
    if (!recentUsage) return;
    const { sessions, updatedAt } = recentUsage;
    const query = search.value;
    const repository = repositoryFilter.value;
    const matches = filterRecentSessions(sessions, { query, repository });
    clearFilters.disabled = !query && !repository;
    usage.replaceChildren();
    if (matches.length) {
        renderRecent(matches, sort.value);
    } else {
        const message = sessions.length
            ? "No sessions match your filters. Clear filters to see all recent sessions."
            : "No recent sessions with usage were found on this host.";
        usage.append(element("p", message, "panel empty"));
    }
    status.textContent = `Showing ${integer.format(matches.length)} of ${integer.format(sessions.length)} recent sessions · Updated ${date.format(updatedAt)}`;
}

async function load(next) {
    pending?.abort();
    const controller = new AbortController();
    pending = controller;
    view = next;
    current.setAttribute("aria-pressed", String(view === "current"));
    recent.setAttribute("aria-pressed", String(view === "recent"));
    refresh.disabled = true;
    recentUsage = undefined;
    recentControls.hidden = true;
    usage.replaceChildren();
    status.textContent = view === "current" ? "Loading current usage..." : "Loading recent sessions...";

    try {
        const response = await fetch(view, { signal: controller.signal });
        const data = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok) throw new Error(data.error || "Usage could not be loaded.");
        if (view === "current") {
            renderCurrent(data);
            status.textContent = `Updated ${date.format(new Date())} · Copilot session`;
        } else {
            recentUsage = { sessions: data.sessions, updatedAt: new Date() };
            updateRepositoryOptions(data.sessions);
            renderRecentResults();
            recentControls.hidden = !data.sessions.length;
        }
    } catch (error) {
        if (!controller.signal.aborted) {
            usage.replaceChildren();
            status.textContent = error instanceof Error && error.message
                ? `Could not load usage: ${error.message}`
                : "Could not load usage. Try Refresh.";
        }
    } finally {
        if (pending === controller) {
            pending = undefined;
            refresh.disabled = false;
        }
    }
}

current.addEventListener("click", () => { if (view !== "current") void load("current"); });
recent.addEventListener("click", () => { if (view !== "recent") void load("recent"); });
refresh.addEventListener("click", () => { void load(view); });
search.addEventListener("input", renderRecentResults);
repositoryFilter.addEventListener("change", renderRecentResults);
sort.addEventListener("change", renderRecentResults);
clearFilters.addEventListener("click", () => {
    search.value = "";
    repositoryFilter.value = "";
    search.focus();
    renderRecentResults();
});
void load("current");
