import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { SPEC_LINT_REFUSED_KIND } from "./failure-ledger.ts";

test("SPEC_LINT_REFUSED_KIND is DEFINED in failure-ledger.ts and nowhere else in the source", () => {
  const source = fileURLToPath(new URL("..", import.meta.url));
  const definitions = readdirSync(source, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
    .filter((name) => /export const SPEC_LINT_REFUSED_KIND\b/.test(readFileSync(join(source, name), "utf8")));
  assert.deepEqual(definitions, ["failures/failure-ledger.ts"], "one definition, so the writer and the reader cannot name it two ways");
  assert.equal(SPEC_LINT_REFUSED_KIND, "spec-lint-refused");
});
