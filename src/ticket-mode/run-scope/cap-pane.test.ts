// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker, busctl and /proc are injected; the pool is driven over fakes
/** HEY-141: the pool caps each run's pane before its agent starts, and the panes it finds open when it starts up */
import { test } from "node:test";
import assert from "node:assert/strict";
import { poolFixture } from "../pool-fixture.ts";
import { herdrName } from "../pool.ts";
import { fakeHost, inHerdr } from "./scope-fixture.ts";

const SHELL = 4000;
const NAME = herdrName("NBF-1");

const created = (made: ReturnType<typeof capping>) => made.herdr.calls.find((args) => args.includes("create"))!;

/** A pool that caps runs, over a herdr that names every pane's shell and a host that refuses the scope for `refusal`, with the order of herdr's and busctl's calls. */
function capping(refusal?: string) {
  const made = poolFixture();
  const order: string[] = [];
  const host = fakeHost({ [SHELL]: inHerdr() }, { total: 1000, refuse: () => refusal });
  const herdr = (args: string[]): string => {
    if (args.includes("process-info")) return JSON.stringify({ result: { process_info: { shell_pid: SHELL } } });
    if (args.includes("start") || args.includes("create")) order.push(args.includes("start") ? "agent start" : "workspace create");
    return made.herdr.run(args);
  };
  const runScopes = { ...host.seams, busctl: async (args: readonly string[]) => { order.push("busctl"); await host.seams.busctl(args); } };
  return { ...made, host, order, capped: () => made.restart({ herdr, runScopes }) };
}

test("HEY-141: a run's shell is in its own capped scope before its agent starts, and carries the unit's name", async () => {
  const made = capping();
  await made.capped().tick();
  assert.deepEqual(made.order, ["workspace create", "busctl", "agent start"]);
  assert.ok(made.host.processes[SHELL]!.cgroup.endsWith("/agent-org-run-NBF_1-100.scope"));
  assert.ok(created(made).includes("AGENT_ORG_RUN_UNIT=agent-org-run-NBF_1"), created(made).join(" "));
});

test("HEY-141: a host that refuses the scope still starts the run, and the log says once that it is not capped", async () => {
  const made = capping("Failed to connect to bus");
  const said = await logged(() => made.capped().tick());
  assert.equal(made.entry("NBF-1").phase, "running");
  assert.equal(said.filter((line) => line.includes("NBF-1: memory scope not made (Failed to connect to bus); the run is not capped")).length, 1, said.join(""));
  assert.equal(made.host.processes[SHELL]!.score, 500);
});

test("HEY-141: a pool given no runScopes asks herdr for no shell and names no unit", async () => {
  const made = poolFixture();
  await made.pool.tick();
  assert.deepEqual(made.herdr.calls.filter((args) => args.includes("process-info") || args.some((arg) => arg.startsWith("AGENT_ORG_RUN_UNIT="))), []);
});

test("HEY-141: a run already open when the instance starts is moved under its cap", async () => {
  const made = capping();
  await made.pool.tick();
  made.status.set(NAME, "working");
  assert.deepEqual(made.host.calls, []);
  await made.capped().reconcile();
  assert.ok(made.host.processes[SHELL]!.cgroup.endsWith("/agent-org-run-NBF_1-100.scope"));
});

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
