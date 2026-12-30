/** HEY-552: the check takes a suite slot only once the board has given it a lease. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readdirSync } from "node:fs";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { SLOT_DIR_ENV, SLOT_ENV } from "../../suite-slots/suite-slot-record/slot-folder.ts";
import { closedAfter } from "../../ticket-mode/jobserver/desk.test.support.ts";
import { servedBoard } from "../suite-slots/suite-board.test.support.ts";
import { checkoutWith, CLI, STEADY, until } from "./slow-core.test.support.ts";

/** The environment of a run outside any budget run or slot, which is no runner's, with `slots` as its slot folder and `host` as its host file. */
const unleasedEnvironment = (slots: string, host: string | undefined): NodeJS.ProcessEnv => ({ ...process.env, CI: undefined, [SLOT_DIR_ENV]: slots, [SLOT_ENV]: undefined, ATOMAUT_HOST: host, ATOMAUT_TICKET_HOST: undefined, ATOMAUT_BUDGET_RUN: undefined, ATOMAUT_BUDGET_JOBS: undefined });

const slotLocks = (directory: string): string[] => readdirSync(directory).filter((name) => /^slot-\d+\.lock$/.test(name));

test("outside a budget run the check asks the board for its lease, and takes no slot before it has one", { timeout: 60_000 }, async () => {
  const root = checkoutWith({ "src/steady.e2e.test.ts": STEADY });
  const slots = temporaryDirectory("slow-core-slots-");
  const board = await servedBoard();
  closedAfter(() => board.close());
  board.block();
  const running = spawn(process.execPath, [CLI, "--root", root, "--files", "src/steady.e2e.test.ts"], { env: unleasedEnvironment(slots, board.env.ATOMAUT_HOST), stdio: "ignore" });
  closedAfter(() => void running.kill());
  const exited = once(running, "exit");
  const isAsking = (): boolean => board.desk.waiting().some(({ name }) => name === "slow-core");
  await until(() => isAsking() || running.exitCode !== null);
  assert.ok(isAsking(), "the check ended without asking for a lease");
  assert.deepEqual(slotLocks(slots), []);
  board.open();
  assert.deepEqual(await exited, [0, null]);
  assert.deepEqual(slotLocks(slots), ["slot-0.lock"]);
});
