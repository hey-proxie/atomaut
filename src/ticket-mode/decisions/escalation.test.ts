import assert from "node:assert/strict";
import { test } from "node:test";

import { planDecisionWords } from "../../../plugins/atomic-reviewer/prompt/decisions.ts";
import { WORKER_NOTES } from "../../install/host/house-notes.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { checkOutcome, OUTCOME_EXAMPLES } from "../ticket-source/outcome.ts";
import { longObservation } from "../wait-on/long-ask.ts";
import { MAX_ASK_CHARS, parseWaits } from "../wait-on/wait-parse.ts";
import { batchPlanBriefText, briefText, planBriefText, reviewBriefText } from "../worker-files/worker-files.ts";
import { CHECK_ELSEWHERE_ASK, ESCALATION_IDS, ESCALATION_ITEMS, ESCALATION_RULE, escalationItem, escalationList, escalationReason, OFF_LIST_PREFIX, offListRefusal, questionEscalation, questionText, SESSION_WAIT_SENTENCE } from "./escalation.ts";
import type { OutcomeProblem } from "./escalation.types.ts";

const ticket = { key: "A11-257", title: "Fully autonomous runs", description: "Do it.", url: "https://linear.app/x/issue/A11-257", branch: "a11-257", status: "Backlog", statusOrder: 0, team: "A11", project: null, priority: 1 } as Ticket;
const clones = { "agent-org": "/work/agent-org" };

test("A11-257: the escalation list has the seven items the ticket names, each with its own id", () => {
  assert.deepEqual(ESCALATION_IDS, ["outward", "access", "discard", "frozen", "legal", "reserved", "contradicts"]);
  assert.equal(new Set(ESCALATION_IDS).size, ESCALATION_ITEMS.length, "no id twice");
  const words = ESCALATION_ITEMS.map((item) => item.words).join("\n");
  for (const part of ["outward-facing", "contacting anyone outside the organisation", "money, accounts, permissions, secrets, credentials or security settings", "discarding or deleting work", "unmerged", "frozen", "legal and licensing", "naming, or pricing", "recorded decision"]) {
    assert.ok(words.includes(part) || words.includes(part.replace("frozen", "freezes")), `the list says ${part}`);
  }
});

test("A11-257: the list names no organisation of its own: atomaut is public", () => {
  assert.ok(!/a11ign|ADR|chairman|fleet|ansible|slack|nvda/i.test(escalationList()), escalationList());
});

test("A11-257: an id finds its item, and an id that is not on the list finds none", () => {
  assert.equal(escalationItem("outward")?.label, "outward-facing");
  for (const off of ["", "silly", "OUTWARD", undefined, null, 3]) assert.equal(escalationItem(off), undefined, String(off));
});

test("A11-257: a card's reason starts with its item's words, or with 'Off the escalation list:' for a stop that names none", () => {
  assert.equal(escalationReason("outward", "post the release note to the forum?"), "outward-facing — post the release note to the forum?");
  assert.equal(escalationReason(undefined, "which colour?"), `${OFF_LIST_PREFIX} which colour?`);
  assert.equal(escalationReason("silly", "which colour?"), `${OFF_LIST_PREFIX} which colour?`);
});

test("A11-257: a QUESTION.md names its item on its first line, and the card shows the question without that line", () => {
  assert.equal(questionEscalation("**Escalation:** outward\n\nPost it?"), "outward");
  assert.equal(questionEscalation("\n\n**Escalation:** `access`\nWhich token?"), "access");
  assert.equal(questionEscalation("Post it?\n**Escalation:** outward"), null, "not on the first line");
  assert.equal(questionEscalation("**Escalation:**\nPost it?"), null);
  assert.equal(questionText("**Escalation:** outward\n\nPost it?"), "Post it?");
  assert.equal(questionText("Post it?"), "Post it?");
});

test("A11-257: the rule tells a run that failed, with no question open, to say what failed, and that the board marks the stop", () => {
  assert.match(ESCALATION_RULE, /A run that cannot go on because something failed, such as a skill that is missing or a check that never starts, has no question to decide: it says what failed in its `needs-human` reason, and the board shows that stop as "Off the escalation list:"/);
});

test("A11-302: the rule tells a run that an After-merge check is the org's, no stop and never the person's session, and names the route a verifier run closes it on", () => {
  assert.match(ESCALATION_RULE, /An After-merge check is not a stop either: the org verifies its own work\. A `board` check is watched by the board, and an `agent` check is run by a verifier run the board starts once the change is in a release installed on the host/);
  assert.ok(ESCALATION_RULE.includes("`POST /api/after-merge/<KEY>/<n>` with `{ \"result\": \"passed\" | \"failed\" | \"superseded\", \"evidence\": \"<one line>\", \"by\": \"agent\" }`"));
  assert.match(ESCALATION_RULE, /The person's session runs none of them, and a `person` check is only for an item of the list above\./);
  assert.ok(!ESCALATION_RULE.includes("the board sends it to the session's queue"), "the old sentence is gone: no check is sent to the session");
  assert.ok(!/chairman/i.test(ESCALATION_RULE), "the rule names no organisation's own people: atomaut is public");
});

test("A11-275: the rule tells a run that an ask only the person's session can do is a `session` wait, not a stop, and names the two routes and what to do when it is not answered", () => {
  assert.match(ESCALATION_RULE, /An ask that only the person's session can do \(running something on the person's machine, reading the board, a live check against a release\) is not a stop either\./);
  assert.ok(ESCALATION_RULE.includes("`{ \"kind\": \"working\", \"reason\": \"...\", \"waitingOn\": [ { \"session\": \"<the exact command, where it runs, and what a pass looks like>\", \"escalation\": \"<id>\" } ], \"until\": \"<ISO time>\" }`"));
  assert.ok(ESCALATION_RULE.includes("`GET /api/session-asks`, as `kind: \"waiting-run\"`"));
  assert.ok(ESCALATION_RULE.includes("`POST /api/session-asks/<KEY>/answer`"));
  assert.ok(ESCALATION_RULE.includes("declare it again with a new `until`; never stop on it"));
  assert.ok(ESCALATION_RULE.includes("An After-merge check is not a stop either"), "the first sentence stays beside it");
  assert.ok(offListRefusal("a needs-human outcome that names no item").includes(ESCALATION_RULE), "a stop that names no item is refused with those words");
});

