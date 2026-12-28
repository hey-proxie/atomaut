import assert from "node:assert/strict";
import { test } from "node:test";

import { BOARD_LINES_2026_10_25 } from "../after-merge/board-lines-fixture.ts";
import { afterMergeLines, contractOf, doneWhenOf, ownerOf } from "./done-when.ts";

const TICKET = [
  "Fix it.", "", "## Acceptance", "", "- one", "", "## Done-when", "", "### Before merge", "", "- the test passes", "",
  "### After merge (who runs it)", "", "- the chairman runs `x`", "", "## Notes", "", "- aside",
].join("\n");

test("A11-156: the Done-when is the section under its heading, both parts, up to the next heading of its own level", () => {
  assert.equal(doneWhenOf(TICKET), ["## Done-when", "", "### Before merge", "", "- the test passes", "", "### After merge (who runs it)", "", "- the chairman runs `x`"].join("\n"));
});

test("A11-156: the last section runs to the end, the heading is read in any case and with a hyphen or a space, and a section of its own level before it does not leak in", () => {
  assert.equal(doneWhenOf("## Out of scope\n\n- a\n\n## Done when\n\n- b\n"), "## Done when\n\n- b");
  assert.equal(doneWhenOf("## DONE-WHEN\n- c"), "## DONE-WHEN\n- c");
});

test("A11-156: a description with no Done-when section, an empty one, and a heading of another level have none to quote", () => {
  assert.equal(doneWhenOf("A ticket.\n\n## Acceptance\n\n- x"), null);
  assert.equal(doneWhenOf(""), null);
  assert.equal(doneWhenOf(undefined), null);
  assert.equal(doneWhenOf("### Done-when\n\n- nested, not a section of its own"), null);
  assert.equal(doneWhenOf("Done-when: it works"), null, "a line that only says the words is no heading");
});

const ticket = (after: string[]): string => ["Fix it.", "", "## Done-when", "", "### Before merge", "", "- the test passes. CI, before merge, with `pnpm test`.", "",
  "### After merge (who runs it)", "", ...after, "", "## Notes", "", "- aside"].join("\n");

test("A11-173: afterMergeLines reads each After-merge line and who runs it; None. and a missing section give none", () => {
  assert.deepEqual(afterMergeLines(ticket(["- The laptop run shows 3 of 3 captures. The chairman, after merge, with `pnpm run fleet:smoke`.", "- A second check. The release manager, on the next release."])), [
    { line: "The laptop run shows 3 of 3 captures. The chairman, after merge, with `pnpm run fleet:smoke`.", owner: "The chairman" },
    { line: "A second check. The release manager, on the next release.", owner: "The release manager" },
  ], "the owner is the clause after the first sentence, up to its first comma; the Before-merge line is not read");
  assert.deepEqual(afterMergeLines(ticket(["- A check with no owner clause"])), [{ line: "A check with no owner clause", owner: null }]);
  assert.deepEqual(afterMergeLines(ticket(["- run `a.b. c` by hand. The chairman."])), [{ line: "run `a.b. c` by hand. The chairman.", owner: "The chairman" }], "a full stop inside backticks does not end the sentence");
  assert.deepEqual(afterMergeLines(ticket(["- A line that goes on", "  over two lines. Someone, later."])), [{ line: "A line that goes on over two lines. Someone, later.", owner: "Someone" }]);
  assert.deepEqual(afterMergeLines(ticket(["* None."])), [], "None. gives none");
  assert.deepEqual(afterMergeLines(ticket(["- None required, the tests cover it."])), [], "None, with more after it, gives none");
  assert.deepEqual(afterMergeLines(ticket([])), [], "an empty section gives none");
  assert.deepEqual(afterMergeLines("## Done-when\n\n### Before merge\n\n- a test\n"), [], "a missing After-merge section gives none");
  assert.deepEqual(afterMergeLines("## Acceptance\n\n- x"), []);
  assert.deepEqual(afterMergeLines(undefined), []);
  assert.deepEqual(afterMergeLines("## Done-when\n\n### After merge\n\n- the chairman checks it"), [{ line: "the chairman checks it", owner: null }], "any ### After merge heading is read");
});

/** Each form a line names its owner in, with what is read from it and why. */
const OWNED: readonly (readonly [line: string, owner: string, why: string])[] = [
  ["Chairman session: on the next board release, a run no longer reads Ready to merge.", "Chairman session", "a prefix before the line's first colon"],
  ["The chairman: the release note reads well.", "The chairman", "a prefix naming the person"],
  ["On the agents host: the next auto-update shows Updating, then Back.", "On the agents host", "a leading On is kept as part of the owner"],
  ["The release manager: the next release carries the note.", "The release manager", "a prefix naming a role"],
  ["The chairman's session moves herdr into its own unit, and shows both runs kept going.", "The chairman's session", "the subject form, a session before its owner"],
  ["The chairman chooses the name and licence, and sends the NV Access message. Those decisions are recorded in this file by a follow-up.", "The chairman", "the subject form wins over a second sentence"],
  ["The release manager's session runs the release play.", "The release manager's session", "a role's session"],
  ["The laptop run shows 3 of 3 captures. The chairman, after merge, with `pnpm run fleet:smoke`.", "The chairman", "the trailing form, A11-173's"],
];

