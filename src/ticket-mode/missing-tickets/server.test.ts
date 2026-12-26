// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- the tracker, the code host, the pool and the clock are fakes; the board listens on no port and nothing is spawned
/** HEY-272: a comment posted by hand through the board's own route clears the record of a ticket it counts as gone. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { createBoard } from "../server.ts";
import { parseTicketSettings } from "../settings/settings.ts";
import { boardGuard } from "./board.ts";
import { isGone } from "./post.ts";
import { saveMissing } from "./record.ts";

const noop = () => {};
const done = async () => {};
const pool = { tick: done, stop: noop, close: done, dismiss: done, remove: done, respond: done, reconcile: done, ensureSession: done, refreshTracker: done,
  watchFeedback: noop, releaseReviewers: noop, retargetStacked: noop, rebaseStacked: done, applyEdit: done, discardEdit: noop, stopWriterRun: noop, reviewNewHeads: noop, answer: async () => ({ written: true as const, delivered: false }) };

test("HEY-272: the board's comment route clears the gone-ticket record its posters read", async () => {
  const directory = temporaryDirectory("missing-tickets-server-");
  const settings = parseTicketSettings({ clones: { "nbl-ui-netbox": "/r/netbox" }, stateDir: directory, tickets: { port: 4747 } });
  const guard = boardGuard(settings.stateDir, () => 7);
  saveMissing(guard.path, { tickets: { "NBF-9": { refusals: 3, goneAt: "2026-12-22T00:00:00.000Z" } } });
  const source = createFakeTracker([fakeTicket("NBF-9")]);
  const { api } = createBoard({ settings, source, codeHost: createFakeCodeHost(), key: "a".repeat(48), queuePath: join(directory, "queue.json"), choicePath: join(directory, "choice.json"), pool, now: () => 7 });

  await api("POST", "/api/tracker/NBF-9/comment", { body: { body: "restored", confirm: true } });

  assert.deepEqual([source.comments.length, isGone(guard, "NBF-9")], [1, false]);
});
