// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- a plan step's pull request that leaves its ticket open declares `Closes: none — <reason>` (HEY-185)
import { test } from "node:test";
import assert from "node:assert/strict";
import { ciClosesReport, closesDeclarationReport } from "../../acceptance-commands/acceptance-report-and-closure.ts";
import { WORKER_NOTES } from "../../install/host/house-notes.ts";
import { closingMentionsIn, ticketClosesReport } from "../ticket-source/ticket-references.ts";
import { DEFAULT_KEYWORDS, type Ticket } from "../ticket-source/source.ts";
import { briefText } from "../worker-files/worker-files.ts";

const KEY = "NBF-1";
const ticket = { key: KEY, title: "Two steps", description: "Do it in two steps.", url: "https://linear.app/x/issue/NBF-1", branch: "nbf-1-two", status: "Backlog",
  statusOrder: 0, team: "NBF", project: null, priority: 3, parent: null } as Ticket;
const STEP_ONE = `Refs ${KEY}\n\nCloses: none — step 1 of 2 of ${KEY}; step 2 closes it\nPartial: step 1 of 2. Step 2: the board view\n`;
const STEP_TWO = `Closes ${KEY}\n`;
const brief = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones: { repo: "/work/repo" }, worktreeCommand: "w", prOpenCommand: "pr:open", numberedSteps: true });

test("the brief of a two-step plan tells a non-last step to write the Closes: none line, and the last step to write neither it nor a Partial: line", () => {
  assert.ok(brief.includes(`\`Closes: none — step <N> of <M> of ${KEY}; <what closes it>\``), "the step line is named");
  assert.match(brief, /also carries the line/);
  assert.match(brief, /The last step's pull request carries no `Closes: none` line\./);
  assert.match(brief, /last step's pull request names the ticket `Closes NBF-1` and has no `Partial:` line/);
});

test("step 1 of 2's body passes the ticket grammar, CI's report and the row grammar", () => {
  assert.equal(ticketClosesReport(STEP_ONE, KEY, DEFAULT_KEYWORDS).ok, true);
  assert.equal(ciClosesReport(STEP_ONE).ok, true);
  assert.match(ciClosesReport(STEP_ONE).line, /`Refs` links it/);
  assert.deepEqual(closesDeclarationReport(STEP_ONE).ok, true);
  assert.match(closesDeclarationReport(STEP_ONE).line, /^CLOSES: NONE/);
});

test("step 2 of 2's body, `Closes KEY` alone, passes as before", () => {
  assert.equal(ticketClosesReport(STEP_TWO, KEY, DEFAULT_KEYWORDS).ok, true);
  assert.equal(ciClosesReport(STEP_TWO).ok, true);
  assert.equal(closesDeclarationReport(STEP_TWO).ok, false);
});

test("the Closes: none line does not close the ticket on merge", () => {
  assert.deepEqual(closingMentionsIn(STEP_ONE, DEFAULT_KEYWORDS).filter(({ names }) => names.includes(KEY)), []);
});

test("a Closes: none line with no Partial: line, beside Closes KEY, or beside a Partial: that says nothing remains is refused", () => {
  const noPartial = `Refs ${KEY}\n\nCloses: none — step 1 of 2 of ${KEY}; step 2 closes it\n`;
  assert.equal(ticketClosesReport(noPartial, KEY, DEFAULT_KEYWORDS).ok, false);
  assert.match(ticketClosesReport(noPartial, KEY, DEFAULT_KEYWORDS).lines.join(" "), /step <N> of <M>/);
  assert.equal(ciClosesReport(noPartial).ok, false);
  const both = `Closes ${KEY}\nCloses: none — step 1 of 2 of ${KEY}; step 2 closes it\n`;
  assert.equal(ticketClosesReport(both, KEY, DEFAULT_KEYWORDS).ok, false);
  assert.equal(ciClosesReport(both).ok, false);
  const nothing = `Refs ${KEY}\nCloses: none — reason\nPartial: none\n`;
  assert.match(ticketClosesReport(nothing, KEY, DEFAULT_KEYWORDS).lines.join(" "), /says nothing remains/);
  assert.equal(ciClosesReport(nothing).ok, false);
});

test("a Closes: none line that names no ticket keeps the row verdict in CI", () => {
  assert.equal(ciClosesReport("Closes: none — docs only\n").ok, true);
});

test("the reason of a Closes: none line is required but need not name the key", () => {
  assert.equal(ticketClosesReport(`Refs ${KEY}\nCloses: none — the re-gate closes it\nPartial: step 1 of 2. Step 2: x\n`, KEY, DEFAULT_KEYWORDS).ok, true);
  assert.equal(ticketClosesReport(`Refs ${KEY}\nCloses: none\nPartial: step 1 of 2. Step 2: x\n`, KEY, DEFAULT_KEYWORDS).ok, false);
});

test("the house notes' pull request bullet names the Closes: none line", () => {
  assert.ok(WORKER_NOTES.includes("`Closes: none — step <N> of <M> of <ticket key>; <what closes it>`"));
});
