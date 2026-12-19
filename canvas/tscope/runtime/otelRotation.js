"use strict";
/**
 * tscope otel rotation/pruning — manage unbounded growth of ~/.copilot/tscope/otel.jsonl
 *
 * When the live OTel file exceeds a size threshold, rotate it to a numbered archive
 * (otel.jsonl.1, .2, …, shifting older ones up) and create a fresh empty file. Prune
 * archives beyond a retention count to bound total disk usage.
 *
 * Design:
 * - Size-based (no age-based pruning).
 * - Archive-and-preserve: rotated data is archived for historical reports, not discarded.
 * - Safe with concurrent Copilot CLI writes: rename is atomic on POSIX; Windows file-in-use
 *   errors are caught and reported (no copytruncate).
 * - Configurable via env vars + CLI flag overrides; safe defaults (20 MB / keep 5).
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
exports.parseSize = parseSize;
exports.formatBytes = formatBytes;
exports.resolveRotationConfig = resolveRotationConfig;
exports.listOtelFiles = listOtelFiles;
exports.rotateOtelFile = rotateOtelFile;
exports.getRotationStatus = getRotationStatus;
exports.maybeAutoRotate = maybeAutoRotate;
const fs = __importStar(require("fs"));
/**
 * Hard cap on archive numbers scanned by listOtelFiles. Acts as a safety bound;
 * the realistic archive count is governed by keepArchives. The full range is
 * scanned (gaps tolerated) so reads/status stay correct during the brief
 * mid-rotation window where .1 is temporarily absent while .2+ exist.
 */
const MAX_OTEL_ARCHIVES = 999;
/**
 * Parse a human-readable size string: "10MB", "1GB", "1024" (bare bytes),
 * case-insensitive. Returns null for invalid input.
 *
 * @example parseSize("20MB") // 20971520
 * @example parseSize("1024") // 1024
 */
function parseSize(input) {
    if (!input || typeof input !== "string")
        return null;
    const trimmed = input.trim();
    if (!trimmed)
        return null;
    // Try parsing as bare number (bytes).
    const bareNum = Number(trimmed);
    if (!Number.isNaN(bareNum) && bareNum >= 0 && Number.isInteger(bareNum)) {
        return bareNum;
    }
    // Parse unit suffix (case-insensitive).
    const match = trimmed.match(/^([\d.]+)\s*([a-z]+)$/i);
    if (!match)
        return null;
    const value = Number(match[1]);
    if (Number.isNaN(value) || value < 0)
        return null;
    const unit = match[2].toLowerCase();
    const multipliers = {
        b: 1,
        kb: 1024,
        mb: 1024 * 1024,
        gb: 1024 * 1024 * 1024,
    };
    const multiplier = multipliers[unit];
    if (multiplier === undefined)
        return null;
    return Math.floor(value * multiplier);
}
/**
 * Format a byte count as a human-readable string.
 * @example formatBytes(20971520) // "20.0 MB"
 */
function formatBytes(bytes) {
    if (bytes < 1024)
        return `${bytes} B`;
    const units = ["KB", "MB", "GB"];
    let value = bytes / 1024;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit += 1;
    }
    return `${value.toFixed(1)} ${units[unit]}`;
}
/**
 * Resolve rotation config from defaults, environment variables, and explicit
 * flag overrides. Precedence: defaults → env vars → flag overrides.
 *
 * Environment variables:
 *   - TSCOPE_OTEL_MAX_SIZE (e.g. "20MB", "20971520")
 *   - TSCOPE_OTEL_KEEP (positive integer, archive count to retain)
 *   - TSCOPE_OTEL_AUTOROTATE ("0"/"false" disables; anything else enables)
 *
 * @param env Environment variables (injected for testing).
 * @param overrides Explicit flag values to override env/defaults.
 */
function resolveRotationConfig(env = process.env, overrides) {
    // Defaults
    let maxSizeBytes = 20 * 1024 * 1024; // 20 MB
    let keepArchives = 5;
    let autoRotate = true;
    // Environment variables override defaults
    if (env.TSCOPE_OTEL_MAX_SIZE) {
        const parsed = parseSize(env.TSCOPE_OTEL_MAX_SIZE);
        if (parsed !== null) {
            maxSizeBytes = parsed;
        }
    }
    if (env.TSCOPE_OTEL_KEEP) {
        const keep = Number(env.TSCOPE_OTEL_KEEP);
        if (!Number.isNaN(keep) && keep >= 0 && Number.isInteger(keep)) {
            keepArchives = keep;
        }
    }
    if (env.TSCOPE_OTEL_AUTOROTATE) {
        const val = env.TSCOPE_OTEL_AUTOROTATE.toLowerCase();
        if (val === "0" || val === "false") {
            autoRotate = false;
        }
    }
    // Flag overrides win
    if (overrides) {
        if (overrides.maxSize) {
            const parsed = parseSize(overrides.maxSize);
            if (parsed !== null) {
                maxSizeBytes = parsed;
            }
        }
        if (overrides.keep !== undefined) {
            const keep = Number(overrides.keep);
            if (!Number.isNaN(keep) && keep >= 0 && Number.isInteger(keep)) {
                keepArchives = keep;
            }
        }
        if (overrides.autoRotate !== undefined) {
            autoRotate = overrides.autoRotate;
        }
    }
    return { maxSizeBytes, keepArchives, autoRotate };
}
/**
 * List existing OTel files in rotation order: current file first, then archives
 * in ascending number order. Gaps are tolerated so reads/status stay correct
 * during the brief mid-rotation window where current and .1 can be absent while
 * .2+ still exist.
 */
