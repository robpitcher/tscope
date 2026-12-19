const current = document.getElementById("current");
const recent = document.getElementById("recent");
const refresh = document.getElementById("refresh");
const status = document.getElementById("status");
const usage = document.getElementById("usage");
const integer = new Intl.NumberFormat();
const decimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 9 });
const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
let view = "current";
let pending;

function element(tag, text) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
}

function metrics({ input, output, aiCredits, partial }) {
    const list = element("dl");
    const format = (value, formatter) => value === null ? "Unavailable" : formatter.format(value);
    const fields = [
        ["Input tokens", format(input, integer)],
        ["Output tokens", format(output, integer)],
        [partial ? "AI credits (partial)" : "AI credits", format(aiCredits, decimal)],
    ];
    for (const [label, value] of fields) {
        const pair = element("div");
        pair.append(element("dt", label), element("dd", value));
        list.append(pair);
    }
    return list;
}

function rows(items, metadata) {
    const list = element("ul");
    list.setAttribute("role", "list");
    for (const item of items) {
        const row = element("li");
        row.append(element("strong", item.name));
        const detail = metadata?.(item);
        if (detail) {
            const line = element("p", detail);
            line.className = "meta";
            row.append(line);
        }
        row.append(metrics(item));
        list.append(row);
    }
    return list;
}

function renderCurrent(data) {
    const totals = metrics(data);
    totals.id = "totals";
    usage.append(totals, element("h2", "By model"));
    usage.append(data.models.length ? rows(data.models) : element("p", "No model usage recorded yet."));
}

function renderRecent({ sessions }) {
    usage.append(sessions.length ? rows(sessions, ({ repository, startedAt }) => {
        const timestamp = Date.parse(startedAt);
        return [Number.isFinite(timestamp) ? date.format(timestamp) : null, repository].filter(Boolean).join(" · ");
    }) : element("p", "No recent sessions with usage were found on this host."));
}

async function load(next) {
    pending?.abort();
    const controller = new AbortController();
    pending = controller;
    view = next;
    current.setAttribute("aria-pressed", String(view === "current"));
    recent.setAttribute("aria-pressed", String(view === "recent"));
    refresh.disabled = true;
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
            renderRecent(data);
            status.textContent = `Updated ${date.format(new Date())} · ${integer.format(data.sessions.length)} recent sessions`;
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
void load("current");
