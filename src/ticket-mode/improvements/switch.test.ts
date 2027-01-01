/** HEY-642: `tickets.improvements` as an attempt reads it from the host file. */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { improvementSettingsIn } from "./switch.ts";

/** A path for a host file in a folder of its own. */
const hostPath = (): string => {
  const folder = temporaryDirectory("improve-switch-");
  return join(folder, "host.json");
};

const hostFile = (text: string): string => {
  const path = hostPath();
  writeFileSync(path, text);
  return path;
};

test("no host file is off, a block is read, and a file that is not JSON is refused by its path", () => {
  const missing = hostPath();
  assert.equal(improvementSettingsIn(missing), undefined);
  const written = hostFile('{ "tickets": { "improvements": { "perWeek": 3 } } }');
  assert.equal(improvementSettingsIn(written)?.perWeek, 3);
  const broken = hostFile("{ half");
  assert.throws(() => improvementSettingsIn(broken), (error: Error) => error.message.includes(broken));
});
