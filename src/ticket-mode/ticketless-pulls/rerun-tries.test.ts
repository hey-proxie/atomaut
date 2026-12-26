// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- the tries file is read and written under a temporary state directory; no case asks which GitHub account the host declares
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { entryAt, loadRerunTries, rerunTriesPath, saveRerunTries } from "./rerun-tries.ts";
import type { RerunTries } from "./index.types.ts";

const URL = "https://github.com/a11ign/a11ign/pull/5771";
const HEAD = "7a671e0f00775dd1dcb9862f577c387de16f7ef5";
const TRIES: RerunTries = { [URL]: { head: HEAD, taken: 2, refused: 1, stopped: true, stoppedAt: 1_764_950_000_000 } };

test("A11-618: tries are kept per pull request and head, and an entry about an older head says nothing of the new one", () => {
  assert.deepEqual(entryAt(TRIES, URL, HEAD), TRIES[URL]);
  assert.equal(entryAt(TRIES, URL, "0123456fedcba987"), undefined, "a moved head starts again");
  assert.equal(entryAt(TRIES, "https://github.com/a11ign/a11ign/pull/1", HEAD), undefined, "another pull request has none");
});

test("A11-618: tries survive a reload from disk, are written by rename and leave no temporary file", () => {
  const stateDirectory = temporaryDirectory("rerun-tries-");
  assert.deepEqual(loadRerunTries(stateDirectory), {}, "no file is no tries");
  saveRerunTries(stateDirectory, TRIES);
  assert.deepEqual(loadRerunTries(stateDirectory), TRIES);
  assert.deepEqual(readdirSync(stateDirectory), ["ticketless-reruns.json"]);
});

test("A11-618: no tries and no file writes no file, and a pull request that is gone is dropped when the tries are saved without it", () => {
  const stateDirectory = temporaryDirectory("rerun-tries-");
  saveRerunTries(stateDirectory, {});
  assert.equal(existsSync(rerunTriesPath(stateDirectory)), false);
  saveRerunTries(stateDirectory, TRIES);
  saveRerunTries(stateDirectory, {});
  assert.deepEqual(loadRerunTries(stateDirectory), {});
});

test("A11-618: a file that is not a record of tries THROWS rather than read as none, since none would let the board rerun without a bound", () => {
  const stateDirectory = temporaryDirectory("rerun-tries-");
  writeFileSync(rerunTriesPath(stateDirectory), JSON.stringify({ [URL]: { head: HEAD, taken: "two" } }));
  assert.throws(() => loadRerunTries(stateDirectory), /is not a record of the board's reruns/);
  writeFileSync(rerunTriesPath(stateDirectory), "{");
  assert.throws(() => loadRerunTries(stateDirectory));
});
