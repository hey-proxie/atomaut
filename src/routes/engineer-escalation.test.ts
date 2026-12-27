/** No network: `fetch` is replaced by a throw for the whole file, so no provider, key or corpus is reached. */
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { forgetActivation } from "../plugins/active.ts";
import { escalationNote, isHaiku } from "./engineer-escalation.ts";
import { spawnedPrompt } from "../ticket-mode/seat-prompt/delivered-text.ts";
import { HAIKU_MODEL_ID } from "../worker-profile.ts";

const realFetch = globalThis.fetch;
const network = { calls: 0 };
beforeEach(() => {
  network.calls = 0;
  // eslint-disable-next-line unicorn/no-global-object-property-assignment -- the test replaces the global fetch on purpose, so that any network call from the escalation fails it
  globalThis.fetch = (() => { network.calls += 1; throw new Error("the escalation must not touch the network"); }) as unknown as typeof fetch;
});
afterEach(() => {
  forgetActivation();
  // eslint-disable-next-line unicorn/no-global-object-property-assignment -- the test puts back the global fetch it replaced in beforeEach
  globalThis.fetch = realFetch;
  assert.equal(network.calls, 0, "nothing in the escalation reaches the network");
});

const HAIKU = HAIKU_MODEL_ID;
const SONNET = "claude-sonnet-5-5";

test("isHaiku reads the model id and the alias, and nothing else", () => {
  assert.equal(isHaiku(HAIKU), true);
  assert.equal(isHaiku("haiku"), true);
  assert.equal(isHaiku(SONNET), false);
  assert.equal(isHaiku(null), false);
});

test("the brief says why, that nothing was released, that the label stays, and that it is not escalated again", () => {
  const note = escalationNote({ session: "worker-9", reason: "its pull request has failed CI 2 times (the cap is 2)" });
  assert.match(note, /RESTART ON SONNET/);
  assert.match(note, /`worker-9` started this row on Haiku and its pull request has failed CI 2 times/);
  assert.match(note, /unchanged and nothing was released/);
  assert.match(note, /keeps its `tier:haiku` label/);
  assert.match(note, /not escalated again/);
});

const ROW = 4999;
const SESSION = `worker-${ROW}`;
const WORKTREE = `/h/repos/wt-${ROW}`;
const BRANCH = `agent/a-haiku-start-${ROW}`;

test("a restarted worker's brief is spawnedPrompt plus the note, and an ordinary spawn's brief has no note", () => {
  const base = { row: ROW, branch: BRANCH, worktree: WORKTREE, launchDir: "/l" };
  const plain = spawnedPrompt({ title: "t" }, base);
  const restarted = spawnedPrompt({ title: "t" }, { ...base, restart: { from: SESSION, reason: "it has compacted 10 times (the cap is 10)" } });
  assert.doesNotMatch(plain, /RESTART ON SONNET/);
  assert.ok(restarted.startsWith(plain), "the restart's brief is the ordinary brief with the note after it");
  assert.match(restarted, /compacted 10 times/);
});
