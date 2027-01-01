/** HEY-661: a test that reads who holds a lock can be judged in the sandbox, which lists the host's locks */
import assert from "node:assert/strict";
import { test } from "node:test";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { written } from "../break-check.e2e.test.support.ts";
import { assertLines, checked, faultsFile } from "../own-forms.e2e.test.support.ts";
import { canSandbox } from "./isolation.ts";

/** Takes a lock through a `flock` that ends, as the suite slots do, and looks for it in the list of locks. */
const CHECK = `import { execFileSync } from "node:child_process";
import { fstatSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { value } from "./value.mjs";
const held = openSync("held.lock", "w");
execFileSync("flock", ["--exclusive", "--nonblock", "3"], { stdio: ["ignore", "ignore", "inherit", held] });
const isListed = readFileSync("/proc/locks", "utf8").includes(":" + fstatSync(held).ino + " ");
const status = isListed && value === 1 ? "pass" : "fail";
writeFileSync(process.env.REPORT, JSON.stringify({ tests: [{ testPath: "check.mjs", fullName: "reads its lock's holder", status }, { testPath: "check.mjs", fullName: "starts", status: "pass" }] }));`;

const isSandboxed = await canSandbox();

test("HEY-661: in the sandbox, a test that finds its own lock in /proc/locks catches its fault, and none is left out",
  { skip: !isSandboxed && "no bubblewrap sandbox can be made here" }, async () => {
    const root = temporaryDirectory("isolation-locks-");
    written(root, { "value.mjs": "export const value = 1;\n", "check.mjs": CHECK });
    fixtureGit(root, "init", "--quiet");
    fixtureGit(root, "add", "--all");
    fixtureGit(root, "commit", "--quiet", "--message=base");
    written(root, { "faults.json": faultsFile([["another value", "value.mjs", "1", "2"]]) });
    const { report } = await checked(root, ["--faults", "faults.json", "--report", "REPORT", "--", "node", "check.mjs"]);
    assertLines(report, "| value.mjs:1 | another value | caught |", "1 faults, 1 tried, 1 caught");
    assert.ok(!report.includes("Left out"), report);
  });
