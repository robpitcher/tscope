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
exports.getSessionStateDir = getSessionStateDir;
exports.discoverSessions = discoverSessions;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const os = __importStar(require("os"));
/**
 * Returns the path to the Copilot session-state directory for the current user.
 * Cross-platform: uses %USERPROFILE% on Windows, $HOME on macOS/Linux.
 */
function getSessionStateDir() {
    const home = os.homedir();
    return path.join(home, ".copilot", "session-state");
}
/**
 * Discover all valid session folders under the session-state directory.
 * A valid session folder is any direct subdirectory that contains an `events.jsonl` file.
 *
 * @param sessionStateDir - Override the default session-state directory (for testing)
 * @param predicates - Optional filter predicates applied after discovery
 * @returns Array of SessionRef objects for all matching sessions
 */
function discoverSessions(sessionStateDir, predicates, strictReads = false) {
    const dir = sessionStateDir ?? getSessionStateDir();
    if (!strictReads && !fs.existsSync(dir)) {
        return [];
    }
    let entries;
    try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
    }
    catch (err) {
        if (strictReads) {
            if (err.code === "ENOENT")
                return [];
            throw err;
        }
        process.stderr.write(`Warning: could not read session-state directory: ${dir}: ${String(err)}\n`);
        return [];
    }
    const results = [];
    for (const entry of entries) {
        if (!entry.isDirectory())
            continue;
        const eventsPath = path.join(dir, entry.name, "events.jsonl");
        if (strictReads
            ? fs.statSync(eventsPath, { throwIfNoEntry: false }) === undefined
            : !fs.existsSync(eventsPath))
            continue;
        const ref = {
            sessionId: entry.name,
            eventsPath,
        };
        if (predicates && predicates.length > 0) {
            if (!predicates.every((pred) => pred(ref)))
                continue;
        }
        results.push(ref);
    }
    return results;
}
//# sourceMappingURL=discovery.js.map