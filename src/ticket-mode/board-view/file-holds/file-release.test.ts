/** module: what the cards say of held and released files (HEY-595): one case for each reason, and the lines of a run that gave files up. */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { listEntry } from "../../queue-view/queue-view.ts";
import { named,waitNote } from "../pull-status-and-notes/waits-text.ts";
import { cardNoteLines } from "../run-view/card-note.ts";
import { holderOf, waitingOn } from "../view-entries-fixture.ts";
import type { ViewEntry } from "../view-types-and-filters.ts";
import { declaredWaits } from "../waits-on.ts";
import { gaveUpLine, stillHeldWhy } from "./file-release.ts";

const FILE = "agent-org:src/session.ts";
const PULL = "https://github.com/a11ign/agent-org/pull/283";
const stamp = { at: 1, idleSince: 2 };

/** A run idle on a fleet job, with a merged pull request of its step and a read of this wait, with the fields of `patch` over it. */
const holder = (patch: Partial<ViewEntry> = {}): ViewEntry => holderOf("APP-1", {
  paths: [FILE], opened: [{ repo: "agent-org", url: PULL }], pullStates: { [PULL]: "merged" },
  working: { reason: "w", ...stamp, waiting: true, waits: [{ kind: "fleetJob" }] }, fileRelease: { ...stamp, readAt: 3, seen: "", unmerged: [FILE] }, ...patch,
});

const REASONS: [string, Partial<ViewEntry>][] = [
  ["it is at work", { working: undefined }],
  ["it has merged no pull request of this step yet", { pullStates: {} }],
  ["it waits on a ticket, a pull request, a file or its own shell, not on outside work", { working: { reason: "w", ...stamp, waiting: true, waits: [{ kind: "ticket", key: "A-1" }] } }],
  ["its changes to the file are not merged", {}],
  ["its worktree is not read yet", { fileRelease: undefined }],
  ["its worktree could not be read (fatal: nope)", { fileRelease: { ...stamp, readAt: 3, seen: "", why: "fatal: nope" } }],
  ["its pull request is not merged", { phase: "finished", pullStates: {} }],
];

for (const [reason, patch] of REASONS) {
  test(`HEY-595: a waiting ticket's card says which file, who holds it and why: ${reason}`, () => {
    const held = holder(patch);
    assert.equal(stillHeldWhy(held), reason);
    const waiting = waitingOn([FILE]);
    const number = held.pullStates?.[PULL] === "merged" ? "" : " #283";
    assert.equal(waitNote(waiting, [held, waiting]), `Waits on APP-1${number}: both touch src/session.ts; still held: ${reason}`);
  });
}

test("HEY-595: a holder that claims its whole repository keeps its line, with the reason added", () => {
  const held = holderOf("APP-1", { projectRepo: "agent-org" });
  const waiting = waitingOn([FILE]);
  assert.equal(waitNote(waiting, [held, waiting]), "Waits on APP-1: same repository, files not known; still held: it is at work");
});

const released = holder({ fileRelease: { ...stamp, readAt: 3, seen: "", unmerged: [], released: [FILE] } });

test("HEY-595: the card of a run that gave files up says who has them, or that nobody does", () => {
  assert.equal(gaveUpLine(released, [released], named), "Gave up src/session.ts while it waits; nobody has it");
  const taker = holderOf("APP-3", { paths: [FILE] });
  assert.equal(gaveUpLine(released, [released, taker], named), "Gave up src/session.ts while it waits; APP-3 has it");
});

test("HEY-595: after it wakes with a file still out, the card names the run that has it", () => {
  const woken = holder({ fileRelease: { ...stamp, readAt: 3, seen: "", out: [{ path: FILE, key: "APP-3", pull: "290" }] } });
  assert.equal(gaveUpLine(woken, [woken], named), "src/session.ts is with APP-3 #290 until that run lets go");
});

test("HEY-595: a run that gave nothing up shows no line", () => {
  assert.equal(gaveUpLine(holder(), [], named), null);
});

test("HEY-595: a file wait on a file another run holds is a wait edge to that run", () => {
  const waiter = holder({ working: { reason: "w", ...stamp, waiting: true, waits: [{ kind: "file", path: FILE }] }, fileRelease: { ...stamp, readAt: 3, seen: "", out: [{ path: FILE, key: "APP-3" }] } });
  assert.deepEqual(declaredWaits([waiter]).get("APP-1"), ["APP-3"]);
});

test("HEY-595: the board's card, built from the list the page is sent, carries the line of what a run gave up", () => {
  const listed = listEntry(released as unknown as Entry);
  const lines = cardNoteLines(listed, { queue: { entries: [listed] }, publisher: undefined }, null);
  assert.ok(lines.includes("Gave up src/session.ts while it waits; nobody has it"), lines.join(" | "));
});

test("HEY-595: a record read for an earlier idle period of the same note counts for nothing", () => {
  assert.equal(stillHeldWhy(holder({ fileRelease: { ...stamp, idleSince: 1, readAt: 3, seen: "", unmerged: [], released: [FILE] } })), "its worktree is not read yet");
});
