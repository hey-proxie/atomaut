/** HEY-450: which queued runs are on an open pull request, and which the room kept for a round holds back */
import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../../../lib/test-each.ts";
import { waitNote } from "../pull-status-and-notes/waits-text.ts";
import type { ViewEntry } from "../view-types-and-filters.ts";
import { isHeldForRounds, isOnOpenPull, isOpenPullRound, roundKeptFor } from "./open-pull-rounds.ts";

const PULL = { repo: "atomaut", url: "https://github.com/hey-proxie/atomaut/pull/1" };
const entry = (key: string, over: Record<string, unknown> = {}): ViewEntry => ({ ticket: { key, title: key, priority: 3 }, phase: "queued", repos: [], ...over }) as unknown as ViewEntry;
const ROUND = { review: [PULL] };

testEach("HEY-450: what counts as a run on an open pull request", [
  { name: "a round", over: ROUND, on: true, round: true },
  { name: "a talk session on a pull request", over: { ...ROUND, talk: true }, on: true, round: false },
  { name: "a merged pull request", over: { ...ROUND, pullStates: { [PULL.url]: "merged" } }, on: false, round: false },
  { name: "a planning run", over: { ...ROUND, plan: { model: "opus", effort: "max" } }, on: false, round: false },
  { name: "a next plan step", over: { opened: [PULL], steps: [{ step: 1, prs: [PULL.url] }] }, on: false, round: false },
  { name: "a run under way", over: { ...ROUND, phase: "running" }, on: false, round: false },
], ({ over, on, round }) => {
  assert.deepEqual([isOnOpenPull(entry("A", over)), isOpenPullRound(entry("A", over))], [on, round]);
});

testEach("HEY-450: what the room kept for a round holds back", [
  { name: "a new ticket", over: {}, held: true },
  { name: "an urgent ticket", over: { ticket: { key: "A", priority: 1 } }, held: false },
  { name: "a talk session", over: { talk: true }, held: false },
  { name: "another round", over: ROUND, held: false },
], ({ over, held }) => {
  assert.equal(isHeldForRounds(entry("A", over)), held);
});

const UNFIT = entry("HEY-439", { ...ROUND, fitWait: { wait: "waits", brief: "needs 5.9 GB" } });
const PRESSED = entry("HEY-439", { ...ROUND, fitWait: { wait: "waits", brief: "host under pressure" } });

test("HEY-450: the wait note of a run held for a round names it and why it does not fit", () => {
  const held = entry("A");
  assert.equal(waitNote(held, [UNFIT, held]), "Waits behind HEY-439's round on an open pull request, which needs 5.9 GB");
  assert.equal(waitNote(held, [PRESSED, held]), "Waits behind HEY-439's round on an open pull request: host under pressure");
});

test("HEY-450: no round is kept for without one that does not fit, and a run held for its own reason says that", () => {
  const held = entry("A");
  assert.equal(roundKeptFor(held, [entry("HEY-439", ROUND), held]), null);
  assert.equal(waitNote(held, [entry("HEY-439", ROUND), held]), null);
  assert.equal(roundKeptFor(entry("A", { phase: "running" }), [UNFIT]), null);
  const session = entry("A", { sessionWait: "a session holds it" });
  assert.equal(waitNote(session, [UNFIT, session]), "a session holds it");
});

testEach("HEY-450: a run held for a reason of its own is not said to be held for a round", [
  { name: "a session", over: { sessionWait: "a session holds it" } },
  { name: "an unread plan", over: { pathsFailure: "boom" } },
  { name: "unread blockers", over: { blockersFailure: { error: "boom", retryAt: 0 } } },
  { name: "its CI spend", over: { ciHold: { reason: "its CI spend" } } },
  { name: "its repository", over: { repoHold: { repo: "atomaut", reason: "held" } } },
  { name: "a paused step", over: { stepBase: { step: 1, url: PULL.url, changesRequested: "h1" } } },
], ({ over }) => {
  const held = entry("A", over);
  assert.equal(roundKeptFor(held, [UNFIT, held]), null);
});

test("HEY-450: a released CI hold is no reason of its own", () => {
  const held = entry("A", { ciHold: { reason: "its CI spend", released: true } });
  assert.equal(roundKeptFor(held, [UNFIT, held]), UNFIT);
});

test("HEY-450: a batch with an urgent member that can start is not held for a round, and one whose urgent member cannot is", () => {
  const low = entry("A", { batch: "b1" });
  const urgent = (over: Record<string, unknown> = {}) => entry("B", { batch: "b1", ticket: { key: "B", priority: 1 }, ...over });
  assert.equal(roundKeptFor(low, [UNFIT, low, urgent()]), null);
  assert.equal(roundKeptFor(low, [UNFIT, low, urgent({ sessionWait: "held" })]), UNFIT);
});
