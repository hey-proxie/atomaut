import assert from "node:assert/strict";
import { test } from "node:test";

import { BOARD_LINES_2026_10_25 } from "../../after-merge/board-lines-fixture.ts";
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

const TERMINAL_LINE = "After merge: with the terminal open, restart the board and see it reconnect.";
const VERIFIER_LINE = "After merge, by a verifier run: on the agents host the page draws.";
const OWNER_LINE = "After merge. Who: the owner. How: open the page and read the count.";
const AGENT_LINE = "After merge, an agent checks that the sweep files nothing twice.";
const PROSE_LINE = "A run started outside `budget run` asks for its cores first.";

const linesIn = (...description: string[]): string[] => afterMergeLines(description.join("\n")).map(({ line }) => line);

test("HEY-549: an After-merge line gives one check under Done-when, under Acceptance and under a heading of its own", () => {
  for (const line of [TERMINAL_LINE, VERIFIER_LINE, OWNER_LINE, AGENT_LINE]) {
    for (const heading of ["## Done-when", "## Acceptance", "## Anything else", "## Decisions"]) {
      assert.deepEqual(linesIn(heading, "", `* ${line}`), [line], `a labelled bullet under ${heading}`);
      assert.deepEqual(linesIn(heading, "", "Some prose.", "", line), [line], `a labelled paragraph under ${heading}`);
    }
  }
  assert.deepEqual(linesIn("## After merge", "", PROSE_LINE, "", "Time budget: 2 hours."), [PROSE_LINE], "a part's paragraph, the time budget left out");
  assert.deepEqual(linesIn("## Done-when", "", "### After merge", "", `- ${PROSE_LINE}`), [PROSE_LINE]);
  assert.deepEqual(linesIn("## Acceptance", "", "#### After merge", "", `- ${PROSE_LINE}`), [PROSE_LINE]);
});

test("HEY-549: the label's spellings are read, and words that are not the label are not", () => {
  for (const line of ["After-merge: x", "after the merge. x", "[ ] After merge: x", "[x] After merge, x", "**After merge:** x", "**After merge**: x"]) assert.deepEqual(linesIn(`* ${line}`), [line], line);
  for (const line of ["After merge the card shows Done", "It is checked After merge: x", "**After merge: x** is an After-merge check, run by an agent", "After merger: x", "Aftermerge: x"]) {
    assert.deepEqual(linesIn(`* ${line}`), [], line);
  }
  assert.deepEqual(linesIn("A paragraph that goes on", "After merge: x"), [], "a line inside a paragraph");
  assert.deepEqual(linesIn("* a bullet", "After merge: x"), [], "a line that carries a bullet's paragraph on");
  assert.deepEqual(linesIn("1. After merge: x", "", "+ After merge: y"), ["After merge: x", "After merge: y"]);
});

test("HEY-549: the same line written in two places gives one, the first", () => {
  assert.deepEqual(linesIn("## Acceptance", "", "* After merge: the page draws.", "", "## Done-when", "", "### After merge", "", "- the page draws"), ["After merge: the page draws."]);
  assert.deepEqual(linesIn("* [ ] After merge, by a verifier run: the `page` draws", "", "After merge: the page draws."), ["[ ] After merge, by a verifier run: the `page` draws"]);
  assert.deepEqual(linesIn("After merge: one.", "", "After merge: two."), ["After merge: one.", "After merge: two."], "two lines are two");
});

test("HEY-549: a line in a code block or a quote gives none, and the line beside it is read", () => {
  const beside = "After merge: beside";
  const unread = [
    ["```", "After merge: fenced", "* After merge: fenced bullet", "```"],
    ["~~~", "After merge: fenced", "~~~"],
    ["    After merge: indented"],
    ["    * After merge: indented bullet"],
    ["\tAfter merge: tabbed"],
    ["> After merge: quoted"],
    ["> * After merge: quoted bullet"],
    ["> a quote", "After merge: it carries the quote's paragraph on"],
    ["> a quote", "which goes on", "After merge: and on"],
  ];
  for (const block of unread) assert.deepEqual(linesIn(...block, "", beside), [beside], block.join(" / "));
  assert.deepEqual(linesIn("> a quote", "* After merge: a bullet ends it"), ["After merge: a bullet ends it"]);
  assert.deepEqual(linesIn("## After merge", "", "```", "fenced", "```", "", "> quoted", "", "read"), ["read"], "in a part too");
  assert.deepEqual(linesIn("## After merge", "", "- a", "  ```", "  fenced", "  ```", "  > quoted", "  carried"), ["a"], "a fenced or quoted continuation is left out");
  assert.deepEqual(linesIn("* After merge: x", "  ```", "  fenced", "  ```", "  and more"), ["After merge: x and more"]);
  assert.deepEqual(linesIn("* a", "", "    * After merge: a nested bullet is no code"), ["After merge: a nested bullet is no code"]);
});

test("HEY-549: a labelled bullet takes the lines indented under it, and a labelled paragraph its wrapped lines", () => {
  assert.deepEqual(linesIn("* After merge: one", "  two", "", "  * three", "* apart"), ["After merge: one two three"]);
  assert.deepEqual(linesIn("After merge: one", "two", "", "three"), ["After merge: one two"]);
  assert.deepEqual(linesIn("* After merge: one", "## Next", "  two"), ["After merge: one"]);
});

