/** HEY-508: a break check that began on one core asks for its cores again, seen by a `systemd-run` that only notes what it is asked and what the copy is told */
import assert from "node:assert/strict";
import { chmodSync, readFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { test } from "node:test";

import { fixtureGit } from "../lib/git/git-fixture.ts";
import { present } from "../lib/present.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { copiedRepository } from "../lib/test-runs/copied-repository-fixture.ts";
import { SHARE_ENV } from "../ticket-mode/jobserver/budget-arguments.ts";
import { command } from "../ticket-mode/jobserver/budget-command.test.support.ts";
import { main } from "../ticket-mode/jobserver/budget-command.ts";
import { asked } from "../ticket-mode/jobserver/desk.test.support.ts";
import type { CommandDependencies } from "../ticket-mode/jobserver/index.types.ts";
import { listening, written } from "./break-check.e2e.test.support.ts";
import type { Beside, Inside } from "./break-check-grows.e2e.test.types.ts";
import { breakCheck } from "./command.ts";
import { askerOver } from "./host-share/held-cores.ts";
import { budgetArguments } from "./host-share/share.ts";
import { restoreAfterEach } from "./own-forms.e2e.test.support.ts";

const BASE = { "app/check.mjs": `import { isSmall } from "./size.ts";\nif (!isSmall(1) || isSmall(9)) process.exit(1);\n`, "app/size.ts": "export const isSmall = (n: number): boolean => true;\n" };
const CHANGED = { "app/size.ts": "export const isSmall = (n: number): boolean => n < 5;\n" };
const MEMORY_BYTES = 4 * 1024 ** 3;

restoreAfterEach("PATH", SHARE_ENV);

/** A checkout of `BASE` with `CHANGED` written over it and not committed. */
const changedCheckout = copiedRepository("break-check-grows-checkout-", (root) => {
  written(root, BASE);
  fixtureGit(root, "init", "--quiet");
  fixtureGit(root, "add", "--all");
  fixtureGit(root, "commit", "--quiet", "--message=base");
  written(root, CHANGED);
  return { root };
});

/** Run break-check under the lease it takes itself while another lease holds all but one core, which is released before the second ask when `isReleased`. */
async function checkedBesideALease({ isReleased }: Beside) {
  const noted = notingSystemdRun();
  const { root } = changedCheckout();
  const made = await command({ scopes: false });
  const [other] = asked(made.desk, { pid: 2, jobs: 11 }).answers;
  assert.ok(other);
  assert.ok(other.ok);
  const release = (count: number): void => {
    if (count !== 2 || !isReleased) return;
    made.desk.release(other.lease.id);
    made.desk.sweep();
    made.world.now += 60_000;
  };
  const { lines, print } = listening();
  const run = breakCheckIn({ cwd: `${root}/app`, print, dependencies: made.deps, beforeAsk: release });
  const argv = budgetArguments(MEMORY_BYTES, ["node", "bin.ts", "break-check", "--base", "HEAD", "--", "node", "check.mjs"]).slice(1);
  const code = await main(argv, { ...made.deps, run });
  return { code, report: lines.join("\n"), runs: runsIn(noted) };
}

/** Put first on `PATH` a `systemd-run` that notes, in the file answered, its arguments and what the copy is told, and runs what follows `--`. */
function notingSystemdRun(): string {
  const directory = temporaryDirectory("break-check-grows-");
  const noted = join(directory, "noted");
  written(directory, { "systemd-run": `#!/bin/sh\necho "$* jobs=$ATOMAUT_BUDGET_JOBS share=\${${SHARE_ENV}-none}" >> '${noted}'\nwhile [ "$1" != "--" ]; do shift; done\nshift\nexec "$@"\n` });
  chmodSync(join(directory, "systemd-run"), 0o755);
  process.env.PATH = `${directory}${delimiter}${process.env.PATH}`;
  return noted;
}

/** The quota, the jobs told and whether a lease is told, of each run `noted`. */
const runsIn = (noted: string): string[] =>
  readFileSync(noted, "utf8").trim().split("\n").map((line) => `${present(/CPUQuota=(\d+%)/.exec(line), "the CPU quota written on the line")[1]} ${present(/jobs=\S+ share=\S+$/.exec(line), "the jobs and share text on the line")[0]}`);

/** What `budget run` starts for break-check: break-check in this process in `cwd`, with the environment it is given, telling `print` and calling `beforeAsk` before each ask of the board over `dependencies`. */
const breakCheckIn = ({ cwd, print, dependencies, beforeAsk }: Inside): CommandDependencies["run"] =>
  async (argv, environment) => {
    if (environment[SHARE_ENV] !== undefined) process.env[SHARE_ENV] = environment[SHARE_ENV];
    const inner = { ...process.env, ...environment };
    const ask = askerOver({ ...dependencies, env: inner });
    let count = 0;
    const shares = { everyMs: 0, ask: (running: number, jobs: number | undefined) => (beforeAsk(++count), ask(running, jobs)) };
    return breakCheck(argv.slice(argv.indexOf("break-check") + 1), { cwd, environment: inner, print, complain: print, canScope: async () => true, control: { systemctl: async () => "" }, canSandbox: async () => false, shares });
  };

test("HEY-508: a check that starts with 1 core, since the rest are leased, gives the next copy 4 once the other lease ends", async () => {
  const { code, report, runs } = await checkedBesideALease({ isReleased: true });
  assert.equal(code, 0, report);
  assert.equal(runs[0], "100% jobs=1 share=none");
  assert.ok(runs.length > 1, report);
  assert.deepEqual([...new Set(runs.slice(1))], ["400% jobs=4 share=none"]);
  assert.ok(report.includes("break-check: holds 4 cores now (1 before)"), report);
});

test("HEY-508: nothing comes free, and it goes on with 1", async () => {
  const { code, report, runs } = await checkedBesideALease({ isReleased: false });
  assert.equal(code, 0, report);
  assert.ok(runs.length > 1, report);
  assert.deepEqual([...new Set(runs)], ["100% jobs=1 share=none"]);
  assert.ok(report.includes("3 faults, 3 tried"), report);
  assert.ok(!report.includes("cores now"), report);
});