/** Lines whose clauses are not shaped like an owner, and why. */
const UNOWNED: readonly (readonly [line: string, why: string])[] = [
  ["A check. The chairman of the board and the whole team, later.", "a 7-word trailing clause is no owner"],
  ["A check with no owner clause", "a line with none"],
  ["Run `pnpm x`: it prints ok.", "a prefix with a backtick is no owner"],
  ["The next release that lands while a run is starting leaves that run tracked, as the logs say at: 10:02.", "a long text before the first colon is no prefix"],
  ["Read the person's session log for the run.", "a session named inside the line is no subject"],
  ["the chairman checks it", "the subject form opens the line with The"],
];

test("A11-277: ownerOf reads the prefix form, then the subject form, then the trailing form", () => {
  for (const [line, owner, why] of OWNED) assert.equal(ownerOf(line), owner, why);
});

test("A11-277: ownerOf reads no owner from a clause that is not shaped like one", () => {
  for (const [line, why] of UNOWNED) assert.equal(ownerOf(line), null, why);
});

test("A11-277: every line on the board on 2026-10-25 reads an owner, and A11-184 and A11-233 read the right one", () => {
  const owners = new Map(BOARD_LINES_2026_10_25.map(([key, line]) => [key, ownerOf(line)]));
  assert.equal(owners.size, 33);
  assert.deepEqual([...owners].filter(([, owner]) => owner === null), [], "every line names its owner");
  assert.equal(owners.get("A11-184"), "Chairman session", "the prefix, not the On clause inside the line");
  assert.equal(owners.get("A11-233"), "The chairman");
  assert.equal(owners.get("A11-169"), "The chairman's session");
  assert.equal(owners.values().filter((owner) => owner === "Chairman session").toArray().length, 31);
});

test("HEY-121: a Runner: prefix names no owner, and no later form reads the next sentence as one", () => {
  for (const line of ["Runner: agent. Check the log.", "Runner: board. Observe: the /tmp entry count.", "Runner: person.", "Runner: person. The chairman, after merge."]) assert.equal(ownerOf(line), null, line);
  assert.equal(ownerOf("Chairman session: the next release carries the note."), "Chairman session", "a real owner still reads");
});

test("HEY-25: ownerOf reads the place form, `On <place>` up to after, before or the first comma", () => {
  assert.equal(ownerOf("On the agents host after the release, clear the `failed` entries in `dependency-tickets.json`."), "On the agents host");
  assert.equal(ownerOf("On the chairman's Mac after the release, Machine and Plugins draw within 1 s."), "On the chairman's Mac");
  assert.equal(ownerOf("On the staging box after release, the service is up."), "On the staging box");
  assert.equal(ownerOf("On the release manager's laptop, onboard ends with doctor all ok."), "On the release manager's laptop");
  assert.equal(ownerOf("On a publishing machine before the next release, one run publishes."), "On a publishing machine");
  assert.equal(ownerOf("On the agents host: after the release, it shows."), "On the agents host", "a colon keeps winning");
});

test("HEY-25: a line that begins On with a release, a run or another event says when, not who runs it", () => {
  for (const line of ["On the next release, the card shows it.", "On the first run after release, nothing asks.", "On every restart after release, the queue reloads.", "On a push to `main`, CI passes."]) assert.equal(ownerOf(line), null, line);
});

test("HEY-25: the place form is read before the trailing form, as the plan orders them", () => {
  assert.equal(ownerOf("On a second machine, the update arrives by itself. The release manager, after release."), "On a second machine");
  assert.equal(ownerOf("On the next release, the card shows it. The release manager, after release."), "The release manager", "an event is no place");
});

test("HEY-302: the contract is the Done-when, then the Acceptance, whichever the ticket has", () => {
  const done = "## Done-when\n\n- a";
  const accepted = "## Acceptance\n\n- b";
  assert.equal(contractOf(`## Problem\n\np\n\n${done}`), done);
  assert.equal(contractOf(`${accepted}\n\n## Decisions\n\n- d`), accepted);
  assert.equal(contractOf(`${accepted}\n\n${done}`), `${done}\n\n${accepted}`);
  assert.equal(contractOf("## Acceptance criteria\n\n- c"), "## Acceptance criteria\n\n- c");
  assert.equal(contractOf("## Problem\n\np"), null);
  assert.equal(contractOf(undefined), null);
});
