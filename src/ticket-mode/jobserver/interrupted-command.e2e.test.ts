/** HEY-610: a command of `budget run` that cannot be started. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { runInterruptibly } from "./interrupted-command.ts";
import { UNWATCHED } from "./output-loss.ts";

test("a command that does not start answers 127 and is named", async (context) => {
  const said: string[] = [];
  context.mock.method(process.stderr, "write", (text: string) => {
    said.push(text);
    return true;
  });
  assert.equal(await runInterruptibly(["/no/such-program"], {}, { output: UNWATCHED }), 127);
  assert.match(said.join(""), /^budget: \/no\/such-program did not start: /);
});
