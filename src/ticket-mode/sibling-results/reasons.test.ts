import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../../lib/test-each.ts";
import { namedBy, placesOf } from "./places.ts";
import { leftoversOf } from "./read.ts";
import { marked, sharedReasons } from "./reasons.ts";
import { leftover } from "./sibling-results.test.support.ts";

const marksOf = (reason: string) => {
  const { open, timing } = marked({ place: "p", reason }, "T-1");
  return { open, timing };
};

testEach("a reason that says it is not known is open", [
  "not known", "not traced to a line", "not confirmed", "A11-1189 found no cause", "Lead: the fonts", "A11-1222 suspected the box", "open: nothing measured",
].map((reason) => ({ name: reason, reason })), ({ reason }) => {
  assert.deepEqual(marksOf(reason), { open: true, timing: false });
});

testEach("a reason that gives only timing is open and of the timing kind", [
  "a timing fault", "a race", "the scripts race", "it is flaky", "the page's own time", "rotates with time", "the reading's moment", "either order", "it grows while read", "added later", "one jump apart", "one key apart", "counted as read before the focus", "adds it after the read",
].map((reason) => ({ name: reason, reason })), ({ reason }) => {
  assert.equal(marksOf(reason).open, true);
  assert.equal(marksOf(reason).timing || reason === "it is flaky", true);
});

test("a measured time explains a timing reason, a size or a count does not, and words that say it is open win", () => {
  assert.deepEqual(marksOf("added later, 150 ms after the jump"), { open: false, timing: true });
  assert.deepEqual(marksOf("added later, in 20 seconds"), { open: false, timing: true });
  assert.deepEqual(marksOf("added later, a set of 20 in 3 rows of 40 KB"), { open: true, timing: true });
  assert.deepEqual(marksOf("added later, 150 ms after the jump; why is not known"), { open: true, timing: true });
  assert.deepEqual(marksOf("the fonts differ"), { open: false, timing: false });
});

test("three places make a shared reason and two do not, by timing or by the same words", () => {
  const timed = ["a", "b", "c"].map((place) => leftover("T-1", place, `${place}: a race`));
  const two = placesOf(timed.slice(0, 2));
  assert.deepEqual(sharedReasons(two), []);
  assert.deepEqual(sharedReasons(placesOf(timed)).map(({ kind, places }) => [kind, places.length]), [["timing", 3]]);
  const worded = ["a", "b", "c"].map((place, index) => leftover("T-1", place, index === 0 ? "The FONTS differ." : "the fonts differ"));
  const twoWorded = placesOf(worded.slice(0, 2));
  assert.deepEqual(sharedReasons(twoWorded), []);
  const all = placesOf(worded);
  const [shared] = sharedReasons(all);
  assert.match(shared.kind, /^words-[0-9a-f]{8}$/);
  assert.equal(shared.places.length, 3);
  const alike = placesOf([...worded.slice(0, 2), leftover("T-1", "c", "the fonts differ here")]);
  assert.deepEqual(sharedReasons(alike), [], "likeness of wording is not used");
});

test("entries with the same page and an overlapping unit are one place, and so is a bare page with its ticket's own entry", () => {
  const places = placesOf([
    leftover("T-1", "18627 `links` 51"), leftover("T-2", "18627 links 52"), leftover("T-3", "18627 links 51 and 52"), leftover("T-2", "18627 (C)"),
    leftover("T-1", "18627 stops 3"), leftover("T-1", "18107 stops, one menu link"), leftover("T-1", "18107 stops 28"), leftover("T-1", "The  Header!"), leftover("T-2", "the header"),
  ]);
  assert.deepEqual(places.map(({ name, tickets, units }) => [name, tickets.join(" "), units]), [
    ["18627 links 51, 52", "T-1 T-2 T-3", 2], ["18627 stops 3", "T-1", 1], ["18107 stops, one menu link", "T-1", 1], ["18107 stops 28", "T-1", 1], ["The  Header!", "T-1 T-2", 1],
  ]);
  const { units } = namedBy("18120, 18124 links 0; 18166 graphics 10 to 12");
  assert.deepEqual(units.map(({ page, word, number }) => `${page} ${word} ${number}`), ["18120 links 0", "18124 links 0", "18166 graphics 10", "18166 graphics 11", "18166 graphics 12"]);
});

const read = (body: string) => leftoversOf({ body, sections: [] });
const table = (column: string): string => `| Place | ${column} |\n|---|---|\n| one | a race |\n| two | Nothing to fix |`;
const ESCAPE = String.fromCodePoint(27);
const OVERRIDE = String.fromCodePoint(0x20_2E);

test("a leftover is a row of a table with a cause column, and under what is left a bold item or a ### section", () => {
  assert.deepEqual(read(table("Cause")), [{ place: "one", reason: "a race" }]);
  assert.deepEqual(read(table("Count")), []);
  assert.deepEqual(read(`## Open places\n\n- **one.** a race\n  still\n- plain item\n\n### two\n\nnot known`), [{ place: "one", reason: "a race still" }, { place: "two", reason: "not known" }]);
  assert.deepEqual(read("## Left\n\n### three\n\n- **inner** a race"), [{ place: "three", reason: "- inner a race" }]);
  assert.deepEqual(read("## What changed\n\n- **one:** a race\n\n### two\n\nnot known"), []);
  assert.deepEqual(read(`## Fixed here\n\n${table("Cause")}\n\n## Moved to another ticket\n\n${table("Why")}`), []);
  assert.deepEqual(read(`\`\`\`\n${table("Cause")}\n\`\`\``), []);
});

testEach("the faults a break check put in on purpose are no leftovers", [
  { name: "a table under its heading", body: `## Break check\n\n${table("Why it cannot matter")}` },
  { name: "a table under its heading with a hyphen", body: `### Break-check\n\n${table("Why")}` },
  { name: "a table with a column of faults", body: "| Where | Fault | Why it cannot matter |\n|---|---|---|\n| a.ts:1 | drop x | no difference |" },
  { name: "a table of those not caught", body: "| Not caught | Why, or what holds it now |\n|---|---|\n| a.ts:1 drop x | a test was added; caught |" },
], ({ body }) => {
  assert.deepEqual(read(body), []);
});

test("a pull request's text is kept as one line of data, without control characters", () => {
  const row = `| [one](https://x) | ${ESCAPE}[31ma\\|b ${OVERRIDE}\`code\` |`;
  const [found] = read(`| Place | Cause |\n|---|---|\n${row}`);
  assert.deepEqual(found, { place: "one", reason: "[31ma|b code" });
});