test("HEY-404: the rule tells a run that an open ask keeps its pull request out of the merge queue, and how to say the ask does not concern it", () => {
  assert.ok(ESCALATION_RULE.includes("While the ask is open the board keeps your pull request out of the merge queue; if the ask does not concern that pull request (an after-merge step, say), add `\"holdsMerge\": false` beside `session`."));
});

test("A11-533: the rule tells planners and workers that a session ask is never a watch over time, which is an After-merge check the Stop hook sends back", () => {
  const sentence = "A session ask is for something the session does now, never a watch over hours or days: that is an After-merge check, and the Stop hook sends back a session ask that asks for one.";
  assert.ok(ESCALATION_RULE.includes(sentence));
  const work = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "pr:open" });
  assert.ok(work.includes(sentence), "the worker's brief quotes it");
});

test("A11-257: the needs-human example names an item of the list, and the file checks as it is written", () => {
  const example = OUTCOME_EXAMPLES["needs-human"];
  assert.ok(escalationItem(example.escalation) !== undefined);
  assert.equal(checkOutcome(JSON.stringify(example)).ok, true);
  assert.deepEqual(checkOutcome(JSON.stringify({ kind: "needs-human", reason: "r", escalation: "access" })), { ok: true, exact: true, outcome: { kind: "needs-human", reason: "r", escalation: "access" } });
  assert.match((checkOutcome(JSON.stringify({ kind: "needs-human", reason: "r", escalation: 3 })) as OutcomeProblem).problem, /needs-human escalation needs the id of an item of the escalation list, a string, you wrote a number/);
  assert.equal(checkOutcome(JSON.stringify({ kind: "needs-human", reason: "r" })).ok, true, "the file's shape leaves the id optional: the board writes needs-human for its own failures, and the hook judges an agent's");
});

test("A11-257: the planner, the worker, the review round and the reviewer all quote the one list", () => {
  const rendered = escalationList();
  const single = planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones, run: "plan {key} into {dir}" });
  const batch = batchPlanBriefText({ tickets: [{ ticket, attachments: [], parent: null }], runDir: "/d", planDir: "/d/plan", clones, run: "plan {keys} into {dir}" });
  const work = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "pr:open" });
  const round = reviewBriefText({ ticket, folder: "/f", ticketDir: "/d", prs: [{ repo: "a/b", url: "https://github.com/a/b/pull/1" }], resumed: true });
  for (const [who, text] of [["the single planner", single], ["the batch planner", batch], ["the worker", work], ["the review round", round]] as const) {
    assert.ok(text.includes(rendered), `${who} quotes the list`);
    assert.ok(text.includes(ESCALATION_RULE), `${who} quotes the rule for everything else`);
  }
  assert.ok(planDecisionWords("- a decision", rendered).includes(rendered), "the reviewer's prompt carries the list it is handed");
  assert.ok(WORKER_NOTES.includes(rendered), "and so do the shipped house notes");
});

test("HEY-161: the rule tells a run that new tickets are never a session ask, and that it writes writer-request.json for the board to hand to the ticket writer", () => {
  assert.ok(SESSION_WAIT_SENTENCE.includes("New tickets are never a session ask: to have tickets written, write `writer-request.json` in your ticket's folder (an array of at most 3 `{ \"request\": \"...\" }`)"));
  assert.ok(SESSION_WAIT_SENTENCE.includes("never ask the person or the session to call `/api/writer` or `write_tickets`"));
  assert.ok(ESCALATION_RULE.includes(SESSION_WAIT_SENTENCE), "and every brief that carries the rule carries it");
});

test("HEY-491: a session ask that closes an After-merge check names record_check, never a POST", () => {
  assert.ok(SESSION_WAIT_SENTENCE.includes("An ask whose result closes an After-merge check names `record_check(id, result, evidence, confirm: true)` of the board's MCP server, never a POST to `/api/after-merge`."));
});

test("HEY-580: a check for another host is asked as the call itself, which fits the ask's limit with HEY-568's check filled in", () => {
  assert.ok(SESSION_WAIT_SENTENCE.includes(`A check that must run on another host is asked as the call itself, ready to copy, in place of steps by hand, with \`"escalation": "access"\`, the whole ask still at most ${MAX_ASK_CHARS} characters: \`${CHECK_ELSEWHERE_ASK}\`.`));
  const check = JSON.stringify('cat > "${TMPDIR:?}/hey-430"; echo after; readlink /proc/$$/fd/0; cat < /dev/null\necho "${ZSH_VERSION-not zsh}"\nPass: after, /dev/null and the zsh version.').slice(1, -1);
  const ask = CHECK_ELSEWHERE_ASK.replace("<host>", "agents").replace("<each command and what a pass looks like>", () => check).replaceAll("<KEY>", "HEY-568");
  assert.ok(ask.length <= MAX_ASK_CHARS, String(ask.length));
  const waits = parseWaits([{ session: ask, escalation: "access" }]);
  assert.deepEqual(waits, [{ kind: "session", ask, escalation: "access" }]);
  assert.equal(longObservation(ask), null);
});
