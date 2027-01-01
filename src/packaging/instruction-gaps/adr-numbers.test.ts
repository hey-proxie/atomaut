/** HEY-639: a new ADR takes a number no other ADR has (AGENTS.md). Two were numbered 0044 before this check, and other files link to both, so that pair stays. */
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";

const NUMBERED = /^(?<number>\d+)-.*\.md$/v;
const KEPT_PAIR = ["0044-a-command-that-names-no-cores-books-what-it-was-seen-to-use.md", "0044-one-default-state-directory.md"];

/** Of the file `names`, those of each number that more than one of them has. */
function sharedNumbers(names: readonly string[]): string[][] {
  const numbered = names.filter((name) => NUMBERED.test(name));
  const byNumber = Map.groupBy(numbered, (name) => Number(NUMBERED.exec(name)?.groups?.number));
  return byNumber.values().filter((files) => files.length > 1).map((files) => files.toSorted((a, b) => a.localeCompare(b))).toArray();
}

test("HEY-639: no ADR number names two ADRs, but for the pair numbered 0044 before the check", () => {
  const names = readdirSync(new URL("../../../docs/adr", import.meta.url));
  assert.deepEqual(sharedNumbers(names), [KEPT_PAIR], "give the new ADR the next free number; drop the exception once the pair is renumbered");
});

test("HEY-639: a second ADR of a number is found, a third 0044 too, and a number written shorter is the same number", () => {
  assert.deepEqual(sharedNumbers(["0050-a.md", "0050-b.md", "0051-c.md", "README.md"]), [["0050-a.md", "0050-b.md"]]);
  assert.deepEqual(sharedNumbers([...KEPT_PAIR, "0044-third.md"])[0].length, 3);
  assert.deepEqual(sharedNumbers(["51-b.md", "0051-a.md"]), [["0051-a.md", "51-b.md"]]);
});
