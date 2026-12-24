// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker, busctl and /proc are injected; the pool is driven over fakes
/** HEY-141, HEY-143: the pool puts each run's pane in a scope before its agent starts, and the panes it finds open when it starts up */
import { test } from "node:test";
import assert from "node:assert/strict";
import { poolFixture } from "../pool/pool-fixture.ts";
import { herdrName } from "../pool/pool.ts";
import { REVIEW_START_MS, startFeedbackSweeps } from "../server.ts";
import { fakeHost, inHerdr, HERDR_CGROUP } from "./scope-fixture.ts";
import { liftCapsArgs } from "./scope.ts";

const SHELL = 4000;
const REVIEWER_SHELL = 5000;
const NAME = herdrName("NBF-1");

const created = (made: ReturnType<typeof capping>) => made.herdr.calls.find((args) => args.includes("create"))!;

/** A pool that scopes runs, over a herdr that names every pane's shell and a host that refuses the scope for `refusal`, with the order of herdr's and busctl's calls. */
function capping(refusal?: string) {
  const made = poolFixture();
  const order: string[] = [];
  const host = fakeHost({ [SHELL]: inHerdr(), [REVIEWER_SHELL]: inHerdr() }, { refuse: () => refusal });
  const herdr = (args: string[]): string => {
    if (args.includes("process-info")) return JSON.stringify({ result: { process_info: { shell_pid: args.includes("reviewer:p1") ? REVIEWER_SHELL : SHELL } } });
    if (args.includes("pane") && args.includes("list")) return JSON.stringify({ result: { panes: [{ pane_id: "reviewer:p1" }] } });
    if (args.includes("start") || args.includes("create")) order.push(args.includes("start") ? "agent start" : "workspace create");
    return made.herdr.run(args);
  };
  const busctl = async (args: readonly string[]) => {
    order.push("busctl");
    await new Promise((later) => setImmediate(later));
    await host.seams.busctl(args);
  };
  const runScopes = { ...host.seams, busctl };
  return { ...made, host, order, capped: () => made.restart({ herdr, runScopes }) };
}

test("HEY-141: a run's shell is in its own scope before its agent starts, and carries the unit's name", async () => {
  const made = capping();
  await made.capped().tick();
  assert.deepEqual(made.order, ["workspace create", "busctl", "agent start"]);
  assert.ok(made.host.processes[SHELL]!.cgroup.endsWith("/agent-org-run-NBF_1-100.scope"));
  assert.ok(created(made).includes("ATOMAUT_RUN_UNIT=agent-org-run-NBF_1"), created(made).join(" "));
});

test("HEY-141: a host that refuses the scope still starts the run, and the log says once that it is not in a scope", async () => {
  const made = capping("Failed to connect to bus");
  const said = await logged(() => made.capped().tick());
  assert.equal(made.entry("NBF-1").phase, "running");
  assert.equal(said.filter((line) => line.includes("NBF-1: run scope not made (Failed to connect to bus); the run is not in a scope")).length, 1, said.join(""));
  assert.equal(made.host.processes[SHELL]!.score, 500);
});

test("HEY-141: a pool given no runScopes asks herdr for no shell and names no unit", async () => {
  const made = poolFixture();
  await made.pool.tick();
  assert.deepEqual(made.herdr.calls.filter((args) => args.includes("process-info") || args.some((arg) => arg.startsWith("ATOMAUT_RUN_UNIT="))), []);
});

test("HEY-141: a run already open when the instance starts is moved into its scope", async () => {
  const made = capping();
  await made.pool.tick();
  made.status.set(NAME, "working");
  assert.deepEqual(made.host.calls, []);
  await made.capped().reconcile();
  assert.ok(made.host.processes[SHELL]!.cgroup.endsWith("/agent-org-run-NBF_1-100.scope"));
});

