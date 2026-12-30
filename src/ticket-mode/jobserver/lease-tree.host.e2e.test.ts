/** HEY-584 and HEY-603 on a real host: what a command does in a scope it made itself shows for its lease: 1 GB filled there in the metric, the `budget` tool and the learnt peak, and one busy process in the cores metric */
import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { test, type TestContext } from "node:test";

import { conciseBudget } from "../../mcp/host-tools/budget-tool.ts";
import { budgetSamples } from "../board-figures/budget-figures.ts";
import { loadPeaks } from "../host-pressure/resource-use/peaks.ts";
import { GB } from "../host-pressure/samples.test.support.ts";
import { usedOf } from "./booking/lease-memory.ts";
import { looks, looksUntil, rigOf, whyNoScopes } from "./lease.host.test.support.ts";
import type { ReadingScopes, Rig } from "./lease.host.types.ts";

const UNIT = "agent-org-run-HEY_584";
const WITHIN = 0.15;
/** Fills 1 GB and holds it until it is stopped. */
const FILL = "const held = Buffer.alloc(1024 ** 3, 1); setInterval(() => held.length, 1000)";
/** Keeps one core busy until it is stopped, or for 90 s. */
const SPIN = "const end = Date.now() + 90_000; while (Date.now() < end);";

/** A shell, as a `budget run` or a person's script waits, that runs `work` in a scope of its own named `pass`, from inside `lease`, the scope of the lease in `slice`, when it has one; it ends with the test of `context`. */
function reading(context: TestContext, { slice, pass, lease }: ReadingScopes, work: string = FILL): ChildProcess {
  const inner = `systemd-run --user --scope --quiet --unit=${pass} -- '${process.execPath}' -e '${work}'; true`;
  const script = lease === undefined ? inner : `systemd-run --user --scope --quiet --slice=${slice} --unit=${lease} -- sh -c "$0"; true`;
  const child = spawn("sh", ["-c", script, inner], { stdio: "ignore" });
  context.after(() => {
    execFileSync("sh", ["-c", `systemctl --user stop ${pass} 2>/dev/null; true`]);
    child.kill();
  });
  return child;
}

const isNearOneGigabyte = (bytes: number | undefined): boolean => bytes !== undefined && Math.abs(bytes - GB) <= GB * WITHIN;

/** What the lease of the `jobserver` of a rig is seen to use. */
const usedIn = ({ jobserver }: Rig): number | undefined => {
  const { ledger, sample } = jobserver.hostView();
  return ledger[0] === undefined ? undefined : usedOf(ledger[0], sample).usedBytes;
};

const LEASES = [{ where: "with a scope of its own", scope: `${UNIT}-cmd-${Date.now()}1.scope` }, { where: "of a person's shell", scope: undefined }];

for (const { where, scope } of LEASES) {
  test(`HEY-584: 1 GB in a scope of its own shows for a lease ${where}`, { skip: whyNoScopes(), timeout: 120_000 }, async (context) => {
    const rig = await rigOf(context, { slice: "atomaut-leasetreetest", unit: UNIT, ...(scope === undefined && { isShell: true as const }) });
    const pass = `atomaut-leasetree-${process.pid}-${scope === undefined ? "shell" : "run"}.scope`;
    const child = reading(context, { slice: rig.slice, pass, lease: scope });
    const answer = await rig.client.acquire({ pid: child.pid as number, name: "reading", jobs: 1, ...(scope !== undefined && { scope }) }, () => {});
    assert.ok(answer.ok);
    await looksUntil(rig, () => isNearOneGigabyte(usedIn(rig)));
    await looks(rig, 4000);
    const reads = { host: rig.jobserver.hostView(), waits: [], earlier: new Map(), teams: new Set<string>() };
    const samples = budgetSamples((name, value, labels = {}) => ({ labels: { __name__: name, ...labels }, value }), reads);
    assert.ok(isNearOneGigabyte(samples.find((each) => each.labels.__name__ === "atomaut_memory_lease_used_bytes")?.value), "the metric");
    const answered = conciseBudget(rig.jobserver.view());
    const said = Number(/uses (\d+\.\d+) GB/.exec(answered)?.[1]);
    assert.ok(isNearOneGigabyte(said * GB), `the budget tool says ${said} GB`);
    const ended = new Promise((resolve) => child.once("exit", resolve));
    execFileSync("systemctl", ["--user", "stop", pass]);
    await ended;
    await rig.client.release(answer.lease.id);
    await rig.jobserver.tick();
    const learnt = loadPeaks(rig.stateDirectory)["cmd:reading"];
    assert.ok(isNearOneGigabyte(learnt?.[0]?.memoryBytes), `the learnt peak: ${JSON.stringify(learnt)}`);
  });
}

/** What `atomaut_cores_lease_used` shows for the lease of the `jobserver` of a rig. */
function coresIn({ jobserver }: Rig): number | undefined {
  const reads = { host: jobserver.hostView(), waits: [], earlier: new Map(), teams: new Set<string>() };
  const samples = budgetSamples((name, value, labels = {}) => ({ labels: { __name__: name, ...labels }, value }), reads);
  return samples.find((each) => each.labels.__name__ === "atomaut_cores_lease_used")?.value;
}

const isNearOneCore = (cores: number | undefined): boolean => cores !== undefined && cores > 0.5 && cores < 1.5;

for (const { where, scope } of LEASES) {
  test(`HEY-603: one busy process in a scope of its own shows as a core for a lease ${where}`, { skip: whyNoScopes(), timeout: 120_000 }, async (context) => {
    const rig = await rigOf(context, { slice: "atomaut-leasetreetest", unit: UNIT, ...(scope === undefined && { isShell: true as const }) });
    const pass = `atomaut-leasecores-${process.pid}-${scope === undefined ? "shell" : "run"}.scope`;
    const lease = scope === undefined ? undefined : `${UNIT}-cmd-${Date.now()}2.scope`;
    const child = reading(context, { slice: rig.slice, pass, lease }, SPIN);
    const answer = await rig.client.acquire({ pid: child.pid as number, name: "reading", jobs: 1, ...(lease !== undefined && { scope: lease }) }, () => {});
    assert.ok(answer.ok);
    await looks(rig, 12_000);
    await looksUntil(rig, () => isNearOneCore(coresIn(rig)));
    assert.ok(isNearOneCore(coresIn(rig)), `the metric shows ${coresIn(rig)}`);
  });
}
