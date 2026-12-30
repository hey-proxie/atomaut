/** Fixtures only: nothing here reads `~/.claude`, `~/.cache/atomaut` or GitHub. */
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { renderAggregate } from "../../trace/aggregate/render.ts";
import { aggregate } from "../../trace/aggregate/report.ts";
import { eventsOfOtlpLogs } from "../../trace/otel-receiver-program.ts";
import type { TraceEvent } from "../../trace/store.ts";
import { appendToStore, costOf, eventsOfTranscript, NO_USAGE_RECORD, openStore, readStore } from "../../trace/store.ts";
import { measureCompactions, SUMMARY_MATCH_MS, withCompactionUsage } from "../../trace/store/spend/compaction-usage.ts";
import type { SummaryRequest } from "../../trace/store/spend/compaction-usage.types.ts";
import { repriceEvents } from "../../trace/store/spend/reprice.ts";
import { storedFormOf } from "../../trace/store/stored-form.ts";
import { ingestTranscripts } from "../../trace/trace/ingest-run.ts";
import type { AggregateEventsOptions, CompactionEventOptions, TurnEventOptions, TurnUsageCounts } from "./trace-compaction-spend.types.ts";

const ROW_REPO = "a11ign/a11ign";
const SESSION_ID = "d932fffc-b627-42b0-bb1a-5a69060624ef";
const FILE = `/projects/-probe/${SESSION_ID}.jsonl`;
const T0 = Date.parse("2026-10-10T22:17:00Z");
const stamp = (seconds: number) => new Date(T0 + seconds * 1000).toISOString();
const lines = (records: object[]) => `${records.map((record) => JSON.stringify(record)).join("\n")}\n`;
const near = (actual: unknown, expected: number) => assert.ok(Math.abs(actual as number - expected) < 1e-9, `${actual} is not ${expected}`);

const order = { type: "user", timestamp: stamp(0), message: { role: "user", content: "<pasted_content id=\"a\">You are `worker-agent-org-478`. Row #478.</pasted_content id=\"a\">" } };
const turn = (id: string, seconds: number, usage: TurnUsageCounts) => ({
  type: "assistant", timestamp: stamp(seconds), isSidechain: false,
  message: { id, model: "claude-sonnet-5-5", role: "assistant", content: [{ type: "text", text: "ok" }],
    usage: { input_tokens: usage.input, output_tokens: usage.output, cache_read_input_tokens: usage.read, cache_creation_input_tokens: usage.write } },
});
/**
 * What a transcript holds of one compaction: the boundary and the summary, both stamped when the call ended, and no assistant record for the call.
 * @param seconds the seconds after the first record when the call ended
 */
const boundary = (seconds: number) => ({ type: "system", subtype: "compact_boundary", timestamp: stamp(seconds), compactMetadata: { trigger: "manual", preTokens: 7300, postTokens: 2570, durationMs: 3628 } });
const summary = (seconds: number) => ({ type: "user", timestamp: stamp(seconds), isCompactSummary: true, message: { role: "user", content: "This session is being continued from a previous conversation" } });

const BEFORE = turn("m-before", 5, { input: 2, output: 70, read: 8890, write: 13_525 });
const AFTER = turn("m-after", 40, { input: 1000, output: 100, read: 50_000, write: 0 });
const ONE_COMPACTION = lines([order, BEFORE, boundary(21.465), summary(21.464), AFTER]);

const read = () => eventsOfTranscript({ text: ONE_COMPACTION, file: FILE, ledger: [], rowRepo: ROW_REPO }).events;
const compactionsOf = (events: TraceEvent[]) => events.filter((event) => event.kind === "compaction");

/**
 * The probe's request, as `otel-receiver.ts` stores it: 5 ms before the summary record, `query_source: "compact"`.
 * A compaction's usage is in such a request and not in the transcript, which holds none.
 */
const REQUEST = {
  id: "otel:req_011CfuL9492Jj3AarsEuAEvr", kind: "api_request", source: "otel", at: T0 + 21_459, session: "worker-agent-org-478-probe", role: "worker-agent-org-478-probe", pane: null,
  row: null, pr: null, repo: null, cause: null, causeKey: null, wakeId: null, requestId: "req_011CfuL9492Jj3AarsEuAEvr", promptId: "835e208e-03b7-47eb-ace6-7d531ccc4bae", sessionId: SESSION_ID,
  model: "claude-haiku-5-5", usage: { input: 1998, output: 646, cacheRead: 22_415, cacheCreation: 70 }, clientCostUsd: 0.0007557, durationMs: 3545, effort: "high", querySource: "compact",
} as unknown as SummaryRequest & TraceEvent;
/** Haiku 5.5 is $0.10 in, $0.50 out and $0.01 read per MTok, with a cache write at the 1-hour rate (x2), as the store's cost definition says. */
const REQUEST_COST = (199.8 + 323 + 224.15 + 14) / 1e6;

