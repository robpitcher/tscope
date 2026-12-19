#!/usr/bin/env node
// Decides whether the changes between two checkouts affect what npm users install.
//
// Usage: node classify-release-impact.mjs <base-dir> <head-dir> <output-json>
//
// Each checkout is installed (scripts disabled), built, and packed with `npm pack`.
// The result is "release-needed" if the packed tarballs differ (ignoring
// devDependencies in package.json) or if the production dependency tree in
// package-lock.json differs; otherwise "no-release-impact".

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MAX_REASONS = 20;

const [baseArg, headArg, outFile] = process.argv.slice(2);
if (!baseArg || !headArg || !outFile) {
  console.error("Usage: node classify-release-impact.mjs <base-dir> <head-dir> <output-json>");
  process.exit(2);
}

function npm(args, cwd, capture = false) {
  return execFileSync("npm", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", capture ? "pipe" : "inherit", "inherit"],
  });
}

function packPublished(dir) {
  npm(["ci", "--ignore-scripts", "--no-audit", "--no-fund"], dir);
  npm(["run", "build", "--ignore-scripts"], dir);
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), "release-impact-"));
  const [{ filename }] = JSON.parse(
    npm(["pack", "--ignore-scripts", "--json", "--pack-destination", dest], dir, true)
  );
  execFileSync("tar", ["-xzf", path.join(dest, filename), "-C", dest]);
  return path.join(dest, "package");
}

function listFiles(root, rel = "") {
  return fs.readdirSync(path.join(root, rel), { withFileTypes: true }).flatMap((entry) => {
    const child = path.posix.join(rel, entry.name);
    return entry.isDirectory() ? listFiles(root, child) : [child];
  });
}

function readManifest(file) {
  const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
  delete manifest.devDependencies;
  return JSON.stringify(manifest);
}

function productionLockEntries(dir) {
  const lock = JSON.parse(fs.readFileSync(path.join(dir, "package-lock.json"), "utf8"));
  const entries = new Map();
  for (const [key, pkg] of Object.entries(lock.packages ?? {})) {
    if (key === "" || pkg.dev || pkg.devOptional) continue;
    entries.set(key, JSON.stringify([pkg.version, pkg.resolved, pkg.integrity]));
  }
  return entries;
}

function diffPublished(basePkg, headPkg, reasons) {
  const baseFiles = new Set(listFiles(basePkg));
  const headFiles = new Set(listFiles(headPkg));
  for (const file of [...new Set([...baseFiles, ...headFiles])].sort()) {
    if (!baseFiles.has(file)) reasons.push(`published file added: ${file}`);
    else if (!headFiles.has(file)) reasons.push(`published file removed: ${file}`);
    else if (file === "package.json") {
      if (readManifest(path.join(basePkg, file)) !== readManifest(path.join(headPkg, file))) {
        reasons.push("published package.json changed (outside devDependencies)");
      }
    } else if (!fs.readFileSync(path.join(basePkg, file)).equals(fs.readFileSync(path.join(headPkg, file)))) {
      reasons.push(`published file changed: ${file}`);
    }
  }
}

function diffProductionDeps(baseDir, headDir, reasons) {
  const base = productionLockEntries(baseDir);
  const head = productionLockEntries(headDir);
  for (const key of [...new Set([...base.keys(), ...head.keys()])].sort()) {
    if (base.get(key) !== head.get(key)) reasons.push(`production dependency changed: ${key}`);
  }
}

const baseDir = path.resolve(baseArg);
const headDir = path.resolve(headArg);
const reasons = [];

diffPublished(packPublished(baseDir), packPublished(headDir), reasons);
diffProductionDeps(baseDir, headDir, reasons);

const result = {
  headSha: process.env.HEAD_SHA || null,
  baseSha: process.env.BASE_SHA || null,
  result: reasons.length > 0 ? "release-needed" : "no-release-impact",
  reasons: reasons.slice(0, MAX_REASONS),
};
fs.writeFileSync(outFile, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));
