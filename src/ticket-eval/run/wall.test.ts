/**
 * What of the host a sandbox is given to read. No program is started here.
 */
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { toolchainOf } from "./wall.ts";

test("an installation of Node that holds the home or the state directory is not read whole, only its bin", () => {
  const prefix = realpathSync(temporaryDirectory("atomaut-test-wall-"));
  const node = join(prefix, "bin", "node");
  mkdirSync(join(prefix, "bin"));
  writeFileSync(node, "");
  const readOf = (hidden: string) => toolchainOf({ COREPACK_HOME: join(prefix, "none") }, [hidden], node).readable;
  assert.deepEqual([readOf(join(prefix, "state")), readOf("/elsewhere")], [[join(prefix, "bin")], [prefix]]);
});