test("a compaction with a readable summary usage stores its tokens, its model and a priced costUsd", () => {
  const [made] = measureCompactions(compactionsOf(read()), [REQUEST]);
  assert.equal(made.kind, "compaction");
  assert.deepEqual(made.tokens, { input: 1998, output: 646, cacheRead: 22_415, cacheWrite5m: 0, cacheWrite1h: 70 });
  assert.equal(made.model, "claude-haiku-5-5");
  near(made.costUsd, REQUEST_COST);
  assert.equal(made.costUsd, costOf("claude-haiku-5-5", made.tokens as NonNullable<typeof made.tokens>), "priced by costOf, as a turn is");
  assert.equal(made.unmeasured, undefined, "a measured compaction carries no unmeasured marker");
  assert.equal(made.id, compactionsOf(read())[0].id, "the same event, corrected: it replaces the stored one and adds none");
});

test("NEGATIVE CONTROL: a compaction with no usage record stores costUsd null and the unmeasured marker, not 0", () => {
  const [bare] = compactionsOf(read());
  assert.equal(storedFormOf(bare).costUsd, null);
  assert.equal(bare.unmeasured, NO_USAGE_RECORD);
  assert.equal(bare.tokens, undefined, "no tokens are invented for a call nobody recorded");
  const [still] = measureCompactions([bare], []);
  assert.deepEqual(still, bare, "no request at all leaves it as it was");
  const others: (SummaryRequest & TraceEvent)[] = [
    { ...REQUEST, id: "otel:turn", querySource: "repl_main_thread" } as never, { ...REQUEST, id: "otel:other", sessionId: "another-session" } as never,
    { ...REQUEST, id: "otel:late", at: bare.at + SUMMARY_MATCH_MS + 1 } as never, { ...REQUEST, id: "otel:partial", usage: { ...REQUEST.usage, output: null } } as never,
  ];
  assert.deepEqual(measureCompactions([bare], others), [bare], "none of them is its call");
  assert.equal(storedFormOf(measureCompactions([bare], others)[0]).costUsd, null, "and a compaction nothing measured is never priced 0");
});

test("a compaction whose model has no price is costUsd null with its tokens kept, never 0", () => {
  const [made] = measureCompactions(compactionsOf(read()), [{ ...REQUEST, model: "claude-unpriced-9" } as never]);
  assert.equal(storedFormOf(made).costUsd, null);
  assert.equal(made.tokens?.output, 646);
  assert.equal(made.unmeasured, undefined, "the usage was read; only the price is missing");
  const [nameless] = measureCompactions(compactionsOf(read()), [{ ...REQUEST, model: null } as never]);
  assert.equal(storedFormOf(nameless).costUsd, null, "a request that names no model cannot be priced either: null, not 0");
  assert.equal(nameless.tokens?.output, 646);
  assert.equal(nameless.model, undefined, "and no model is guessed for it");
});

test("a transcript with one compaction gives one compaction event and no new turn", () => {
  const events = read();
  assert.equal(compactionsOf(events).length, 1);
  const turnIds = events.filter((event) => event.kind === "turn").map((event) => event.id);
  assert.equal(turnIds.length, 2, "the two messages the transcript holds, and not a third for the summary call");
  const after = withCompactionUsage(events, [REQUEST]);
  assert.equal(after.length, events.length, "joining the request adds no event");
  assert.deepEqual(after.filter((event) => event.kind === "turn"), events.filter((event) => event.kind === "turn"), "and changes no turn: the turn after re-reads the window and is priced as it was");
  assert.equal(compactionsOf(after).length, 1);
  assert.equal(compactionsOf(after)[0].tokens?.output, 646);
});

