/** When a run starts itself again under a lease, and when it goes on as it is (HEY-546). Every case has a host file, a slot folder and a socket path of its own, and no program is started. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { jobserverSocket } from "../ticket-mode/jobserver/socket.ts";
import type { HostChanges } from "./leased-start.test.types.ts";
import { grantedOf, leaseSuiteRun, STARTED_ENV, startLeased } from "./leased-start.ts";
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

test("a run with no lease, on a host whose jobserver answers, starts again as a suite's at half the cores and answers that run's status", async () => {
  const run = host();
  assert.equal(await startLeased(run.request), 7);
  assert.deepEqual(run.asked, [["budget", "run", "--name=check:changed", "--suite", "--own-jobs", "--jobs=8", "--", ...COMMAND]]);
  assert.deepEqual(run.said, []);
});

test("a machine where half the cores is one asks for one job", async () => {
  for (const cpus of [1, 2, 3]) assert.deepEqual(await askedOn(cpus), ["budget", "run", "--name=check:changed", "--suite", "--own-jobs", "--jobs=1", "--", ...COMMAND]);
});

test("half of four cores is two jobs", async () => {
  assert.deepEqual(await askedOn(4), ["budget", "run", "--name=check:changed", "--suite", "--own-jobs", "--jobs=2", "--", ...COMMAND]);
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

test("a run that needs a lease says why and answers its own status when the budget gives none", async () => {
  const run = host({ granted: { kind: "refused" }, refusal: { said: "needs a lease\n", code: 3 } });
  assert.equal(await startLeased(run.request), 3);
  assert.deepEqual(run.said, ["needs a lease\n"]);
});

test("a budget run that answers a signal's status before it started the command was stopped, and no run goes on without a lease; another status is a refusal", () => {
  const seen = { isStopped: false, isBusy: false, isGranted: false };
  for (const code of [129, 130, 137, 143]) assert.deepEqual(grantedOf({ ...seen, code }), { kind: "ran", code });
  for (const code of [1, 2, 127, 128]) assert.deepEqual(grantedOf({ ...seen, code }), { kind: "refused" });
});

test("the run that was started under the budget says it started, once, and no process after it", async () => {
  const marker = join(temporaryDirectory("leased-marker-"), "granted");
  const run = host({ env: { [STARTED_ENV]: marker, ATOMAUT_BUDGET_RUN: "1:check" } });
  assert.equal(await startLeased(run.request), null);
  assert.equal(existsSync(marker), true);
  assert.equal(run.environment[STARTED_ENV], undefined);
});

test("a run of a few named test files, an `rstest list` and a watching run go on in this process", async () => {
  const goesOn = [["run", "src/lib/attempt.test.ts"], ["list"], ["src/suite-slots/named-files.test.ts"], ["watch"], ["-w"]];
  for (const words of goesOn) assert.equal(await leaseSuiteRun(["node", "rstest.js", ...words]), undefined, words.join(" "));
});
