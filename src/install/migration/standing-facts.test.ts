// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- it writes only files of its own
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { migrateStateDirectories } from "./state-directory-migration.ts";
import { standingFacts, standingFactsPath } from "./standing-facts.ts";

/** A home where both state directories stand under both names, and what an update says of it. */
function bothStanding() {
  const home = temporaryDirectory("standing-facts-");
  for (const directory of [".local/state/agent-org/kept", ".local/state/atomaut", ".atomaut"]) mkdirSync(join(home, directory), { recursive: true });
  const update = () => {
    const warned: string[] = [];
    migrateStateDirectories({ home, hostPath: join(home, "host.json"), warn: (line) => void warned.push(line) });
    return warned;
  };
  return { home, update };
}

test("HEY-364: two folders that both stand are said at the first update, and not at the next", () => {
  const { home, update } = bothStanding();
  const line = `atomaut update: ${join(home, ".local/state/agent-org")} and ${join(home, ".local/state/atomaut")} are both there, so the state directory was not moved level=info`;
  assert.deepEqual(update(), [line]);
  assert.deepEqual(update(), []);
});

test("HEY-364: a fact that stopped holding is said again when it comes back", () => {
  const said: string[] = [];
  const standing = standingFacts(join(temporaryDirectory("standing-facts-"), "facts.json"));
  for (const line of ["held", "held", null, "held"]) standing("key", line, (words) => void said.push(words));
  assert.deepEqual(said, ["held", "held"]);
});

test("HEY-364: a record that cannot be read or written means the fact is said, and no tool home is made for it", () => {
  const home = temporaryDirectory("standing-facts-");
  const said: string[] = [];
  const standing = standingFacts(standingFactsPath(home));
  for (let update = 0; update < 2; update += 1) standing("key", "held", (words) => void said.push(words));
  const recordFolder = dirname(standingFactsPath(home));
  assert.deepEqual([said.length, existsSync(recordFolder)], [2, false]);
  mkdirSync(recordFolder);
  writeFileSync(standingFactsPath(home), "not JSON");
  standing("key", "held", (words) => void said.push(words));
  assert.equal(said.length, 3);
});
