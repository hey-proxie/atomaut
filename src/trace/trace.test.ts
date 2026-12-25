// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every source is an injected fixture; the only `gh` calls in the slice are in `resolveSubject`, which no test here calls with a real `gh`
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { appendEvents, appendToStore, costOf, eventsForRow, eventsOfTranscript, openStore, openStoreLight, readStore, readStoreLight, subjectOf, TraceEvent } from "./store.ts";
import { NOT_HELD, render, waterfallsOf } from "./trace.ts";
import { temporaryDirectory } from "../lib/tmp-fixture.ts";
import { LEDGER, ROW_REPO, WORKER, at, block, orchestrator, read, readPm, turns, usage, wake } from "./trace-fixture.ts";
import type { GithubExtra, IdentifiedEvent, LeadTurn, WakeTurn } from "./trace.types.ts";

const worker = () => read(WORKER, "w.jsonl");

const followUp = (timestamp: string, session: string) => JSON.stringify({
  type: "user", timestamp, message: { role: "user", content: `\n\n<pasted_content id="2">\n[order:wake:${session}:${at(timestamp)} session:${session} cause:blocker-cleared]\n\na follow-up order.\n</pasted_content>` },
});

const nameless = (timestamp: string) => JSON.stringify({ type: "user", timestamp, message: { role: "user", content: '\n\n<pasted_content id="3">\nan order that names nobody.\n</pasted_content>' } });

const NAMING_BLOCK = block({ timestamp: "2026-10-04T10:00:04.000Z", id: "msg_n", model: "claude-sonnet-5-5", tokens: usage({ input: 2, output: 20, read: 6448, write1h: 20554 }) });

/**
 * The session a transcript is named for, as the reader names it.
 * @param text the transcript's text
 * @param file the transcript's file name
 */
const sessionOfText = (text: string, file: string) => read(text, file).session;

test("#4083 NAMING: a transcript whose only wake is a follow-up header belongs to that session, as one on the old phrase does; one with neither is unnamed", () => {
  assert.equal(sessionOfText([followUp("2026-10-04T10:00:00.000Z", "worker-9001"), NAMING_BLOCK].join("\n"), "f.jsonl"), "worker-9001", "the new header");
  assert.equal(sessionOfText([wake("2026-10-04T10:00:00.000Z", "worker-9001"), NAMING_BLOCK].join("\n"), "o.jsonl"), "worker-9001", "CONTROL: the old phrase");
  assert.equal(sessionOfText([nameless("2026-10-04T10:00:00.000Z"), NAMING_BLOCK].join("\n"), "n.jsonl"), "unnamed:n.jsonl", "CONTROL: neither form");
  const headerFirst = [followUp("2026-10-04T10:00:00.000Z", "worker-1"), wake("2026-10-04T10:05:00.000Z", "worker-2"), NAMING_BLOCK].join("\n");
  const phraseFirst = [wake("2026-10-04T10:00:00.000Z", "worker-2"), followUp("2026-10-04T10:05:00.000Z", "worker-1"), NAMING_BLOCK].join("\n");
  assert.equal(sessionOfText(headerFirst, "a.jsonl"), "worker-1", "the earlier form wins: header first");
  assert.equal(sessionOfText(phraseFirst, "b.jsonl"), "worker-2", "the earlier form wins: phrase first");
});

test("TRANSCRIPT ID (#3589): a turn carries the file name of its transcript without `.jsonl`, which is what `CLAUDE_CODE_SESSION_ID` holds in the session that wrote it", () => {
  const { events } = read(WORKER, "/home/agent/.claude/projects/p/0b5e7f10-9001-4a00-8000-000000000001.jsonl");
  const turns = events.filter((event) => event.kind === "turn");
  assert.ok(turns.length > 0, "POSITIVE CONTROL: there are turns to check");
  assert.ok(turns.every((turn) => turn.transcript === "0b5e7f10-9001-4a00-8000-000000000001"));
});

