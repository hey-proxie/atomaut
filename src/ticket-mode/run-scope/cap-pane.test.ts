/** HEY-141, HEY-143: the pool puts each run's pane in a scope before its agent starts, and the panes it finds open when it starts up */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { herdrName } from "../pool/pool.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { REVIEW_START_MS, startFeedbackSweeps } from "../server.ts";
import { paneScoper } from "./cap-pane.ts";
import type { HerdrRun, PendingWork, RestoreStream, ScheduledRun } from "./cap-pane.types.ts";
import { liftCapsArguments } from "./scope.ts";
import type { IsLoaded } from "./scope.types.ts";
import { fakeHost, HERDR_CGROUP, inHerdr } from "./scope-fixture.ts";

const SHELL = 4000;
const REVIEWER_SHELL = 5000;
const NAME = herdrName("NBF-1");

const created = (made: ReturnType<typeof capping>) => present(made.herdr.calls.find((commandArguments) => commandArguments.includes("create")), "the herdr create call of the cap pane");

/** A pool that scopes runs, over a herdr that names every pane's shell and a host that refuses the scope for `refusal` and answers `isLoaded`, with the order of herdr's and busctl's calls. */
function capping(refusal?: string, isLoaded?: IsLoaded) {
  const made = poolFixture();
  const order: string[] = [];
  const host = fakeHost({ [SHELL]: inHerdr(), [REVIEWER_SHELL]: inHerdr() }, { refuse: () => refusal, ...(isLoaded !== undefined && { isLoaded }) });
  const herdr = (commandArguments: string[]): string => {
    if (commandArguments.includes("process-info")) return JSON.stringify({ result: { process_info: { shell_pid: commandArguments.includes("reviewer:p1") ? REVIEWER_SHELL : SHELL } } });
    if (commandArguments.includes("pane") && commandArguments.includes("list")) return JSON.stringify({ result: { panes: [{ pane_id: "reviewer:p1" }] } });
    if (commandArguments.includes("start") || commandArguments.includes("create")) order.push(commandArguments.includes("start") ? "agent start" : "workspace create");
    return made.herdr.run(commandArguments);
  };
  const busctl = async (commandArguments: readonly string[]) => {
    order.push("busctl");
    await new Promise((later) => setImmediate(later));
    await host.seams.busctl(commandArguments);
  };
  const runScopes = { ...host.seams, busctl };
  return { ...made, host, order, capped: () => made.restart({ herdr, runScopes }) };
}

test("HEY-141: a run's shell is in its own scope before its agent starts, and carries the unit's name", async () => {
  const made = capping();
  await made.capped().tick();
  assert.deepEqual(made.order, ["workspace create", "busctl", "agent start"]);
  assert.ok(made.host.processes[SHELL].cgroup.endsWith("/agent-org-run-NBF_1-100.scope"));
  assert.ok(created(made).includes("ATOMAUT_RUN_UNIT=agent-org-run-NBF_1"), created(made).join(" "));
});

test("HEY-141: a host that refuses the scope still starts the run, and the log says once that it is not in a scope", async () => {
  const made = capping("Failed to connect to bus");
  const said = await logged(() => made.capped().tick());
  assert.equal(made.entry("NBF-1").phase, "running");
  assert.equal(said.filter((line) => line.includes("NBF-1: run scope not made (Failed to connect to bus); the run is not in a scope")).length, 1, said.join(""));
  assert.equal(made.host.processes[SHELL].score, 500);
});

test("HEY-141: a pool given no runScopes asks herdr for no shell and names no unit", async () => {
  const made = poolFixture();
  await made.pool.tick();
  assert.deepEqual(made.herdr.calls.filter((commandArguments) => commandArguments.includes("process-info") || commandArguments.some((argument) => argument.startsWith("ATOMAUT_RUN_UNIT="))), []);
});

test("HEY-141: a run already open when the instance starts is moved into its scope", async () => {
  const made = capping();
  await made.pool.tick();
  made.status.set(NAME, "working");
  assert.deepEqual(made.host.calls, []);
  await made.capped().reconcile();
  assert.ok(made.host.processes[SHELL].cgroup.endsWith("/agent-org-run-NBF_1-100.scope"));
});

