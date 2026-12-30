import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { LOADED_ROOT } from "./listen-program.ts";

test("the listener takes the folder that holds `src/bin.ts` for the root of its release, wherever its own file is", () => {
  assert.ok(existsSync(join(LOADED_ROOT, "src", "bin.ts")), `${LOADED_ROOT} holds no src/bin.ts`);
});
