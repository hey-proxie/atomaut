/**
 * HEY-559, on a real host: a review ends while a command it started still runs, holds a suite slot and ignores SIGTERM. The review is ended by the pool's own retire (`end-reviewer.ts`), the command is gone within
 * the grace and its slot is free. The scope's name uses a pull request number no live review has, the slot is in a directory of the test's own, and herdr lists no pane, so no real run is touched.
 *
 * The command takes the slot without the runner's own slot and lease, and one process of it leaves its parent and ignores SIGTERM, as what a finished review leaves behind did: only SIGKILL ends it. The board's own
 * `busctl` needs the session bus, which a run's shell has off.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeReviewer } from "../../plugins/fakes/reviewer.ts";
import { SERVICE_UNITS_ENV } from "../../plugins/programs/service-manager-under-tests.ts";
import { lockedSlots, slotNumbersIn } from "../../suite-slots/suite-slot-record.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { retireReviewerAndScopes } from "../pool-reviewers/end-reviewer.ts";
import type { IsDone } from "./end-reviewer-scopes.host.e2e.types.ts";
import { STOP_GRACE_MS } from "./end-scope.ts";
import { liveScopeSeams } from "./live.ts";

const HEAD = "a1".repeat(20);
/** No repository of the organisation has a pull request this high. */
const NUMBER = 990_000 + (process.pid % 9000);
/** It holds `test`, so that the unit made of it can be named as the test's own. */
const SEAT = `reviewer-test-${NUMBER}`;
/** What the test's own units begin with: the guard on the service manager refuses a test the read or reset of another (HEY-373). */
const OWN = `agent-org-run-reviewer_test_${NUMBER}`;
const SCOPE = `${OWN}-${Date.now()}.scope`;
process.env[SERVICE_UNITS_ENV] = OWN;
const SLOTS = new URL("../../suite-slots/suite-slots.ts", import.meta.url).pathname;
const SLACK_MS = 5000;

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function until(isDone: IsDone, ms: number): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end; await wait(100)) if (isDone()) return true;
  return isDone();
}

/** A loop that ends by itself: the test waits up to 60 s and then a grace, and `timeout` would not end a command that traps `TERM` (HEY-596). */
const SLEEPS_300_S = "n=0; while [ $n -lt 300 ]; do sleep 1; n=$((n+1)); done";

const NOT_RUN = process.env.ATOMAUT_HOST_TESTS === "1" ? false : "it makes a real systemd scope: set ATOMAUT_HOST_TESTS=1 to run it";

test("a review ends while a command it started holds a suite slot and ignores SIGTERM: the command is gone within the grace, and the slot is free", { skip: NOT_RUN }, async (context) => {
  const bus = process.env.DBUS_SESSION_BUS_ADDRESS;
  process.env.DBUS_SESSION_BUS_ADDRESS = `unix:path=${process.env.XDG_RUNTIME_DIR}/bus`;
  context.after(() => {
    if (bus === undefined) delete process.env.DBUS_SESSION_BUS_ADDRESS;
    else process.env.DBUS_SESSION_BUS_ADDRESS = bus;
  });
  const directory = temporaryDirectory("reviewer-scope-");
  const [held, slotDirectory] = [join(directory, "held"), join(directory, "slots")];
  const slots = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^ATOMAUT_(SUITE_SLOT|BUDGET_)/.test(name) && name !== "CI"));
  slots.ATOMAUT_SUITE_SLOT_DIR = slotDirectory;
  const session = "host-test";
  const holder = `trap '' TERM; echo $$ > "${held}"; ${SLEEPS_300_S}`;
  const detached = `(trap '' TERM; setsid sh -c '${SLEEPS_300_S}' &); exec "$@"`;
  spawn("systemd-run", ["--user", "--scope", "--quiet", `--unit=${SCOPE}`, "--", "sh", "-c", detached, "sh", process.execPath, SLOTS, "run", "--", "sh", "-c", holder], { env: { ...slots, HERDR_SESSION: session }, stdio: "ignore", detached: true }).unref();
  context.after(() => {
    try {
      execFileSync("systemctl", ["--user", "kill", "--signal=KILL", SCOPE], { stdio: "ignore" });
    } catch {
      // The scope is gone, which is what the test asks.
    }
  });
  assert.ok(await until(() => existsSync(held), 60_000), "the command runs");
  assert.equal(lockedSlots(slotDirectory, slotNumbersIn(slotDirectory)), 1, "it holds a suite slot");
  const pids = execFileSync("sh", ["-c", `cat /sys/fs/cgroup$(systemctl --user show --property=ControlGroup --value ${SCOPE})/cgroup.procs`], { encoding: "utf8" }).split("\n").filter(Boolean).map(Number);

  const url = `https://github.com/o/r/pull/${NUMBER}`;
  const board = {
    deps: { runScopes: liveScopeSeams() }, settings: { stateDir: directory, herdrSession: session }, store: { get: () => ({ entries: [] }) },
    herdrCall: async () => JSON.stringify({ result: { panes: [] } }), reviewerStarted: new Set([`${url}@${HEAD}`]), reviewerRereviewed: new Set<string>(), reviewerMemory: { looks: new Map(), heads: new Map([[SEAT, HEAD]]) },
  } as unknown as PoolContext;

  const endedAt = Date.now();
  await retireReviewerAndScopes(board, createFakeReviewer(), { pr: url });
  assert.ok(await until(() => pids.every((pid) => !isAlive(pid)), STOP_GRACE_MS + SLACK_MS), "every process of the scope is gone");
  assert.ok(Date.now() - endedAt >= STOP_GRACE_MS, "the detached process lasted until the SIGKILL");
  assert.ok(await until(() => lockedSlots(slotDirectory, slotNumbersIn(slotDirectory)) === 0, SLACK_MS), "its suite slot is free");
});
