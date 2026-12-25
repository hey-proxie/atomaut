import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { DEFERRAL_LOG_FILE, deferralLogText } from "../queue/deferral-log.ts";
import { appendToStore, eventsForRow, eventsOfDeferrals, openStore, readStore } from "./store.ts";
import { ingestDeferrals, ingestTranscripts, render } from "./trace.ts";
import { temporaryDirectory } from "../lib/tmp-fixture.ts";
import { LEDGER, ORCHESTRATOR, ROW_REPO, WORKER, at } from "./trace-fixture.ts";
import type { EndedDeferral } from "../queue/deferral-log.types.ts";
import type { GhCallOptions, OutcomesOfReport } from "./trace-ledgers.types.ts";

/**
 * A directory holding one worker's transcript, `projects/p/worker-9001.jsonl`, as a run's `root` reads it under `projects/`.
 * @param prefix the start of the temporary directory's name
 */
const workerTree = (prefix: string): string => {
  const directory = temporaryDirectory(prefix);
  mkdirSync(join(directory, "projects", "p"), { recursive: true });
  writeFileSync(join(directory, "projects", "p", "worker-9001.jsonl"), WORKER);
  return directory;
};

/**
 * Whether an ingest run could not settle a wake because a prompt:session log cannot be read.
 * @param report the ingest run's report
 */
const settled = (report: OutcomesOfReport) => (report.outcomes?.failed ?? []).some((line) => line.includes("a prompt:session log cannot be read"));