test("TURNS: one per message id, from its LAST block (a transcript writes a message once per block)", () => {
  const found = turns(worker().events);
  assert.equal(found.length, 3, "3 message ids, not 6 assistant records");
  const first = found.find((turn: IdentifiedEvent) => turn.id === "turn:msg_1");
  assert.equal(first?.tokens?.output, 246, "the final block's output_tokens, not the first's 20");
  assert.equal(first?.wallClockMs, 8000, "from the order at :00 to the last block at :08");
  assert.equal(found.find((turn: IdentifiedEvent) => turn.id === "turn:msg_2")?.wallClockMs, 10000, "from the tool result at :20 to the block at :30");
  assert.equal(first?.costUsd, costOf("claude-sonnet-5-5", first.tokens));
  assert.equal(found.find((turn: IdentifiedEvent) => turn.id === "turn:msg_3")?.costUsd, null);
});

/**
 * An assistant record whose one block is a tool call, as the harness writes it.
 * @param timestamp when the record was written
 * @param id the API message id the block belongs to
 * @param toolId the id of the tool call
 */
const toolUse = (timestamp: string, id: string, toolId: string) => JSON.stringify({
  type: "assistant", timestamp, requestId: `req_${id}`, message: { id, model: "claude-sonnet-5-5", role: "assistant", content: [{ type: "tool_use", id: toolId, name: "Bash", input: { command: "pnpm test" } }], usage: usage({ input: 1, output: 30, read: 100, write1h: 0 }) },
});

const attachment = (timestamp: string) => JSON.stringify({ type: "attachment", timestamp, attachment: { type: "hook_success" } });

const toolResultFor = (timestamp: string, toolId: string) => JSON.stringify({ type: "user", timestamp, message: { role: "user", content: [{ type: "tool_result", tool_use_id: toolId, content: "ok" }] } });

/** worker-9001 runs a 6-minute `pnpm test`: the call at 10:00:05, its result at 10:06:05, an attachment 2 s later, the next message at 10:06:12. */
const LONG_TOOL = [
  wake("2026-10-04T10:00:00.000Z", "worker-9001", "row 9001 has been claimed for you."),
  toolUse("2026-10-04T10:00:05.000Z", "msg_t1", "tu1"),
  toolResultFor("2026-10-04T10:06:05.000Z", "tu1"),
  attachment("2026-10-04T10:06:07.000Z"),
  block({ timestamp: "2026-10-04T10:06:12.000Z", id: "msg_t2", model: "claude-sonnet-5-5", tokens: usage({ input: 2, output: 40, read: 200, write1h: 0 }) }),
];

test("TOOL TIME (#3669): a message that follows a 6-minute tool call carries it as `toolMs`, and its `wallClockMs` is only the model's own seconds", () => {
  const found = turns(read(LONG_TOOL.join("\n"), "t.jsonl").events);
  assert.equal(found.length, 2, "POSITIVE CONTROL: both messages are turns");
  const after = found.find((turn: IdentifiedEvent) => turn.id === "turn:msg_t2");
  assert.equal(after?.toolMs, 6 * 60 * 1000, "from the call's last block at 10:00:05 to its result at 10:06:05");
  assert.equal(after?.wallClockMs, 5000, "from the attachment at 10:06:07 to the block at 10:06:12: `store.ts` once said this included the tool, and it does not");
  assert.equal(found.find((turn: IdentifiedEvent) => turn.id === "turn:msg_t1")?.toolMs, null, "it follows an order, not a tool call: null, never 0");
});

test("TOOL TIME (#3669): a read that resumes between the call and its result still measures it, from the carried time of the last record", () => {
  const whole = turns(read(LONG_TOOL.join("\n"), "t.jsonl").events);
  const head = `${LONG_TOOL.slice(0, 2).join("\n")}\n`;
  const first = eventsOfTranscript({ text: head, file: "t.jsonl", ledger: LEDGER, rowRepo: ROW_REPO });
  const resumed = eventsOfTranscript({ text: LONG_TOOL.slice(2).join("\n"), file: "t.jsonl", ledger: LEDGER, rowRepo: ROW_REPO, carry: first.carry });
  assert.equal(turns(resumed.events).length, 1, "POSITIVE CONTROL: the second read holds the message after the call");
  assert.equal(whole.find((turn: IdentifiedEvent) => turn.id === "turn:msg_t2")?.toolMs, 6 * 60 * 1000, "POSITIVE CONTROL: a whole read measures it, so equality below is not null equal to null");
  assert.equal(turns(resumed.events)[0].toolMs, 6 * 60 * 1000);
  const cold = eventsOfTranscript({ text: LONG_TOOL.slice(2).join("\n"), file: "t.jsonl", ledger: LEDGER, rowRepo: ROW_REPO });
  assert.equal(turns(cold.events)[0].toolMs, null, "with nothing carried nobody can say when the call began: null, never a guess");
});

