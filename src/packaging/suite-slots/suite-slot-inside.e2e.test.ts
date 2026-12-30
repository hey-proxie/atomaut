/**
 * A RUN BELOW A HOLDER IS INSIDE ITS SLOT (HEY-506), whatever its environment says: taking a second one, it could wait for its own parent. Each case uses a private slot
 * directory, never the host's.
 */
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { needsProc } from "../../lib/test-runs/needs-proc.ts";
import { admitSuite } from "../../suite-slots/parked-lease.ts";
import { holdSuiteSlot } from "../../suite-slots/suite-slot-hold-program.ts";
import { lockedSlots } from "../../suite-slots/suite-slot-record.ts";
import { lockFileOf, SLOT_ENV } from "../../suite-slots/suite-slot-record/slot-folder.ts";
import { jobserverSocket } from "../../ticket-mode/jobserver/socket.ts";
import { environment, freshIn, killAll, until } from "../slot-ceiling/slot-ceiling.test.support.ts";
import { locksAreListed } from "../slot-ceiling/slot-lock.test.support.ts";

const SKIP = { skip: needsProc() };

const UNLISTED = "a sandbox with a pid namespace of its own is shown no lock, so no ancestor is seen to hold one";
const HOLD = fileURLToPath(new URL("../../suite-slots/suite-slot-hold-program.ts", import.meta.url));

const scratch = temporaryDirectoryForFile("suite-inside-");
const fresh = freshIn(scratch);
const started: ChildProcess[] = [];
after(() => killAll(started, scratch));

describe("a run below a holder is inside its slot", () => {
  const INNER = join(scratch, "inner.mjs");
  writeFileSync(INNER, `
import { writeFileSync } from "node:fs";
import { holdSuiteSlot } from ${JSON.stringify(pathToFileURL(HOLD).href)};
import { runUnderSlot } from ${JSON.stringify(new URL("../../suite-slots/suite-slots-program.ts", import.meta.url).href)};
const [file, mode] = process.argv.slice(2);
if (mode === "holds") await holdSuiteSlot({ label: "inner", pollMs: 20 });
else await runUnderSlot({ command: "true", pollMs: 20, label: "inner" });
writeFileSync(file, process.env.${SLOT_ENV} ?? "unset");
`);
  const OUTER = join(scratch, "outer.mjs");
  writeFileSync(OUTER, `
import { spawnSync } from "node:child_process";
import { holdSuiteSlot } from ${JSON.stringify(pathToFileURL(HOLD).href)};
const [holds, runs] = process.argv.slice(2);
await holdSuiteSlot({ label: "outer", pollMs: 20 });
await holdSuiteSlot({ label: "outer again", pollMs: 20 });
const env = { ...process.env, ${SLOT_ENV}: undefined };
spawnSync(process.execPath, [${JSON.stringify(INNER)}, holds, "holds"], { env, stdio: "ignore", timeout: 8000 });
spawnSync(process.execPath, [${JSON.stringify(INNER)}, runs, "runs"], { env, stdio: "ignore", timeout: 8000 });
`);
  const OTHER = join(scratch, "other.mjs");
  writeFileSync(OTHER, `
import { writeFileSync } from "node:fs";
import { holdSuiteSlot } from ${JSON.stringify(pathToFileURL(HOLD).href)};
await holdSuiteSlot({ label: "other", pollMs: 20 });
writeFileSync(process.argv[2], "held");
setInterval(() => {}, 1000);
`);

  test("with its slot variable taken out, it takes no second slot and waits for none, though others run", { skip: needsProc() || (!locksAreListed(scratch) && UNLISTED) }, async () => {
    const directory = fresh("inner");
    const [held, holds, runs] = ["held", "holds", "runs"].map((name) => join(directory, name));
    started.push(spawn(process.execPath, [OTHER, held], { env: environment(directory), stdio: "ignore" }));
    await until("the other run to hold a slot", () => existsSync(held));
    const outer = spawn(process.execPath, [OUTER, holds, runs], { env: environment(directory), stdio: "ignore" });
    started.push(outer);
    await until("both inner runs to be done", () => existsSync(holds) && existsSync(runs));
    assert.equal(readFileSync(holds, "utf8"), "1");
  });
});

/** Lock slot 0 of `directory` by a process of its own, and record `holder` as the one that has it. */
async function lockedFor(directory: string, holder: number): Promise<void> {
  const lock = lockFileOf(directory, 0);
  started.push(spawn("flock", [lock, "sleep", "30"], { stdio: "ignore" }));
  await until("the slot to be locked", () => lockedSlots(directory, [0]) === 1);
  writeFileSync(lock, `${holder}\t0\tx\n`);
}

test("a process whose parent holds a slot of the folder the config names takes none, whatever its environment names", SKIP, async () => {
  const directory = fresh("named");
  await lockedFor(directory, process.ppid);
  const environment: Record<string, string | undefined> = {};
  await holdSuiteSlot({ label: "below", dir: directory, env: environment, platform: "linux", write: () => {} });
  assert.equal(environment[SLOT_ENV], "0");
});

test("a second suite under one budget run does not ask the board, which would park the cores the first one uses", SKIP, async () => {
  const directory = fresh("beside");
  await lockedFor(directory, process.pid);
  const state = fresh("board");
  writeFileSync(join(state, "host.json"), JSON.stringify({ stateDir: state }));
  writeFileSync(jobserverSocket(state), "");
  const asked: string[] = [];
  const connect = async (): Promise<never> => {
    asked.push("connect");
    throw new Error("away");
  };
  const environment_ = { ATOMAUT_HOST: join(state, "host.json"), ATOMAUT_BUDGET_RUN: `${process.ppid}:check` };
  const admission = await admitSuite({ env: environment_, dir: directory, label: "beside", write: () => {}, pollMs: 20, reportMs: 1000, connect, sleep: async () => {} });
  admission.release();
  assert.deepEqual(asked, []);
});
