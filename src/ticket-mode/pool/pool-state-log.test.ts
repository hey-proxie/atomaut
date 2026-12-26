// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- `log` only writes to stderr, which is captured; no `gh` account is read
/** HEY-413: the journal takes each line break as a new entry, so the board logs one message as one line. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { secretPatterns } from "../../monitoring/journal.ts";
import { shapeOf } from "../../monitoring/own-journal/rules.ts";
import { compiledPatterns } from "../../monitoring/scan-program.ts";
import { lineWith, MADE_UP_SECRETS } from "../../monitoring/secrets.test.support.ts";
import { boardLogOf } from "../board-log/board-log-capture.ts";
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

const hasSecret = (line: string): boolean => compiledPatterns(secretPatterns()).some(([, pattern]) => pattern.test(line));

test("HEY-413: a line of a message that holds a secret is withheld, so joining neither sends it nor loses the rest", async () => {
  for (const [name, secret] of Object.entries(MADE_UP_SECRETS)) await assertWithheld(name, secret);
});

test("HEY-413: a secret that only the joined line shows is withheld, and the rest is kept", async () => {
  const line = await written(["the sign-in failed, bad to", "ken:\n", "abcdefgh12345678"].join(""));
  assert.equal(line, "ticket:serve: the sign-in failed, bad [withheld: a secret]\n");
  assert.equal(hasSecret(line), false);
});
