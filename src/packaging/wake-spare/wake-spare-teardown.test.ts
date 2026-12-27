/**
 * `packages/agent-org/src/wake.ts`, #2323: a SPAWNED engineer is ended when its row closes, and it acts as the
 * workers account. Its own file, and not a block in `wake.test.ts`, for #2280's reason: that file spawns `route`,
 * which reaches `gh`, so the token-less acceptance job refused it and verified nothing. Every fact the teardown
 * reads -- herdr, GitHub, git -- is injected here, so the row's declared Acceptance is a command the job can RUN.
 * The `work-tick` process that calls the teardown is in `wake-spare-teardown.e2e.test.ts`, and the `wake` entry and the real `git` are in `wake-spare-teardown-process.e2e.test.ts`.
 * A line that counts carries `rows`, with exactly one row in it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deliver as settlingDeliver } from "../../wake/fyi-queue.ts";
import { engineerRoles } from "../../wake/pull-request-spawn-orders.ts";
import { consecutiveClean } from "../../wake/release-line-and-seats.ts";
import { spawnEnvironment, WORKERS_GH_CONFIG_DIR } from "../../wake/pull-request-spawn-orders.ts";
import { readSpareCycles, sparePathsFrom } from "../../wake/session-endings.ts";
import { registerSpawn } from "../../wake/fyi-delivery-and-limits.ts";
import { startedPanes } from "../started-programs/started-pane.ts";
import { hostConfigPath } from "../../host/host-config.ts";
import type { TemporaryDirectoryBody } from "../index.types.ts";

/** #2546: a test that is not ABOUT the clear's five-second settle does not wait it; `wake-clear-settle.test.ts` pins the delay. */
const noSettle = () => {};
const deliver = (...[orders, { agents: present, roster }, dependencies]: Parameters<typeof settlingDeliver>) => settlingDeliver(orders, { agents: present, roster }, { ...dependencies, sleep: noSettle });
/**
 * Runs `body` in a new temporary folder, which is removed after it, even when `body` throws.
 * @param prefix the start of the folder's name
 * @param body what runs in the folder
 * @param body.directory the folder's path
 */
