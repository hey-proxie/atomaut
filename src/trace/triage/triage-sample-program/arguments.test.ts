/** The sampler's command line. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { parseArguments } from "./arguments.ts";

test("parseArgs: --cause repeats, a cause with no name is refused, and --labels is read only beside --score", () => {
  assert.deepEqual(parseArguments(["--seed", "x", "--cause", "a", "--cause", "b"]).causes, ["a", "b"]);
  assert.deepEqual(parseArguments(["--seed", "x"]).causes, []);
  assert.throws(() => parseArguments(["--seed", "x", "--cause"]), /--cause takes a cause class name/);
  assert.equal(parseArguments(["--score", "p.json", "--labels", "l.json"]).labels, "l.json");
  assert.equal(parseArguments(["--score", "p.json"]).labels, null);
});
