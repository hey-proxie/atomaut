/** HEY-413: the journal takes each line break as a new entry, so the board logs one message as one line. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { shapeOf } from "../../monitoring/own-journal/rules.ts";
import { sayingOnStderrSync } from "../server/board-fixture.ts";
import { duringBoardStop } from "./board-stop.ts";
import { log } from "./pool-state.ts";

/** What `log` writes to standard error for `message`, as one string. */
function written(message: string): string {
  const said: string[] = [];
  sayingOnStderrSync(said, () => log(message));
  return said.join("");
}

const levelOf = (line: string) => shapeOf({ _SYSTEMD_USER_UNIT: "atomaut-instance.service" }, line.trimEnd()).level;

test("HEY-413: an error message of three lines is one line, and an error", () => {
  const line = written("the run did not start:\n  git: no such branch\n  fatal error");
  assert.equal(line, "ticket:serve: the run did not start: git: no such branch fatal error\n");
  assert.equal(levelOf("ticket:serve: the run did not start:"), "info", "judged by itself, the first line is not an error");
  assert.equal(levelOf(line), "error");
});

test("HEY-413: a level stated before a final line break stays at the end of the line", () => {
  const line = written("a read failed:\nnothing was lost level=info\n");
  assert.equal(line, "ticket:serve: a read failed: nothing was lost level=info\n");
  assert.equal(levelOf(line), "info");
});

test("HEY-413: while the board stops, a message of several lines is one line that states info once", async () => {
  await duringBoardStop(() => {
    assert.equal(written("a read failed:\nit was cut level=error\n"), "ticket:serve: a read failed: it was cut level=info\n");
  });
});