test("TOOL TIME (#3669): an order or a prompt between two messages means no tool ran before the second, whatever the gap", () => {
  const afterOrder = [LONG_TOOL[1], wake("2026-10-04T10:30:00.000Z", "worker-9001", "a second order."), block({ timestamp: "2026-10-04T10:30:09.000Z", id: "msg_t3", model: "claude-sonnet-5-5", tokens: usage({ input: 2, output: 40, read: 200, write1h: 0 }) })];
  const afterReading = read(afterOrder.join("\n"), "t2.jsonl");
  assert.equal(turns(afterReading.events).find((turn: IdentifiedEvent) => turn.id === "turn:msg_t3")?.toolMs, null);
  const promptAfterResult = [...LONG_TOOL.slice(0, 3), wake("2026-10-04T10:30:00.000Z", "worker-9001", "typed after the result."), block({ timestamp: "2026-10-04T10:30:09.000Z", id: "msg_t3", model: "claude-sonnet-5-5", tokens: usage({ input: 2, output: 40, read: 200, write1h: 0 }) })];
  const promptReading = read(promptAfterResult.join("\n"), "t3.jsonl");
  assert.equal(turns(promptReading.events).find((turn: IdentifiedEvent) => turn.id === "turn:msg_t3")?.toolMs, null, "the gap before the message is the prompt's wait, not the tool's, even with a result before it");
});

test("WAKES: the ledger line pairs with the delivery, names the row, and its typing lag is measured", () => {
  const wakes = worker().events.filter((event) => event.kind === "wake");
  assert.equal(wakes.length, 2);
  assert.equal(wakes[0].causeKey, "engineers/ready-row-unclaimed/9001");
  assert.equal(wakes[0].row, 9001);
  assert.equal(wakes[0].deliveryLagMs, 2000);
  assert.equal(wakes[1].causeKey, "worker-9001/blocker-cleared/row-9001/9002");
  assert.equal(wakes[1].deliveryLagMs, 3000);
});

test("ATTRIBUTION: a turn belongs to the wake before it; the compaction too; a standing lead's turn is keyed by the order's pull request", () => {
  const events = worker().events;
  assert.deepEqual(turns(events).map((turn: WakeTurn) => [turn.id, turn.wakeId === `wake:worker-9001:${at("2026-10-04T11:00:00Z")}` ? "second" : "first"]),
    [["turn:msg_1", "first"], ["turn:msg_2", "first"], ["turn:msg_3", "second"]]);
  const compaction = events.find((event) => event.kind === "compaction");
  assert.equal(compaction?.row, 9001);
  const lead = turns(orchestrator().events);
  assert.deepEqual(lead.map((turn: LeadTurn) => [turn.row, turn.pr, turn.cause]), [[null, 9100, "draft-convinced-not-ready"], [9050, null, "ready-row-unclaimed"]]);
});

test("SUBJECT: what a cause key names, and the cases it must NOT guess", () => {
  const cases = {
    "worker-3490/pr-review-blocked/pr-agent-org#165/AWAITING_REVIEW": { row: null, pr: 165, repo: "agent-org" },
    "orchestrator/draft-convinced-not-ready/pr-3406/abc": { row: null, pr: 3406, repo: null },
    "product-manager/pr-review-blocked/3412:AWAITING_REVIEW": { row: null, pr: 3412, repo: null },
    "product-manager/answer-owed/row-3494": { row: 3494, pr: null, repo: null },
    "engineers/ready-row-unclaimed/3494": { row: 3494, pr: null, repo: null },
    "product-manager/row-call-count-signal/3494,3495": { row: null, pr: null, repo: null },
    "orchestrator/fleet-batch-due/12345": { row: null, pr: null, repo: null },
    "ceo/org-health/order-deferred-too-long@deferred:orchestrator/pr-checks-failing/pr-3460/ejected": { row: null, pr: null, repo: null },
  };
  for (const [key, expected] of Object.entries(cases)) assert.deepEqual(subjectOf(key), expected, key);
});

