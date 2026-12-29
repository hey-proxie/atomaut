/** HEY-413: the journal takes each line break as a new entry, so the board logs one message as one line. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { secretPatterns } from "../../monitoring/journal.ts";
import { shapeOf } from "../../monitoring/own-journal/rules.ts";
import { compiledPatterns } from "../../monitoring/scan-program.ts";
import { KEY_BLOCKS, lineWith, MADE_UP_SECRETS, SHORT_BODY_LINE } from "../../monitoring/secrets.test.support.ts";
import { boardLogOf } from "../board-log/board-log-capture.ts";
import { errorLine } from "../failure-alerts/error-line.ts";
import { createCallLedger } from "../outside-calls/call-outcomes.ts";
import { lostLine } from "../outside-calls/outage-lines.ts";
import { RepeatedReads } from "../repeated-reads/repeated-reads.ts";
import { duringBoardStop } from "./board-stop.ts";
import { log } from "./pool-state.ts";

/** A message with `secret`, made for the pattern `name`, on a line of its own loses that line alone. */
async function assertWithheld(name: string, secret: string): Promise<void> {
  const line = await written(`the pane could not be read:\n${lineWith(name, secret)}\nthe run waits`);
  assert.equal(line, "ticket:serve: the pane could not be read: [withheld: a line holding a secret] the run waits\n", name);
  assert.equal(hasSecret(line), false, name);
}

/** What `log` writes to standard error for `message`, as one string. */
async function written(message: string): Promise<string> {
  const lines = await boardLogOf(async () => log(message));
  return lines.join("");
}

const levelOf = (line: string) => shapeOf({ _SYSTEMD_USER_UNIT: "atomaut-instance.service" }, line.trimEnd()).level;

test("HEY-413: an error message of three lines is one line, and an error", async () => {
  const line = await written("the run did not start:\n  git: no such branch\n  fatal error");
  assert.equal(line, "ticket:serve: the run did not start: git: no such branch fatal error\n");
  assert.equal(levelOf("ticket:serve: the run did not start:"), "info", "judged by itself, the first line is not an error");
  assert.equal(levelOf(line), "error");
});

test("HEY-413: a level stated before a final line break stays at the end of the line", async () => {
  const line = await written("a read failed:\nnothing was lost level=info\n");
  assert.equal(line, "ticket:serve: a read failed: nothing was lost level=info\n");
  assert.equal(levelOf(line), "info");
});

test("HEY-413: while the board stops, a message of several lines is one line that states info once", async () => {
  await duringBoardStop(async () => {
    assert.equal(await written("a read failed:\nit was cut level=error\n"), "ticket:serve: a read failed: it was cut level=info\n");
  });
});

test("HEY-503: a line that quotes a refused read states info; a 404, a refused write and a stated error stay as they are", async () => {
  const read = "GitHub is unavailable: 12 calls in a row failed, so it is not asked again until 2026-12-27T18:58:08.000Z";
  const line = await written(`CI could not be read:\n${read}`);
  assert.equal(line, `ticket:serve: CI could not be read: ${read} level=info\n`);
  assert.equal(levelOf(line), "info");
  for (const message of ["CI could not be read: gh: Not Found (HTTP 404)", "CI was not rerun: GitHub is unavailable: 12 calls in a row failed, so this write was not made", `CI could not be read: ${read} level=error`]) await assertKeptAsAnError(message);
});

test("HEY-503: a crashed run that quotes the refusal is an error with its tail unchanged; a refused repeated read is not", async () => {
  const read = "GitHub is unavailable: 12 calls in a row failed, so it is not asked again until 2026-12-27T18:58:08.000Z";
  await assertKeptAsAnError(errorLine(`A-1 crashed: ${read}`, { code: "run-crashed", ticket: "A-1" }));
  await assertKeptAsAnError(lostLine(`A-1: ${read}`));
  const reads = new RepeatedReads({ now: () => 0, calls: createCallLedger(() => 0), log });
  const repeated = await boardLogOf(async () => reads.missed({ key: "a", words: `CI could not be read: ${read}`, undone: "CI is not counted" }));
  assert.deepEqual(repeated.map((line) => levelOf(line)), ["info"]);
});

/** `log` writes `message` as it is, and the monitoring counts it an error. */
async function assertKeptAsAnError(message: string): Promise<void> {
  const kept = await written(message);
  assert.equal(kept, `ticket:serve: ${message}\n`);
  assert.equal(levelOf(kept), "error");
}

const hasSecret = (line: string): boolean => compiledPatterns(secretPatterns()).some(([, pattern]) => pattern.test(line));

test("HEY-413: a line of a message that holds a secret is withheld, so joining neither sends it nor loses the rest", async () => {
  const oneLineSecrets = Object.entries(MADE_UP_SECRETS).filter(([name]) => name !== "private-key");
  for (const [name, secret] of oneLineSecrets) await assertWithheld(name, secret);
});

test("HEY-413: a secret that only the joined line shows is withheld, and the rest is kept", async () => {
  const line = await written(["the sign-in failed, bad to", "ken:\n", "abcdefgh12345678"].join(""));
  assert.equal(line, "ticket:serve: the sign-in failed, bad [withheld: a secret]\n");
  assert.equal(hasSecret(line), false);
});

test("HEY-590: a key block in a message is withheld from its BEGIN to its END line, or to the end of the message", async () => {
  const [begin = "", ...rest] = KEY_BLOCKS[0] ?? [];
  const held = "[withheld: a line holding a secret]";
  const closed = await written(["the pane:", begin, SHORT_BODY_LINE, rest.at(-1), "the run waits"].join("\n"));
  assert.equal(closed, `ticket:serve: the pane: ${held} ${held} ${held} the run waits\n`);
  assert.equal(await written(["the pane:", begin, SHORT_BODY_LINE].join("\n")), `ticket:serve: the pane: ${held} ${held}\n`);
});
