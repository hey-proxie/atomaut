import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { createBoard } from "../server.ts";
import { parseTicketSettings } from "../settings/settings-parse.ts";
import { boardWrites } from "./person-writes.ts";

const noop = () => {};

/**
 * What a call ends with: null when it answers, else the error it fails with.
 * @param call the call to wait for
 */
const failureOf = async (call: Promise<unknown> | undefined): Promise<unknown> => {
  try {
    await call;
    return null;
  } catch (error: unknown) {
    return error;
  }
};

test("HEY-272: the board's own queue route runs as a person's write, so the tracker calls it makes go ahead", async () => {
  const directory = temporaryDirectory("person-writes-server-");
  const settings = parseTicketSettings({ clones: { "nbl-ui-netbox": "/r/netbox" }, stateDir: directory, tickets: { port: 4747 } });
  const seen: boolean[] = [];
  const source = { ...createFakeTracker(), read: async () => { seen.push(boardWrites.ahead()); return null; } };
  const ticks: boolean[] = [];
  const pool = { tick: async () => { ticks.push(boardWrites.ahead()); }, stop: noop, close: async () => {}, dismiss: async () => {}, remove: async () => {}, respond: async () => {}, reconcile: async () => {}, ensureSession: async () => {}, refreshTracker: async () => {},
    watchFeedback: noop, releaseReviewers: noop, retargetStacked: noop, rebaseStacked: async () => {}, applyEdit: async () => {}, discardEdit: noop, stopWriterRun: noop, reviewNewHeads: noop, answer: async () => ({ written: true as const, delivered: false }) };
  const { api, wake } = createBoard({ settings, source, codeHost: createFakeCodeHost(), key: "a".repeat(48), queuePath: join(directory, "queue.json"), choicePath: join(directory, "choice.json"), pool, now: () => 7 });
  await failureOf(api("POST", "/api/queue", { body: { keys: ["NBF-9"], model: "sonnet", effort: "high" } }));
  assert.deepEqual(seen, [true]);
  await boardWrites.during({ method: "POST", path: "/api/queue" }, async () => wake());
  assert.deepEqual(ticks, [false], "the refresh a write wakes is background work");
});