function inTemporaryDirectory(prefix: string, body: TemporaryDirectoryBody): void {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  try {
    body(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}


/**
 * The processes that exist, by label: a family member is found among them by its label, not from a list of addresses.
 * @param spec each process's label, with its herdr status
 */
const agents = (spec: Record<string, string>) =>
  Object.entries(spec).map(([label, status]) => ({ label, status }));
/** A fixture roster that holds standing roles, so a spawn is told apart from a prompt to a standing session. */
const ROSTER = ["worker-capture", "worker-judge", "worker-tooling"];

/** A `herdr` that records every call and answers `workspace create` as the live org did on 2026-09-23. */
function recordingHerdr() {
  const calls: string[][] = [];
  const pane = startedPanes();
  const run = (arguments_: string[]) => {
    calls.push(arguments_);
    const answered = pane(arguments_);
    if (answered !== null) return answered;
    if (arguments_.join(" ").includes("workspace create")) {
      return JSON.stringify({ result: { root_pane: { pane_id: "wB:p1" }, workspace: { workspace_id: "wB" } } });
    }
    return "{}";
  };
  return { calls, run, said: (verb: string) => calls.map((c) => c.join(" ")).filter((s) => s.includes(verb)) };
}

const ROW_ORDER = {
  session: "engineers",
  cause: "ready-row-unclaimed",
  causeKey: "engineers/ready-row-unclaimed/2131",
  prompt: "Ready row #2131 is unclaimed. Claim it with `--session=<you>`.",
};
/** Nobody is running: every engineer role is absent from herdr's workspace list. */
const NOBODY = agents({ ceo: "working", "product-manager": "working" });

test("#2505: the engineer roster lists no standing address, so every engineer is a spare-family instance", () => {
  assert.deepEqual(engineerRoles(), []);
});


const T0 = Date.UTC(2026, 8, 24, 12, 0, 0);
const HOUR = 3_600_000;

/** `n` clean cycle lines, each for one row, as `consecutiveClean` reads them. */
const clean = (n: number) => Array.from({ length: n }, () => ({ clean: true, rows: [1] }));

test("#2323 (3): consecutiveClean -- empty says EMPTY, 20 clean is 20, and a failure resets the run", () => {
  const failed = { clean: false, rows: [1] };
  assert.deepEqual(consecutiveClean([]), { run: 0, empty: true },
    "no line is not `0 of 20 clean`: nothing has been measured");
  assert.deepEqual(consecutiveClean([failed]), { run: 0, empty: false }, "one failure IS a measurement");
  assert.deepEqual(consecutiveClean(clean(20)), { run: 20, empty: false });
  assert.deepEqual(consecutiveClean([...clean(19), failed, ...clean(3)]), { run: 3, empty: false });
  assert.equal(consecutiveClean([...clean(20), failed]).run, 0, "a failure LAST leaves nothing");
});

test("#2323: an unreadable ledger line is a FAILED cycle, so a corrupt line cannot bridge a run of clean ones", () => {
  const raw = `${JSON.stringify({ role: "worker-4", row: 1, at: 1, rows: [1], clean: true, why: "x" })}\nnot json\n`
    + `${JSON.stringify({ role: "worker-4", row: 2, at: 2, rows: [2], clean: true, why: "x" })}\n`;
  const read = readSpareCycles("x", (() => raw) as never);
  assert.equal(read.length, 3);
  assert.equal(consecutiveClean(read).run, 1);
  assert.deepEqual(readSpareCycles("x", (() => { throw Object.assign(new Error("no"), { code: "ENOENT" }); }) as never), []);
});

test("#2323 (4): the spawn's workspace carries GH_CONFIG_DIR=/home/agent/workers/gh, and an explicit override wins", () => {
  assert.equal(WORKERS_GH_CONFIG_DIR, "/home/agent/workers/gh");
  assert.deepEqual(spawnEnvironment(), { GH_CONFIG_DIR: "/home/agent/workers/gh", ATOMAUT_HOST: hostConfigPath() });
  assert.deepEqual(spawnEnvironment({ GH_CONFIG_DIR: "/home/agent/leads/gh" }), { GH_CONFIG_DIR: "/home/agent/leads/gh", ATOMAUT_HOST: hostConfigPath() });

  const herdr = recordingHerdr();
  deliver([ROW_ORDER], { agents: NOBODY, roster: ROSTER }, { run: herdr.run });
  assert.deepEqual(herdr.said("workspace create"),
    [`--session org workspace create --label worker-capture --no-focus --env DBUS_SESSION_BUS_ADDRESS=disabled: --env GH_CONFIG_DIR=/home/agent/workers/gh --env ATOMAUT_HOST=${hostConfigPath()}`],
    "through the production entry: the env is on the call that creates the shell the agent starts in");
  const over = recordingHerdr();
  deliver([ROW_ORDER], { agents: NOBODY, roster: ROSTER }, { run: over.run, env: spawnEnvironment({ GH_CONFIG_DIR: "/elsewhere" }) });
  assert.match(over.said("workspace create")[0], / --env GH_CONFIG_DIR=\/elsewhere /);
  assert.ok(!over.said("workspace create")[0].includes("workers/gh"));
});

test("#2323: deliver tells `registerSpawn` about a process it STARTED, and about no other", () => {
  const told: string[] = [];
  deliver([ROW_ORDER], { agents: NOBODY, roster: ROSTER }, { run: recordingHerdr().run, registerSpawn: (r) => { told.push(r); } });
  assert.deepEqual(told, ["worker-capture"]);
  const standing: string[] = [];
  deliver([ROW_ORDER], { agents: agents({ "worker-judge": "idle" }), roster: ROSTER }, { run: recordingHerdr().run, registerSpawn: (r) => { standing.push(r); } });
  assert.deepEqual(standing, [], "a prompt to a standing session starts nothing");
});

test("#2323: registering a spawn over a live entry writes the FAILED cycle the missing teardown left", () => {
  inTemporaryDirectory("wake-register-", (directory) => {
    const paths = sparePathsFrom(join(directory, "wake-ledger"));
    registerSpawn(paths, "worker-4", T0);
    assert.deepEqual(readSpareCycles(paths.cycles), [], "a first spawn leaves nothing behind it");
    registerSpawn(paths, "worker-4", T0 + HOUR);
    const [line] = readSpareCycles(paths.cycles);
    assert.equal(line.clean, false);
    assert.match(line.why, /left without the teardown/);
    assert.deepEqual(JSON.parse(readFileSync(paths.registry, "utf8")), { "worker-4": { spawnedAt: T0 + HOUR, rows: [] } });
  });
});
