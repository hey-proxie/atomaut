/** HEY-621: the sandbox of a run can read the objects its copy borrows, also where it empties the directory that holds them */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { written } from "../break-check.e2e.test.support.ts";
import { canSandbox } from "../one-run/isolation.ts";
import { assertLines, checked, faultsFile } from "../own-forms.e2e.test.support.ts";

/** Where the check, which runs in a copy of a made-up repository, finds the tool's own `git-environment.ts`. */
const TOOL_LIB = fileURLToPath(new URL("../../lib", import.meta.url));
const CHECK = `import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { sandboxGitEnvironment } from "${TOOL_LIB}/git-environment.ts";
import { value } from "./value.mjs";
let status = "pass";
try {
  execFileSync("git", ["merge-base", "HEAD", "origin/main"], { env: sandboxGitEnvironment() });
  if (value !== 1) status = "fail";
} catch { status = "fail"; }
writeFileSync(process.env.REPORT, JSON.stringify({ tests: [{ testPath: "check.mjs", fullName: "judged against the base", status }, { testPath: "check.mjs", fullName: "starts", status: "pass" }] }));`;

const isSandboxed = await canSandbox();

test("HEY-621: in the sandbox, with the checkout under /tmp, a test that asks git for the merge base catches its fault, and none is left out",
  { skip: !isSandboxed && "no bubblewrap sandbox can be made here" }, async () => {
    const root = temporaryDirectory("copy-repository-", "/tmp");
    written(root, { "value.mjs": "export const value = 1;\n", "check.mjs": CHECK });
    fixtureGit(root, "init", "--quiet");
    fixtureGit(root, "add", "--all");
    fixtureGit(root, "commit", "--quiet", "--message=base");
    fixtureGit(root, "update-ref", "refs/remotes/origin/main", "HEAD");
    written(root, { "faults.json": faultsFile([["another value", "value.mjs", "1", "2"]]) });
    const { report } = await checked(root, ["--faults", "faults.json", "--report", "REPORT", "--", "node", "check.mjs"]);
    assertLines(report, "| value.mjs:1 | another value | caught |", "1 faults, 1 tried, 1 caught");
    assert.ok(!report.includes("Left out"), report);
  });
