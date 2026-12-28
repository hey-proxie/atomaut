/** The pool identity a refused read names, and the one probe that tells a dead pool from a live one. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

test("#2003: the pool reading has ONE definition", () => {
  const source = fileURLToPath(new URL("../../", import.meta.url));
  const definers = readdirSync(source, { recursive: true, encoding: "utf8" })
    .filter((f: string) => f.endsWith(".ts") && !f.includes(".test."))
    .filter((f: string) => readFileSync(join(source, f), "utf8").includes("X-Ratelimit-Remaining"));
  const namesItOnly = ["packaging/row-state/rows-by-label-fixtures.ts", "trace/github-reads/github-budget.ts"];
  assert.deepEqual(definers.toSorted(compareCodeUnits), ["gh/api-pool.ts", ...namesItOnly],
    `only the leaf module may know how to read a pool (a fixture's reply and the trace's message name the header, and read no pool); found ${definers.join(", ")}`);
});