test("HEY-141: the sweep scopes a run whose pane herdr restored, and raises a pane that is no run's without moving it", async () => {
  const made = capping();
  await made.pool.tick();
  made.status.set(NAME, "working");
  await made.capped().keepRunsCapped();
  assert.ok(made.host.processes[SHELL].cgroup.endsWith("/agent-org-run-NBF_1-100.scope"));
  assert.deepEqual([made.host.processes[REVIEWER_SHELL].cgroup, made.host.processes[REVIEWER_SHELL].score], [HERDR_CGROUP, 500]);
});

test("HEY-141: on a host that refuses the scope, the sweep says once for a pane that its run is not in a scope", async () => {
  const made = capping("Failed to connect to bus");
  const pool = made.capped();
  const said = await logged(async () => {
    await pool.tick();
    made.status.set(NAME, "working");
    await pool.keepRunsCapped();
    await pool.keepRunsCapped();
  });
  assert.equal(said.filter((line) => line.includes("the run is not in a scope")).length, 1, said.join(""));
});

test("HEY-141: a pane two callers take at once gets one scope, and neither says it is not in one", async () => {
  const made = capping();
  await made.pool.tick();
  made.status.set(NAME, "working");
  const pool = made.capped();
  const said = await logged(async () => { await Promise.all([pool.keepRunsCapped(), pool.keepRunsCapped()]); });
  assert.deepEqual(made.order.filter((step) => step === "busctl"), ["busctl"]);
  assert.deepEqual(said.filter((line) => line.includes("not in a scope")), []);
});

test("HEY-141: the server sweeps the panes every minute", () => {
  const swept: number[] = [];
  const scheduled: ScheduledRun[] = [];
  const idle = { watchFeedback: async () => {}, releaseReviewers: async () => {}, retargetStacked: async () => {}, rebaseStacked: async () => {}, reviewNewHeads: async () => {} };
  startFeedbackSweeps({ ...idle, keepRunsCapped: async () => { swept.push(scheduled.length); } }, (run, ms) => { scheduled.push({ run, ms }); });
  const everyMinute = scheduled.filter(({ ms }) => ms === REVIEW_START_MS);
  for (const { run } of everyMinute) run();
  assert.equal(swept.length, 1);
});

test("HEY-143: a reviewer's pane is moved into a scope of its own, so that its peaks are measured", async () => {
  const made = capping();
  const seat = "reviewer-nbl-ui-netbox-7";
  const shell = 6000;
  const host = fakeHost({ [shell]: inHerdr() });
  const herdr = (commandArguments: string[]): string => {
    if (commandArguments.includes("workspace") && commandArguments.includes("list")) return JSON.stringify({ result: { workspaces: [{ label: seat, workspace_id: "r1", agent_status: "working" }] } });
    if (commandArguments.includes("process-info")) return JSON.stringify({ result: { process_info: { shell_pid: shell } } });
    if (commandArguments.includes("pane") && commandArguments.includes("list")) return JSON.stringify({ result: { panes: [] } });
    return made.herdr.run(commandArguments);
  };
  await made.restart({ herdr, runScopes: host.seams, reviewerHeads: new Map([[seat, "h1"]]) }).keepRunsCapped();
  assert.match(host.processes[shell].cgroup, /\/agent-org-run-reviewer_nbl_ui_netbox_7-\d+\.scope$/);
});

test("HEY-143: the sweep lifts the caps of a scope an earlier release made", async () => {
  const made = capping();
  await made.pool.tick();
  made.status.set(NAME, "working");
  const scope = "agent-org-run-NBF_1-7.scope";
  made.host.processes[SHELL].cgroup = `/user.slice/agent-org-runs.slice/${scope}`;
  await made.capped().keepRunsCapped();
  assert.deepEqual(made.host.calls, [liftCapsArguments(scope)]);
});

