/** HEY-628: two findings are at the same place when they share a file, a quoted name of three words or more and another path, and not with fewer. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { testEach } from "../../../lib/test-each.ts";
import type { Text } from "../descent/subject.types.ts";
import { groupHeld } from "./held.ts";
import type { HeldEntry } from "./held.types.ts";
import { isSamePlace, placeOf, sharedMarks } from "./place.ts";
import { SLACK_COMMAND, SWITCH_BACK, TELEGRAM_COMMAND, WAKE_PROOF_PATH, WAKE_PROOF_UNPROVEN } from "./place-findings.test.support.ts";

const FILE = "ansible/roles/worker/tasks/bespoke.yml";
const NAME = "Read the ledger that the wake writes";
const OTHER = "packages/control/src";
const at = (description: string) => placeOf({ title: "one fault", description });
const full = (file = FILE, name = NAME, other = OTHER) => at(`In \`${file}\`, the task "${name}" reads \`${other}\`.`);

test("HEY-628: a file, a name and another path shared are one place, however the rest is worded", () => {
  const worded = at(`The task \`${NAME}\` of roles/worker/tasks/bespoke.yml still imports from ../../${OTHER}/.`);
  const first = present(full(), "the first place");
  assert.deepEqual(sharedMarks(first, present(worded, "the reworded place")), { file: FILE, name: NAME, path: OTHER });
  assert.equal(isSamePlace(full(), worded), true);
});

testEach("HEY-628: a place with one of the three marks different, or without it, is another", [
  { name: "another file", other: full("ansible/roles/control/tasks/main.yml") },
  { name: "no file", other: full("the playbook") },
  { name: "another name", other: full(FILE, "Write the ledger that the wake reads") },
  { name: "a name of two words", other: full(FILE, "wake ledger") },
  { name: "another path", other: full(FILE, NAME, "packages/fleet/src") },
  { name: "no other path", other: full(FILE, NAME, "the ledger") },
  { name: "only the file's folder beside it", other: full(FILE, NAME, "roles/worker/tasks") },
  { name: "only a longer spelling of the file beside it", other: full(FILE, NAME, `deploy/${FILE}`) },
], ({ other }) => {
  assert.equal(isSamePlace(full(), other), false);
});

testEach("HEY-628: neither the file's folder nor another spelling of the file is another path, in either of the two", [
  { name: "the file's folder", second: "roles/worker/tasks" },
  { name: "a longer spelling of the file", second: `deploy/${FILE}` },
  { name: "the folder the file's path starts with", second: "ansible/roles/worker" },
], ({ second }) => {
  const both = { files: [FILE], names: [NAME], paths: [second] };
  assert.equal(sharedMarks(both, both), null);
  assert.equal(at(`${FILE} "${NAME}" ${second}`), undefined);
});

test("HEY-628: names are read from code spans and from straight or curly quotes, across a line's end, and from no fenced block", () => {
  const description = [`See ${FILE} and ${OTHER}.`, "", "It says “the curly quoted words”, then \"words over", "  two lines\" and `run \"the inner words\" now`.", "", "```", "some \"fenced quoted output\" here", "```", "", "A lone \" quote pairs", "", "with no far \" one."].join("\n");
  assert.deepEqual(at(description)?.names, ['run "the inner words" now', "the curly quoted words", "words over two lines"]);
});

test("HEY-628: a text that lacks a mark has no place, and a bracketed number quoted in one stays as written", () => {
  assert.equal(at(`\`${FILE}\` and \`${OTHER}\``), undefined);
  assert.deepEqual(at(`${FILE} ${OTHER} "see note ⟦7⟧ there"`)?.names, ["see note there"]);
});

test("HEY-628: a path inside the quoted name is that mark again, so a command shared does not join two findings", () => {
  const command = at("In `src/a.ts` run `node --test src/a.test.ts`.");
  assert.equal(isSamePlace(command, command), false);
});

test("HEY-628: the file as an import writes it, with no extension, is not another path", () => {
  assert.equal(at('`src/lib/page.ts` "three quoted words" `src/lib/page`'), undefined);
});

test("HEY-628: thousands of backticks are read at once", () => {
  const started = performance.now();
  at(`${FILE} ${OTHER} ${"`".repeat(4000)} a b c`);
  assert.ok(performance.now() - started < 5000);
});

test("HEY-628: a tracker's markdown escapes do not change a place", () => {
  assert.deepEqual(at(String.raw`${FILE} "a\_b reads the ledger" ${OTHER}`)?.names, ["a_b reads the ledger"]);
});

const held = (id: string, { title, description }: Text): HeldEntry => {
  const place = placeOf({ title, description });
  return { id, title, runKey: id, why: "cap", escalation: null, since: null, ...(place !== undefined && { place }) };
};

test("HEY-628: the two findings the a11ign board filed twice are one group, by their place and not by their titles", () => {
  const pair = [held("A11-1094", WAKE_PROOF_PATH), held("A11-1108", WAKE_PROOF_UNPROVEN)];
  assert.equal(groupHeld(pair).length, 1);
  assert.equal(groupHeld(pair.map(({ place: _, ...entry }) => entry)).length, 2);
});

testEach("HEY-628: two different faults in one file stay two", [
  { name: "HEY-255 and HEY-70, which share two files and no name", pair: [held("HEY-255", SLACK_COMMAND), held("HEY-70", SWITCH_BACK)] },
  { name: "HEY-239 and HEY-70, which share a file and a message and no other path", pair: [held("HEY-239", TELEGRAM_COMMAND), held("HEY-70", SWITCH_BACK)] },
], ({ pair }) => {
  assert.equal(groupHeld(pair).length, 2);
});
