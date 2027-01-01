/** HEY-677: herdr is asked once which process a pane runs, and again as soon as `/proc` shows that the answer may have changed. */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { PoolContext } from "../pool/pool-context.types.ts";
import { HERDR_CALL_MS } from "../pool/pool-herdr.ts";
import type { HerdrAsync } from "../pool/pool-herdr.types.ts";
import { capPane, raisePanes, shellOf } from "../run-scope/cap-pane.ts";
import type { CapHost } from "../run-scope/cap-pane.types.ts";
import { openPanes } from "../run-scope/end-left-scopes/open-panes.ts";
import type { ScopeSeams } from "../run-scope/scope.types.ts";
import { livePaneClaudeStart } from "./claude-process-start.ts";
import { claudePidIn, claudePidOf, shellPidIn } from "./pane-process.ts";
import { livePaneEnvironment } from "./run-environment.ts";

/** The `/proc/<pid>/stat` of a process named `comm` that started `started` ticks after boot, in the group `group` of a terminal whose foreground group is `foreground`. */
const statOf = ({ comm = "claude", started = 100, group = 4242, foreground = 4242 } = {}): string => `4242 (${comm}) S 1 ${group} 4000 34816 ${foreground} 4194560 1000 0 0 0 10 5 0 0 20 0 12 0 ${started} 1000000 5000`;

/** A herdr that names the processes `host` holds now, and counts what it is asked, and the `/proc` of that host. */
function paneHost() {
  const host = { claude: 4242 as number | null, shell: 4000, files: new Map([["/proc/4242/stat", statOf()], ["/proc/4000/stat", statOf({ comm: "zsh" })], ["/proc/stat", "btime 1766000000\n"]]), asked: [] as string[] };
  const herdr: HerdrAsync = async (commandArguments) => {
    host.asked.push(commandArguments.join(" "));
    const foreground = host.claude === null ? [] : [{ name: "claude", pid: host.claude }];
    return JSON.stringify({ result: { process_info: { shell_pid: host.shell, foreground_processes: foreground } } });
  };
  const read = (path: string): string => {
    const text = host.files.get(path);
    if (text === undefined) throw new Error(`ENOENT ${path}`);
    return text;
  };
  const ask = { herdrCall: herdr, herdrSession: "tickets", pane: "w1:p1", read };
  return { host, herdr, read, ask };
}

/** The `environ` of a process, naming how many times one has been read, each pid read being added to `reads`. */
const environmentOf = (reads: number[]) => (pid: number): string => {
  reads.push(pid);
  return `READ=${reads.length}\0`;
};

test("HEY-677: two reads of one live pane ask herdr once, and the environment and the start are still read from /proc each time", async () => {
  const { host, herdr, read } = paneHost();
  const environments: number[] = [];
  const environment = livePaneEnvironment(herdr, "tickets", { environ: environmentOf(environments), file: read });
  const startedAt = livePaneClaudeStart(herdr, "tickets", async (path) => read(path));

  assert.deepEqual(await environment("w1:p1"), { READ: "1" });
  assert.deepEqual(await environment("w1:p1"), { READ: "2" });
  assert.equal(await startedAt("w1:p1"), 1_766_000_001_000);

  assert.deepEqual(host.asked, ["--session tickets pane process-info --pane w1:p1"], "the two readers of a pane share one answer");
});

const CHANGES = {
  "the process ended": (files: Map<string, string>) => files.delete("/proc/4242/stat"),
  "its pid is another process's now": (files: Map<string, string>) => files.set("/proc/4242/stat", statOf({ started: 101 })),
  "it runs another program": (files: Map<string, string>) => files.set("/proc/4242/stat", statOf({ comm: "bash" })),
  "it left the foreground of its terminal": (files: Map<string, string>) => files.set("/proc/4242/stat", statOf({ foreground: 5000 })),
};

