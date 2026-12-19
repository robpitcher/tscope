import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createCanvas, joinSession } from "@microsoft/copilot-sdk/extension";
import manifest from "./extension.json" with { type: "json" };
import { currentUsage, loadRecentUsage, UsageError } from "./usage.mjs";

const [declaration] = manifest.canvases;
const servers = new Map();

function send(response, status, type, body) {
    response.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
    response.end(body);
}

async function startServer(session) {
    const [html, script, recentSessionsScript] = await Promise.all([
        readFile(new URL("./canvas.html", import.meta.url)),
        readFile(new URL("./canvas.mjs", import.meta.url)),
        readFile(new URL("./recent-sessions.mjs", import.meta.url)),
    ]);
    // Loopback is shared with other local pages and processes. Require an
    // unguessable instance URL even for read-only usage data.
    const prefix = `/${randomBytes(24).toString("hex")}/`;
    const server = createServer(async (request, response) => {
        response.setHeader("Referrer-Policy", "no-referrer");
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.setHeader("Content-Security-Policy",
            "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'");

        if (request.method === "GET") {
            switch (request.url) {
                case prefix:
                    return send(response, 200, "text/html; charset=utf-8", html);
                case `${prefix}canvas.mjs`:
                    return send(response, 200, "text/javascript; charset=utf-8", script);
                case `${prefix}recent-sessions.mjs`:
                    return send(response, 200, "text/javascript; charset=utf-8", recentSessionsScript);
                case `${prefix}current`:
                case `${prefix}recent`: {
                    const current = request.url.endsWith("/current");
                    try {
                        const data = current
                            ? currentUsage(await session.rpc.usage.getMetrics())
                            : await loadRecentUsage();
                        return send(response, 200, "application/json", JSON.stringify(data));
                    } catch (error) {
                        console.error("tscope usage endpoint failed:", error.code ?? error.name);
                        const message = error instanceof UsageError
                            ? error.message
                            : current
                                ? "Copilot could not read running usage. Try Refresh."
                                : "tscope could not read recent usage. Check access to the session and telemetry files on this host, then try Refresh.";
                        return send(response, 503, "application/json", JSON.stringify({ error: message }));
                    }
                }
            }
        }
        send(response, 404, "text/plain; charset=utf-8", "Not found");
    });
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
            server.removeListener("error", reject);
            resolve();
        });
    });
    return { server, url: `http://127.0.0.1:${server.address().port}${prefix}` };
}

await joinSession({
    canvases: { definitions: [
        createCanvas({
            ...declaration,
            open: async ({ instanceId, session }) => {
                let pending = servers.get(instanceId);
                if (!pending) {
                    pending = startServer(session);
                    servers.set(instanceId, pending);
                }
                try {
                    const { url } = await pending;
                    return { title: declaration.displayName, url };
                } catch (error) {
                    if (servers.get(instanceId) === pending) servers.delete(instanceId);
                    throw error;
                }
            },
            onClose: async ({ instanceId }) => {
                const pending = servers.get(instanceId);
                if (!pending) return;
                servers.delete(instanceId);
                const { server } = await pending;
                server.close();
                server.closeAllConnections();
            },
        }),
    ] },
});
