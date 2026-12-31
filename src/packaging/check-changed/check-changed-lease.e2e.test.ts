/**
 * `check:changed` ASKS FOR ITS CORES BEFORE IT TAKES A SUITE SLOT (HEY-546). A driver calls `entry` on a fixture checkout whose `rstest` writes down what it is given and waits; the desk is a made-up one on a
 * served socket, and the slot folder is the case's own. Never the host's board or slots.
 */
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { budgetWorkers } from "../../../scripts/check-changed/test-workers.ts";
import { memoryLimit } from "../../../scripts/lint/memory-limit.ts";
import { MEMINFO_ENV } from "../../host/spawn-memory-floor.ts";
import { present } from "../../lib/present.ts";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { needsProc } from "../../lib/test-runs/needs-proc.ts";
import { startLeased } from "../../suite-slots/leased-start.ts";
import { lockedSlots } from "../../suite-slots/suite-slot-record.ts";
import { lockFileOf } from "../../suite-slots/suite-slot-record/slot-folder.ts";
import { fullJobs } from "../../ticket-mode/jobserver/booking/ledger.ts";
import { closedAfter, madeUpDesk, socketStateDirectory } from "../../ticket-mode/jobserver/desk.test.support.ts";
import { jobserverSocket, serveJobserver } from "../../ticket-mode/jobserver/socket.ts";
import { environment as slotEnvironment, freshIn, killAll, until } from "../slot-ceiling/slot-ceiling.test.support.ts";
import { locksAreListed } from "../slot-ceiling/slot-lock.test.support.ts";
import type { Checking, Seen } from "./check-changed-lease.e2e.types.ts";

const SKIP = { skip: needsProc() };

const PROGRAM = fileURLToPath(new URL("../../../scripts/check-changed/check-changed-program.ts", import.meta.url));
const STAGES = fileURLToPath(new URL("../../../scripts/check-changed/check-stages.ts", import.meta.url));
/** The least cores on which half is more than one. */
const FEW_CPUS = cpus().length < 4 && "half of this machine's cores is one";

/** How long the program may take to reach `rstest`: node programs start one after the other, which took more than 10 seconds on CI's slow core. The wait ends at once when the run does. */
const START_LIMIT_MS = 25_000;

const scratch = temporaryDirectoryForFile("check-lease-");
const fresh = freshIn(scratch);
const started: ChildProcess[] = [];
after(() => killAll(started, scratch));

/** An `rstest` that writes its arguments and budget to `$STUB_SEEN` and ends once `$STUB_GO` exists. */
const RSTEST_STUB = `#!/usr/bin/env node
const fs = require("node:fs");
const { ATOMAUT_BUDGET_JOBS: jobs, ATOMAUT_BUDGET_RUN: run, STUB_SEEN, STUB_GO } = process.env;
const group = Number(fs.readFileSync("/proc/self/stat", "utf8").split(") ")[1].split(" ")[2]);
fs.writeFileSync(STUB_SEEN + ".part", JSON.stringify({ argv: process.argv.slice(2), jobs, run, group }));
fs.renameSync(STUB_SEEN + ".part", STUB_SEEN);
const passed = () => { fs.writeFileSync(process.env.A11Y_RSTEST_SUMMARY_FILE, JSON.stringify({ files: [] })); process.exit(0); };
setInterval(() => fs.existsSync(STUB_GO) && passed(), 20);
setTimeout(() => process.exit(1), 30000);
`;

/** A started `check:changed` of a fixture checkout, on a board with a made-up desk unless `isBoard` is false, with the `extra` of its `environment` over a ticket run's. */
async function check({ isBoard = true, environment: extra = {} }: Checking = {}) {
  const state = socketStateDirectory();
  const hostFile = written(fresh("host"), "host.json", JSON.stringify({ stateDir: state, clones: { fixture: scratch } }));
  const { desk } = madeUpDesk();
  if (isBoard) {
    const served = await serveJobserver(jobserverSocket(state), desk);
    closedAfter(() => served.close());
  }
  const root = checkout();
  const out = fresh("out");
  const [seen, go, slots] = ["seen", "go", "slots"].map((name) => join(out, name));
  const driver = written(out, "driver.mjs", DRIVER);
  const given: NodeJS.ProcessEnv = { ...slotEnvironment(slots), ATOMAUT_HOST: hostFile, ATOMAUT_TICKET_HOST: undefined, ATOMAUT_BUDGET_RUN: undefined, ATOMAUT_BUDGET_JOBS: undefined, ATOMAUT_RUN_UNIT: "", STUB_SEEN: seen, STUB_GO: go, TMPDIR: out, ...extra };
  const run = spawn(process.execPath, [driver, root], { env: given, stdio: ["ignore", "pipe", "pipe"], detached: true });
  started.push(run);
  let said = "";
  for (const stream of [run.stdout, run.stderr]) stream.on("data", (text) => { said += text; });
  const exit = new Promise<number | null>((done) => run.once("close", done));
  const seenByStub = async () => {
    await until("rstest to start, or the run to end", () => existsSync(seen) || run.exitCode !== null, START_LIMIT_MS);
    assert.ok(existsSync(seen), said);
    return JSON.parse(readFileSync(seen, "utf8")) as Seen;
  };
  return { desk, run, exit, slots: slots, seenByStub, goOn: () => writeFileSync(go, ""), said: () => said };
}