test("STORE: append-only and idempotent; a second ingest adds nothing and rewrites nothing", () => {
  const path = join(temporaryDirectory("trace-"), "events.ndjson");
  const all = [...worker().events, ...orchestrator().events];
  const first = appendEvents(path, all);
  assert.deepEqual(first, { added: all.length, superseded: 0, skipped: 0 });
  assert.ok(first.added >= 10, "positive control: the fixtures yield events at all");
  const bytes = readFileSync(path, "utf8");
  assert.deepEqual(appendEvents(path, all), { added: 0, superseded: 0, skipped: all.length });
  assert.equal(readFileSync(path, "utf8"), bytes);
  assert.deepEqual(appendEvents(path, [all[0], all[0]]), { added: 0, superseded: 0, skipped: 2 });
  assert.equal(readStore(path).length, all.length);
});

test("ROW: a row's trace holds its own events and those of the pull requests that close it, in time order, and nobody else's", () => {
  const all = [...worker().events, ...orchestrator().events];
  const own = eventsForRow(all, { rows: [9001], prs: [] });
  assert.equal(own.every((event) => event.session === "worker-9001"), true);
  const withPull = eventsForRow(all, { rows: [9001], prs: [9100] });
  assert.ok(withPull.some((event) => event.session === "orchestrator" && event.pr === 9100));
  assert.equal(withPull.some((event) => event.row === 9050), false, "the other order of the same seat is another row's");
  assert.deepEqual(withPull.map((event) => event.at), [...withPull.map((event) => event.at)].toSorted((a, b) => a - b));
  const keyed = { id: "wake:reviewer-agent-org-9100:1", kind: "wake", source: "wake-ledger", at: 1, session: "reviewer-agent-org-9100", row: null, pr: 9100, repo: "agent-org" };
  assert.equal(eventsForRow([...all, keyed], { rows: [9001], prs: [9100] }).includes(keyed), false, "agent-org#9100 is not a11ign#9100");
});

