// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- one file in a temporary directory, on a clock the test moves
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { browserSessions, browserSessionsPath, SESSION_SECONDS } from "./browser-sessions.ts";

test("a session the board opened is held across a restart, in a file only its owner can read, which keeps no session itself", () => {
  const path = browserSessionsPath(temporaryDirectory("browser-sessions-"));
  const session = browserSessions(path).open();
  assert.match(session, /^[0-9a-f]{48}$/);
  assert.equal(browserSessions(path).holds(session), true, "a restarted board reads the file again");
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(readFileSync(path, "utf8").includes(session), false, "the file holds hashes, so reading it pairs nothing");
  assert.equal(browserSessions(path).holds("f".repeat(48)), false);
});

test("a session expires after a year, and an expired one is dropped from the file when the next opens", () => {
  const path = browserSessionsPath(temporaryDirectory("browser-sessions-expiry-"));
  let at = 1_000;
  const sessions = browserSessions(path, () => at);
  const old = sessions.open();
  at += SESSION_SECONDS * 1000 - 1;
  assert.equal(sessions.holds(old), true);
  at += 1;
  assert.equal(sessions.holds(old), false);
  sessions.open();
  const written = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  assert.equal(Object.keys(written).length, 1);
});

test("a sessions file that does not hold sessions is refused, with how to fix it, rather than unpairing every browser without a word", () => {
  const path = browserSessionsPath(temporaryDirectory("browser-sessions-junk-"));
  browserSessions(path).open();
  for (const junk of ["not json", "null", "[]", JSON.stringify({ "not-a-hash": 1 }), JSON.stringify({ ["a".repeat(64)]: "soon" })]) {
    writeFileSync(path, junk);
    assert.throws(() => browserSessions(path), /does not hold the board's browser sessions: delete it, which unpairs every browser/, junk);
  }
});