test("a compaction stored unmeasured is CORRECTED when its request arrives later, and not appended again while it has none", () => {
  const directory = temporaryDirectory("compaction-late-");
  const store = openStore(join(directory, "events.ndjson"));
  const first = read();
  appendToStore(store, first);
  assert.equal(compactionsOf(readStore(store.path))[0].unmeasured, NO_USAGE_RECORD);
  assert.deepEqual(withCompactionUsage([], store.events), [], "no request in the store: nothing to correct");
  appendFileSync(store.path, `${JSON.stringify(REQUEST)}\n`);
  const later = openStore(store.path);
  const batch = withCompactionUsage([], later.events);
  assert.equal(batch.length, 1);
  assert.deepEqual(appendToStore(later, batch), { added: 0, superseded: 1, skipped: 0 });
  const stored = compactionsOf(readStore(store.path));
  assert.equal(stored.length, 1, "one line for the compaction, replaced and not duplicated");
  near(stored[0].costUsd, REQUEST_COST);
  assert.equal(withCompactionUsage([], openStore(store.path).events).length, 0, "and once measured it is not corrected again");
});

test("THE INGEST joins them: a transcript read beside a store that holds the request stores the compaction measured", () => {
  const directory = temporaryDirectory("compaction-ingest-");
  const root = join(directory, "projects");
  mkdirSync(join(root, "-probe"), { recursive: true });
  writeFileSync(join(root, "-probe", `${SESSION_ID}.jsonl`), ONE_COMPACTION);
  const storePath = join(directory, "events.ndjson");
  writeFileSync(storePath, `${JSON.stringify(REQUEST)}\n`);
  ingestTranscripts({ codexRoot: null, root, since: 0, ledger: [], rowRepo: ROW_REPO, storePath, now: T0 + 3_600_000 });
  const stored = readStore(storePath);
  const [made, ...more] = compactionsOf(stored);
  assert.deepEqual(more, []);
  near(made.costUsd, REQUEST_COST);
  assert.equal(made.transcript, SESSION_ID);
  assert.equal(stored.filter((event) => event.kind === "turn").length, 2, "no turn was added for the summary call");
});

test("a measured compaction is repriced at read like a turn, and an unmeasured one stays as stored", () => {
  const [made] = measureCompactions(compactionsOf(read()), [REQUEST]);
  const [again, bare] = repriceEvents([{ ...made, costUsd: 99 }, ...compactionsOf(read())]);
  near(again.costUsd, REQUEST_COST);
  assert.equal(storedFormOf(bare).costUsd, null);
});

/**
 * An OTLP log record of one `claude_code.api_request`, tagged with the given `query_source`.
 * @param querySource the query source the request is tagged with, such as `compact`
 */
const record = (querySource: string) => ({ resourceLogs: [{ resource: { attributes: [{ key: "org.role", value: { stringValue: "worker-agent-org-478-probe" } }] }, scopeLogs: [{ logRecords: [{
  body: { stringValue: "claude_code.api_request" }, timeUnixNano: String(BigInt(T0 + 21_459) * 1_000_000n),
  attributes: [{ key: "request_id", value: { stringValue: `req_${querySource}` } }, { key: "session.id", value: { stringValue: SESSION_ID } }, { key: "model", value: { stringValue: "claude-haiku-5-5" } },
    { key: "query_source", value: { stringValue: querySource } }, { key: "input_tokens", value: { intValue: "1998" } }, { key: "output_tokens", value: { intValue: "646" } }],
}] }] }] });

test("THE RECEIVER keeps query_source, the one field that tells a compaction's call from a turn's", () => {
  assert.equal(eventsOfOtlpLogs(record("compact")).events[0].querySource, "compact");
  assert.equal(eventsOfOtlpLogs(record("repl_main_thread")).events[0].querySource, "repl_main_thread");
  const none = record("x");
  none.resourceLogs[0].scopeLogs[0].logRecords[0].attributes = none.resourceLogs[0].scopeLogs[0].logRecords[0].attributes.filter((one) => one.key !== "query_source");
  assert.equal(eventsOfOtlpLogs(none).events[0].querySource, null, "a request that names no source is null, not a guess");
});

const WEEK = Date.parse("2026-10-05T00:00:00Z");
const NOW = Date.parse("2026-10-11T00:00:00Z");
const turnEvent = (id: string, at: number, { session, tokens }: TurnEventOptions) => ({
  id, kind: "turn", source: "transcript", at, session, row: null, pr: null, repo: null, cause: null, causeKey: null, wakeId: null, model: "claude-sonnet-5-5", tokens,
  costUsd: costOf("claude-sonnet-5-5", tokens), sidechain: false,
}) as TraceEvent;
const compactionEvent = (id: string, at: number, { session, extra = {} }: CompactionEventOptions) => ({
  id, kind: "compaction", source: "transcript", at, session, row: null, pr: null, repo: null, cause: null, causeKey: null, wakeId: null, costUsd: undefined, unmeasured: NO_USAGE_RECORD, ...extra,
}) as TraceEvent;

