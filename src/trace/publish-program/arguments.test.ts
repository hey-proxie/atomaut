import assert from "node:assert/strict";
import { test } from "node:test";

import { stateEntryPath } from "../../host/host-config.ts";
import { parseArguments } from "./arguments.ts";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

test("parseArgs: defaults, repeated --row, and an unknown flag refused (#3515)", async () => {
  const given = parseArguments(["--out", "/srv/x", "--row", "3406", "--row", "3512", "--recent", "2", "--max-age-minutes", "30"]);
  assert.deepEqual({ out: given.out, rows: given.rows, recent: given.recent, maxAgeMs: given.maxAgeMs }, { out: "/srv/x", rows: [3406, 3512], recent: 2, maxAgeMs: 30 * MINUTE });
  assert.equal(parseArguments([]).maxAgeMs, HOUR);
  assert.equal(parseArguments([]).out, stateEntryPath("trace-pages"));
  assert.throws(() => parseArguments(["--recnet", "3"]), /unknown flag --recnet/);
  assert.throws(() => parseArguments(["--recent", "-1"]), /whole number/);
});
