import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const workflow = fs.readFileSync(path.resolve(".github/workflows/dependabot-automerge.yml"), "utf8");

function runShell(script: string, env: NodeJS.ProcessEnv) {
  const result = spawnSync("bash", ["-e", "-c", script], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  expect(result.status).toBe(0);
  return result.stdout.trim();
}

describe("Dependabot workflow", () => {
  test.each([
    [{ filename: "docs/old.ts", previous_filename: "src/old.ts" }, "src/old.ts"],
    [{ filename: ".github/scripts/classify-release-impact.mjs" }, ".github/scripts/classify-release-impact.mjs"],
    [{ filename: ".github/workflows/ci.yml" }, ".github/workflows/ci.yml"],
    [{ filename: "docs/guide.md" }, ""],
  ])("detects relevant base changes: %j", (file, expected) => {
    const filter = workflow.match(/moved=\$\(jq -r [\s\S]*?\|\| true\)/)?.[0];
    expect(filter).toBeDefined();
    const output = runShell(`${filter}\nprintf '%s' "$moved"`, {
      compare: JSON.stringify({ files: [file] }),
    });
    expect(output).toBe(expected);
  });

  test.each([
    ["present", "", "already on main"],
    ["absent", "42", "already merged"],
    ["absent", "", "CREATE"],
  ])("handles changeset file %s and merged PR %s", (file, merged, expected) => {
    const start = workflow.indexOf('          branch="changeset/dependabot-pr-$NUMBER"');
    const end = workflow.indexOf("          else\n            title=", start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const guard = workflow.slice(start, end);
    const output = runShell(
      `git() {
        if [ "$1" = cat-file ]; then [ "$TEST_FILE" = present ]; fi
      }
      gh() { printf '%s' "$TEST_MERGED"; }
      ${guard}
      else echo CREATE; fi`,
      { GH_REPO: "owner/repo", NUMBER: "123", TEST_FILE: file, TEST_MERGED: merged }
    );
    expect(output).toContain(expected);
  });
});