const AGGREGATE_AT = Date.parse("2026-10-08T12:00:00Z");
/**
 * The week's one measured compaction and one unmeasured, each followed by the session's own turn, which re-reads the window.
 * @param options the settings for the week's events
 * @param options.measured whether the first compaction carries the usage of its summary call
 */
const AGGREGATE_EVENTS = ({ measured }: AggregateEventsOptions) => {
  const tokens = { input: 1998, output: 646, cacheRead: 22_415, cacheWrite5m: 0, cacheWrite1h: 70 };
  return [
    turnEvent("t-a", AGGREGATE_AT + 60_000, { session: "worker-1", tokens: { input: 1000, output: 100, cacheRead: 50_000, cacheWrite5m: 0, cacheWrite1h: 0 } }),
    compactionEvent("c-a", AGGREGATE_AT, { session: "worker-1", extra: measured ? { model: "claude-haiku-5-5", tokens, costUsd: costOf("claude-haiku-5-5", tokens) ?? undefined, unmeasured: undefined } : {} }),
    turnEvent("t-b", AGGREGATE_AT + 3_660_000, { session: "worker-2", tokens: { input: 500, output: 100, cacheRead: 10_000, cacheWrite5m: 0, cacheWrite1h: 0 } }),
    compactionEvent("c-b", AGGREGATE_AT + 3_600_000, { session: "worker-2" }),
  ];
};
const aggregated = (events: TraceEvent[]) => aggregate({ events, pulls: [], rowRepo: ROW_REPO, now: NOW, since: WEEK, held: { from: WEEK, basis: "test fixture" }, readings: new Map(), unreadable: [], openRows: [] });
const compactionClass = (events: TraceEvent[]) => aggregated(events).weeks.flatMap((week) => week.repeats.classes).find((entry) => entry.id === "compaction") as NonNullable<ReturnType<typeof aggregated>["weeks"][number]["repeats"]["classes"][number]>;

test("the aggregate's compaction line SUMS the summary call with the re-read, counts the unmeasured apart, and counts no turn twice", () => {
  const line = compactionClass(AGGREGATE_EVENTS({ measured: true }));
  assert.equal(line.count, 2);
  assert.equal(line.unmeasured, 1);
  near(line.dollars, 0.007 + 0.002 + REQUEST_COST);
  assert.equal(line.floor, true, "a compaction nothing measured makes the dollars a floor");
  assert.equal(line.tokens, 51_000 + 10_500 + (1998 + 646 + 22_415 + 70), "the two re-reads' input side, and the summary call's five fields");
  const without = compactionClass(AGGREGATE_EVENTS({ measured: false }));
  near(without.dollars, 0.009);
  assert.equal(without.unmeasured, 2);
  near((line.dollars as number) - (without.dollars as number), REQUEST_COST);
});

test("the aggregate prints an unmeasured compaction as ESTIMATED beside the line and DEFINITIONS says how much a day, never a number as a measurement", () => {
  const text = renderAggregate(aggregated(AGGREGATE_EVENTS({ measured: true })));
  const line = text.split("\n").find((one) => one.includes("compactions (re-read")) as string;
  assert.match(line, /1 summary calls UNMEASURED/);
  assert.match(line, /ESTIMATED ~\$0\.1000 at \$0\.1 each, not a reading/);
  assert.match(line, />= \$/, "the dollars are a floor");
  const all = renderAggregate(aggregated(AGGREGATE_EVENTS({ measured: false })));
  assert.match(all, /2 summary calls UNMEASURED/);
  const fully = renderAggregate(aggregated(AGGREGATE_EVENTS({ measured: true }).filter((event) => event.id !== "c-b" && event.id !== "t-b")));
  const fullyLine = fully.split("\n").find((one) => one.includes("compactions (re-read")) as string;
  assert.doesNotMatch(fullyLine, /UNMEASURED|ESTIMATED/, "nothing unmeasured on the line, nothing said there (DEFINITIONS says what the word means, always)");
  assert.match(fully, /ESTIMATED, not measured: about \$0\.10 per call and about \$16 a day/, "and DEFINITIONS carries the estimate a day and says it is not measured");
});