test("HEY-141: the sweep scopes a run whose pane herdr restored, and raises a pane that is no run's without moving it", async () => {
  const made = capping();
  await made.pool.tick();
  made.status.set(NAME, "working");
  await made.capped().keepRunsCapped();
  assert.ok(made.host.processes[SHELL]!.cgroup.endsWith("/agent-org-run-NBF_1-100.scope"));
  assert.deepEqual([made.host.processes[REVIEWER_SHELL]!.cgroup, made.host.processes[REVIEWER_SHELL]!.score], [HERDR_CGROUP, 500]);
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
  const scheduled: { run: () => void; ms: number }[] = [];
  const idle = { watchFeedback: async () => {}, releaseReviewers: async () => {}, retargetStacked: async () => {}, rebaseStacked: async () => {}, reviewNewHeads: async () => {} };
  startFeedbackSweeps({ ...idle, keepRunsCapped: async () => { swept.push(scheduled.length); } }, (run, ms) => { scheduled.push({ run, ms }); });
  const everyMinute = scheduled.filter(({ ms }) => ms === REVIEW_START_MS);
  everyMinute.forEach(({ run }) => run());
  assert.equal(swept.length, 1);
});

test("HEY-143: a reviewer's pane is moved into a scope of its own, so that its peaks are measured", async () => {
  const made = capping();
  const seat = "reviewer-nbl-ui-netbox-7";
  const shell = 6000;
  const host = fakeHost({ [shell]: inHerdr() });
  const herdr = (args: string[]): string => {
    if (args.includes("workspace") && args.includes("list")) return JSON.stringify({ result: { workspaces: [{ label: seat, workspace_id: "r1", agent_status: "working" }] } });
    if (args.includes("process-info")) return JSON.stringify({ result: { process_info: { shell_pid: shell } } });
    if (args.includes("pane") && args.includes("list")) return JSON.stringify({ result: { panes: [] } });
    return made.herdr.run(args);
  };
  await made.restart({ herdr, runScopes: host.seams, reviewerHeads: new Map([[seat, "h1"]]) }).keepRunsCapped();
  assert.match(host.processes[shell]!.cgroup, /\/agent-org-run-reviewer_nbl_ui_netbox_7-\d+\.scope$/);
});

test("HEY-143: the sweep lifts the caps of a scope an earlier release made", async () => {
  const made = capping();
  await made.pool.tick();
  made.status.set(NAME, "working");
  const scope = "agent-org-run-NBF_1-7.scope";
  made.host.processes[SHELL]!.cgroup = `/user.slice/agent-org-runs.slice/${scope}`;
  await made.capped().keepRunsCapped();
  assert.deepEqual(made.host.calls, [liftCapsArgs(scope)]);
});

/** What the board says of a run whose pane herdr refuses to describe with `code`. */
async function saidWhenHerdrRefuses(code: string): Promise<string[]> {
  const made = poolFixture();
  const stderr = `{"error":{"code":"${code}","message":"pane w6DK:p1 not found"}}\n`;
  const herdr = (args: string[]): string => {
    if (args.includes("process-info")) throw Object.assign(new Error(`Command failed: herdr ${args.join(" ")}\n${stderr}`), { stderr });
    return made.herdr.run(args);
  };
  const pool = made.restart({ herdr, runScopes: fakeHost({}).seams });
  return (await logged(() => pool.tick())).filter((line) => line.includes("run scope not made"));
}

/** The board's log lines while `work` runs. */
async function logged(work: () => Promise<void>): Promise<string[]> {
  const said: string[] = [];
  const restore = captureInto(said);
  await work().finally(restore);
  return said;
}

/** Send what the board writes to its log into `said`. Returns what puts the log back. */
function captureInto(said: string[]): () => void {
  const write = process.stderr.write;
  process.stderr.write = ((chunk: string) => { said.push(String(chunk)); return true; }) as typeof process.stderr.write;
  return () => { process.stderr.write = write; };
}

test("HEY-364: a pane that closed before its scope was made is one info line, without herdr's own JSON", async () => {
  const said = await saidWhenHerdrRefuses("pane_not_found");
  assert.equal(said.length, 1, said.join(""));
  assert.match(said[0]!, /NBF-1: run scope not made \(its pane closed first\); there is nothing to put in a scope level=info\n$/);
  assert.doesNotMatch(said[0]!, /"error"/);
});

test("HEY-364: a scope that cannot be made for a pane that is there stays an error, on one line", async () => {
  const said = await saidWhenHerdrRefuses("pane_busy");
  assert.match(said.join(""), /NBF-1: run scope not made \(Command failed: herdr .*pane_busy.*\); the run is not in a scope level=error\n$/);
  assert.equal(said.join("").trimEnd().split("\n").length, 1);
});
