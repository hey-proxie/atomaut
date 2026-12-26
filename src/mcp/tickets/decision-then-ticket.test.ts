// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the board is a real `createBoard` over the fake tracker in memory, with a stand-in pool; nothing is spawned and no network is reached
/** module: `add_decision` followed by `ticket` shows the decision (HEY-207), with `text: true` and in the run's `detail: true` record */
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { enqueue, type Outcome } from "../../ticket-mode/queue/queue-entries-and-outcomes.ts";
import { emptyQueue, saveQueue } from "../../ticket-mode/queue-store/queue.ts";
import { createBoard } from "../../ticket-mode/server.ts";
import { parseTicketSettings } from "../../ticket-mode/settings/settings.ts";
import type { Ticket } from "../../ticket-mode/ticket-source/source.ts";
import { ticketReadOf } from "../../ticket-mode/ticket-source/ticket-read.ts";
import { actionTools } from "../action-tools.ts";
import { BoardRefusal } from "../board/board-client.ts";
import type { BoardClient } from "../board/board-client.types.ts";
import { readTools } from "../read-tools.ts";
import { fieldOf } from "../field-of.test.support.ts";
import type { ErrorBody, RunOverride } from "./decision-then-ticket.test.types.ts";

const DESCRIPTION = "## Problem\n\nIt is red.\n\n## Decisions (Daniel, 2026-12-19)\n\n* **Decision:** filed this ticket\n";

/** A finished run of `ticket` with an open pull request, briefed with its text as the ticket held it. */
const finishedWithPull = (ticket: Ticket) => ({ phase: "finished" as const, finishedAt: 1, briefedAgainst: ticketReadOf(ticket, 0),
  outcome: { kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url: "https://github.com/a11ign/nbl-ui-netbox/pull/1" }] } as Outcome });

/** Does nothing: a stand-in for a pool call the test does not need. */
const noop = (): void => {};

/** A board with A11-1 queued, its run changed by `over`, over a tracker holding the same text, and the two tools over its API. */
function boardOf(over: RunOverride = () => ({})) {
  const directory = temporaryDirectory("decision-then-ticket-");
  const ticket = fakeTicket("A11-1", { description: DESCRIPTION });
  const tracker = createFakeTracker([ticket]);
  const queuePath = join(directory, "queue.json");
  const queued = enqueue(emptyQueue(1), [ticket], { choice: { model: "sonnet", effort: "high" }, now: 0, planFirst: null });
  saveQueue(queuePath, { ...queued, entries: queued.entries.map((entry) => ({ ...entry, ...over(ticket) })) });
  const pool = { tick: async () => {}, reviewNewHeads: noop, stopWriterRun: noop, stop: noop, close: async () => {}, dismiss: async () => {}, remove: async () => {}, reconcile: async () => {}, ensureSession: async () => {},
    refreshTracker: async () => {}, watchFeedback: noop, releaseReviewers: noop, retargetStacked: noop, rebaseStacked: async () => {}, applyEdit: async () => {}, discardEdit: noop, respond: async () => {} };
  const settings = parseTicketSettings({ clones: { "nbl-ui-netbox": "/r/netbox" }, stateDir: directory, tickets: { port: 4747 } });
  const { api } = createBoard({ settings, source: tracker, codeHost: createFakeCodeHost(), key: "a".repeat(48), queuePath, choicePath: join(directory, "choice.json"), pool, now: () => Date.UTC(2026, 11, 22, 12), version: "v0.1.0", next: () => null });
  const call = async (method: string, path: string, body: Record<string, unknown> = {}) => {
    const [status, value] = await api(method, path, { body });
    if (status >= 400) throw new BoardRefusal(status, String((value as ErrorBody).error));
    return value;
  };
  const board: BoardClient = { read: (path) => call("GET", path), send: (path, body) => call("POST", path, body) };
  const tool = (name: string) => [...actionTools({ board }), ...readTools({ board, now: Date.now })].find((each) => each.name === name)!;
  return { tool };
}

test("HEY-207: add_decision followed by ticket shows the decision, with text: true and in the run's detail: true record", async () => {
  const { tool } = boardOf();
  assert.equal(await fieldOf(tool("add_decision").call({ key: "A11-1", text: "Ship it behind a flag.", who: "the chairman" }), "isError"), undefined);
  const {text} = await tool("ticket").call({ key: "A11-1", text: true });
  assert.ok(text.includes("Ship it behind a flag."), text);
  const detail = await fieldOf(tool("ticket").call({ key: "A11-1", detail: true }), "text");
  assert.ok(JSON.parse(detail).entry.ticket.description.includes("* **Decision:** Ship it behind a flag."), detail);
});

test("HEY-207: add_decision on a finished run with an open pull request queues the worker's round in the same write that moves the run's copy", async () => {
  const { tool } = boardOf(finishedWithPull);
  await tool("add_decision").call({ key: "A11-1", text: "Do it the other way.", who: "the chairman" });
  const { entry } = JSON.parse(await fieldOf(tool("ticket").call({ key: "A11-1", detail: true }), "text"));
  assert.deepEqual([entry.phase, entry.decisions], ["queued", true]);
});
