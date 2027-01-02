/**
 * HEY-533, ON THE HOST: a break check under a lease of 2 whose tests sleep for 4 seconds finishes at least 3 times sooner when its copies are looked at, and one whose tests compute never runs more copies than 2. Run
 * with ATOMAUT_HOST_TESTS=1 on a Linux host with a user systemd bus and at least 4 CPUs.
 *
 * THE SCOPES ARE BREAK CHECK'S OWN: it names them beside the scope this test is in, and ends each.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

import { present } from "../../lib/present.ts";
import { withSessionBus } from "../../lib/processes/session-bus.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { liveDependencies } from "../../ticket-mode/jobserver/live-dependencies.ts";
import { listening } from "../break-check.e2e.test.support.ts";
import { breakCheck } from "../command.ts";
import type { BreakCheckDependencies } from "../index/command.types.ts";
import { bareRepository } from "../own-forms.e2e.test.support.ts";
import type { HostTrial } from "./more-copies.host.e2e.test.types.ts";

const LEASE = 2;
const RUN_MS = 4000;
const MIN_CPUS = 4;
const GB = 1024 ** 3;
Object.assign(process.env, withSessionBus(process.env));

const TEST = { skip: whyNot(), timeout: 280_000 };

/** Why this test cannot run here, or false. */
function whyNot(): string | false {
  if (process.env.ATOMAUT_HOST_TESTS !== "1") return "it makes real systemd scopes and runs for minutes: set ATOMAUT_HOST_TESTS=1 to run it";
  if (cpus().length < MIN_CPUS) return `it needs at least ${MIN_CPUS} CPUs, and this machine has ${cpus().length}`;
  return hasUserBus() ? false : "this machine has no user bus that busctl reaches";
}

function hasUserBus(): boolean {
  try {
    execFileSync("busctl", ["--user", "status"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

test("HEY-533: copies that sleep finish at least 3 times sooner on the same lease", TEST, async (context) => {
  const wait = `await new Promise((done) => setTimeout(done, ${RUN_MS}));`;
  const on = await checked(context, { wait, functions: 16, isLooked: true });
  const off = await checked(context, { wait, functions: 16, isLooked: false });
  assert.ok(off.tookMs >= 3 * on.tookMs, `${off.tookMs} ms without the looks, ${on.tookMs} ms with them`);
  assert.ok(on.most > LEASE);
});

test("HEY-533: copies that compute are never more than the cores of the lease", TEST, async (context) => {
  const wait = `for (const end = Date.now() + ${RUN_MS}; Date.now() < end; );`;
  const { most } = await checked(context, { wait, functions: 8, isLooked: true });
  assert.equal(most, LEASE);
});

/** A trial of the faults of `functions` functions whose tests `wait`, looked at every second when `isLooked`: how long it took and the most copies that ran at once, said on `context`. */
async function checked(context: TestContext, { wait, functions, isLooked }: HostTrial) {
  const marks = join(temporaryDirectory("hosttest533-"), "marks");
  const sizes = Array.from({ length: functions }, (_, at) => `export const isSmall${at} = (n: number): boolean => n < 5;\n`).join("");
  const check = `import { appendFileSync } from "node:fs";\nimport * as size from "./size.ts";\nappendFileSync("${marks}", "+");\n${wait}\nappendFileSync("${marks}", "-");\nif (!Object.values(size).every((isSmall) => isSmall(1))) process.exit(1);\n`;
  const everyFault = JSON.stringify({ atomaut: { breakCheckFaults: 100 } });
  const root = bareRepository({ "package.json": everyFault, "check.mjs": check, "size.ts": sizes.replaceAll("n < 5", "true") }, { "size.ts": sizes });
  const { lines, print } = listening();
  const { canScope, cgroup, systemctl } = liveDependencies();
  const environment = { ATOMAUT_BUDGET_JOBS: String(LEASE), ATOMAUT_BUDGET_MEMORY: String(3 * GB) };
  const dependencies: BreakCheckDependencies = { cwd: root, environment, print, complain: print, canScope, cgroup: isLooked ? cgroup : () => null, control: { systemctl }, canSandbox: async () => false, shares: { lookEveryMs: 1000 } };
  const since = Date.now();
  assert.equal(await breakCheck(["--base", "HEAD", "--fresh", "--", "node", "check.mjs"], dependencies), 0, lines.join("\n"));
  const tookMs = Date.now() - since;
  const most = mostAtOnce(readFileSync(marks, "utf8"));
  context.diagnostic(`looks ${isLooked ? "on" : "off"}: ${(tookMs / 1000).toFixed(1)} s, at most ${most} copies at once; ${present(lines.at(-1), "the last line of the look output").split("\n").at(-1)}`);
  return { tookMs, most };
}

/** The most runs under way at once, by the `marks` that each wrote: `+` as it started and `-` as it ended. */
function mostAtOnce(marks: string): number {
  let running = 0;
  let most = 0;
  for (const mark of marks) {
    running += mark === "+" ? 1 : -1;
    most = Math.max(most, running);
  }
  return most;
}
