/** HEY-450: which queued runs are on an open pull request, and which the room kept for a round holds back */
import assert from "node:assert/strict";
import { test } from "node:test";
import { testEach } from "../../lib/test-each.ts";
import { isHeldForRounds, isOnOpenPull, isOpenPullRound, roundKeptFor } from "./open-pull-rounds.ts";
import { waitNote } from "./pull-status-and-notes.ts";
import type { ViewEntry } from "./view-types-and-filters.ts";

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
