// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- writes files in a throwaway folder
/** HEY-261: a ticket process's output keeps to its size, and its end can be read over the two files */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { lastLines, outputLog } from "./output-log.ts";

test("HEY-261: output past the size moves the file aside, and only one old file is kept", () => {
  const directory = temporaryDirectory("ticket-process-log-");
  const append = outputLog(directory, 10);
  for (const line of ["one 45678\n", "two 45678\n", "three\n"]) append(line);
  assert.equal(readFileSync(join(directory, "output.log"), "utf8"), "three\n");
  assert.equal(readFileSync(join(directory, "output.log.1"), "utf8"), "two 45678\n");
  assert.deepEqual(lastLines(directory, 5), ["two 45678", "three"]);
});

test("HEY-261: a restarted supervisor counts what the file already holds", () => {
  const directory = temporaryDirectory("ticket-process-log-");
  outputLog(directory, 10)("12345678\n");
  outputLog(directory, 10)("next\n");
  assert.deepEqual([readFileSync(join(directory, "output.log"), "utf8"), readFileSync(join(directory, "output.log.1"), "utf8")], ["next\n", "12345678\n"]);
});

test("HEY-261: a log that is not there has no lines", () => {
  assert.deepEqual(lastLines(temporaryDirectory("ticket-process-log-"), 5), []);
});
