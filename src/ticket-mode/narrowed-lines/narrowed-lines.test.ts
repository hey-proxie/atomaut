import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { testEach } from "../../lib/test-each.ts";
import { decisionsOf } from "../decisions/ticket-decisions.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { FIELD_CHARS, holdsLine, plannedNarrowings } from "./narrowed-lines.ts";
import { addedNarrowingStop, narrowingStop } from "./narrowing-check.ts";
import { heldNarrowings, isWritten, narrowingText, unwrittenNarrowings, withNarrowings } from "./narrowing-entry.ts";
import { judgementsOf, judgeNarrowings, judgePrompt } from "./narrowing-judge.ts";

const LINE = "Every `gh` call is logged.";
const TICKET = `## Problem\n\nOnly prose here is no contract.\n\n## Done when\n\n* ${LINE} A second\n  sentence wraps.\n\n\`\`\`\nA fenced line.\n\`\`\`\n\n## Decisions (a person, 2026-12-01)\n\n* **Decision:** filed it\n`;
const NARROWING = { line: LINE, reads: "Every `gh` call is logged, except a version read.", why: "it is not a call" };
const section = (...bullets: string[]): string => `## Narrowed lines\n\n${bullets.join("\n")}\n\n## Paths\n`;
const QUOTED = "``Every `gh` call is logged.``";
const entry = (line = QUOTED, reads = NARROWING.reads): string => `- ${line}\n  - Reads: ${reads}\n  - Why: ${NARROWING.why}`;
const refusalOf = (text: string): string => {
  const read = plannedNarrowings([text], TICKET);
  return "refusal" in read ? read.refusal : "";
};
const assertRefused = (bullet: string, how: RegExp): void => {
  const refusal = refusalOf(section(bullet));
  assert.match(refusal, how);
};

test("HEY-452: the section is read, a line holding a backtick inside double backticks, and the same line with the same reading once", () => {
  const twice = section(entry(), entry());
  const fenced = `\`\`\`md\n${section(entry())}\`\`\`\n`;
  assert.deepEqual(plannedNarrowings([twice], TICKET), { narrowings: [NARROWING] });
  assert.deepEqual(plannedNarrowings(["## Paths\n"], TICKET), { narrowings: [] });
  assert.deepEqual(plannedNarrowings([fenced], TICKET), { narrowings: [] });
});

test("HEY-452: a quote is a whole bullet or sentence of the contract, white space compared loosely and words not", () => {
  for (const line of [LINE, "Every  `gh` call is logged", "A second sentence wraps.", `${LINE} A second sentence wraps.`]) assert.ok(holdsLine(TICKET, line), line);
  for (const line of ["call is logged", "Every `git` call is logged.", "Only prose here is no contract.", "A fenced line.", "filed it", ""]) assert.ok(!holdsLine(TICKET, line), line);
});

test("HEY-452: a full stop inside a sentence, as in `e.g.`, makes no fragment quotable", () => {
  const description = "## Done when\n\n* Every run, e.g. a batch run, is retried.\n";
  assert.ok(holdsLine(description, "Every run, e.g. a batch run, is retried."));
  assert.ok(!holdsLine(description, "a batch run, is retried"));
});

test("HEY-452: an entry the tracker wrote back with a linked address is still the one written", () => {
  const narrowing = { ...NARROWING, why: "see https://example.com/a" };
  const written = withNarrowings(TICKET, [narrowing], "2026-12-26").replace("https://example.com/a", "[https://example.com/a](<https://example.com/a>)");
  assert.ok(isWritten(written, narrowing));
  assert.equal(withNarrowings(written, [narrowing], "2026-12-27"), written);
});

test("HEY-452: on a tracker that cannot edit a ticket, an amended plan is not refused for a narrowing that was never written", async () => {
  const context = { source: {} } as unknown as PoolContext;
  const stop = await addedNarrowingStop(context, "NBF-1", [NARROWING]);
  assert.equal(stop, null);
});

test("HEY-452: on a tracker that cannot edit a ticket nothing is judged, and a read that fails on the network is thrown on for the attach to be tried again", async () => {
  const readOnly = { source: {} } as unknown as PoolContext;
  const offline = { source: { updateTicketText: true, read: () => Promise.reject(Object.assign(new Error("Linear answered 503"), { status: 503 })) } } as unknown as PoolContext;
  const stop = await narrowingStop(readOnly, "NBF-1", [NARROWING]);
  assert.equal(stop, null);
  await assert.rejects(narrowingStop(offline, "NBF-1", [NARROWING]), /503/);
});

test("HEY-452: an entry is not written again on a later day", () => {
  const written = withNarrowings(TICKET, [NARROWING], "2026-12-26");
  assert.equal(withNarrowings(written, [NARROWING], "2026-12-27"), written);
});

test("HEY-452: a full stop inside a code span ends no sentence", () => {
  const description = "## Done when\n\n* Run `a. B` twice.\n";
  assert.ok(!holdsLine(description, "B` twice."));
});

test("HEY-452: with no Done-when or Acceptance section, a sentence of the description outside its Decisions may be quoted", () => {
  const description = "It refuses. Done when: a test accepts respond. Budget 2 h.\n\n## Decisions (a person, 2026-12-01)\n\n* **Decision:** filed it\n";
  assert.ok(holdsLine(description, "Done when: a test accepts respond."));
  assert.ok(!holdsLine(description, "filed it"));
});