test("GH LEDGER (#3516): the run reads the gh ledgers after the transcripts, keys the calls to the turns it just read, and a second run reads nothing; the report summarises the calls and prints none", () => {
  const directory = workerTree("trace-gh-ledger-");
  const shell = "/usr/bin/zsh -c source /home/agent/.claude/shell-snapshots/snapshot-zsh-1791154712872-8w57yj.sh 2>/dev/null || true";
  const call = ({ time, resource, cost, id = "worker-9001" }: GhCallOptions) => ["2026-10-04T" + time + "Z", "a11ign-ai-workers", resource, cost, 0, "issue view", "w1AX", shell, ...(id ? [id] : [])].join("\t");
  const ledgerFile = join(directory, "gh-calls.tsv");
  writeFileSync(ledgerFile, `${[call({ time: "10:00:15", resource: "graphql", cost: 3 }), call({ time: "10:00:15", resource: "graphql?", cost: "" }), call({ time: "11:30:00", resource: "core", cost: "" }), call({ time: "10:00:15", resource: "graphql", cost: "", id: null })].join("\n")}\n`);
  const input = { root: join(directory, "projects"), since: 0, ledger: LEDGER, rowRepo: ROW_REPO, storePath: join(directory, "events.ndjson"), ghLedgers: [ledgerFile], now: at("2026-10-04T12:00:00Z") };
  const first = ingestTranscripts(input);
  assert.deepEqual([first.report.ghCalls?.added, first.report.ghCalls?.calls], [4, 4]);
  const calls = first.store.events.filter((event) => event.kind === "gh_call");
  assert.deepEqual(calls.map((event) => [event.row, event.keyedBy, event.unkeyed]), [[9001, "session", undefined], [9001, "session", undefined], [null, null, "no-turn"], [null, null, "script"]], "keyed to the turn the transcript pass JUST read: the order of the two passes is the join");
  const second = ingestTranscripts({ ...input, storePath: input.storePath });
  assert.deepEqual([second.report.ghCalls?.added, second.report.ghCalls?.read, second.report.ghCalls?.unchanged, second.report.read], [0, 0, 1, 0], "one state holds both: nothing is read twice");
  const text = render({ number: 9001, rows: [9001], prs: [], events: eventsForRow(second.store.events, { rows: [9001], prs: [] }), ingest: second.report, held: second.store.events });
  assert.match(text, /GH CALLS keyed to this row.*: 2 calls: 2 on the GraphQL pool = 4 points \(3 read from responses, 1 calls FLOOR/);
  assert.match(text, /GH CALLS KEYED TO NO ROW.*\(2 of the store's 4 are keyed\): 2 calls/);
  assert.match(text, /gh ledgers: 0 read .*1 unchanged/);
  assert.doesNotMatch(text, /gh-ledger {2,}/, "a call is summarised, never one line of the trace");
  assert.match(text, /6 events \(0 from GitHub\), 3 turns across 1 sessions \(worker-9001\)/, "and a call is not an event of the row's listing, a turn, or a session: `gh-ledger` is a source");
});

test("LIGHT RUNS (A11-514): the clock's `--ingest` reads the store light between hourly re-keying runs and leaves seat-wake outcomes to the hourly run, which reads it whole", () => {
  const directory = workerTree("trace-light-run-");
  const shell = "/usr/bin/zsh -c true";
  const ledgerFile = join(directory, "gh-calls.tsv");
  writeFileSync(ledgerFile, `${["2026-10-04T10:00:15Z", "a11ign-ai-workers", "graphql", 3, 0, "issue view", "w1AX", shell, "worker-9001"].join("\t")}\n`);
  const unreadablePromptLog = join(directory, "prompt-session-log");
  mkdirSync(unreadablePromptLog);
  const fullReads: string[] = [];
  const run = (now: string) => ingestTranscripts({ root: join(directory, "projects"), since: 0, ledger: LEDGER, rowRepo: ROW_REPO, storePath: join(directory, "events.ndjson"), ghLedgers: [ledgerFile], promptLogs: [unreadablePromptLog], now: at(now), light: true }, (path) => {
    fullReads.push(path);
    return readStore(path);
  });

  const first = run("2026-10-04T12:00:00Z").report;
  assert.deepEqual([first.rekeyed, first.light, fullReads.length, settled(first)], [true, false, 1, true], "no re-key yet on this store: the run is the hourly one, reads the store whole and settles the wakes");

  const second = run("2026-10-04T12:05:00Z");
  assert.deepEqual([second.report.rekeyed, second.report.light, fullReads.length, settled(second.report)], [false, true, 1, false], "five minutes on: a light run, which never reads the store whole and leaves the wakes to the hourly run");
  assert.equal(second.store.events.some((event) => event.kind === "gh_call"), false, "the light read holds no gh_call event");
  assert.equal(readFileSync(join(directory, "events.ndjson"), "utf8").split("\n").filter((line) => line.includes('"kind":"gh_call"')).length, 1, "and appends no second copy of the call it holds by id only");

  const third = run("2026-10-04T13:00:00Z").report;
  assert.deepEqual([third.rekeyed, third.light, fullReads.length, settled(third)], [true, false, 2, true], "an hour after the last re-key: the full run again, whole read and settlement both");
});

const DEFERRED_PR = "orchestrator/pr-review-blocked/pr-9100";

const SPAN: EndedDeferral = { key: DEFERRED_PR, startMs: at("2026-10-04T10:31:00Z"), endMs: at("2026-10-04T10:43:03Z"), how: ("delivered") };

test("DEFERRAL (#3510): a span is keyed by its cause key's pull request (subjectOf), joined to the row through the pull request, and read twice is one event", () => {
  const [event] = eventsOfDeferrals([SPAN], ROW_REPO);
  assert.deepEqual([event.kind, event.source, event.session, event.pr, event.row, event.at, event.startedAt, event.how], ["deferral", "deferral-log", "orchestrator", 9100, null, SPAN.endMs, SPAN.startMs, "delivered"]);
  assert.deepEqual(eventsForRow([event], { rows: [9001], prs: [9100] }), [event], "the pull request that closes the row carries it");
  assert.deepEqual(eventsForRow([event], { rows: [9001], prs: [] }), [], "a row alone does not reach a pull request's wait, as for every pull request event");
  assert.equal(eventsOfDeferrals([{ ...SPAN, key: "worker-9001/blocker-cleared/x" }], ROW_REPO)[0].row, 9001, "a key that names nothing falls back to the session's name, as a wake does");
  const store = openStore(join(temporaryDirectory("trace-deferral-id-"), "events.ndjson"));
  assert.equal(appendToStore(store, [event, ...eventsOfDeferrals([SPAN], ROW_REPO)]).added, 1, "the id is the key and the start: a line appended twice by a killed tick is one event");
});

test("DEFERRAL (#3510): the log is ingested INCREMENTALLY through the ingest state: a second run reads nothing, an appended span reads only the new bytes, and a bad line fails the file and moves nothing", () => {
  const directory = temporaryDirectory("trace-deferral-");
  const logFile = join(directory, DEFERRAL_LOG_FILE);
  const store = openStore(join(directory, "events.ndjson"));
  const state = { version: 2, firstRunAt: 0, firstRunSince: 0, storeBytes: 0, files: {} };
  const run = (from: any) => ingestDeferrals({ logs: [logFile], rowRepo: ROW_REPO, store, state: from, now: at("2026-10-04T12:00:00Z") });
  assert.deepEqual(run(state).report.absent, [logFile], "no log is ABSENT, never an empty one");
  writeFileSync(logFile, deferralLogText([SPAN]));
  const first = run(state);
  assert.deepEqual([first.report.read, first.report.spans, first.report.added], [1, 1, 1]);
  const second = run(first.state);
  assert.deepEqual([second.report.read, second.report.unchanged, second.report.spans], [0, 1, 0], "nothing is read twice");
  const later: EndedDeferral = { key: "orchestrator/ready-queue-empty/x", startMs: SPAN.endMs, endMs: SPAN.endMs + 60_000, how: ("gone") };
  writeFileSync(logFile, deferralLogText([SPAN, later]));
  const third = run(second.state);
  assert.deepEqual([third.report.spans, third.report.added, third.report.reread], [1, 1, []], "only the span the log gained");
  writeFileSync(logFile, `${deferralLogText([SPAN, later])}${later.key}\tnot-a-number\t1\tgone\n`);
  const bad = run(third.state);
  assert.equal(bad.report.failed.length, 1);
  assert.match(bad.report.failed[0], /has a line that is not "<causeKey>/);
  assert.deepEqual(bad.state.files, third.state.files, "the state does not move past a line that could not be read");
  writeFileSync(logFile, deferralLogText([later]));
  assert.match(run(third.state).report.reread[0], /shrank|first bytes changed/, "a log that shrank is read again from byte 0, and SAID");
});

test("DEFERRAL (#3510): through ingestTranscripts the same state holds the transcripts and the log, and the report prints the span the two events join and keeps naming what is unrecorded", () => {
  const directory = temporaryDirectory("trace-deferral-run-");
  mkdirSync(join(directory, "projects", "p"), { recursive: true });
  writeFileSync(join(directory, "projects", "p", "orchestrator.jsonl"), ORCHESTRATOR);
  const logFile = join(directory, DEFERRAL_LOG_FILE);
  writeFileSync(logFile, deferralLogText([SPAN]));
  const input = { root: join(directory, "projects"), since: 0, ledger: LEDGER, rowRepo: ROW_REPO, storePath: join(directory, "events.ndjson"), deferralLogs: [logFile], now: at("2026-10-04T12:00:00Z") };
  assert.equal(ingestTranscripts(input).report.deferrals?.added, 1);
  const second = ingestTranscripts(input);
  assert.deepEqual([second.report.deferrals?.read, second.report.deferrals?.unchanged, second.report.read], [0, 1, 0]);
  const text = render({ number: 9100, rows: [9001], prs: [9100], events: eventsForRow(second.store.events, { rows: [9001], prs: [9100] }), ingest: second.report, held: second.store.events });
  assert.match(text, /2026-10-04 10:43:03 {2}orchestrator +DEFERRED orchestrator\/pr-review-blocked\/pr-9100 {2}waited 12m03s \(from 2026-10-04 10:31:00Z\), delivered/);
  assert.match(text, /deferral logs: 0 read, 1 unchanged/);
  assert.match(text, /DEFERRAL SPANS HELD: 1 ended waits, the earliest started 2026-10-04 10:31Z; a wait before the first tick that wrote the log is unrecorded/);
  const alone = render({ number: 9100, rows: [9001], prs: [9100], events: [], held: eventsOfDeferrals([SPAN], ROW_REPO) });
  assert.doesNotMatch(alone, /orchestrator +held from/, "a deferral is not a transcript: a store holding only one has no actor `held from`");
  assert.match(alone, /DEFERRAL SPANS HELD: 1 ended waits/);
  const empty = render({ number: 9100, rows: [9001], prs: [9100], events: [], held: [] });
  assert.match(empty, /DEFERRAL SPANS HELD: none in the store yet/);
});
