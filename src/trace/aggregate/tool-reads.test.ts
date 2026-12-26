// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every source is an injected fixture; `aggregate` is a pure function and calls no `gh`
import assert from "node:assert/strict";
import { test } from "node:test";
import { aggregate } from "../aggregate.ts";
import type { Carry } from "../ingest/ingest-state.types.ts";
import { eventsOfTranscript, type ToolRead, type TraceEvent } from "../store.ts";
import { ROW_REPO, WEEK_A, NOW, HELD_FROM, assertNear, turn, pull, present } from "./aggregate-fixture.ts";
import type { MessageInput } from "./tool-reads.types.ts";

const read = (tool: ToolRead["tool"], tokens: number | null): ToolRead => ({ tool, tokens });

test("TOOL-READ TOKENS: summed per row and per tool, mixed in the total and in no tool, and a turn with no field or no tokens makes the row's figure a floor", () => {
  const events = [
    turn({ when: "2026-09-22T10:00:00Z", session: "worker-101", row: 101, cost: 1, tokens: [10, 0, 990, 0], toolRead: read("Read", 400) }),
    turn({ when: "2026-09-22T10:10:00Z", session: "worker-101", row: 101, cost: 1, tokens: [10, 0, 990, 0], toolRead: read("Grep", 100) }),
    turn({ when: "2026-09-22T10:20:00Z", session: "worker-101", row: 101, cost: 1, tokens: [10, 0, 990, 0], toolRead: read("mixed", 50) }),
    turn({ when: "2026-09-22T10:30:00Z", session: "worker-101", row: 101, cost: 1, tokens: [10, 0, 990, 0], toolRead: null }),
    turn({ when: "2026-09-22T11:00:00Z", session: "worker-102", row: 102, cost: 1, tokens: [10, 0, 990, 0], toolRead: read("Read", 200) }),
    turn({ when: "2026-09-22T11:10:00Z", session: "worker-102", row: 102, cost: 1, tokens: [10, 0, 990, 0], toolRead: read("Glob", null) }),
    turn({ when: "2026-09-22T12:00:00Z", session: "worker-103", row: 103, cost: 1, tokens: [10, 0, 990, 0] }),
  ];
  const pulls = [101, 102, 103].map((row) => pull({ number: 1100 + row, row: row, openedIso: "2026-09-22T08:00:00Z", mergedIso: "2026-09-23T10:00:00Z" }));
  const [firstWeek] = aggregate({ events, pulls, rowRepo: ROW_REPO, now: NOW, since: WEEK_A, held: { from: HELD_FROM, basis: "fixture" } }).weeks;
  const [cut] = firstWeek.byRepo;
  const cutToolRead = cut.toolRead;
  assert.deepEqual([cutToolRead.total, cutToolRead.byTool, cutToolRead.mixed], [750, { Read: 600, Grep: 100, Glob: 0 }, 50], "400 + 100 + 50 + 200: the mixed 50 is in the total and in no tool");
  assert.deepEqual([cutToolRead.rows, cutToolRead.notHeldRows, cutToolRead.floorRows, cutToolRead.notDerivableTurns], [2, 1, 1, 1], "row 103 has no figure; row 102 has one turn it could not derive, so its figure is a floor");
  assertNear(present(cutToolRead.share), 750 / 6000);
});