/** A checkout with one test file and a stub for `rstest`. */
function checkout(): string {
  const root = fresh("repo");
  written(root, "package.json", JSON.stringify({ name: "fixture" }));
  written(root, "src/a.test.ts", "export {};\n");
  written(root, "node_modules/.bin/rstest", RSTEST_STUB);
  return root;
}

/**
 * A script that calls `entry` with a plan of the whole suite and no other stage to run, so that what it starts is the lease, the slot and `rstest`: planning and the other stages are held by their own tests.
 */
const DRIVER = `import { entry } from ${JSON.stringify(pathToFileURL(PROGRAM).href)};
import { stagesOf } from ${JSON.stringify(new URL("../../../scripts/check-changed/stages.ts", import.meta.url).href)};
import { runStages } from ${JSON.stringify(pathToFileURL(STAGES).href)};
const plan = { base: "0".repeat(40), changed: [], lint: { kind: "files", files: [] }, tests: { kind: "fallback", fallbacks: [{ path: "package.json", why: "a case" }] }, suite: 1 };
const tests = (root, planned) => stagesOf(root, planned).filter((stage) => stage.name === "tests").map(({ after, ...stage }) => stage);
const execute = (root, planned) => runStages(tests(root, planned));
const nothing = () => {};
process.exit(await entry([], process.argv[2], { plan: () => plan, tree: () => null, execute, seed: nothing, publish: nothing }));
`;

/** The file at `path` of `root`, holding `text`, which may be run. */
function written(root: string, path: string, text: string): string {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  chmodSync(file, 0o755);
  return file;
}

test("started without a lease, with cores free, it runs its tests under a lease of more than one core", { skip: needsProc() || FEW_CPUS }, async () => {
  const checked = await check();
  const stub = await checked.seenByStub();
  const [lease, ...more] = checked.desk.leases();
  assert.deepEqual(more, []);
  assert.equal(lease.name, "check:changed");
  assert.ok(lease.jobs > 1, `the lease holds ${lease.jobs}`);
  const held = String(fullJobs(lease));
  assert.equal(stub.jobs, held, "what it was told it holds, with what it has on loan (HEY-634)");
  assert.match(present(stub.run, "the run command of the stub check"), /^\d+:check:changed$/);
  const workers = budgetWorkers(memoryLimit(), { jobs: stub.jobs, held });
  assert.ok(stub.argv.includes(`--pool.maxWorkers=${workers}`), stub.argv.join(" "));
  assert.equal(stub.group, checked.run.pid, "the run under the lease is in the caller's process group");
  if (locksAreListed(checked.slots)) assert.equal(lockedSlots(checked.slots, [0, 1]), 1);
  checked.goOn();
  assert.equal(await checked.exit, 0, checked.said());
  await until("the lease to be given back", () => checked.desk.leases().length === 0);
});

/**
 * A run of an earlier release's `budget run` has no lease to ask the board with, so this machine's figures decide when its suite starts (HEY-552). Memory figures that cannot be read hold nothing back: a test is
 * not held by the pressure this machine is under.
 */
const OF_AN_EARLIER_RELEASE = { ATOMAUT_BUDGET_JOBS: "4", ATOMAUT_BUDGET_RUN: undefined, [MEMINFO_ENV]: "/dev/null" };

for (const [how, environment] of [["a budget run", { ATOMAUT_BUDGET_RUN: "999999999:outer" }], ["a budget run of an earlier release", OF_AN_EARLIER_RELEASE]] as const) {
  test(`started inside ${how}, it books nothing again`, SKIP, async () => {
    const checked = await check({ environment });
    await checked.seenByStub();
    assert.deepEqual(checked.desk.leases(), []);
    checked.goOn();
    assert.equal(await checked.exit, 0, checked.said());
  });
}

test("with no socket of a board it runs as it did, and says nothing of a lease", SKIP, async () => {
  const checked = await check({ isBoard: false });
  const stub = await checked.seenByStub();
  assert.equal(stub.run, undefined);
  checked.goOn();
  assert.equal(await checked.exit, 0, checked.said());
  assert.doesNotMatch(checked.said(), /budget:|suite-slots:/);
});

test("an interrupt ends the run under the lease, its status is not 0, and the lease is given back", SKIP, async () => {
  const checked = await check();
  await checked.seenByStub();
  checked.run.kill("SIGINT");
  assert.notEqual(await checked.exit, 0);
  await until("the lease to be given back", () => checked.desk.leases().length === 0);
});

test("a run whose parent holds a slot asks for no lease: it is inside that slot", async () => {
  const state = socketStateDirectory();
  const hostFile = written(fresh("host"), "host.json", JSON.stringify({ stateDir: state }));
  writeFileSync(jobserverSocket(state), "");
  const slots = fresh("held");
  const lock = lockFileOf(slots, 0);
  started.push(spawn("flock", [lock, "sleep", "30"], { stdio: "ignore" }));
  const isListed = locksAreListed(slots);
  await until("the slot to be locked", () => existsSync(lock) && (!isListed || lockedSlots(slots, [0]) === 1));
  writeFileSync(lock, `${process.ppid}\t0\tx\n`);
  if (!isListed) return;
  const asked: unknown[] = [];
  const start = async (argv: readonly string[]) => {
    asked.push(argv);
    return { kind: "ran", code: 0 } as const;
  };
  const request = { name: "check:changed", env: { ATOMAUT_HOST: hostFile, ATOMAUT_SUITE_SLOT_DIR: slots }, platform: "linux" as const, start };
  assert.equal(await startLeased(request), null);
  assert.deepEqual(asked, []);
});