for (const [what, change] of Object.entries(CHANGES)) {
  test(`HEY-677: herdr is asked again when ${what}, and the new process in the pane is the one read`, async () => {
    const { host, ask } = paneHost();
    assert.equal(await claudePidIn(ask), 4242);
    change(host.files);
    host.claude = 5000;
    host.files.set("/proc/5000/stat", statOf({ started: 200, group: 5000, foreground: 5000 }));

    assert.equal(await claudePidIn(ask), 5000);
    assert.equal(await claudePidIn(ask), 5000);

    assert.equal(host.asked.length, 2);
  });
}

test("HEY-677: a pane with no Claude process, or one whose process cannot be checked, is asked about every time", async () => {
  const { host, ask } = paneHost();
  host.claude = null;
  assert.equal(await claudePidIn(ask), null);
  host.claude = 4242;
  assert.equal(await claudePidIn(ask), 4242, "a Claude process that appears is seen at the next ask");
  host.files.clear();
  assert.equal(await claudePidIn(ask), 4242);
  assert.equal(await claudePidIn(ask), 4242);
  assert.equal(host.asked.length, 4);
});

test("HEY-677: what is kept is one pane's, in one session", async () => {
  const { host, ask } = paneHost();
  await claudePidIn(ask);
  await claudePidIn({ ...ask, pane: "w2:p1" });
  await claudePidIn({ ...ask, herdrSession: "other" });
  await shellPidIn(ask);
  assert.equal(host.asked.length, 4);
});

test("HEY-677: the shell of a pane is asked for once while it lives, whatever it runs and whether or not it is in the foreground", async () => {
  const { host, herdr, read } = paneHost();
  const context = { herdrCall: herdr, settings: { herdrSession: "tickets" }, deps: {} } as unknown as CapHost;

  assert.equal(await shellOf(context, "w1:p1", read), 4000);
  host.files.set("/proc/4000/stat", statOf({ comm: "claude", group: 4000 }));
  assert.equal(await shellOf(context, "w1:p1", read), 4000);
  assert.equal(host.asked.length, 1);

  host.shell = 6000;
  host.files.set("/proc/4000/stat", statOf({ comm: "zsh", started: 900 }));
  assert.equal(await shellOf(context, "w1:p1", read), 6000, "another process with the old shell's pid is not the pane's shell");
  assert.equal(host.asked.length, 2);
});

test("HEY-677: the sweep's three askers of a pane's shell share one answer", async () => {
  const { host, herdr, read } = paneHost();
  const listing: HerdrAsync = async (commandArguments, timeoutMs) =>
    commandArguments.includes("list") ? JSON.stringify({ result: { panes: [{ pane_id: "w1:p1" }] } }) : herdr(commandArguments, timeoutMs);
  const seams = { read: (path: string) => (path.endsWith("/cgroup") ? "0::/runs.slice/atomaut-run-HEY-1-1.scope\n" : read(path)), list: () => [], write: () => {}, isLoaded: async () => false, busctl: async () => {}, wait: async () => {} } as unknown as ScopeSeams;
  const context = { herdrCall: listing, settings: { herdrSession: "tickets" }, deps: { runScopes: seams }, capSaid: new Set<string>(), now: () => 0 } as unknown as PoolContext;

  const sweep = async () => {
    await capPane(context, { label: "HEY-1", unit: "atomaut-run-HEY-1", pane: "w1:p1" });
    await raisePanes(context);
    await openPanes(context, seams);
  };
  await sweep();
  await sweep();

  assert.deepEqual(host.asked, ["--session tickets pane process-info --pane w1:p1"]);
});

test("HEY-677: herdr is given its usual time to answer, and a pid that is no whole number names no process", async () => {
  const timeouts: number[] = [];
  const herdr: HerdrAsync = async (_commandArguments, timeoutMs) => {
    timeouts.push(timeoutMs);
    return "{}";
  };

  assert.equal(await claudePidIn({ herdrCall: herdr, herdrSession: "tickets", pane: "w1:p1", read: () => "" }), null);

  assert.deepEqual(timeouts, [HERDR_CALL_MS]);
  assert.equal(claudePidOf(JSON.stringify({ result: { process_info: { foreground_processes: [{ name: "claude", pid: 1.5 }] } } })), null);
});
