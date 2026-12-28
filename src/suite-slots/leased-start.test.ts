/** When a run starts itself again under a lease, and when it goes on as it is (HEY-546). Every case has a host file, a slot folder and a socket path of its own, and no program is started. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { jobserverSocket } from "../ticket-mode/jobserver/socket.ts";
import type { HostChanges } from "./leased-start.test.types.ts";
import { isWholeRstestRun, leaseWholeRun, STARTED_ENV, startLeased } from "./leased-start.ts";
import type { LeasedStart } from "./leased-start.types.ts";

const COMMAND = ["node", "check.ts"];

/** What a run on a machine of `cpus` cores asks the budget for. */
async function askedOn(cpus: number): Promise<readonly string[] | undefined> {
  const run = host({ cpus });
  await startLeased(run.request);
  return run.asked[0];
}

/** A run on a host whose jobserver answers, with `changes` over it, and what it asked and said. */
function host(changes: HostChanges = {}) {
  const { isSocket = true, env: extra = {}, granted = { kind: "ran", code: 7 }, ...rest } = changes;
  const state = temporaryDirectory("leased-");
  const hostFile = join(state, "host.json");
  writeFileSync(hostFile, JSON.stringify({ stateDir: state }));
  mkdirSync(join(state, "slots"));
  if (isSocket) writeFileSync(jobserverSocket(state), "");
  const asked: (readonly string[])[] = [];
  const said: string[] = [];
  const environment: NodeJS.ProcessEnv = { ATOMAUT_HOST: hostFile, ATOMAUT_SUITE_SLOT_DIR: join(state, "slots"), ...extra };
  const request: LeasedStart = {
    name: "check:changed", env: environment, platform: "linux", command: COMMAND, cpus: 16, write: (text) => { said.push(text); },
    connect: async () => ({ close: () => {} }), pause: async () => {},
    start: async (argv) => { asked.push(argv); return granted; }, ...rest,
  };
  return { request, asked, said, environment };
}

test("a run with no lease, on a host whose jobserver answers, starts again wide at half the cores and answers that run's status", async () => {
  const run = host();
  assert.equal(await startLeased(run.request), 7);
  assert.deepEqual(run.asked, [["budget", "run", "--name=check:changed", "--wide", "--jobs=8", "--min-jobs=1", "--", ...COMMAND]]);
  assert.deepEqual(run.said, []);
});

test("a machine where half the cores is one asks for one job and names no least", async () => {
  for (const cpus of [1, 2, 3]) assert.deepEqual(await askedOn(cpus), ["budget", "run", "--name=check:changed", "--wide", "--jobs=1", "--", ...COMMAND]);
});

test("half of four cores is two jobs, from one up", async () => {
  assert.deepEqual(await askedOn(4), ["budget", "run", "--name=check:changed", "--wide", "--jobs=2", "--min-jobs=1", "--", ...COMMAND]);
});

test("on a runner, off Linux, inside a budget run or a slot, or with no socket file, the run goes on without asking and says nothing", async () => {
  const cases = [
    host({ env: { CI: "true" } }),
    host({ platform: "darwin" }),
    host({ env: { ATOMAUT_BUDGET_RUN: "1:check" } }),
    host({ env: { ATOMAUT_BUDGET_JOBS: "4" } }),
    host({ env: { ATOMAUT_SUITE_SLOT: "0" } }),
    host({ isSocket: false }),
  ];
  for (const run of cases) {
    assert.equal(await startLeased(run.request), null);
    assert.deepEqual([run.asked, run.said], [[], []]);
  }
});

test("a socket that never answers is tried ten times a second apart, then the run goes on and says so", async () => {
  const pauses: number[] = [];
  let tries = 0;
  const run = host({ pause: async (ms) => { pauses.push(ms); }, connect: async () => { tries += 1; throw new Error("silent"); } });
  assert.equal(await startLeased(run.request), null);
  assert.equal(tries, 10);
  assert.deepEqual(pauses, Array.from({ length: 9 }, () => 1000));
  assert.deepEqual(run.asked, []);
  assert.deepEqual(run.said, ["suite-slots: the board's jobserver did not answer in 10 s, so this run goes on without a lease\n"]);
});

test("a board that is back before the last try is asked", async () => {
  let tries = 0;
  const run = host({ connect: async () => {
    tries += 1;
    if (tries < 3) throw new Error("restarting");
    return { close: () => {} };
  } });
  assert.equal(await startLeased(run.request), 7);
  assert.equal(tries, 3);
});

test("a budget that gives no share leaves the run to go on without a lease, in one line", async () => {
  const run = host({ granted: { kind: "refused" } });
  assert.equal(await startLeased(run.request), null);
  assert.deepEqual(run.said, ["suite-slots: the budget gave this run no lease, so it goes on without one\n"]);
});

test("the run that was started under the budget says it started, once, and no process after it", async () => {
  const marker = join(temporaryDirectory("leased-marker-"), "granted");
  const run = host({ env: { [STARTED_ENV]: marker, ATOMAUT_BUDGET_RUN: "1:check" } });
  assert.equal(await startLeased(run.request), null);
  assert.equal(existsSync(marker), true);
  assert.equal(run.environment[STARTED_ENV], undefined);
});

test("only an `rstest run` that names no test file is a whole run", () => {
  const rstest = ["node", "rstest.js"];
  assert.equal(isWholeRstestRun([...rstest, "run", "--config", "scripts/rstest/rstest.config.ts"]), true);
  assert.equal(isWholeRstestRun([...rstest, "run", "--config", "c.ts", "src/a.test.ts"]), false);
  assert.equal(isWholeRstestRun([...rstest, "run", "src/a.test.ts"]), false);
  assert.equal(isWholeRstestRun([...rstest, "list"]), false);
  assert.equal(isWholeRstestRun([...rstest]), false);
});

test("a run that names its test files goes on in this process", async () => {
  assert.equal(await leaseWholeRun(["node", "rstest.js", "run", "src/a.test.ts"]), undefined);
});
