import assert from "node:assert/strict";
import { test } from "node:test";

import { exitCodeOf } from "../lib/processes/command-end.ts";
import { inProcess } from "../lib/stand-ins/in-process-command.test.support.ts";
import { BODY_WORD_CAP, requireBodyWithinCap } from "./body-word-cap.ts";

const rendering = (words: number) => inProcess(() => exitCodeOf(() => requireBodyWithinCap({ achievements: [] }, `\n## Body\n${"word ".repeat(words)}`)));

test("a body over the word cap stops the render with exit 5 and says why on stderr; one within it goes on", async () => {
  const within = await rendering(1);
  assert.deepEqual(within, { status: 0, stdout: "", stderr: "" });
  const over = await rendering(BODY_WORD_CAP);
  assert.equal(over.status, 5);
  assert.match(over.stderr, /^board:document REFUSES — the body is \d+ words/);
});
