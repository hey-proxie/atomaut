/** HEY-497: the Claude allowance is merged from the files the status lines of the board's live runs keep */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { clearRunDirectory } from "../pool-prepare/pool-prepare/run-folder.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import { queueOf, statusText } from "./reading.test.support.ts";
import { liveRunDirectories, mergedLimits, readClaudeLimits } from "./reading.ts";
import { LIMITS_FILE, LIMITS_STAMP } from "./status-line.ts";

const NOW = Date.parse("2026-12-27T12:00:00Z");
const RESET = Date.parse("2026-12-27T14:00:00Z");
const EMPTY = { entries: [] } as unknown as Queue;

const fiveHour = (at: number, used: number, reset = RESET) => ({ at, text: statusText({ fiveHour: [used, reset] }) });

test("the latest reset wins, and within a minute of it the highest use, at the newest file's time", () => {
  const earlier = fiveHour(NOW - 10, 90, RESET - 5 * 3_600_000);
  assert.deepEqual(mergedLimits([earlier, fiveHour(NOW - 2, 40), fiveHour(NOW - 1, 35, RESET - 60_000)]), { fiveHour: { usedPercent: 40, resetsAt: RESET, at: NOW - 1 } });
  assert.deepEqual(mergedLimits([fiveHour(NOW, 90, RESET - 60_001), fiveHour(NOW - 2, 40)]), { fiveHour: { usedPercent: 40, resetsAt: RESET, at: NOW - 2 } });
});

test("a file that is no JSON, or whose window lacks a figure, gives no window", () => {
  const texts = ["", "{", "null", "{}", '{"rate_limits":{"five_hour":{"used_percentage":1}}}', '{"rate_limits":{"five_hour":{"resets_at":1}}}', '{"rate_limits":{"five_hour":{"used_percentage":"1","resets_at":1}}}'];
  const files = texts.map((text) => ({ at: NOW, text }));
  assert.equal(mergedLimits(files), null);
});

test("only the folders of live runs are read: tickets, batches, the publish run and new-ticket runs", () => {
  const settings = { stateDir: "/s" } as TicketSettings;
  const queue = { ...queueOf(EMPTY, ["T-1", "b0:T-2", "b0:T-3"]), publish: { id: "p1", phase: "running" }, writers: [{ id: "w1", phase: "running" }, { id: "w2", phase: "done" }] } as unknown as Queue;
  const waiting = { ...queue, entries: [...queue.entries, { ticket: { key: "T-4" }, phase: "queued" }] } as unknown as Queue;
  assert.deepEqual(liveRunDirectories(waiting, settings), ["/s/tickets/T-1", "/s/tickets/batches/b0", "/s/tickets/publish/p1", "/s/tickets/writer/w1"]);
  assert.deepEqual(liveRunDirectories({ ...EMPTY, publish: { id: "p1", phase: "done" } } as unknown as Queue, settings), []);
});

test("the files of the live runs are read with their times, and a run with none says nothing", async () => {
  const settings = { stateDir: temporaryDirectory("claude-") } as TicketSettings;
  const queue = queueOf(EMPTY, ["T-1", "T-2"]);
  assert.equal(await readClaudeLimits(queue, settings), null);
  const directory = join(settings.stateDir, "tickets", "T-1");
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, LIMITS_FILE), statusText({ fiveHour: [7, RESET] }));
  utimesSync(join(directory, LIMITS_FILE), NOW / 1000, NOW / 1000);
  assert.deepEqual(await readClaudeLimits(queue, settings), { fiveHour: { usedPercent: 7, resetsAt: RESET, at: NOW } });
});

test("a file that cannot be read is an error, not an empty reading", async () => {
  const settings = { stateDir: temporaryDirectory("claude-") } as TicketSettings;
  mkdirSync(join(settings.stateDir, "tickets", "T-1", LIMITS_FILE), { recursive: true });
  await assert.rejects(readClaudeLimits(queueOf(EMPTY, ["T-1"]), settings), /EISDIR/);
});

test("a run that starts in a folder forgets the reading an earlier run left there", () => {
  const made = poolFixture({});
  const context = newPoolContext(made.store, made.deps({}));
  const directory = temporaryDirectory("claude-run-");
  writeFileSync(join(directory, LIMITS_FILE), statusText({ fiveHour: [98, RESET] }));
  writeFileSync(join(directory, LIMITS_STAMP), "1\n");
  clearRunDirectory(context, temporaryDirectory("claude-folder-"), directory);
  assert.deepEqual([LIMITS_FILE, LIMITS_STAMP].map((file) => existsSync(join(directory, file))), [false, false]);
});
