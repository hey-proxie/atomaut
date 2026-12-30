import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { writeWithin } from "./scratch-machine.ts";

test("HEY-18: the flow's writes are private files inside its scratch home, and a path outside it, by `..` or absolute, is refused with nothing written", () => {
  const [home, elsewhere] = [temporaryDirectory("onboard-transcript-home-"), temporaryDirectory("onboard-transcript-elsewhere-")];
  writeWithin(home, join(home, ".atomaut", "host.json"), "{}");
  assert.equal(readFileSync(join(home, ".atomaut", "host.json"), "utf8"), "{}");
  assert.equal(statSync(join(home, ".atomaut", "host.json")).mode & 0o777, 0o600);
  for (const path of [join(home, "..", "escaped.txt"), join(elsewhere, "x.txt")]) assert.throws(() => writeWithin(home, path, "no"), /would write outside its scratch home/);
  assert.deepEqual(readdirSync(elsewhere), []);
  assert.equal(existsSync(join(home, "..", "escaped.txt")), false);
});