test("HEY-549: a label with nothing after it opens the list under it", () => {
  assert.deepEqual(linesIn("* After merge:", "  * one", "    more", "  * two", "* apart"), ["one more", "two"]);
  assert.deepEqual(linesIn("**After merge:**", "", "* one", "  * under one", "", "* two", "", "apart"), ["one under one", "two"]);
  assert.deepEqual(linesIn("After merge:", "", "Prose.", "", "* apart"), [], "a list that does not follow it directly");
  assert.deepEqual(linesIn("## Done-when", "", "### After merge", "", "- After merge:", "  - one"), ["one"]);
});

test("HEY-549: None gives no line in any form", () => {
  for (const line of ["After merge: none.", "After merge. None", "* After merge: **None**", "## After merge\n\nNone.", "## After merge\n\n- None: the tests cover it"]) assert.deepEqual(linesIn(line), [], line);
});

test("HEY-549: an After-merge part gives its bullets, or with none its paragraphs and numbered items up to a collapsible block", () => {
  assert.deepEqual(linesIn("## After merge", "", "Prose beside.", "", "- one", "  - two", "", "## Next", "", "- apart"), ["one", "two"]);
  assert.deepEqual(linesIn("## After merge", "", "Prose.", "", "- one", "", "After merge: labelled prose", "  wrapped"), ["one", "After merge: labelled prose wrapped"]);
  assert.deepEqual(linesIn("## After merge", "", "one", "wrapped", "", "---", "", "two", "", "1. three", "2. four", "", "+++ the plan", "", "hidden"), ["one wrapped", "two", "three", "four"]);
  for (const fold of [">>> the plan", "<details>"]) assert.deepEqual(linesIn("## After merge", "", "one", "", fold, "hidden"), ["one"], fold);
});

test("HEY-549: ownerOf reads past the label", () => {
  const owners: [string, string | null][] = [
    ["After merge: The chairman: the note reads well", "The chairman"],
    ["After merge: x", null],
    ["[ ] After merge: On the agents host after the release, x", "On the agents host"],
    ["After merge, by a verifier run: x", "a verifier run"],
    ["After merge, on the agents host: x", "on the agents host"],
    ["After merge, on the next release: x", null],
    ["After merge, by one of the many people who look after the board: x", null],
    ["After merge. Who: the owner. How: x", "the owner"],
    ["Who: a verifier run, read only, one day after the merge", "a verifier run"],
    ["**Who:** the owner. How: x", "the owner"],
    ["Who: whoever of the whole large team is free on that day. How: x", null],
    [AGENT_LINE, null],
    ["After merge: Runner: agent. x", null],
  ];
  for (const [line, owner] of owners) assert.equal(ownerOf(line), owner, line);
});

test("HEY-549: a label on the line under a `Before merge:` paragraph is its own line, as HEY-340 and HEY-341 write the pair", () => {
  const after = "After merge, by the Owner: both watching items are gone.";
  assert.deepEqual(linesIn("## Acceptance", "", "Before merge: tests for both hosts.", after), [after]);
  assert.deepEqual(linesIn("**Before merge:** a test", "wrapped onto a second line.", after, "and wrapped."), [`${after} and wrapped.`]);
  assert.deepEqual(linesIn("After merge: one", "Before merge: a test"), ["After merge: one Before merge: a test"], "only under it");
  assert.deepEqual(linesIn("Before the merge of a branch,", after), [], "prose that says before merge is not the label");
  assert.deepEqual(linesIn("Before merge: a test. After merge: x"), [], "the words in the middle of a line");
  assert.deepEqual(linesIn("Before merge: the tests, and what is read After merge: x"), [], "the words in the middle of a sentence");
});

test("HEY-549: only a real fence hides what follows it", () => {
  const line = "After merge: x";
  const closed = [
    ["```npm test``` passes before."],
    ["````", "```", "````"],
    ["```", "~~~", "```"],
    ["~~~", "```", "~~~~"],
    ["```ts", "code", "```"],
    ["- ```", "  code", "  ```"],
  ];
  for (const block of closed) assert.deepEqual(linesIn(...block, "", line), [line], block.join(" / "));
  assert.deepEqual(linesIn("```", "", line, "```"), [], "a closed fence holds what is in it, blank lines and all");
});

/** `open`, a fence that is never closed, holds its own lines and no line past a blank one or a heading. */
function assertEndsAtBlankOrHeading(open: string[]): void {
  assert.deepEqual(linesIn(...open), [], `held up to there: ${open.join(" / ")}`);
  assert.deepEqual(linesIn(...open, "", "After merge: y"), ["After merge: y"], `a blank line: ${open.join(" / ")}`);
  assert.deepEqual(linesIn(...open, "## After merge", "- y"), ["y"], `a heading: ${open.join(" / ")}`);
}

test("HEY-549: a fence that is never closed ends at the next blank line or heading", () => {
  for (const open of [["```", "After merge: x"], ["```", "```ts", "After merge: x"], ["````", "```", "After merge: x"], ["~~~", "```", "After merge: x"]]) assertEndsAtBlankOrHeading(open);
});

test("HEY-549: a deeply indented sub-bullet stays in its list after an unindented wrapped line, and is code after a paragraph of its own", () => {
  assert.deepEqual(linesIn("## After merge", "", "- one", "lazy", "    - two"), ["one", "two"]);
  assert.deepEqual(linesIn("## After merge", "", "- one", "", "A paragraph.", "", "    - two"), ["one"]);
});