test("REPORT: events in order with tokens and wall-clock, a priced total that excludes the unpriced turn, and what it does not hold", () => {
  const all = [...worker().events, ...orchestrator().events];
  const text = render({ number: 9001, rows: [9001], prs: [9100], events: eventsForRow(all, { rows: [9001], prs: [9100] }) });
  assert.match(text, /TRACE #9001 {2}\(rows: #9001; pull requests: #9100\)/);
  assert.match(text, /WAKE {3}engineers\/ready-row-unclaimed\/9001 {2}lag 0m02s/);
  assert.match(text, /turn +0m08s .*out 246/);
  assert.match(text, /1 turns have a model with no price and are NOT in that total/);
  assert.match(text, /COMPACTION/);
  assert.ok(text.includes(NOT_HELD));
});

/**
 * A GitHub event of a test on pull request 9100, at `iso`, with the fields it adds.
 * @param kind the event's kind
 * @param iso when it happened
 * @param extra the fields it adds
 */
const ghEvent = (kind: string, iso: string, extra: GithubExtra | undefined) => ({ id: `gh:${kind}:${iso}`, kind, source: "github", session: "github", at: at(iso), row: null, pr: 9100, repo: null, cause: null, causeKey: null,
  wakeId: null, actor: "a11ign-bot", ...extra });

test("REPORT: GitHub events print between the turns, the footer says how many calls were made, and NOT_HELD no longer lists GitHub", () => {
  const events = [...eventsForRow([...worker().events, ...orchestrator().events], { rows: [9001], prs: [9100] }),
    ghEvent("reviewed", "2026-10-04T10:35:00Z", { state: "APPROVED", headSha: "0fde4737ea065e2d794cfab07b39373e715fede4" }),
    ghEvent("added_to_merge_queue", "2026-10-04T10:36:00Z"), ghEvent("removed_from_merge_queue", "2026-10-04T10:46:00Z", { outcome: "unmerged" })]
    .toSorted((a, b) => a.at - b.at);
  const text = render({ number: 9001, rows: [9001], prs: [9100], events, github: { calls: 6, read: 3, added: 3 } });
  assert.match(text, /10:35:00 +github +REVIEW +APPROVED by a11ign-bot at head 0fde473/);
  assert.match(text, /QUEUED +by a11ign-bot/);
  assert.match(text, /DEQUEUED \(unmerged\)/);
  assert.equal(text.indexOf("REVIEW") > text.indexOf("WAKE"), true, "the review falls between the turns, in time order");
  assert.match(text, /GitHub: 6 REST calls \(gh api\); 3 events read, 3 new to the store/);
  assert.match(text, /3 from GitHub/);
  assert.doesNotMatch(NOT_HELD, /GitHub/);
  assert.ok(NOT_HELD.includes("deferral spans"));
  assert.doesNotMatch(NOT_HELD, /gh call ledger/, "#3516: the ledger is a source now, and a footer that still said it was missing would deny the report above it");
  assert.doesNotMatch(NOT_HELD, /Codex/);
  assert.match(text, /across 2 sessions/, "`github` is a source, not a session");
});

test("WATERFALL (#3511): the report prints the eight phases above the events, one waterfall per row a pull request closes, and a pull request closing none is its own", () => {
  const github = (kind: string, iso: string, extra = {}) => ({ id: `gh:${kind}:${iso}:${extra.row ?? extra.pr}`, kind, source: "github", session: "github", at: at(iso), row: null, pr: null, repo: null, cause: null,
    causeKey: null, wakeId: null, actor: "a11ign-bot", ...extra });
  const pullEvents = [github("opened", "2026-10-04T10:20:00Z", { pr: 9100 }), github("reviewed", "2026-10-04T10:35:00Z", { pr: 9100, state: "APPROVED", headSha: "0fde4737ea065e2d794cfab07b39373e715fede4" }),
    github("merged", "2026-10-04T10:50:00Z", { pr: 9100 }), github("closed", "2026-10-04T10:50:00Z", { pr: 9100 })];
  const rowEvents = (row: number) => [github("filed", "2026-10-04T09:00:00Z", { row }), github("claimed", "2026-10-04T09:30:00Z", { row, claimant: "worker-9001" }), github("closed", "2026-10-04T10:50:05Z", { row })];
  const events = eventsForRow([...worker().events, ...orchestrator().events, ...pullEvents, ...rowEvents(9001), ...rowEvents(9002)], { rows: [9001, 9002], prs: [9100] });
  const now = at("2026-10-04T12:00:00Z");
  const drawn = waterfallsOf({ rows: [9001, 9002], prs: [9100], number: 9100, events, now });
  assert.deepEqual(drawn.map((one) => one.title), ["row #9001", "row #9002"], "a pull request that closes two rows is drawn once for each");
  assert.deepEqual(drawn.map((one) => one.waterfall.start), [at("2026-10-04T09:00:00Z"), at("2026-10-04T09:00:00Z")]);
  const text = render({ number: 9100, rows: [9001, 9002], prs: [9100], events, now });
  assert.ok(text.indexOf("WATERFALL row #9001") > 0 && text.indexOf("WATERFALL row #9001") < text.indexOf("\nEVENTS\n"), "the waterfall comes first, then the events");
  assert.match(text, /WATERFALL row #9002 {2}\(read 2026-10-04 12:00:00Z\)/);
  for (const phase of ["spec", "claim", "build", "verify", "review", "CI", "queue", "merge"]) assert.match(text, new RegExp(`^  ${phase.padEnd(7)} [A-Z ]+ `, "m"), `the ${phase} phase is printed`);
  assert.match(text, /merge +ENDED +wall-clock 5s .* unexplained 5s/, "merged -> the row closed 5 s later, and nothing records those 5 s");
  assert.ok(text.includes("WATERFALL (#3511): the eight phases of a row"), "the definitions travel with the report");
  assert.equal(waterfallsOf({ rows: [], prs: [], number: 9100, events: pullEvents, now })[0].title, "pull request #9100");
  assert.match(render({ number: 9100, rows: [], prs: [9100], events: pullEvents, now }), /WATERFALL pull request #9100/);
});

test("STORE: a corrected copy of an event REPLACES the stored one on disk; an identical copy adds nothing; readStore returns the corrected one (agent-org#475)", () => {
  const path = join(temporaryDirectory("trace-supersede-"), "events.ndjson");
  const before = readPm().events.find((event) => event.id === "turn:pm_1");
  const stale = { ...before, rows: undefined, touchedRows: undefined, row: null };
  const store = openStore(path);
  assert.deepEqual(appendToStore(store, [stale]), { added: 1, superseded: 0, skipped: 0 });
  assert.deepEqual(appendToStore(store, [stale]), { added: 0, superseded: 0, skipped: 1 });
  assert.deepEqual(appendToStore(store, [before]), { added: 0, superseded: 1, skipped: 0 });
  assert.deepEqual(appendToStore(store, [before]), { added: 0, superseded: 0, skipped: 1 }, "identical to the correction now: nothing more");
  assert.equal(readFileSync(path, "utf8").split("\n").filter(Boolean).length, 1, "one line for the id: the superseded copy did not stay on disk");
  const reopened = readStore(path);
  assert.equal(reopened.length, 1);
  assert.deepEqual(reopened[0].touchedRows, before.touchedRows);
  assert.deepEqual(eventsForRow(reopened, { rows: [9002], prs: [] }).map((event) => event.id), ["turn:pm_1"]);
});

test("STORE: the light read parses every line but the `gh_call` ones, which it holds by id only; an event with one of those ids is never superseded by it (A11-514)", () => {
  const path = join(temporaryDirectory("trace-light-"), "events.ndjson");
  const call = { id: "gh-call:aa:0", kind: "gh_call", source: "gh-ledger", at: 1, account: "app:workers", keyedBy: null };
  const reordered = { kind: "gh_call", id: "gh-call:aa:1", source: "gh-ledger", at: 2 };
  const turn = { id: "turn:x", kind: "turn", source: "claude", at: 3 };
  writeFileSync(path, [call, reordered, turn].map((event) => `${JSON.stringify(event)}\n`).join(""));
  const { events, unparsed } = readStoreLight(path);
  assert.deepEqual(events.map((event) => event.id), ["gh-call:aa:1", "turn:x"]);
  assert.deepEqual([...unparsed], ["gh-call:aa:0"]);
  assert.deepEqual(readStore(path).map((event) => event.id), ["gh-call:aa:0", "gh-call:aa:1", "turn:x"], "the full read is unchanged");
  const store = openStoreLight(path);
  assert.deepEqual(appendToStore(store, [{ ...call, keyedBy: "session" } as unknown as TraceEvent]), { added: 0, superseded: 0, skipped: 1 }, "held by id only: not rewritten here");
  assert.deepEqual(appendToStore(store, [{ id: "turn:y", kind: "turn", source: "claude", at: 4 } as unknown as TraceEvent]), { added: 1, superseded: 0, skipped: 0 });
  assert.equal(readFileSync(path, "utf8").split("\n").filter(Boolean).length, 4, "the new turn is appended and nothing else changed");
});

test("REPORT: the totals are per actor, a Codex reviewer is its own actor, and the footer says from when each KIND of actor is held", () => {
  const codex = { id: "codex-turn:r1", kind: "turn", source: "transcript", at: at("2026-10-04T11:00:00Z"), session: "reviewer-9100", row: null, pr: 9100, repo: null, cause: null, causeKey: null,
    wakeId: null, model: "gpt-5.6-terra", tokens: { input: 1, output: 40, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 }, costUsd: null, wallClockMs: null, harness: "codex" };
  const events = [...readPm().events, codex];
  const text = render({ number: 9100, rows: [], prs: [9100], events: eventsForRow(events, { rows: [9002], prs: [9100] }), held: events });
  assert.match(text, /per actor on this row:\n/);
  assert.match(text, /\n {2}product-manager\s+3 turns\s+\$0\.0041 over 3 priced\s+out 170\n/, "3 turns: the two of the several-row wake and the review of 9100");
  assert.match(text, /\n {2}reviewer-9100 \(codex\)\s+1 turns\s+\$0\.0000 over 0 priced\s+out 40\n/, "the Codex turn is unpriced and says so, and is not folded into a Claude reviewer");
  assert.match(text, /reviewer \(codex\)\s+held from 2026-10-04T11:00Z/);
  assert.match(text, /product-manager\s+held from 2026-10-04T12:28Z/);
  assert.doesNotMatch(text, /NOT IN THIS STORE YET[^\n]*Codex/);
});
