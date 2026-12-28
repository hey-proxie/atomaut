/** HEY-501: each copy's scope is held to its share and named after the lease's scope, seen by a `systemd-run` that only notes what it is asked */
import assert from "node:assert/strict";
import { chmodSync, readFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { written } from "./break-check.e2e.test.support.ts";
import { bareRepository, checked } from "./own-forms.e2e.test.support.ts";

const BASE = { "app/check.mjs": `import { isSmall } from "./size.ts";\nif (!isSmall(1) || isSmall(9) || process.env.ATOMAUT_BUDGET_JOBS !== "2") process.exit(1);\n`, "app/size.ts": "export const isSmall = (n: number): boolean => true;\n" };
const CHANGED = { "app/size.ts": "export const isSmall = (n: number): boolean => n < 5;\n" };
const LEASE = "agent-org-run-HEY_1-cmd-99";

/** Put first on `PATH` a `systemd-run` that notes its arguments in the file answered, and runs what follows `--`. */
function notingSystemdRun(): string {
  const directory = temporaryDirectory("break-check-share-");
  const noted = join(directory, "noted");
  written(directory, { "systemd-run": `#!/bin/sh\necho "$*" >> '${noted}'\nwhile [ "$1" != "--" ]; do shift; done\nshift\nexec "$@"\n` });
  chmodSync(join(directory, "systemd-run"), 0o755);
  process.env.PATH = `${directory}${delimiter}${process.env.PATH}`;
  return noted;
}

/** The `systemd-run` of one `run` names a part of the lease, holds it to its share and keeps the command's words. */
function assertHeldAndNamed(run: string): void {
  assert.match(run, new RegExp(String.raw`--unit=${LEASE}\d+-break-check\.scope `));
  assert.match(run, /-p CPUWeight=25 -p CPUQuota=200% /);
  assert.match(run, / --expand-environment=no /);
}

test("HEY-501: three copies under a lease of 6 cores each have a quota of 2, are told 2, and are named after the lease's scope", async () => {
  const noted = notingSystemdRun();
  const root = bareRepository(BASE, CHANGED);
  const dependencies = { environment: { ATOMAUT_BUDGET_JOBS: "6" }, canScope: async () => true, cgroup: () => `/runs.slice/${LEASE}.scope`, cores: () => 3, canSandbox: async () => false };
  const { code, report } = await checked(`${root}/app`, ["--base", "HEAD", "--", "node", "check.mjs"], dependencies);
  assert.equal(code, 0);
  assert.ok(report.includes("3 faults, 3 tried, 1 caught, 2 not caught"), report);
  const runs = readFileSync(noted, "utf8").trim().split("\n");
  assert.ok(runs.length >= 4, `${runs.length} runs`);
  for (const run of runs) assertHeldAndNamed(run);
});