const order = (timestamp: string) => JSON.stringify({ type: "user", timestamp, message: { role: "user", content: `\n\n<pasted_content id="1">\nYou are \`worker-9001\` -- an order.\n</pasted_content>` } });
const result = (timestamp: string) => JSON.stringify({ type: "user", timestamp, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "ok" }] } });
const message = ({ timestamp, id, tools, usage }: MessageInput) => {
  const [input, output, cacheRead, cacheWrite] = usage;
  return JSON.stringify({
  type: "assistant", timestamp, message: { id, model: "claude-sonnet-5-5", role: "assistant", content: tools.map((name) => ({ type: "tool_use", id: `${id}-${name}`, name, input: {} })),
    usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: cacheWrite, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: cacheWrite } } },
  });
};
const stampAtMinute = (minute: number) => `2026-10-04T10:${String(minute).padStart(2, "0")}:00.000Z`;
const READS = [
  order(stampAtMinute(0)),
  message({ timestamp: stampAtMinute(1), id: "m1", tools: ["Read"], usage: [2, 40, 1000, 500] }),
  result(stampAtMinute(2)),
  message({ timestamp: stampAtMinute(3), id: "m2", tools: ["Grep", "Glob"], usage: [3, 10, 1500, 400] }),
  result(stampAtMinute(4)),
  message({ timestamp: stampAtMinute(5), id: "m3", tools: ["Bash"], usage: [1, 7, 1900, 800] }),
  result(stampAtMinute(6)),
  message({ timestamp: stampAtMinute(7), id: "m4", tools: ["Read"], usage: [1, 5, 2700, 500] }),
  order(stampAtMinute(8)),
  message({ timestamp: stampAtMinute(9), id: "m5", tools: ["Bash"], usage: [1, 5, 3200, 700] }),
].join("\n");
const readsOf = (events: TraceEvent[]) => Object.fromEntries(events.filter((event) => event.kind === "turn").map((event) => [event.id.replace("turn:", ""), event.toolRead]));
const readTranscript = (text: string, carry: Carry | null = null) => eventsOfTranscript({ text, file: "t.jsonl", ledger: [], rowRepo: ROW_REPO, carry });

test("TOOL READ derivation: the window's growth less the previous output, the tool or mixed, nothing after a tool that is not read, null tokens after an order", () => {
  const reads = readsOf(readTranscript(READS).events);
  assert.deepEqual(reads.m1, null, "the first message follows an order and a Read of nothing: no read call came before it");
  assert.deepEqual(reads.m2, { tool: "Read", tokens: 361 }, "1903 - 1502 - 40");
  assert.deepEqual(reads.m3, { tool: "mixed", tokens: 788 }, "a Grep and a Glob in one message: in no tool's figure");
  assert.equal(reads.m4, null, "m3 called Bash only");
  assert.deepEqual(reads.m5, { tool: "Read", tokens: null }, "an order came between: not derivable, never a guess and never 0");
});

test("TOOL READ derivation: a read that resumes from the carry derives the same as one read of the whole transcript, and without the carry it cannot", () => {
  const lines = READS.split("\n");
  const first = readTranscript(`${lines.slice(0, 4).join("\n")}\n`);
  const resumed = readTranscript(`${lines.slice(4).join("\n")}`, first.carry);
  assert.deepEqual({ ...readsOf(first.events), ...readsOf(resumed.events) }, readsOf(readTranscript(READS).events), "the same as one whole read: m3, whose previous message m2 is in the first read, is derived in the second");
  assert.deepEqual(readsOf(resumed.events).m3, { tool: "mixed", tokens: 788 }, "POSITIVE CONTROL: the resumed read derives something");
  const withoutCarry = readTranscript(`${lines.slice(4).join("\n")}`);
  assert.equal(readsOf(withoutCarry.events).m3, null, "with nothing carried there is no previous message to grow from: null");
});

test("TOOL-READ TOKENS: a Codex reviewer's turn is unmeasured and in no denominator, so it neither makes the figure a floor nor dilutes its share", () => {
  const events = [
    turn({ when: "2026-09-22T10:00:00Z", session: "worker-101", row: 101, cost: 1, tokens: [10, 0, 990, 0], toolRead: { tool: "Read", tokens: 100 } }),
    turn({ when: "2026-09-22T11:00:00Z", session: "reviewer-1101", pr: 1101, cost: null, model: "gpt-x", tokens: [10, 0, 99990, 0], harness: "codex" }),
  ];
  const [firstWeek] = aggregate({ events, pulls: [pull({ number: 1101, row: 101, openedIso: "2026-09-22T08:00:00Z", mergedIso: "2026-09-23T10:00:00Z" })], rowRepo: ROW_REPO, now: NOW, since: WEEK_A, held: { from: HELD_FROM, basis: "fixture" } }).weeks;
  const [cut] = firstWeek.byRepo;
  assert.deepEqual([cut.toolRead.total, cut.toolRead.floorRows], [100, 0], "the Claude turn's 100 tokens, and no floor for a turn that was never measurable");
  assertNear(present(cut.toolRead.share), 100 / 1000);
});
