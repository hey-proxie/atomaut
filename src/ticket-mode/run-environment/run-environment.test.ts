import assert from "node:assert/strict";
import { test } from "node:test";

import { claudePidOf } from "./pane-process.ts";
import { livePaneEnvironment, lostKeys, parseEnviron, runEnvironmentOf } from "./run-environment.ts";

/**
 * What `herdr pane process-info` answers for a pane whose foreground is `processes`.
 * @param processes the processes in the pane's foreground
 */
const infoOf = (processes: readonly Record<string, unknown>[]): string => JSON.stringify({ id: "cli:pane:process_info", result: { process_info: { foreground_processes: processes, pane_id: "w1:p1" }, type: "pane_process_info" } });

test("A11-279: claudePidOf names the foreground claude process, and nothing for a pane without one or an answer that is not herdr's", () => {
  assert.equal(claudePidOf(infoOf([{ name: "bash", pid: 10 }, { name: "claude", pid: 4242 }])), 4242);
  assert.equal(claudePidOf(infoOf([{ name: "bash", pid: 10 }])), null);
  assert.equal(claudePidOf(infoOf([])), null);
  assert.equal(claudePidOf("not json"), null);
  assert.equal(claudePidOf(JSON.stringify({ type: "ok" })), null);
});

test("A11-279: parseEnviron reads the NUL-separated pairs of /proc/<pid>/environ, a value keeping its own `=`", () => {
  assert.deepEqual(parseEnviron("ATOMAUT_TICKET=A11-1\0PATH=/bin\0K=a=b\0"), { ATOMAUT_TICKET: "A11-1", PATH: "/bin", K: "a=b" });
  assert.deepEqual(parseEnviron(""), {});
});

test("A11-279: livePaneEnv asks herdr for the pane's claude process and reads that process's environment; a failed read is null", async () => {
  const asked: string[][] = [];
  const read: number[] = [];
  const environment = livePaneEnvironment(async (commandArguments) => { asked.push(commandArguments); return infoOf([{ name: "claude", pid: 77 }]); }, "tickets", { environ: (pid) => { read.push(pid); return "ATOMAUT_TICKET=A11-1\0"; } });
  assert.deepEqual(await environment("w1:p1"), { ATOMAUT_TICKET: "A11-1" });
  assert.deepEqual([asked, read], [[["--session", "tickets", "pane", "process-info", "--pane", "w1:p1"]], [77]]);
  assert.equal(await livePaneEnvironment(async () => infoOf([]), "tickets", { environ: () => "X=1\0" })("w1:p1"), null, "no claude process in the pane");
  assert.equal(await livePaneEnvironment(async () => { throw new Error("pane_not_found"); }, "tickets")("w1:p1"), null, "herdr refuses");
  assert.equal(await livePaneEnvironment(async () => infoOf([{ name: "claude", pid: 77 }]), "tickets", { environ: () => { throw new Error("EACCES"); } })("w1:p1"), null, "/proc refuses");
});

test("A11-279: lostKeys lists the keys the pane lacks or holds with another value, except the host file's path, which only has to be there", () => {
  const wanted = runEnvironmentOf({ hostFile: "/h.json" }, { ticket: { key: "A11-1", branch: "a11-1" } } as never);
  assert.deepEqual(wanted, { ATOMAUT_TICKET: "A11-1", ATOMAUT_TICKET_BRANCH: "a11-1", ATOMAUT_TICKET_HOST: "/h.json" });
  assert.deepEqual(lostKeys(wanted, { ...wanted, PATH: "/bin" }), []);
  assert.deepEqual(lostKeys(wanted, { PATH: "/bin" }), ["ATOMAUT_TICKET", "ATOMAUT_TICKET_BRANCH", "ATOMAUT_TICKET_HOST"]);
  assert.deepEqual(lostKeys(wanted, { ...wanted, ATOMAUT_TICKET_HOST: "/moved/host.json" }), [], "a host file that moved since the run started is not a lost environment");
  assert.deepEqual(lostKeys(wanted, { ...wanted, ATOMAUT_TICKET: "A11-2" }), ["ATOMAUT_TICKET"], "another run's ticket is");
  assert.deepEqual(lostKeys(wanted, { ...wanted, ATOMAUT_TICKET_BRANCH: "a11-2" }), ["ATOMAUT_TICKET_BRANCH"]);
});

test("A11-279: lostKeys never counts TMPDIR: a run started before runs had a private one is healthy, and a pane that lost everything lists the ticket's keys alone", () => {
  const wanted = runEnvironmentOf({ hostFile: "/h.json", runTmpBase: "/base" }, { ticket: { key: "A11-1", branch: "a11-1" } } as never);
  assert.equal(wanted.TMPDIR, "/base/run-t-A11-1");
  assert.deepEqual(lostKeys(wanted, { ATOMAUT_TICKET: "A11-1", ATOMAUT_TICKET_BRANCH: "a11-1", ATOMAUT_TICKET_HOST: "/h.json" }), []);
  assert.deepEqual(lostKeys(wanted, { ...wanted, TMPDIR: "/tmp/other" }), []);
  assert.equal(wanted.NODE_COMPILE_CACHE, "/base/run-t-A11-1/node-compile-cache", "HEY-320: the run's compile cache is inside its TMPDIR");
  assert.deepEqual(lostKeys(wanted, { ...wanted, NODE_COMPILE_CACHE: "/home/x/.cache/node-compile-cache" }), [], "HEY-320: nor is the cache, which a run started before it holds otherwise");
  assert.deepEqual(lostKeys(wanted, {}), ["ATOMAUT_TICKET", "ATOMAUT_TICKET_BRANCH", "ATOMAUT_TICKET_HOST"]);
});

test("HEY-487: a run is given its memory folder and keeps the pane's NODE_OPTIONS, and one started before is not started again", () => {
  const entry = { ticket: { key: "A11-1", branch: "a11-1" } } as never;
  const wanted = runEnvironmentOf({ hostFile: "/h.json", runTmpBase: "/base", memory: { base: "/shm", preload: "/state/preload.cjs" }, nodeOptions: "--max-old-space-size=100" }, entry);
  assert.equal(wanted.ATOMAUT_MEMORY_FOLDER, "/shm/run-t-A11-1");
  assert.equal(wanted.ATOMAUT_SESSION_TMPDIR, "/base/run-t-A11-1");
  assert.equal(wanted.TMPDIR, "/base/run-t-A11-1", "the TMPDIR stays on the drive");
  assert.equal(wanted.NODE_OPTIONS, "--max-old-space-size=100 --require=/state/preload.cjs");
  assert.deepEqual(lostKeys(wanted, { ATOMAUT_TICKET: "A11-1", ATOMAUT_TICKET_BRANCH: "a11-1", ATOMAUT_TICKET_HOST: "/h.json" }), []);
  assert.deepEqual(lostKeys(wanted, { ...wanted, NODE_OPTIONS: "--inspect" }), []);
});
