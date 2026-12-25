// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the sweep over fake refresh seams, and startFeedbackSweeps with a fake `every`; no timer, no git, no network
/** HEY-203: the board runs the clone-install sweep every ten minutes, says each outcome once, and a clone that throws does not stop the others. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { FEEDBACK_MS, startFeedbackSweeps } from "../server.ts";
import type { RefreshDependencies } from "./refresh.types.ts";
import { CLONE_INSTALL_MS, cloneInstallSweep } from "./sweep.ts";
import type { BoardStop, CloneInstallSweep, ScheduledSweep, StderrRestore } from "./sweep.types.ts";

const idle = (): void => {};
const noProjectCheckouts = async (): Promise<void> => {};
const pool = { watchFeedback: idle, releaseReviewers: idle, retargetStacked: idle, rebaseStacked: idle, reviewNewHeads: idle } as never;

test("startFeedbackSweeps schedules cloneInstall every 10 minutes, and a throwing sweep is reported", async () => {
  const scheduled: ScheduledSweep[] = [];
  startFeedbackSweeps(pool, (run, ms) => { scheduled.push({ run, ms }); }, { cloneInstall: () => Promise.reject(new Error("git is gone")) });
  assert.equal(CLONE_INSTALL_MS, 600_000);
  assert.deepEqual(scheduled.map(({ ms }) => ms), [FEEDBACK_MS, FEEDBACK_MS, FEEDBACK_MS, FEEDBACK_MS, FEEDBACK_MS, CLONE_INSTALL_MS]);
  const said = await stderrDuring(async () => { scheduled[5].run(); await new Promise((resolve) => setImmediate(resolve)); });
  assert.deepEqual(said, ["ticket:serve: the clones' installs could not be refreshed: git is gone\n"]);
});

/**
 * What `work` writes to stderr, as lines, while it runs.
 * @param work the work to run
 * @returns the lines
 */
async function stderrDuring(work: CloneInstallSweep): Promise<string[]> {
  const said: string[] = [];
  const restore = sayingInto(said);
  try {
    await work();
    return said;
  } finally {
    restore();
  }
}

/**
 * Sends what is written to stderr into `said`, until the function given back puts stderr as it was.
 * @param said the lines written to stderr
 */
function sayingInto(said: string[]): StderrRestore {
  const stderr = process.stderr.write;
  process.stderr.write = ((line: string) => { said.push(line); return true; }) as typeof process.stderr.write;
  return () => { process.stderr.write = stderr; };
}

/** What the sweep says of a clone whose fetch fails with its git ended by `signal`, or by none, on a board that `stopping` answers for. */
async function saidOfAFailedFetch(stopping: BoardStop["isStopping"], signal: string | null = "SIGTERM"): Promise<string[]> {
  const said: string[] = [];
  const git = async (): Promise<string> => { throw Object.assign(new Error("could not resolve host"), { signal }); };
  await cloneInstallSweep({ clones: () => ({ down: "/r/down" }), refresh: { ...fake([]), git }, projectCheckouts: noProjectCheckouts, say: (line) => { said.push(line); }, isStopping: stopping, settle: async () => {} })();
  return said;
}

/**
 * Deps whose git answers by clone path: a clone at `/r/down` throws, the others hold a lockfile.
 * @param installs where the folder of each install is recorded
 * @returns the deps
 */
function fake(installs: string[]): RefreshDependencies {
  return {
    git: async (cwd, commandArguments) => {
      if (cwd === "/r/down") throw new Error("could not resolve host");
      const call = commandArguments.join(" ");
      if (call === "ls-remote --symref origin HEAD") return "ref: refs/heads/main\tHEAD\n";
      if (call.startsWith("rev-parse --verify")) return "blob\n";
      if (call.startsWith("show ")) return "lockfileVersion: '9.0'\n";
      return "";
    },
    run: async (cwd) => { installs.push(cwd); return { status: 0, output: "" }; },
    published: async () => null, now: () => 0, beforeTickOf: () => null, installArgv: () => ["pnpm", "install", "--frozen-lockfile"],
  };
}

test("the sweep goes through each clone, says each outcome, and a clone that throws is failed without stopping the next", async () => {
  const installs: string[] = [];
  const said: string[] = [];
  const up = temporaryDirectory("clone-sweep-");
  await cloneInstallSweep({ clones: () => ({ down: "/r/down", up }), refresh: fake(installs), projectCheckouts: noProjectCheckouts, say: (line) => { said.push(line); } })();
  assert.match(said[0], /^clone-install: down: failed: could not resolve host$/);
  assert.match(said[1], /^clone-install: up: refreshed: /, "the next clone still went");
  assert.deepEqual(installs, [up]);
});

test("the same line is not said again while it stays the same", async () => {
  const said: string[] = [];
  const sweep = cloneInstallSweep({ clones: () => ({ down: "/r/down" }), refresh: fake([]), projectCheckouts: noProjectCheckouts, say: (line) => { said.push(line); } });
  await sweep();
  await sweep();
  assert.equal(said.length, 1);
});

test("HEY-247: the project-checkout pass runs before the clones, and a pass that throws is said once and the clones still go", async () => {
  const order: string[] = [];
  const said: string[] = [];
  const refresh = fake([]);
  const watched: RefreshDependencies = { ...refresh, git: async (cwd, commandArguments) => { order.push("clone"); return refresh.git(cwd, commandArguments); } };
  const up = temporaryDirectory("clone-sweep-");
  const sweep = cloneInstallSweep({ clones: () => ({ up }), refresh: watched, projectCheckouts: async () => { order.push("project"); throw new Error("git is gone\nsecond line"); }, say: (line) => { said.push(line); } });
  await sweep();
  await sweep();
  assert.equal(order[0], "project");
  assert.ok(order.includes("clone"), "the clones went after the pass threw");
  assert.deepEqual(said.filter((line) => line.includes("project checkouts")), ["clone-install: the project checkouts could not be moved: git is gone"]);
});

test("HEY-364: a fetch the board's own stop ended is no failure, and the same line at any other time stays as it was", async () => {
  assert.deepEqual(await saidOfAFailedFetch(() => true), ["clone-install: down: failed: could not resolve host (cut off by the board's stop) level=info"]);
  assert.deepEqual(await saidOfAFailedFetch(() => false), ["clone-install: down: failed: could not resolve host"]);
  assert.deepEqual(await saidOfAFailedFetch(() => true, null), ["clone-install: down: failed: could not resolve host"], "a fetch that failed of itself during a stop");
});
