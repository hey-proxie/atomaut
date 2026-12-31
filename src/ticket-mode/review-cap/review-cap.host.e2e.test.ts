/** HEY-610 on a real host: in a review's scope held to a small cap, a command of `budget run` that outgrows it ends with 137 and the reason, while the scope's shell still answers */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { directoryOf, rigOf, whyNoScopes } from "../jobserver/lease.host.test.support.ts";
import type { Rig } from "../jobserver/lease.host.types.ts";
import { jobserverSocket } from "../jobserver/socket.ts";
import { liveScopeSeams } from "../run-scope/live.ts";
import { ReviewCaps } from "./review-cap.ts";

const UNIT = "agent-org-run-reviewer_999611";
const MB = 1024 ** 2;
const BASE_BYTES = 384 * MB;
const WITHIN_MS = 60_000;

/** `budget run` as a reviewer's sandbox runs it, with no scope to be had, of a command that fills memory until it is stopped; as a program that asks the jobserver on `socket`. */
const budgetRun = (socket: string): string => `
import { main } from ${JSON.stringify(import.meta.resolve("../jobserver/budget-command.ts"))};
import { liveDependencies } from ${JSON.stringify(import.meta.resolve("../jobserver/live-dependencies.ts"))};
import { connectJobserver } from ${JSON.stringify(import.meta.resolve("../jobserver/socket/client.ts"))};
const fill = "const held = []; for (;;) held.push(Buffer.alloc(16 * 1024 ** 2, 1));";
const argv = ["run", "--name=fill", "--jobs=1", "--memory=128M", "--", "sh", "-c", "cat /proc/self/oom_score_adj; sleep 5; exec " + process.execPath + " -e '" + fill + "'"];
process.exitCode = await main(argv, { ...liveDependencies(), canScope: async () => false, connect: () => connectJobserver(${JSON.stringify(socket)}) });
`;

/** The environment of a reviewer's pane: none of what a run of this test's own would tell `budget run`. */
const paneEnvironment = (): NodeJS.ProcessEnv => Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== "ATOMAUT_RUN_UNIT" && !name.startsWith("ATOMAUT_BUDGET_")));

/** One look of the `jobserver` of the board of a rig, its leases handed to `caps`, and the wait for the next. */
async function lookAndCap({ jobserver }: Rig, caps: ReviewCaps): Promise<void> {
  await jobserver.tick();
  const { sample, ledger } = jobserver.hostView();
  if (!("unavailable" in sample)) await caps.apply({ scopes: sample.scopes, leases: ledger, isSettled: true });
  await sleep(500);
}

/** A shell in a review's scope of the slice of `rig`, capped at {@link BASE_BYTES}, stopped with the test of `context`. */
async function reviewShell(context: TestContext, rig: Rig) {
  const scope = `${UNIT}-${Date.now()}.scope`;
  const properties = [`MemoryMax=${BASE_BYTES}`, "MemorySwapMax=0", "OOMPolicy=continue"].flatMap((property) => ["-p", property]);
  const shell = spawn("systemd-run", ["--user", "--scope", "--quiet", `--slice=${rig.slice}`, `--unit=${scope}`, ...properties, "--", "bash"], { stdio: "pipe", env: paneEnvironment() });
  context.after(() => void spawnSync("systemctl", ["--user", "stop", scope]));
  const said: string[] = [];
  for (const stream of [shell.stdout, shell.stderr]) stream.on("data", (chunk) => void said.push(String(chunk)));
  return { shell, scope, directory: await directoryOf(shell, rig.slice), said: () => said.join("") };
}

test("HEY-610: a command that outgrows its review's cap ends with 137 and the reason, and the review's shell still answers", { skip: whyNoScopes(), timeout: 120_000 }, async (context) => {
  const rig = await rigOf(context, { slice: "atomaut-reviewcaptest", unit: UNIT });
  const { shell, directory, said } = await reviewShell(context, rig);
  const caps = new ReviewCaps({ sliceDir: async () => dirname(directory), read: (path) => readFile(path, "utf8"), busctl: liveScopeSeams().busctl, log: (line) => assert.fail(line), baseBytes: BASE_BYTES });
  shell.stdin.write(`"${process.execPath}" --input-type=module -e "$(cat <<'RUN'${budgetRun(jobserverSocket(rig.stateDirectory))}RUN\n)"; echo "ended $?"; echo "still here"\n`);

  const deadline = Date.now() + WITHIN_MS;
  while (!said().includes("still here")) {
    assert.ok(Date.now() < deadline, said());
    await lookAndCap(rig, caps);
  }

  assert.match(said(), /^1000$/m, "the command is the first to be stopped");
  assert.match(said(), /budget: fill was stopped for memory \(exit code 137\): this review is held to 0\.5 GB, 0\.1 GB of it for this command\n/);
  assert.match(said(), /ended 137\nstill here\n/);
  shell.stdin.end();
});
