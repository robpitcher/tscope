import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

describe("merge-pr.sh", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "merge-pr-test-"));
    fs.writeFileSync(
      path.join(tempDir, "gh"),
      '#!/usr/bin/env bash\nif [ "$2" = view ]; then echo "$TEST_STATE"; else printf "%s\\n" "$*" >> "$TEST_LOG"; fi\n',
      { mode: 0o755 }
    );
  });

  afterEach(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  function run(state: string) {
    const log = path.join(tempDir, "log");
    const result = spawnSync("bash", [path.resolve(".github/scripts/merge-pr.sh"), "123", "abc123"], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${tempDir}:${process.env.PATH}`, TEST_STATE: state, TEST_LOG: log },
    });
    return { result, calls: fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "" };
  }

  test("accepts a PR already merged at the requested head", () => {
    const { result, calls } = run("MERGED abc123");
    expect(result.status).toBe(0);
    expect(calls).toBe("");
  });

  test("rejects a PR merged at a different head", () => {
    const { result, calls } = run("MERGED def456");
    expect(result.status).toBe(1);
    expect(calls).toBe("");
  });

  test("merges an open PR using the requested head guard", () => {
    const { result, calls } = run("OPEN abc123");
    expect(result.status).toBe(0);
    expect(calls).toContain("pr merge 123 --merge --match-head-commit abc123");
  });

  test("rejects an open PR at a different head", () => {
    const { result, calls } = run("OPEN def456");
    expect(result.status).toBe(1);
    expect(calls).toBe("");
  });
});
