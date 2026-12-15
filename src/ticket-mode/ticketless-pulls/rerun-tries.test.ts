// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- the tries file is read and written under a temporary state directory; no case asks which GitHub account the host declares
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { entryAt, loadRerunTries, rerunTriesPath, saveRerunTries, type RerunTries } from "./rerun-tries.ts";

const URL = "https://github.com/a11ign/a11ign/pull/5771";
const HEAD = "7a671e0f00775dd1dcb9862f577c387de16f7ef5";
const TRIES: RerunTries = { [URL]: { head: HEAD, taken: 2, refused: 1, stopped: true, stoppedAt: 1_764_950_000_000 } };

test("A11-618: tries are kept per pull request and head, and an entry about an older head says nothing of the new one", () => {
  assert.deepEqual(entryAt(TRIES, URL, HEAD), TRIES[URL]);
  assert.equal(entryAt(TRIES, URL, "0123456fedcba987"), undefined, "a moved head starts again");
  assert.equal(entryAt(TRIES, "https://github.com/a11ign/a11ign/pull/1", HEAD), undefined, "another pull request has none");
});

test("A11-618: tries survive a reload from disk, are written by rename and leave no temporary file", () => {
  const stateDir = tmpDir("rerun-tries-");
  assert.deepEqual(loadRerunTries(stateDir), {}, "no file is no tries");
  saveRerunTries(stateDir, TRIES);
  assert.deepEqual(loadRerunTries(stateDir), TRIES);
  assert.deepEqual(readdirSync(stateDir), ["ticketless-reruns.json"]);
});

test("A11-618: no tries and no file writes no file, and a pull request that is gone is dropped when the tries are saved without it", () => {
  const stateDir = tmpDir("rerun-tries-");
  saveRerunTries(stateDir, {});
  assert.equal(existsSync(rerunTriesPath(stateDir)), false);
  saveRerunTries(stateDir, TRIES);
  saveRerunTries(stateDir, {});
  assert.deepEqual(loadRerunTries(stateDir), {});
});

test("A11-618: a file that is not a record of tries THROWS rather than read as none, since none would let the board rerun without a bound", () => {
  const stateDir = tmpDir("rerun-tries-");
  writeFileSync(rerunTriesPath(stateDir), JSON.stringify({ [URL]: { head: HEAD, taken: "two" } }));
  assert.throws(() => loadRerunTries(stateDir), /is not a record of the board's reruns/);
  writeFileSync(rerunTriesPath(stateDir), "{");
  assert.throws(() => loadRerunTries(stateDir));
});