/** What the sweep says of a run in a scope of an earlier release, whose cap lift is refused, when the manager answers `isLoaded`. */
async function saidOfRefusedLift(isLoaded: IsLoaded): Promise<string[]> {
  const made = capping("Access denied", isLoaded);
  await made.pool.tick();
  made.status.set(NAME, "working");
  made.host.processes[SHELL].cgroup = "/user.slice/agent-org-runs.slice/agent-org-run-NBF_1-7.scope";
  return logged(() => made.capped().keepRunsCapped());
}

test("HEY-486: a cap lift that finds the scope gone logs nothing", async () => {
  assert.deepEqual(await saidOfRefusedLift(async () => false), []);
});

test("HEY-486: a refused cap lift is one line", async () => {
  const said = await saidOfRefusedLift(async () => true);
  assert.equal(said.length, 1, said.join(""));
  assert.match(said[0], /NBF-1: a memory cap of an earlier release may still be on the run's scope \(Access denied\) level=error\n$/);
});

/** What the board says of a run whose pane herdr refuses to describe with `code`. */
async function saidWhenHerdrRefuses(code: string): Promise<string[]> {
  const made = poolFixture();
  const stderr = `{"error":{"code":"${code}","message":"pane w6DK:p1 not found"}}\n`;
  const herdr = (commandArguments: string[]): string => {
    if (commandArguments.includes("process-info")) throw Object.assign(new Error(`Command failed: herdr ${commandArguments.join(" ")}\n${stderr}`), { stderr });
    return made.herdr.run(commandArguments);
  };
  const pool = made.restart({ herdr, runScopes: fakeHost({}).seams });
  const lines = await logged(() => pool.tick());
  return lines.filter((line) => line.includes("run scope not made"));
}

/** The board's log lines while `work` runs. */
async function logged(work: PendingWork): Promise<string[]> {
  const said: string[] = [];
  const restore = captureInto(said);
  try {
    await work();
    return said;
  } finally {
    restore();
  }
}

/** Send what the board writes to its log into `said`. Returns what puts the log back. */
function captureInto(said: string[]): RestoreStream {
  const write = process.stderr.write;
  process.stderr.write = ((chunk: string) => { said.push(chunk); return true; }) as typeof process.stderr.write;
  return () => { process.stderr.write = write; };
}

test("HEY-364: a pane that closed before its scope was made is one info line, without herdr's own JSON", async () => {
  const said = await saidWhenHerdrRefuses("pane_not_found");
  assert.equal(said.length, 1, said.join(""));
  assert.match(said[0], /NBF-1: run scope not made \(its pane closed first\); there is nothing to put in a scope level=info\n$/);
  assert.doesNotMatch(said[0], /"error"/);
});

test("HEY-364: a scope that cannot be made for a pane that is there stays an error, on one line", async () => {
  const said = await saidWhenHerdrRefuses("pane_busy");
  assert.match(said.join(""), /NBF-1: run scope not made \(Command failed: herdr .*pane_busy.*\); the run is not in a scope level=error\n$/);
  assert.equal(said.join("").trimEnd().split("\n").length, 1);
});

const NO_PROCESS = "Call failed: Failed to set unit properties: No such process";

/** A pool with one open run whose scope is refused for want of a process, its shell gone when `shell.ended`, and what the board says of each sweep's scope. */
async function refusedForNoProcess() {
  const made = capping(NO_PROCESS);
  await made.pool.tick();
  made.status.set(NAME, "working");
  const shell = { ended: false };
  const read = (path: string): string => {
    if (shell.ended && path === `/proc/${SHELL}/cgroup`) throw new Error("ENOENT");
    return made.host.seams.read(path);
  };
  const pool = made.restart({ herdr: withOneShell(made.herdr), runScopes: { ...made.host.seams, read } });
  const sweep = async () => {
    const said = await logged(() => pool.keepRunsCapped());
    return said.filter((line) => line.includes("run scope not made"));
  };
  return { shell, sweep };
}

/** `herdr`, naming {@link SHELL} as every pane's shell and listing no pane of its own to raise. */
function withOneShell(herdr: HerdrRun) {
  return (commandArguments: string[]): string => {
    if (commandArguments.includes("process-info")) return JSON.stringify({ result: { process_info: { shell_pid: SHELL } } });
    if (commandArguments.includes("pane") && commandArguments.includes("list")) return JSON.stringify({ result: { panes: [] } });
    return herdr.run(commandArguments);
  };
}

test("HEY-465: a shell that ended first is one info line", async () => {
  const made = await refusedForNoProcess();
  made.shell.ended = true;
  const said = await made.sweep();
  assert.equal(said.length, 1, said.join(""));
  assert.match(said[0], /NBF-1: run scope not made \(its process ended first\); there is nothing to put in a scope level=info\n$/);
});

test("HEY-465: a live shell refused for want of a process stays an error", async () => {
  const made = await refusedForNoProcess();
  const said = await made.sweep();
  assert.match(said.join(""), /NBF-1: run scope not made \(Call failed: .*No such process\); the run is not in a scope level=error\n$/);
});

test("HEY-465: an ended shell's info line does not silence a later error of the same pane, and each is said once", async () => {
  const made = await refusedForNoProcess();
  made.shell.ended = true;
  const first = await made.sweep();
  made.shell.ended = false;
  const second = await made.sweep();
  const third = await made.sweep();
  assert.deepEqual([first, second, third].map(levelsOf), [["info"], ["error"], []]);
});

/** The level each line of `said` ends with. */
const levelsOf = (said: readonly string[]): string[] => said.map((line) => present(/ level=(\w+)/.exec(line), "the level value of the line")[1]);

const SEAT = "reviewer-7";

/** A pool with a reviewer at {@link SEAT}, a host its shell is in herdr's cgroup of, which refuses a scope for `refusal`, and the scoping its board is given. */
function reviewerAtSeat(refusal?: string) {
  const made = capping();
  const host = fakeHost({ [REVIEWER_SHELL]: inHerdr() }, { refuse: () => refusal });
  const busctl = async (commandArguments: readonly string[]) => {
    await new Promise((later) => setImmediate(later));
    await host.seams.busctl(commandArguments);
  };
  const runScopes = { ...host.seams, busctl };
  const herdr = (commandArguments: string[]): string => {
    if (commandArguments.includes("workspace") && commandArguments.includes("list")) return JSON.stringify({ result: { workspaces: [{ label: SEAT, workspace_id: "reviewer", agent_status: "working" }] } });
    if (commandArguments.includes("process-info")) return JSON.stringify({ result: { process_info: { shell_pid: REVIEWER_SHELL } } });
    if (commandArguments.includes("pane") && commandArguments.includes("list")) return JSON.stringify({ result: { panes: [] } });
    return made.herdr.run(commandArguments);
  };
  const scopePane = paneScoper({ herdrSession: made.deps({}).settings.herdrSession, herdrCall: async (commandArguments) => herdr(commandArguments), runScopes, now: () => 100 });
  const pool = made.restart({ herdr, runScopes, reviewerHeads: new Map([[SEAT, "h1"]]) });
  return { host, scopePane, pool };
}

test("HEY-553: the board's scopePane moves a reviewer's shell into its own scope, and a sweep during or after it makes no second one", async () => {
  const { host, scopePane, pool } = reviewerAtSeat();
  await Promise.all([scopePane(SEAT, "reviewer:p1"), pool.keepRunsCapped()]);
  await pool.keepRunsCapped();
  const { cgroup } = present(host.processes[REVIEWER_SHELL], "the reviewer's shell");
  assert.ok(cgroup.endsWith("/agent-org-run-reviewer_7-100.scope"), cgroup);
  assert.equal(host.calls.filter((call) => call.includes("StartTransientUnit")).length, 1);
});

test("HEY-553: a scope that cannot be made for a reviewer's pane is logged and rejects nothing", async () => {
  const { scopePane } = reviewerAtSeat("Failed to connect to bus");
  const said = await logged(() => scopePane(SEAT, "reviewer:p1"));
  assert.equal(said.filter((line) => line.includes("reviewer-7: run scope not made (Failed to connect to bus); the run is not in a scope")).length, 1, said.join(""));
});