function listOtelFiles(otelPath, fsImpl = fs, strictReads = false) {
    const result = [];
    const exists = (file) => strictReads
        ? fsImpl.statSync(file, { throwIfNoEntry: false }) !== undefined
        : fsImpl.existsSync(file);
    // Current file
    if (exists(otelPath)) {
        result.push(otelPath);
    }
    // Archives .1 .. .MAX_OTEL_ARCHIVES. Scan the full range without breaking on
    // the first missing number: during rotation there is a transient window where
    // .1 is absent while .2+ still exist (current has been moved to .rotating and
    // not yet promoted). Breaking early there would make reads/status report
    // "no OTel data" mid-rotation.
    for (let archiveNum = 1; archiveNum <= MAX_OTEL_ARCHIVES; archiveNum++) {
        const archivePath = `${otelPath}.${archiveNum}`;
        if (exists(archivePath)) {
            result.push(archivePath);
        }
    }
    return result;
}
/**
 * Rotate the OTel export file if it exceeds the size threshold (or forced).
 *
 * Steps:
 * 1. Check if the current file exists and its size.
 * 2. If size < threshold (and not forced), return "under_threshold".
 * 3. Collect existing archives while the current file still exists.
 * 4. Rename current → temporary ".rotating" file as a lock preflight.
 * 5. Shift existing archives: .2 → .3, .1 → .2, etc.
 * 6. Rename temporary file → .1.
 * 7. Create a fresh empty current file.
 * 8. Prune archives > keep count (delete oldest ones).
 *
 * All operations are safe with concurrent CLI writes:
 * - POSIX: rename is atomic; the CLI's fd keeps writing to the renamed inode.
 * - Windows: the current file is renamed to a temporary path before any archive
 *   is touched, so file-in-use failures abort before archive state changes.
 *
 * @returns RotationResult describing what happened.
 */
function rotateOtelFile(opts) {
    const { otelPath, config, force = false, dryRun = false, fsImpl = fs } = opts;
    // Step 1: Check if current file exists and get its size.
    let currentSize = 0;
    if (!fsImpl.existsSync(otelPath)) {
        return {
            rotated: false,
            reason: "missing_file",
            prunedArchives: [],
            sizeBytes: 0,
        };
    }
    try {
        currentSize = fsImpl.statSync(otelPath).size;
    }
    catch (err) {
        return {
            rotated: false,
            reason: "error",
            error: `Failed to stat ${otelPath}: ${String(err)}`,
            prunedArchives: [],
            sizeBytes: 0,
        };
    }
    // Step 2: Check threshold.
    if (!force && currentSize < config.maxSizeBytes) {
        return {
            rotated: false,
            reason: "under_threshold",
            prunedArchives: [],
            sizeBytes: currentSize,
        };
    }
    if (dryRun) {
        const archivesBeforeRotation = listOtelFiles(otelPath, fsImpl).slice(1);
        const totalAfterRotation = archivesBeforeRotation.length + 1;
        const prunedArchives = [];
        for (let n = config.keepArchives + 1; n <= totalAfterRotation; n++) {
            prunedArchives.push(`${otelPath}.${n}`);
        }
        return {
            rotated: true,
            reason: "rotated_dry_run",
            archivedTo: `${otelPath}.1`,
            prunedArchives,
            sizeBytes: currentSize,
        };
    }
    try {
        // Step 3: Collect existing archives while the current file still exists.
        const archivesBeforeRotation = listOtelFiles(otelPath, fsImpl).slice(1); // Exclude current
        const tempPath = `${otelPath}.rotating`;
        // Step 4: Preflight current-file locking before touching archives.
        fsImpl.renameSync(otelPath, tempPath);
        // Step 5: Shift existing archives (.k → .k+1), working backwards to avoid overwrites.
        try {
            for (let i = archivesBeforeRotation.length - 1; i >= 0; i--) {
                const oldPath = archivesBeforeRotation[i];
                const match = oldPath.match(/\.(\d+)$/);
                if (match) {
                    const newPath = `${otelPath}.${Number(match[1]) + 1}`;
                    fsImpl.renameSync(oldPath, newPath);
                }
            }
        }
        catch (shiftErr) {
            try {
                fsImpl.renameSync(tempPath, otelPath);
            }
            catch {
                // Surface the original archive-shift error below.
            }
            throw shiftErr;
        }
        // Step 6: Promote the temp file to .1.
        fsImpl.renameSync(tempPath, `${otelPath}.1`);
        // Step 7: Create a fresh empty file.
        fsImpl.writeFileSync(otelPath, "", "utf8");
        // Step 8: Prune archives that exceed the keep constraint.
        const prunedArchives = [];
        const archivesAfterRotation = listOtelFiles(otelPath, fsImpl).slice(1);
        if (archivesAfterRotation.length > config.keepArchives) {
            const toDelete = archivesAfterRotation.slice(config.keepArchives);
            for (const archivePath of toDelete) {
                fsImpl.unlinkSync(archivePath);
                prunedArchives.push(archivePath);
            }
        }
        return {
            rotated: true,
            reason: "rotated",
            archivedTo: `${otelPath}.1`,
            prunedArchives,
            sizeBytes: currentSize,
        };
    }
    catch (err) {
        return {
            rotated: false,
            reason: "error",
            error: `Rotation failed: ${String(err)}`,
            prunedArchives: [],
            sizeBytes: currentSize,
        };
    }
}
/**
 * Get comprehensive rotation status: sizes, effective config, last-rotated time.
 */
