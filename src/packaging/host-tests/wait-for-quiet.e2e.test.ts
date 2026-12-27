/** HEY-474: the memory tests refuse to start on a host under pressure, and the install just before them leaves the runner's disk busy. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

const SCRIPT = fileURLToPath(new URL("../../../scripts/host-tests/wait-for-quiet.sh", import.meta.url));

/** One look at a disk whose tasks all stalled for `full` percent of the last 10 s. */
function lookAt(full: string) {
  const pressure = join(temporaryDirectory("pressure-"), "io");
  writeFileSync(pressure, `some avg10=50.00 avg60=0.00 avg300=0.00 total=1\nfull avg10=${full} avg60=0.00 avg300=0.00 total=1\n`);
  return spawnSync("bash", [SCRIPT, pressure, "1"], { encoding: "utf8" });
}

test("a quiet disk passes, whatever only some tasks wait for", () => {
  assert.equal(lookAt("0.99").status, 0);
});

test("a disk still busy after the last look fails, saying how busy", () => {
  const { status, stderr } = lookAt("10.70");
  assert.equal(status, 1);
  assert.match(stderr, /the disk is still busy: full avg10=10\.70/);
});
