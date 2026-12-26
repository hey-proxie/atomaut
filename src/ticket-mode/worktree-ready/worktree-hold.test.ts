/** no-token: none -- the queue file and the folders are made in this file's own temporary directories; nothing is spawned */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { isLive, SETTLED, type Entry } from "../queue/queue-entries-and-outcomes.ts";
import { outsideText } from "../queue-store/outside-file.ts";
import { queueOf as queueOfKeys, withFields } from "../queue-store/queue-fixture.ts";
import { ticketWorktreeHold } from "./worktree-hold.ts";

/** A queue entry of the ticket `key` in `phase`, with the tracker state `trackerState` when one has been read. */
const entry = (key: string, phase: Entry["phase"], trackerState?: string) => ({ ticket: { key }, phase, ...(trackerState === undefined ? {} : { trackerState }) });

const queueOf = (...entries: ReturnType<typeof entry>[]) => JSON.stringify({ entries });

test("a tree is held while its ticket is on the queue and not settled, and the reason names the ticket, its phase and its state", () => {
  const { tree, hold } = holdOver(queueOf(entry("HEY-1", "finished", "started")));
  assert.match(hold(tree) ?? "", /is kept: ticket HEY-1 is on the board's queue \(phase finished, tracker state started\)/);
  const unread = holdOver(queueOf(entry("HEY-1", "queued")));
  assert.match(unread.hold(unread.tree) ?? "", /tracker state not read yet/);
});

test("a settled ticket's tree, and a tree whose ticket is not on the queue, are not held", () => {
  for (const state of ["completed", "canceled", "duplicate"]) {
    const { tree, hold } = holdOver(queueOf(entry("HEY-1", "finished", state)));
    assert.equal(hold(tree), null, state);
  }
  const { tree, hold } = holdOver(queueOf(entry("HEY-2", "running")));
  assert.equal(hold(tree), null);
});

test("a run that is starting or running holds its tree even after its ticket settled", () => {
  for (const phase of ["starting", "running"] as const) {
    const { tree, hold } = holdOver(queueOf(entry("HEY-1", phase, "completed")));
    assert.match(hold(tree) ?? "", /ticket HEY-1 is on the board's queue/, phase);
  }
});

test("a finished run whose ticket the board closed itself holds nothing, though the state it last read was not settled", () => {
  const closed = holdOver(JSON.stringify({ entries: [{ ...entry("HEY-1", "finished", "started"), closedByBoard: true }] }));
  assert.equal(closed.hold(closed.tree), null);
  const again = holdOver(JSON.stringify({ entries: [{ ...entry("HEY-1", "queued", "started"), closedByBoard: true }] }));
  assert.match(again.hold(again.tree) ?? "", /phase queued/, "queued again, it is to run here");
});

test("a queue file that cannot be read as a queue holds every tree under the root, and a missing one holds none", () => {
  for (const text of ["not json", "{}", JSON.stringify({ entries: [{ phase: "queued" }] })]) assertHeldUnread(text);
  const { tree, hold } = holdOver(null);
  assert.equal(hold(tree), null);
});

/** A queue file holding `text`, which is not a queue, holds the tree, and the reason names the file. */
function assertHeldUnread(text: string) {
  const { tree, hold, queuePath } = holdOver(text);
  const reason = hold(tree) ?? "";
  assert.match(reason, /is kept: the board's queue .* could not be read/, text);
  assert.ok(reason.includes(queuePath), "the reason names the file");
}

test("a tree outside the root is not this hold's to decide, and a root named through a link still covers its trees", () => {
  const { scratch, root, tree, queuePath, hold } = holdOver("not json");
  assert.equal(hold(join(scratch, "elsewhere", "HEY-1")), null);
  assert.equal(hold(root), null, "the root itself is no ticket's tree");
  const link = join(scratch, "linked");
  symlinkSync(root, link);
  const linked = ticketWorktreeHold({ worktreeRoot: link, queuePath, settled: SETTLED, isLive });
  assert.match(linked(tree) ?? "", /could not be read/);
});

/** The queue text of a finished HEY-1 whose tracker state is `state`. */
const finished = (state: string) => outsideText(withFields(queueOfKeys("HEY-1"), "HEY-1", { phase: "finished", trackerState: state }));

test("HEY-274: the small `queue.json` beside the database still holds a finished, unsettled ticket's tree, and lets a settled one's go", () => {
  const unsettled = holdOver(finished("started"));
  assert.match(unsettled.hold(unsettled.tree) ?? "", /phase finished, tracker state started/);
  const settled = holdOver(finished("completed"));
  assert.equal(settled.hold(settled.tree), null);
});

/** A worktree root with a folder for `HEY-1`, and the hold over it, built from a queue file that holds `queueText`, or no file when it is null. */
function holdOver(queueText: string | null) {
  const scratch = realpathSync(temporaryDirectory("worktree-hold-"));
  const root = join(scratch, "worktrees");
  const tree = join(root, "HEY-1", "repo-a");
  mkdirSync(tree, { recursive: true });
  const queuePath = join(scratch, "queue.json");
  if (queueText !== null) writeFileSync(queuePath, queueText);
  return { scratch, root, tree, queuePath, hold: ticketWorktreeHold({ worktreeRoot: root, queuePath, settled: SETTLED, isLive }) };
}
