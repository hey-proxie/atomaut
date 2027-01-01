/**
 * Ten tool calls at once, on a board with seven tickets at work, each program start from the board's thread holding it as it did live (HEY-660, `host-read-burst.preload.ts`: a model).
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { BOARD_KEY } from "../../../scripts/loop/loop-load-stand-ins.ts";
import { startThrowawayInstance } from "../../../scripts/loop-load-program/instance.ts";
import { waitFor } from "../../../scripts/loop-load-program/wait.ts";
import { SERVICE_NAMES } from "../../install/service.ts";
import { boardClientOf } from "../../mcp/board/board-client.ts";
import { readQueue } from "../../mcp/board/board-reads.ts";
import { checkInTools } from "../../mcp/check-in/check-in-tool.ts";
import { readTools } from "../../mcp/read-tools.ts";
import { herdrName } from "../pool/pool-herdr.ts";
import { saveQueue } from "../queue-store/queue.ts";
import { queueOf } from "../queue-store/queue-fixture.ts";
import type { TimedHost } from "./host-read-burst.e2e.types.ts";

/** What `/api/host` has to answer within. */
const HOST_ANSWER_MS = 1000;
const AT_WORK = 7;
const TICKET_CALLS = 8;
/** The file in the throwaway folder that the stand-in `herdr` lists the panes from. */
const LISTING = "listing.json";

test("HEY-660: with ten tool calls at once and seven tickets at work, /api/host answers within 1 second", { skip: process.platform !== "linux" }, async () => {
  await using folder = await mkdtempDisposable(join(tmpdir(), "host-read-burst-"));
  const keys = Array.from({ length: TICKET_CALLS }, (_, n) => `HEY-${n + 1}`);
  seed(folder.path, keys);
  const hold = join(folder.path, "hold");
  const board = await startHeld(folder.path, hold);
  await using running = { board, [Symbol.asyncDispose]: board.stop };
  await waitFor("the board having started and settled", () => running.board.hasSettled("started"));
  const reads: TimedHost[] = [];
  const client = boardClientOf(board.port, BOARD_KEY, { request: timingHost(reads) });
  const dependencies = { board: client, now: Date.now };
  const tools = [...checkInTools(dependencies), ...readTools(dependencies)];
  const call = (name: string, input: Record<string, unknown> = {}) => tools.find((tool) => tool.name === name)?.call(input);
  const { entries } = await readQueue(client);
  assert.equal(entries.filter(({ phase }) => phase === "running").length, AT_WORK);

  writeFileSync(hold, "");
  await Promise.all([call("check_in"), ...keys.map((key) => call("ticket", { key })), client.read("/api/host")]);

  assert.equal(reads.length, 2, "check_in's read and the direct one");
  assert.deepEqual(reads.filter(({ ms, status }) => status !== 200 || ms >= HOST_ANSWER_MS), [], JSON.stringify(reads));
});

/** A `fetch` that keeps how long each read of `/api/host` took in `reads`. */
function timingHost(reads: TimedHost[]): typeof fetch {
  return async (input, init) => {
    const since = performance.now();
    const response = await fetch(input, init);
    if (String(input).endsWith("/api/host")) reads.push({ ms: Math.round(performance.now() - since), status: response.status });
    return response;
  };
}

/** Writes into `directory` the queue, the first seven of `keys` at work, and a unit file for each service, so that each one's state is asked of the stand-in `systemctl`. */
function seed(directory: string, keys: readonly string[]): void {
  const queue = queueOf(...keys);
  const entries = queue.entries.map((entry, n) => (n < AT_WORK ? { ...entry, phase: "running" as const, workspace: `w${n}`, pane: `w${n}:p1`, startedAt: Date.now() } : entry));
  saveQueue(join(directory, "state", "tickets", "queue.json"), { ...queue, entries });
  const workspaces = keys.slice(0, AT_WORK).map((key, n) => ({ label: herdrName(key), agent_status: "working", workspace_id: `w${n}` }));
  writeFileSync(join(directory, LISTING), JSON.stringify({ result: { workspaces } }));
  const units = join(directory, "home", ".config", "systemd", "user");
  mkdirSync(units, { recursive: true });
  for (const name of SERVICE_NAMES) for (const kind of ["service", "timer"]) writeFileSync(join(units, `atomaut-${name}.${kind}`), "[Unit]\n");
}

/** A throwaway board in `directory` with the preload that holds its thread at each program start once `hold` is there. */
async function startHeld(directory: string, hold: string) {
  const before = { ...process.env };
  const preload = new URL("host-read-burst.preload.ts", import.meta.url).href;
  Object.assign(process.env, { HOME: join(directory, "home"), NODE_OPTIONS: `${before.NODE_OPTIONS ?? ""} --import=${preload}`, HOST_BURST_HOLD: hold, HOST_BURST_HERDR: join(directory, "stub", "herdr"), HOST_BURST_LISTING: join(directory, LISTING) });
  return startAndRestore(directory, before);
}

/** The board of `directory`, started with this process's environment as it is now, which is then put back as `before` had it. */
async function startAndRestore(directory: string, before: Readonly<NodeJS.ProcessEnv>) {
  try {
    return await startThrowawayInstance(directory, { quiet: true, passes: "asked" });
  } finally {
    restore(before);
  }
}

/** Puts this process's environment back as `before` had it, and drops what the preload reads. */
function restore(before: Readonly<NodeJS.ProcessEnv>): void {
  Object.assign(process.env, { HOME: before.HOME, NODE_OPTIONS: before.NODE_OPTIONS ?? "" });
  delete process.env.HOST_BURST_HOLD;
  delete process.env.HOST_BURST_HERDR;
  delete process.env.HOST_BURST_LISTING;
}
