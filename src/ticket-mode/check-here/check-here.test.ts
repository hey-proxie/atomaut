import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { testEach } from "../../lib/test-each.ts";
import { lineWith, MADE_UP_SECRETS } from "../../monitoring/secrets.test.support.ts";
import type { CheckRecord } from "../after-merge/checks.ts";
import { afterMergeChecksPath, saveChecks } from "../after-merge/store.ts";
import { BOARD_ROUTE_REFUSAL } from "../hook/bash-refusals.ts";
import { stopJudgment } from "../hook/stop-judgment.ts";
import { poolWorkSettled } from "../pool-settle/pool-settled-fixture.ts";
import { enqueue, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { emptyQueue, queueWriter } from "../queue-store/queue.ts";
import { sessionAnswerRoute } from "../session-asks/session-answers.ts";
import { shortRunTurns } from "../short-run-turn/turn.ts";
import { writerFolder } from "../ticket-source/ticket-paths.ts";
import { PLANNING_DENY } from "../worker-files/worker-files.ts";
import { ran, startPath, T0, world } from "./check-here.test.support.ts";
import type { Asking, ReplayedCall, RunSettings } from "./check-here.test.support.types.ts";
import { changeHereCalls, checksHerePath, HERE_KEPT_MS, loadHereCalls, withCall } from "./store.ts";
import { redacted, resultText } from "./text.ts";

const MIN = 60_000;
const FACTS = { verdict: "passed", reason: "ok", from: "HEY-568", host: "h", release: "v1", runKey: "h1", startedAt: 0, endedAt: 1 } as const;

/** The JSON the file at `path` holds. */
function readJson(path: string): unknown {
  const text = readFileSync(path, "utf8");
  return JSON.parse(text);
}
const LONG_REASON = "reason ".repeat(42).trim();
const passed = (commands: readonly string[], reason = "the input is closed and the shell is zsh") => ({ kind: "passed", reason, commands });
const BEGIN = "-----BEGIN RSA PRIVATE KEY-----";
const END = "-----END RSA PRIVATE KEY-----";

/** A started run whose transcript holds `replayed` and whose agent ended on `outcome`: its result. */
async function ended(replayed: readonly ReplayedCall[], outcome: Record<string, unknown>) {
  const board = world();
  const id = await board.start();
  board.transcribe(id, replayed);
  await board.answers(id, outcome);
  return { board, id, ...board.resultOf(id) };
}

test("HEY-580: a call starts a `here` run with a worker's hooks, a verifier's refusals, TMPDIR and the host file, and no ticket", async () => {
  const board = world();
  const id = await board.start({ check: "echo hi" });
  const run = board.run(id);
  assert.deepEqual([run.mode, run.phase, run.from, run.model, run.effort], ["here", "running", "HEY-568", "sonnet", "medium"]);
  const environment = present(board.herdr.envs.get(run.pane ?? ""), "the pane's environment");
  assert.equal(environment.ATOMAUT_TICKET_HOST, "/work/.agent-org/host.json");
  const base = present(board.deps({}).privateTmpBase, "the base");
  assert.equal(environment.TMPDIR, join(base, `run-t-t-writer-${id}`));
  assert.equal(environment.ATOMAUT_TICKET, undefined);
  const settingsFile = join(writerFolder(board.settings, id), ".claude", "settings.local.json");
  const settings = readJson(settingsFile) as RunSettings;
  assert.deepEqual(Object.keys(settings.hooks), ["SessionStart", "Stop", "PreToolUse", "PostToolUse"]);
  const directory = board.directoryOf(id);
  const denied = join(directory, "deny.json");
  const mark = join(directory, "writer-run");
  assert.deepEqual(readJson(denied), [...board.settings.deny, ...PLANNING_DENY]);
  assert.deepEqual(readJson(mark), { mode: "here", tools: [] });
  const brief = readFileSync(`${directory}/brief.md`, "utf8");
  assert.match(brief, /> echo hi/);
  assert.match(brief, /You have 10 minutes/);
  assert.match(brief, /asked for by HEY-568\. That is only a label: do not read or write that ticket/);
});

testEach("HEY-580: a start is refused", [
  { name: "0 minutes", body: { minutes: 0 }, error: /whole number from 1 to 60/ },
  { name: "61 minutes", body: { minutes: 61 }, error: /whole number from 1 to 60/ },
  { name: "1.5 minutes", body: { minutes: 1.5 }, error: /whole number from 1 to 60/ },
  { name: "no confirm", body: { confirm: false }, error: /confirm: true/ },
  { name: "no check", body: { check: " " }, error: /text of the check/ },
  { name: "a check too long", body: { check: "a".repeat(4001) }, error: /at most 4000/ },
], async ({ body, error }) => {
  const board = world();
  const [status, answer] = await board.api("POST", startPath("HEY-568"), { check: "ls", confirm: true, ...body });
  assert.equal(status, 400);
  assert.match(answer.error, error);
  assert.deepEqual(board.calls(), []);
});

test("HEY-580: `from` is a ticket key, of any team", async () => {
  const board = world();
  const [wrong] = await board.api("POST", startPath("nonsense"), { check: "ls", confirm: true });
  const [other] = await board.api("POST", startPath("A11-5"), { check: "ls", confirm: true });
  assert.deepEqual([wrong, other], [400, 200]);
});

testEach("HEY-580: a run has the minutes given, and 10 when none is", [
  { name: "none given", body: {}, minutes: 10 },
  { name: "3 given", body: { minutes: 3 }, minutes: 3 },
  { name: "60 given", body: { minutes: 60 }, minutes: 60 },
], async ({ body, minutes }) => {
  const board = world();
  const id = await board.start(body);
  board.clock.at += minutes * MIN;
  await board.seen(id, "working");
  assert.equal(board.run(id).phase, "running");
  board.clock.at += 1;
  await board.seen(id, "working");
  assert.equal(board.run(id).failure, `it did not finish within ${minutes} minutes`);
  assert.equal(board.resultOf(id).verdict, "not run");
  assert.match(board.resultOf(id).text, new RegExp(`Reason: the run ended with no outcome: it did not finish within ${minutes} minutes`));
});

const REFUSED: ReplayedCall = { command: "b", result: "Error: PreToolUse:Bash hook error: nope", content: "PreToolUse:Bash hook error: nope", isError: true };

testEach("HEY-580: the verdict table: only a run whose every listed command ran and printed something keeps `passed`", [
  { name: "every command ran", replayed: [ran("a", "one"), ran("b", "two")], commands: ["a", " b "], verdict: "passed", reason: /input is closed/ },
  { name: "no command listed", replayed: [ran("a", "one")], commands: [], verdict: "not run", reason: /listed no command/ },
  { name: "a listed command not run", replayed: [ran("a", "one")], commands: ["a", "b"], verdict: "not run", reason: /not in the run's transcript: b/ },
  { name: "a refused command", replayed: [ran("a", "one"), REFUSED], commands: ["a", "b"], verdict: "not run", reason: /was refused: PreToolUse:Bash hook error: nope: b/ },
  { name: "a command with no result", replayed: [{ command: "b" }], commands: ["b"], verdict: "not run", reason: /has no result: b/ },
  { name: "a silent command", replayed: [ran("b", "")], commands: ["b"], verdict: "not run", reason: /printed nothing: b/ },
  { name: "only the line Claude Code adds", replayed: [ran("b", "", "Shell cwd was reset to /x")], commands: ["b"], verdict: "not run", reason: /printed nothing: b/ },
  { name: "a command that timed out", replayed: [{ command: "b", result: "Error: Exit code 143\nCommand timed out after 8s", content: "Exit code 143\nCommand timed out after 8s", isError: true }], commands: ["b"], verdict: "not run", reason: /ran out of its time before it ended: b/ },
  { name: "a command moved to the background", replayed: [{ command: "b", result: { stdout: "starting...", stderr: "", interrupted: false, backgroundTaskId: "bg1" } }], commands: ["b"], verdict: "not run", reason: /moved to the background and had not ended: b/ },
  { name: "an interrupted command", replayed: [{ command: "b", result: { stdout: "half", stderr: "", interrupted: true } }], commands: ["b"], verdict: "not run", reason: /was interrupted: b/ },
  { name: "the last of repeated calls is silent", replayed: [ran("b", "once"), ran("b", "")], commands: ["b"], verdict: "not run", reason: /printed nothing: b/ },
  { name: "a command that exits with a code ran", replayed: [{ command: "b", result: "Error: Exit code 2\nboom", content: "Exit code 2\nboom", isError: true }], commands: ["b"], verdict: "passed", reason: /input is closed/ },
], async ({ replayed, commands, verdict, reason }) => {
  const result = await ended(replayed, passed(commands));
  assert.equal(result.verdict, verdict, result.text);
  assert.ok(result.text.startsWith(`${verdict.toUpperCase()}: check for HEY-568`), result.text);
  assert.match(result.text, reason);
});

test("HEY-580: the run's own `failed` and `not-run` are kept when every command ran", async () => {
  const failed = await ended([ran("a", "x")], { kind: "failed", reason: "no", commands: ["a"] });
  const unrun = await ended([ran("a", "x")], { kind: "not-run", reason: "no browser", commands: ["a"] });
  assert.deepEqual([failed.verdict, unrun.verdict], ["failed", "not run"]);
});

test("HEY-580: an exit code and both streams are shown", async () => {
  const { text } = await ended([{ command: "b", result: "Error: Exit code 2\nboom", content: "", isError: true }, ran("c", "out", "warned")], passed(["b", "c"]));
  assert.ok(text.endsWith("1. 09:14:11Z, 0.4 s: b\n   (exit code 2)\n   boom\n2. 09:14:15Z, 0.4 s: c\n   out\n   warned"), text);
});

test("HEY-580: no transcript is `not run`", async () => {
  const board = world();
  const id = await board.start();
  await board.answers(id, passed(["a"]));
  assert.equal(board.resultOf(id).verdict, "not run");
  assert.match(board.resultOf(id).text, /transcript cannot be read/);
});

test("HEY-580: an output too large for the transcript is read from the file Claude Code kept", async () => {
  const board = world();
  const id = await board.start();
  const kept = join(board.directoryOf(id), "whole.txt");
  writeFileSync(kept, `first\n${"x\n".repeat(5000)}the very end`);
  board.transcribe(id, [{ command: "a", result: { stdout: "first", stderr: "", persistedOutputPath: kept } }]);
  await board.answers(id, passed(["a"]));
  assert.match(board.resultOf(id).text, /characters left out\][\s\S]*the very end$/);
});

test("HEY-580: HEY-568's three commands give their output, with the release, run key, start and times", async () => {
  const commands = ['cat > "${TMPDIR:?}/hey-430"; echo after; readlink /proc/$$/fd/0; cat < /dev/null', 'echo "${ZSH_VERSION-not zsh}"', 'grep -r CLAUDE_ENV_FILE /nowhere; echo "exit $?"'];
  const board = world();
  const id = await board.start({ check: commands.join("\n") });
  board.transcribe(id, [ran(commands[0], "after\n/dev/null"), ran(commands[1], "5.9"), ran(commands[2], "exit 1")]);
  board.clock.at += 40_000;
  await board.answers(id, passed(commands));
  const { text, verdict, endedAt } = board.resultOf(id);
  assert.equal(verdict, "passed");
  const lines = text.split("\n");
  assert.match(lines[0], /^PASSED: check for HEY-568, run on \S+ by its own board$/);
  assert.equal(lines[1], `Release v0.273.0 · run ${id} · started 2026-12-29T09:14:00Z · ended 09:14:40Z`);
  assert.equal(endedAt, T0 + 40_000);
  assert.deepEqual(lines.slice(3), [`1. 09:14:11Z, 0.4 s: ${commands[0]}`, "   after", "   /dev/null", `2. 09:14:15Z, 0.4 s: ${commands[1]}`, "   5.9", `3. 09:14:19Z, 0.4 s: ${commands[2]}`, "   exit 1"]);
});

/** The status the real route answers when the session of `board` gives `text` as its answer. */
function answerTaken(board: ReturnType<typeof world>, text: string): number | undefined {
  const queued = enqueue(emptyQueue(3), [{ key: "HEY-568", title: "t", description: "", url: "u", branch: "b", status: "Backlog", statusOrder: 0, team: "HEY", project: null, priority: 0, parent: null }], { choice: { model: "sonnet", effort: "high" }, now: 0 });
  const queue: Queue = { ...queued, entries: queued.entries.map((entry) => ({ ...entry, working: { reason: "w", at: 1, waits: [{ kind: "session" as const, ask: "ask" }] } })) };
  return sessionAnswerRoute({ stateDir: board.settings.stateDir, now: () => 2, queue: () => queue }, { method: "POST", path: "/api/session-asks/HEY-568/answer", body: { ask: "ask", result: text } })?.[0];
}

testEach("HEY-580: the text is at most 4000 characters, and the session's answer route takes it", [
  { name: "one command of 100 KB of output", commands: ["a"], output: `head line\n${"y ".repeat(50_000)}\ntail line`, shows: [/head line/, /tail line/, /characters left out/] },
  { name: "one command line of 100 KB", commands: [`echo ${"z".repeat(100_000)}`], output: "done", shows: [/done$/, /characters left out/] },
  { name: "50 commands", commands: Array.from({ length: 50 }, (_, index) => `echo ${index}`), output: "line\n".repeat(100), shows: [/\[\d+ more commands left out\]$/] },
], async ({ commands, output, shows }) => {
  const { board, text } = await ended(commands.map((command) => ran(command, output)), passed(commands, LONG_REASON));
  assert.ok(text.length <= 4000, String(text.length));
  assert.ok(text.includes(`Reason: ${LONG_REASON}`), "the reason is whole");
  for (const shown of shows) assert.match(text, shown);
  assert.equal(answerTaken(board, text), 200);
});

test("HEY-580: a short output keeps its room beside a long one", async () => {
  const { text } = await ended([ran("long", "w\n".repeat(5000)), ran("short", "kept whole")], passed(["long", "short"]));
  assert.ok(text.endsWith("short\n   kept whole"), text);
  assert.ok(text.length > 3500, String(text.length));
});

testEach("HEY-580: a line that looks like a key or a token is absent from the text, wherever it stood",
  Object.entries(MADE_UP_SECRETS).map(([pattern, secret]) => ({ name: pattern, line: lineWith(pattern, secret), secret })), async ({ line, secret }) => {
    const command = `true\n${line}`;
    const stood = [
      await ended([ran("a", `before\n${line}\nafter`)], passed(["a"])),
      await ended([ran(command, "out")], passed([command])),
      await ended([ran("a", "out")], passed(["a"], line.replaceAll("\n", " "))),
      await ended([ran("a", "out", line)], passed(["a", line])),
    ];
    for (const { text } of stood) {
      assert.ok(!text.includes(secret), text);
      assert.match(text, /lines left out: they look like a key or a token/);
    }
  });

test("HEY-580: a whole private key is absent, from its BEGIN line to its END line", async () => {
  const { text } = await ended([ran("a", `before\n${BEGIN}\nProc-Type: 4,ENCRYPTED\nshort\n${END}\nafter`)], passed(["a"]));
  assert.match(text, /before\n {3}after/);
  assert.ok(!/ENCRYPTED|short|PRIVATE KEY/.test(text), text);
  assert.match(text, /\[4 lines left out/);
});

test("HEY-580: a whole call leaves the After-merge checks file as it was, and asks the tracker nothing", async () => {
  const board = world();
  const path = afterMergeChecksPath(board.settings.stateDir);
  const check: CheckRecord = { id: "HEY-568#1", key: "HEY-568", url: null, line: "l", owner: null, runner: "person", escalation: "access", listedAt: 1, state: "open" };
  saveChecks(path, { checks: { [check.id]: check } });
  const reads: string[] = [];
  const source = { ...board.deps({}).source, read: async (key: string) => { reads.push(key); return null; } };
  const pool = board.restart({ source });
  await pool.refreshTracker();
  await board.tick();
  const before = readFileSync(path);
  const id = await board.start();
  board.transcribe(id, [ran("a", "x")]);
  await board.answers(id, passed(["a"]));
  await pool.refreshTracker();
  assert.equal(board.resultOf(id).verdict, "passed");
  assert.equal(board.run(id).phase, "finished");
  assert.deepEqual(readFileSync(path), before);
  assert.deepEqual(reads, []);
});

test("HEY-580: a call whose run a restarted board no longer holds is `not run`", async () => {
  const board = world();
  const path = checksHerePath(board.settings.stateDir);
  await changeHereCalls(path, () => ({ calls: [{ id: "lost", check: "c", from: "HEY-568", minutes: 10, askedAt: 0 }] }));
  const pool = board.restart({});
  await pool.tick();
  await poolWorkSettled();
  const { verdict, text } = board.resultOf("lost");
  assert.equal(verdict, "not run");
  assert.match(text, /it is no longer on the board/);
});

test("HEY-580: the hook's refusal of the board's queue actions covers the start", () => {
  assert.ok(BOARD_ROUTE_REFUSAL.pattern.test(`curl -X POST http://localhost:4747${startPath("HEY-568")}`));
});

test("HEY-580: two verifier runs under way do not hold a call back, and a third call is refused, naming the two", async () => {
  const board = world();
  for (const id of ["v1", "v2"]) board.store.set(queueWriter(board.store.get(), { id, request: "r", mode: "verify", placement: "auto", form: {} }, T0));
  const first = await board.start({}, "HEY-1");
  const second = await board.start({}, "HEY-2");
  assert.equal(board.run(second).phase, "running");
  const [status, body] = await board.api("POST", startPath("HEY-3"), { check: "ls", confirm: true });
  assert.equal(status, 409);
  assert.ok(body.error.includes(`${first} for HEY-1 and ${second} for HEY-2`), JSON.stringify(body));
});

test("HEY-580: two `here` runs under way do not hold an After-merge check back", async () => {
  const board = world();
  await board.start({}, "HEY-1");
  await board.start({}, "HEY-2");
  saveChecks(afterMergeChecksPath(board.settings.stateDir), { checks: { "HEY-9#1": { id: "HEY-9#1", key: "HEY-9", url: null, line: "l", owner: null, runner: "agent", evidence: "e", listedAt: 1, state: "open" }, "HEY-9#2": { id: "HEY-9#2", key: "HEY-9", url: null, line: "l", owner: null, runner: "agent", evidence: "e", listedAt: 2, state: "open" } } });
  board.store.set({ ...board.store.get(), runLog: { "HEY-9": [{ kind: "merged", url: "https://github.com/a/b/pull/9", at: T0 - 3 * 60 * MIN }] } });
  await board.pool.refreshTracker();
  await board.tick();
  assert.equal((board.store.get().writers ?? []).filter((run) => run.mode === "verify").length, 2);
});

test("HEY-580: a paused board starts a `here` run", async () => {
  const board = world();
  board.store.set({ ...board.store.get(), paused: true });
  assert.equal(board.run(await board.start()).phase, "running");
});

test("HEY-580: a spent allowance holds a `here` run, and the answer says so", async () => {
  const board = world();
  board.store.set({ ...board.store.get(), paused: true, allowance: { until: T0 + 60 * MIN, text: "resets 10am" } });
  const [status, body] = await board.api("POST", startPath("HEY-568"), { check: "ls", confirm: true });
  assert.equal(status, 200);
  const { id, waits } = body;
  assert.match(waits, /Claude allowance is spent/);
  await board.tick();
  assert.equal(board.run(id).phase, "queued");
  const [, view] = await board.api("GET", `/api/checks-here/${id}`);
  assert.deepEqual([view.state, view.waits], ["queued", waits]);
});

test("HEY-580: a `here` run is a person's, for the ticket that asks", () => {
  const queue = queueWriter(emptyQueue(0), { id: "h1", request: "r", mode: "here", from: "HEY-7", placement: "auto", form: {} }, 0);
  assert.deepEqual(shortRunTurns(queue, 1).map(({ by, key, due }) => [by, key, due]), [["person", "HEY-7", true]]);
});

test("HEY-580: a call whose run was stopped is `not run`, with the commands that did run", async () => {
  const board = world();
  const id = await board.start();
  board.transcribe(id, [ran("a", "did run"), REFUSED, ran(`cat ${board.directoryOf(id)}/brief.md`, "paperwork")]);
  board.pool.stopWriterRun(id);
  await board.tick();
  const { text, verdict } = board.resultOf(id);
  assert.equal(verdict, "not run");
  assert.match(text, /Reason: the run ended with no outcome: .*[Ss]topped/);
  assert.match(text, /did run/);
  assert.ok(!/paperwork|: b\n/.test(text), text);
});

test("HEY-580: an outcome the contract refuses ends the run `not run`", async () => {
  const board = world();
  const id = await board.start();
  await board.answers(id, { kind: "needs-human", reason: "which one?" });
  assert.match(board.resultOf(id).text, /NOT RUN[\s\S]*ends on "passed", "failed" or "not-run"/);
});

testEach("HEY-580: a line that names a password or a key, or stands in a PGP block, is left out", [
  { name: "a password variable", lines: ["MY_PASS=hunter2hunter2"] },
  { name: "a database password", lines: ["export DB_PWD=s3cretvalue123"] },
  { name: "a key after a space", lines: ["AWS_SECRET_ACCESS_KEY wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"] },
  { name: "a PGP block", lines: ["-----BEGIN PGP PRIVATE KEY BLOCK-----", "short", "-----END PGP PRIVATE KEY BLOCK-----"] },
], ({ lines }) => {
  const { text, left } = redacted(["before", ...lines, "after"].join("\n"));
  assert.deepEqual([text, left], ["before\nafter", lines.length]);
});

testEach("HEY-580: a secret line stays left out when it is indented", Object.entries(MADE_UP_SECRETS).map(([name, secret]) => ({ name, secret })), ({ name, secret }) => {
  assert.equal(redacted(`   ${lineWith(name, secret)}`).left, 1);
});

test("HEY-580: a run stopped while its result is being made keeps no `passed`", async () => {
  const board = world();
  const id = await board.start();
  board.transcribe(id, [ran("a", "x")]);
  const ending = board.answers(id, passed(["a"]));
  board.pool.stopWriterRun(id);
  await ending;
  await board.tick();
  assert.equal(board.resultOf(id).verdict, "not run");
});

testEach("HEY-580: a calls file that is not the board's record is refused, never read as empty", [
  { name: "null", text: "null" },
  { name: "a call with no `from`", text: JSON.stringify({ calls: [{ id: "h1", askedAt: 0, minutes: 10 }] }) },
], async ({ text }) => {
  const path = checksHerePath(world().settings.stateDir);
  await changeHereCalls(path, () => ({ calls: [{ id: "h0", check: "c", from: "A-1", minutes: 10, askedAt: 0 }] }));
  writeFileSync(path, text);
  await assert.rejects(loadHereCalls(path), /is not a record of the checks run here/);
});

test("HEY-580: a calls file that could not be read is read again on the next pass", async () => {
  const board = world();
  const path = checksHerePath(board.settings.stateDir);
  await changeHereCalls(path, () => ({ calls: [{ id: "lost", check: "c", from: "HEY-568", minutes: 10, askedAt: 0 }] }));
  const good = readFileSync(path);
  writeFileSync(path, "{");
  const pool = board.restart({});
  await pool.tick();
  await poolWorkSettled();
  writeFileSync(path, good);
  await pool.tick();
  await poolWorkSettled();
  assert.equal(board.resultOf("lost").verdict, "not run");
});

test("HEY-580: a reason that is only a secret reads as left out", () => {
  const text = resultText({ ...FACTS, reason: "MY_PASS=hunter2hunter2", shown: [] });
  assert.match(text, /\nReason: \(left out\)\n/);
});

test("HEY-580: a long output is cut between whole lines", () => {
  const output = Array.from({ length: 1000 }, (_, index) => `line ${index} end`).join("\n");
  const text = resultText({ ...FACTS, shown: [{ command: "seq", at: 0, output }] });
  const cut = text.split("\n").filter((line) => line.includes("line "));
  assert.ok(cut.length > 10 && cut.every((line) => /^ {3}line \d+ end$/.test(line)), text);
});

testEach("HEY-580: the Stop hook sends a malformed outcome back", [
  { name: "needs-human", outcome: { kind: "needs-human", reason: "x" }, asks: /ends on "passed"/ },
  { name: "no reason", outcome: { kind: "passed", commands: ["a"] }, asks: /gives no reason/ },
  { name: "a reason of two lines", outcome: { kind: "passed", reason: "a\nb", commands: ["a"] }, asks: /one line of at most 300/ },
  { name: "a reason too long", outcome: { kind: "passed", reason: "a".repeat(301), commands: ["a"] }, asks: /one line of at most 300/ },
  { name: "no commands", outcome: { kind: "passed", reason: "ok" }, asks: /lists no `commands`/ },
  { name: "a good one", outcome: { kind: "not-run", reason: "ok", commands: [] }, asks: null },
], ({ outcome, asks }) => {
  const io = { exists: (path: string) => path.endsWith("writer-run"), read: () => '{"mode":"here","tools":[]}', write: () => {} };
  const judged = stopJudgment({ ticketDir: "/run", outcome: "/run/outcome.json", found: { text: JSON.stringify(outcome), mtime: 1 }, io, lastMessage: undefined, transcriptPath: undefined, read: () => "" } as never);
  if (asks === null) return assert.ok("verdict" in judged, JSON.stringify(judged));
  assert.match((judged as Asking).ask, asks);
});

test("HEY-580: the reads give a running call, an ended one with its text, the list, and 404 for another", async () => {
  const board = world();
  const id = await board.start();
  const [, running] = await board.api("GET", `/api/checks-here/${id}`);
  assert.equal(running.state, "running");
  board.transcribe(id, [ran("a", "x")]);
  await board.answers(id, passed(["a"]));
  const [status, one] = await board.api("GET", `/api/checks-here/${id}`);
  assert.equal(status, 200);
  assert.deepEqual(one, { id, from: "HEY-568", check: "run the commands", minutes: 10, askedAt: T0, state: "ended", ...board.resultOf(id) });
  const [, list] = await board.api("GET", "/api/checks-here");
  const [missing] = await board.api("GET", "/api/checks-here/h0");
  assert.deepEqual([list, missing], [{ checks: [one] }, 404]);
});

test("HEY-580: an answered call is kept 30 days, and one with no result longer", async () => {
  const board = world();
  const path = checksHerePath(board.settings.stateDir);
  const call = { id: "old", check: "c", from: "A-1", minutes: 10, askedAt: 0 };
  await changeHereCalls(path, () => ({ calls: [{ ...call, result: { verdict: "passed", text: "t", endedAt: 1 } }, { ...call, id: "open" }] }));
  await changeHereCalls(path, (file) => withCall(file, { ...call, id: "kept", askedAt: HERE_KEPT_MS }));
  const before = await loadHereCalls(path);
  assert.equal(before.calls.length, 3);
  await changeHereCalls(path, (file) => withCall(file, { ...call, id: "new", askedAt: HERE_KEPT_MS + 1 }));
  const after = await loadHereCalls(path);
  assert.deepEqual(after.calls.map(({ id }) => id), ["open", "kept", "new"]);
});
