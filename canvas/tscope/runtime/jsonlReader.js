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
exports.readJsonlFile = readJsonlFile;
const fs = __importStar(require("fs"));
const readline = __importStar(require("readline"));
/**
 * Stream non-empty JSONL lines from a file.
 *
 * Rejects when the file cannot be opened or a stream/readline error occurs.
 * Call `control.stop()` from inside `onLine` for early termination.
 */
async function readJsonlFile(filePath, onLine) {
    await new Promise((resolve, reject) => {
        let settled = false;
        let stream;
        const settleResolve = () => {
            if (settled)
                return;
            settled = true;
            resolve();
        };
        const settleReject = (err) => {
            if (settled)
                return;
            settled = true;
            reject(err);
        };
        try {
            stream = fs.createReadStream(filePath, { encoding: "utf8" });
        }
        catch (err) {
            settleReject(err);
            return;
        }
        const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
        let cleanedUp = false;
        const cleanup = () => {
            if (cleanedUp)
                return;
            cleanedUp = true;
            rl.close();
            stream.destroy();
        };
        const control = {
            stop: () => {
                cleanup();
            },
        };
        rl.on("line", (line) => {
            const trimmed = line.trim();
            if (!trimmed)
                return;
            try {
                onLine(trimmed, control);
            }
            catch (err) {
                settleReject(err);
                cleanup();
            }
        });
        rl.on("close", settleResolve);
        rl.on("error", (err) => {
            settleReject(err);
            cleanup();
        });
        stream.on("error", (err) => {
            settleReject(err);
            cleanup();
        });
    });
}
//# sourceMappingURL=jsonlReader.js.map