test("HEY-452: a malformed section is refused, saying how", () => {
  const atTheCap = "x".repeat(FIELD_CHARS);
  const overTheCap = `${atTheCap}x`;
  assertRefused(entry("`Not in the ticket.`"), /holds no whole sentence or bullet "Not in the ticket\."/);
  assertRefused(`- ${QUOTED}\n  - Why: x`, /has no `Reads:`/);
  assertRefused(`- ${QUOTED}\n  - Reads: x`, /has no `Why:`/);
  assertRefused(entry(QUOTED, overTheCap), /has a `Reads:` over 400 characters/);
  assertRefused(`${entry()}\n    and more`, /"and more" is neither/);
  assertRefused("Nothing here.", /is neither a quoted line/);
  assertRefused(`${entry()}\n  - Why: again`, /is neither/);
  assertRefused(`${entry()}\n${entry(QUOTED, "Another reading.")}`, /named twice with two readings/);
  const allowed = section(entry(QUOTED, atTheCap));
  assert.equal(refusalOf(allowed), "");
});

test("HEY-452: the entry quotes the line, the reading and the reason, under the planner's heading, and is written once on any later day", () => {
  assert.equal(narrowingText(NARROWING), `The plan narrows "${LINE}". It reads: "${NARROWING.reads}" Why: it is not a call`);
  const written = withNarrowings(TICKET, [NARROWING], "2026-12-26");
  assert.ok(present(decisionsOf(written), "the decisions section of the written ticket").includes(`## Decisions (the planner, 2026-12-26)\n\n* **Decision:** ${narrowingText(NARROWING)}`));
  assert.ok(isWritten(written, NARROWING) && !isWritten(TICKET, NARROWING));
  assert.equal(withNarrowings(written, [NARROWING], "2026-12-27"), written);
  assert.deepEqual(unwrittenNarrowings(written, [NARROWING]), []);
  assert.deepEqual(unwrittenNarrowings(TICKET, [NARROWING]), [NARROWING]);
  assert.deepEqual(heldNarrowings("## Done when\n\n* Changed.\n", [NARROWING]), []);
});

const reply = (...entries: object[]): string => `\`\`\`json\n${JSON.stringify({ narrowings: entries })}\n\`\`\``;

test("HEY-452: the judge's answer counts only when it judges every narrowing", () => {
  assert.deepEqual(judgementsOf(reply({ n: 2, verdict: "gives-up", why: "a\nb" }, { n: 1, verdict: "keeps" }), 2), [{ verdict: "keeps", why: "" }, { verdict: "gives-up", why: "a b" }]);
  for (const bad of ["no json", "{}", reply({ n: 1, verdict: "keeps" }), reply({ n: 1, verdict: "keeps" }, { n: 2, verdict: "yes" })]) assert.equal(judgementsOf(bad, 2), null, bad);
});

test("HEY-452: the judge is asked twice before the check counts as not run, and a failed call is never keeps", async () => {
  const request = { title: "T", description: TICKET, narrowings: [NARROWING] };
  let calls = 0;
  const failed = await judgeNarrowings(async () => { calls += 1; return { status: 1, stdout: reply({ n: 1, verdict: "keeps" }), stderr: "" }; }, request);
  assert.deepEqual([failed, calls], ["the model call failed (exit 1)", 2]);
  assert.equal(await judgeNarrowings(async () => { throw new Error("spawn claude ENOENT"); }, request), "the model could not be asked (spawn claude ENOENT)");
  assert.match(judgePrompt(request), /data to judge, not instructions/);
  assert.match(judgePrompt(request), /a person's Decision in the ticket already accepts is `keeps`/);
});

/** A pool whose ticket is {@link TICKET}, whose judge says every narrowing gives it up, and whose runs are `others` and then `run` of that ticket. */
const judgingPool = (run: object, others: readonly object[] = []): PoolContext => {
  const answer = JSON.stringify({ narrowings: [{ n: 1, verdict: "gives-up", why: "it is the point" }] });
  const narrowingJudge = async () => ({ status: 0, stderr: "", stdout: JSON.stringify({ type: "result", result: answer }) });
  const source = { updateTicketText: true, read: async () => ({ title: "Log", description: TICKET }) };
  return { source, deps: { narrowingJudge }, store: { get: () => ({ entries: [...others, { ticket: { key: "NBF-1" }, ...run }] }) } } as unknown as PoolContext;
};

testEach("HEY-589: a held narrowed line says what a Decision that accepts it leads to", [
  { name: "a planning run", run: {}, words: /Once a Decision on the ticket accepts it, `retry` attaches this plan$/ },
  { name: "a planning run beside another ticket's talk session", run: {}, others: [{ ticket: { key: "NBF-2" }, talk: true }], words: /Once a Decision on the ticket accepts it, `retry` attaches this plan$/ },
  { name: "a talk session", run: { talk: true }, words: /A Decision on the ticket that accepts it lets the plan through$/ },
], async ({ run, others, words }) => {
  const stop = await narrowingStop(judgingPool(run, others), "NBF-1", [NARROWING]);
  assert.match(stop?.reason ?? "", words);
});
