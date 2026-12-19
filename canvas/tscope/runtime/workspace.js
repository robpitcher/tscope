"use strict";
/**
 * Helpers for reading display metadata for a session.
 *
 * Each Copilot session folder contains a `workspace.yaml` sibling to
 * `events.jsonl`. Its `client_name` field records which surface wrote the
 * session, and its `name` field contains the friendly session name. These
 * values are NOT present in `events.jsonl`, so they must be read from
 * `workspace.yaml`, keyed by sessionId.
 *
 * We intentionally parse the relevant lines with anchored regexes rather than
 * adding a YAML dependency — workspace.yaml is a flat key/value file.
 */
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
exports.CLIENT_LABELS = void 0;
exports.readWorkspaceClientName = readWorkspaceClientName;
exports.readWorkspaceSessionName = readWorkspaceSessionName;
exports.readWorkspaceRepository = readWorkspaceRepository;
exports.resolveClientName = resolveClientName;
exports.resolveSessionName = resolveSessionName;
exports.resolveRepository = resolveRepository;
exports.resolveClientLabel = resolveClientLabel;
exports.enrichSessionsWithWorkspace = enrichSessionsWithWorkspace;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
/** Matches a top-level `client_name:` line, capturing the (optionally quoted) value. */
const CLIENT_NAME_RE = /^client_name:\s*(.+?)\s*$/m;
/** Matches only a top-level `name:` line, not keys such as `client_name:`. */
const SESSION_NAME_RE = /^name:\s*(.+?)\s*$/m;
/** Matches a top-level `repository:` line such as `owner/repo`. */
const REPOSITORY_RE = /^repository:\s*(.+?)\s*$/m;
/** Session IDs must be a single, safe folder name. */
const SAFE_SESSION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
function parseWorkspaceValue(content, pattern) {
    const match = pattern.exec(content);
    if (!match)
        return undefined;
    const value = match[1].replace(/^["']|["']$/g, "").trim();
    return value === "" ? undefined : value;
}
/** Read all supported workspace fields with at most one filesystem read. */
function readWorkspaceFields(sessionDir) {
    let content;
    try {
        content = fs.readFileSync(path.join(sessionDir, "workspace.yaml"), "utf8");
    }
    catch {
        return {};
    }
    return {
        clientName: parseWorkspaceValue(content, CLIENT_NAME_RE),
        sessionName: parseWorkspaceValue(content, SESSION_NAME_RE),
        repository: parseWorkspaceValue(content, REPOSITORY_RE),
    };
}
/**
 * Read the `client_name` from a session folder's `workspace.yaml`.
 * Returns the trimmed value (quotes stripped) or undefined when the file is
 * missing/unreadable or has no `client_name` field. Never throws.
 */
function readWorkspaceClientName(sessionDir) {
    return readWorkspaceFields(sessionDir).clientName;
}
/** Read the friendly `name` from a session folder's `workspace.yaml`. */
function readWorkspaceSessionName(sessionDir) {
    return readWorkspaceFields(sessionDir).sessionName;
}
/** Read the GitHub repository (`owner/repo`) associated with a session. */
function readWorkspaceRepository(sessionDir) {
    return readWorkspaceFields(sessionDir).repository;
}
function resolveWorkspaceFields(sessionStateDir, sessionId) {
    if (!SAFE_SESSION_ID_RE.test(sessionId))
        return {};
    return readWorkspaceFields(path.join(sessionStateDir, sessionId));
}
/**
 * Resolve the client name for a session by sessionId, looking up
 * `<sessionStateDir>/<sessionId>/workspace.yaml`. Returns undefined when
 * unresolvable.
 */
function resolveClientName(sessionStateDir, sessionId) {
    return resolveWorkspaceFields(sessionStateDir, sessionId).clientName;
}
/** Resolve the friendly session name by safe session ID. */
function resolveSessionName(sessionStateDir, sessionId) {
    return resolveWorkspaceFields(sessionStateDir, sessionId).sessionName;
}
/** Resolve the GitHub repository (`owner/repo`) for a safe session ID. */
function resolveRepository(sessionStateDir, sessionId) {
    return resolveWorkspaceFields(sessionStateDir, sessionId).repository;
}
/**
 * Friendly display labels for known `client_name` values from `workspace.yaml`.
 * Shared by all renderers so Text, JSON, and HTML display consistent names.
 */
exports.CLIENT_LABELS = {
    "github/cli": "Copilot CLI",
    "github/autopilot": "Copilot App",
    sdk: "SDK",
};
/**
 * Map a raw `clientName` to its friendly display label.
 * Returns `undefined` for unknown / unrecognized values so callers can
 * fall back to the raw string or omit the field.
 */
function resolveClientLabel(clientName) {
    return exports.CLIENT_LABELS[clientName];
}
/**
 * Return copies of sessions with workspace metadata populated where available.
 * The generic shape supports both completed and in-progress sessions.
 */
function enrichSessionsWithWorkspace(sessions, sessionStateDir) {
    return sessions.map((session) => {
        const fields = resolveWorkspaceFields(sessionStateDir, session.sessionId);
        if (fields.clientName === undefined &&
            fields.sessionName === undefined &&
            fields.repository === undefined) {
            return session;
        }
        return {
            ...session,
            ...(fields.clientName !== undefined ? { clientName: fields.clientName } : {}),
            ...(fields.sessionName !== undefined ? { sessionName: fields.sessionName } : {}),
            ...(fields.repository !== undefined ? { repository: fields.repository } : {}),
        };
    });
}
//# sourceMappingURL=workspace.js.map