/** HEY-610 on a real host: a command in a pid namespace of its own, as in a reviewer's sandbox, is known by its host pid, its 300 MB show, and ending only its outer `bwrap` ends it, holding or waiting */
import assert from "node:assert/strict";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";

import { endCutOffSandboxes } from "../run-scope/cut-off-sandboxes.ts";
import { directoryOf, looksUntil, rigOf, whyNoScopes } from "./lease.host.test.support.ts";
import type { Rig } from "./lease.host.types.ts";
import { usedOf } from "./lease-memory.ts";
import { innermostPid } from "./sandbox-pid.ts";
import { jobserverSocket } from "./socket.ts";

const UNIT = "agent-org-run-reviewer_999610";
const MB = 1024 ** 2;
const GB = 1024 ** 3;

const hasSandbox = spawnSync("bwrap", ["--dev-bind", "/", "/", "--unshare-pid", "--proc", "/proc", "true"]).status === 0;
const skip = whyNoScopes() || (hasSandbox ? false : "bwrap cannot make a sandbox here");

/** A `budget run`'s part, as a program: ask the jobserver on `socket` for `memoryBytes`, say when it waits and when it holds, and fill 300 MB once it does. */
const holder = (socket: string, memoryBytes: number): string => `
import { connectJobserver } from ${JSON.stringify(import.meta.resolve("./client.ts"))};
const client = await connectJobserver(${JSON.stringify(socket)});
await client.acquire({ pid: process.pid, name: "sandboxed", jobs: 1, memoryBytes: ${memoryBytes}, wait: true }, () => console.log("waiting"));
const held = Buffer.alloc(300 * 1024 ** 2, 1);
console.log("holds");
setInterval(() => held.length, 1000);
`;

/** A {@link holder} of `memoryBytes` in a sandbox in a review's scope of the slice of `rig`, stopped with the test of `context`: the outer `bwrap`, the scope's directory and what it has said. */
async function sandboxed(context: TestContext, rig: Rig, memoryBytes: number) {
  const scope = `${UNIT}-${Date.now()}.scope`;
  const sandbox = ["bwrap", "--dev-bind", "/", "/", "--unshare-pid", "--proc", "/proc", "--", process.execPath, "--input-type=module", "-e", holder(jobserverSocket(rig.stateDirectory), memoryBytes)];
  const outer = spawn("systemd-run", ["--user", "--scope", "--quiet", `--slice=${rig.slice}`, `--unit=${scope}`, "--", ...sandbox], { stdio: ["ignore", "pipe", "inherit"] });
  context.after(() => void spawnSync("systemctl", ["--user", "stop", scope]));
  const said: string[] = [];
  outer.stdout.on("data", (chunk) => {
    said.push(String(chunk));
  });
  return { outer, scope, directory: await directoryOf(outer, rig.slice), said: () => said.join("") };
}

const pidsIn = (directory: string): number[] => {
  try {
    return readFileSync(join(directory, "cgroup.procs"), "utf8").split("\n").filter(Boolean).map(Number);
  } catch {
    return [];
  }
};

/** One look of the board for cut-off sandboxes over the scopes of `rig`, whose slice holds `directory`. */
const endCutOff = (rig: Rig, directory: string): Promise<void> => endCutOffSandboxes({ sliceDir: async () => dirname(directory), read: (path) => readFile(path, "utf8"), kill: (pid) => void process.kill(pid, "SIGKILL"), log: () => {} }, rig.jobserver.hostView().sample);

/** End the `outer` `bwrap` of a sandbox, as Ctrl-C in a reviewer does. */
async function endOutside(outer: ChildProcess): Promise<void> {
  const ended = new Promise((resolve) => outer.once("exit", resolve));
  outer.kill("SIGKILL");
  await ended;
}

test("HEY-610: a sandboxed command that holds a lease is counted, and ends when its outer side has gone", { skip, timeout: 120_000 }, async (context) => {
  const rig = await rigOf(context, { slice: "atomaut-sandboxtest", unit: UNIT });
  const { outer, directory } = await sandboxed(context, rig, GB);
  const used = (): number => {
    const { ledger, sample } = rig.jobserver.hostView();
    return ledger[0] === undefined ? 0 : (usedOf(ledger[0], sample).usedBytes ?? 0);
  };
  await looksUntil(rig, () => used() >= 300 * MB);
  const [{ pid }] = rig.jobserver.hostView().ledger;
  assert.ok(pidsIn(directory).includes(pid), "the lease names the host's pid");
  assert.equal(innermostPid(readFileSync(`/proc/${pid}/status`, "utf8")), 2);

  await endOutside(outer);
  assert.ok(pidsIn(directory).includes(pid), "what is inside lives on without the board");
  await rig.jobserver.tick();
  await endCutOff(rig, directory);
  await looksUntil(rig, () => rig.jobserver.hostView().ledger.length === 0 && pidsIn(directory).length === 0);
});

test("HEY-610: a sandboxed command that waits for a lease ends, and its ask with it, when its outer side has gone", { skip, timeout: 120_000 }, async (context) => {
  const rig = await rigOf(context, { slice: "atomaut-sandboxtest", unit: UNIT });
  const first = await rig.client.acquire({ pid: process.pid, name: "first", jobs: 1, memoryBytes: 30 * GB }, () => assert.fail("it fits"));
  assert.ok(first.ok);
  const { outer, directory, said } = await sandboxed(context, rig, 30 * GB);
  await looksUntil(rig, () => said().includes("waiting"));

  await endOutside(outer);
  assert.equal(rig.jobserver.waiting().length, 1);
  await rig.jobserver.tick();
  await endCutOff(rig, directory);
  await looksUntil(rig, () => rig.jobserver.waiting().length === 0 && pidsIn(directory).length === 0);
  assert.equal(said().includes("holds"), false);
});