function getRotationStatus(otelPath, config, configSources, fsImpl = fs) {
    const files = listOtelFiles(otelPath, fsImpl);
    const archiveSizes = [];
    let currentSizeBytes = 0;
    for (const filePath of files) {
        try {
            const stat = fsImpl.statSync(filePath);
            if (filePath === otelPath) {
                currentSizeBytes = stat.size;
            }
            else {
                archiveSizes.push({
                    path: filePath,
                    sizeBytes: stat.size,
                    formatted: formatBytes(stat.size),
                });
            }
        }
        catch {
            // Ignore stat errors; file may have been deleted concurrently.
        }
    }
    const totalSizeBytes = currentSizeBytes + archiveSizes.reduce((sum, a) => sum + a.sizeBytes, 0);
    // Last-rotated time is the mtime of the most recent archive (.1).
    let lastRotatedTime;
    const firstArchive = archiveSizes[0];
    if (firstArchive) {
        try {
            const stat = fsImpl.statSync(firstArchive.path);
            lastRotatedTime = stat.mtime;
        }
        catch {
            // Ignore
        }
    }
    return {
        currentSizeBytes,
        currentSizeFormatted: formatBytes(currentSizeBytes),
        archiveCount: archiveSizes.length,
        archiveSizes,
        totalSizeBytes,
        totalSizeFormatted: formatBytes(totalSizeBytes),
        lastRotatedTime,
        effectiveConfig: config,
        effectiveConfigSources: configSources ?? {
            maxSize: "default",
            keep: "default",
            autoRotate: "default",
        },
    };
}
/**
 * Opportunistically rotate the OTel file if it exceeds the size threshold
 * and auto-rotation is enabled. Best-effort: never throws, logs to stderr on rotation.
 * Called before OTel reads in index.ts to rotate while Copilot CLI has the old file open.
 *
 * @param otelPath path to otel.jsonl (defaults to ~/.copilot/tscope/otel.jsonl)
 */
function maybeAutoRotate(otelPath) {
    try {
        // Lazy-load getOtelExportPath to avoid circular dependency at module load time
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { getOtelExportPath } = require("./otel");
        // Get the OTel export path (defaults to ~/.copilot/tscope/otel.jsonl)
        const filePath = otelPath ?? getOtelExportPath();
        // Resolve config from env vars + defaults; no CLI flag overrides here.
        const config = resolveRotationConfig(process.env);
        // Skip if auto-rotation is disabled.
        if (!config.autoRotate) {
            return;
        }
        // Attempt rotation.
        const result = rotateOtelFile({ otelPath: filePath, config });
        // Emit a brief stderr notice only on successful rotation.
        if (result.reason === "rotated" || result.reason === "rotated_dry_run") {
            const archived = result.archivedTo
                ? ` (archived to ${result.archivedTo})`
                : "";
            process.stderr.write(`[tscope] OTel file rotated${archived}; ${result.sizeBytes} bytes archived.\n`);
        }
    }
    catch {
        // Silently ignore any errors; auto-rotation failures should not break the read.
    }
}
//# sourceMappingURL=otelRotation.js.map