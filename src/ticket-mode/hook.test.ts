/**
 * What the hook decides at a stop: the outcome file's shape and staleness, the refusal count, grill runs and their question, and `stop_hook_active`.
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { inProcess } from "../lib/stand-ins/in-process-command.test.support.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { main, MAX_STOP_REFUSALS, readOutcomeFile, sayResult, stopVerdict, toolVerdict } from "./hook.ts";
import type { OutcomeFile, WaitingRecord } from "./hook.types.ts";
import { bash } from "./hook/tool-call-fixture.ts";

test("A11-152: an outcome written at or before the board's stale mark is no outcome, and a newer one is judged as written", () => {
  const directory = temporaryDirectory("ticket-hook-stale-");
  const outcome = join(directory, "outcome.json");
  writeFileSync(outcome, JSON.stringify({ kind: "needs-human", reason: "which colour?", escalation: "reserved" }));
  utimesSync(outcome, 1000, 1000);
  writeFileSync(join(directory, "outcome-stale-before"), "1000000\n");
  const refused = stopVerdict(directory);
  assert.match(refused.say[0], /write .*outcome\.json before you stop/, "with the words a missing outcome gets");
  assert.equal(refused.code, 2, "the file the run parked on is refused");
  utimesSync(outcome, 2000, 2000);
  assert.equal(stopVerdict(directory).code, 0, "a file newer than the mark is judged as written");
});

test("A11-152: a stale mark it cannot read makes every outcome stale, and the count still bounds the refusal", () => {
  const directory = temporaryDirectory("ticket-hook-stale-garbled-");
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "needs-human", reason: "r", escalation: "reserved" }));
  writeFileSync(join(directory, "outcome-stale-before"), "not a time");
  assert.deepEqual(Array.from({ length: MAX_STOP_REFUSALS + 1 }, () => stopVerdict(directory).code), [2, 2, 0]);
});

test("A11-152: the stop reads the outcome once, and a read that finds no file is not repeated", () => {
  const directory = temporaryDirectory("ticket-hook-read-once-");
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "needs-human", reason: "r", escalation: "reserved" }));
  let reads = 0;
  const readOutcome = (path: string) => {
    reads += 1;
    if (reads > 1) throw new Error(`${path} was read again`);
    return null;
  };
  assert.equal(stopVerdict(directory, { readOutcome }).code, 2, "a read that finds no file is a missing outcome");
  assert.equal(reads, 1, "one read");
});

test("A11-152: readOutcomeFile takes the text and the mtime from one open file, and is null only for a file that is not there", () => {
  const directory = temporaryDirectory("ticket-hook-read-file-");
  const path = join(directory, "outcome.json");
  assert.equal(readOutcomeFile(path), null);
  writeFileSync(path, "{}");
  utimesSync(path, 3, 3);
  assert.deepEqual(readOutcomeFile(path), { text: "{}", mtime: 3000 });
});

test("A11-152: a stop holds its stop-active mark while it reads the outcome, and takes the mark off whatever it decides", () => {
  const directory = temporaryDirectory("ticket-hook-active-");
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "needs-human", reason: "r", escalation: "reserved" }));
  let isSeen = false;
  const readOutcome = (path: string) => {
    isSeen = existsSync(join(directory, "stop-active"));
    return readOutcomeFile(path);
  };
  assert.equal(stopVerdict(directory, { readOutcome }).code, 0);
  assert.equal(isSeen, true, "the mark is there while the outcome is read");
  assert.equal(existsSync(join(directory, "stop-active")), false, "and gone once the stop is judged");
  const empty = temporaryDirectory("ticket-hook-active-none-");
  assert.equal(stopVerdict(empty).code, 2);
  assert.equal(existsSync(join(empty, "stop-active")), false, "a refused stop takes it off too");
});

test("A11-152: a worker may not write the stale mark or the stop hook's own file", () => {
  assert.equal(bash("echo 0 > outcome-stale-before"), 2);
  assert.equal(bash("rm -f stop-active"), 2);
});

test("a stop with no outcome is refused twice in a row, then allowed; an outcome allows it and resets the count", () => {
  const directory = temporaryDirectory("ticket-hook-stop-");
  const verdicts = Array.from({ length: MAX_STOP_REFUSALS + 1 }, () => stopVerdict(directory).code);
  assert.deepEqual(verdicts, [2, 2, 0]);
  writeFileSync(join(directory, "outcome.json"), "{\"kind\":\"needs-human\",\"reason\":\"r\",\"escalation\":\"reserved\"}");
  assert.equal(stopVerdict(directory).code, 0);
  writeFileSync(join(directory, "outcome.json"), "");
  const empty = stopVerdict(directory);
  assert.equal(empty.code, 2, "an empty file is not an outcome the board can read, so it is refused");
  assert.match(empty.say[0], /the file is not JSON/, "and the refusal says why");
});

test("A11-124: a grill writer may end its turn with no outcome while it waits on the person; a quick writer may not, and a mark that names no mode is not grill", () => {
  const grill = temporaryDirectory("ticket-hook-grill-");
  writeFileSync(join(grill, "writer-run"), "{\"mode\":\"grill\"}\n");
  assert.equal(stopVerdict(grill).code, 0, "POSITIVE CONTROL: the grill run's turn ends while it waits for an answer");
  assert.equal(readFileSync(join(grill, "stop-refusals"), "utf8").trim(), "0", "and nothing is counted as a refusal");
  const quick = temporaryDirectory("ticket-hook-quick-");
  writeFileSync(join(quick, "writer-run"), "{\"mode\":\"quick\"}\n");
  assert.equal(stopVerdict(quick).code, 2, "a quick run with no outcome is refused, as before");
  const unnamed = temporaryDirectory("ticket-hook-unnamed-");
  writeFileSync(join(unnamed, "writer-run"), "{}\n");
  assert.equal(stopVerdict(unnamed).code, 2, "a mark that names no mode is not grill");
});

test("A11-129: a grill turn that ends with no outcome records its question beside the outcome file: the payload's last message, else the transcript's last assistant text, else an empty one", () => {
  const directory = temporaryDirectory("ticket-hook-question-");
  writeFileSync(join(directory, "writer-run"), "{\"mode\":\"grill\"}\n");
  const transcript = join(directory, "transcript.jsonl");
  writeFileSync(transcript, [
    JSON.stringify({ type: "user", message: { content: "Read the brief" } }),
    JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "Q1: editable or read-only?" }] } }),
  ].join("\n"));
  const recorded = () => JSON.parse(readFileSync(join(directory, "waiting.json"), "utf8")) as WaitingRecord;
  assert.equal(main(JSON.stringify({ hook_event_name: "Stop", last_assistant_message: "Q1: editable or read-only?" }), ["stop", directory]).code, 0);
  assert.equal(recorded().question, "Q1: editable or read-only?", "the payload's last message is the question");
  assert.equal(typeof recorded().at, "number", "and when it was recorded");
  assert.equal(main(JSON.stringify({ transcript_path: transcript }), ["stop", directory]).code, 0);
  assert.equal(recorded().question, "Q1: editable or read-only?", "with no message in the payload, the transcript's last assistant text is the question");
  const missing = join(directory, "no-such.jsonl");
  assert.equal(main(JSON.stringify({ transcript_path: missing }), ["stop", directory]).code, 0);
  assert.equal(recorded().question, "", "with neither, the question is empty, and the board shows its fixed line");
  const quick = temporaryDirectory("ticket-hook-question-quick-");
  writeFileSync(join(quick, "writer-run"), "{\"mode\":\"quick\"}\n");
  assert.equal(main(JSON.stringify({ last_assistant_message: "a question" }), ["stop", quick]).code, 2, "a quick run is refused, as before");
  assert.equal(existsSync(join(quick, "waiting.json")), false, "and no question is recorded for it");
});

function assertWorkerMayNotWrite(file: string): void {
  const path = join(temporaryDirectory("ticket-hook-board-file-"), file);
  assert.equal(toolVerdict("Write", { file_path: path }).code, 2, `${file}: a file tool may not write it`);
  assert.equal(toolVerdict("Bash", { command: `echo '{}' > ${path}` }).code, 2, `${file}: a command may not write it`);
}

test("A11-129: no worker may write a grill run's question or its moved outcome, by a file tool or a command", () => {
  for (const file of ["waiting.json", "asked.json"]) {
    assertWorkerMayNotWrite(file);
  }
  const agentFolder = temporaryDirectory("ticket-hook-agent-");
  assert.equal(toolVerdict("Write", { file_path: join(agentFolder, "outcome.json") }).code, 0, "CONTROL: the outcome file is the worker's to write");
});

test("A11-118: a ready-pr with `pr` for `prs` is refused at the stop naming prs; the corrected file is allowed and the count is reset", () => {
  const directory = temporaryDirectory("ticket-hook-shape-");
  const outcome = join(directory, "outcome.json");
  writeFileSync(outcome, JSON.stringify({ kind: "ready-pr", pr: "https://github.com/a11ign/control/pull/119", reason: "x" }));
  const refused = stopVerdict(directory);
  assert.equal(refused.code, 2, "POSITIVE: the near miss is refused, so the worker writes the contract's file in the same turn");
  assert.match(refused.say[0], /ready-pr needs prs: \[\{repo, url\}\], you wrote pr/);
  assert.equal(readFileSync(join(directory, "stop-refusals"), "utf8").trim(), "1", "the refusal counts");
  writeFileSync(outcome, JSON.stringify({ kind: "ready-pr", prs: [{ repo: "a11ign/control", url: "https://github.com/a11ign/control/pull/119" }], reason: "x" }));
  assert.equal(stopVerdict(directory).code, 0, "CONTROL: the corrected file is allowed");
  assert.equal(readFileSync(join(directory, "stop-refusals"), "utf8").trim(), "0", "and the count is reset");
});

const WRONG_SHAPES = [
  [{ kind: "needs-human", why: "the question" }, /needs-human needs reason: a string, you wrote why/],
  [{ kind: "wrong-repo" }, /wrong-repo needs where: a string, you wrote no where/],
  [{ kind: "merged" }, /kind "merged" is not one of/],
  [{ kind: "ready-pr", prs: [{ repo: "a11ign/control", link: "https://github.com/a11ign/control/pull/119" }] }, /ready-pr prs\[0\] needs url: a string, you wrote link/],
] as const;

function assertWrongShapeRefused([file, problem]: (typeof WRONG_SHAPES)[number]): void {
  const directory = temporaryDirectory("ticket-hook-kinds-");
  writeFileSync(join(directory, "outcome.json"), JSON.stringify(file));
  const verdict = stopVerdict(directory);
  assert.equal(verdict.code, 2, JSON.stringify(file));
  assert.match(verdict.say[0], problem);
}

function assertKindAllowed(file: OutcomeFile): void {
  const directory = temporaryDirectory("ticket-hook-kinds-");
  writeFileSync(join(directory, "outcome.json"), JSON.stringify(file));
  assert.equal(stopVerdict(directory).code, 0, `${file.kind} is a kind some run writes, and its file has nothing beyond it`);
}

test("A11-118: each wrong shape is refused with the field it names, and the publish and new-ticket kinds are allowed", () => {
  for (const shape of WRONG_SHAPES) {
    assertWrongShapeRefused(shape);
  }
  for (const file of [{ kind: "published" }, { kind: "drafted" }, { kind: "planned" }]) {
    assertKindAllowed(file);
  }
});

/** The verdicts of stopping on an outcome file that holds `text`, up to the count's limit and one stop past it (A11-118). */
function stopsOn(text: string) {
  const directory = temporaryDirectory("ticket-hook-stuck-");
  writeFileSync(join(directory, "outcome.json"), text);
  return Array.from({ length: MAX_STOP_REFUSALS + 1 }, () => stopVerdict(directory));
}

test("A11-118: a worker that cannot fix its wrong-shape file is let through after the count, and the stop says the file is invalid", () => {
  const verdicts = stopsOn(JSON.stringify({ kind: "ready-pr", prs: "one" }));
  assert.deepEqual(verdicts.map((verdict) => verdict.code), [2, 2, 0]);
  assert.match(verdicts[2].say[0], /2 stops in a row on the same invalid outcome in .*outcome\.json, so this one is allowed and the board hands the run back for a person/);
});

test("A11-118: a near miss the worker never fixes is let through after the count, and the stop says the pool records the pull request it names", () => {
  const verdicts = stopsOn(JSON.stringify({ kind: "ready-pr", pr: "https://github.com/a11ign/control/pull/119" }));
  assert.deepEqual(verdicts.map((verdict) => verdict.code), [2, 2, 0]);
  assert.match(verdicts[2].say[0], /2 stops in a row on the same outcome in .*outcome\.json, which the board can read though it is not in the contract's shape, so this one is allowed and the board records what it reads/);
});

test("HEY-273: the stop is refused for a checked that does not say whether its ticket is finished, and names the field", () => {
  const verdicts = stopsOn(JSON.stringify({ kind: "checked", reason: "r" }));
  assert.deepEqual(verdicts.map((verdict) => verdict.code), [2, 2, 0]);
  assert.match(verdicts[0].say.join("\n"), /checked needs finished: true or false/);
});

test("`stop_hook_active` does not let a stop through: the nbl-ui gates set it, and the outcome would be skipped", () => {
  const directory = temporaryDirectory("ticket-hook-active-");
  assert.equal(main(JSON.stringify({ hook_event_name: "Stop", stop_hook_active: true }), ["stop", directory]).code, 2);
});

test("a verdict's lines go to stderr and its code is answered, a refusal's included", async () => {
  const ran = await inProcess(async () => sayResult({ code: 2, say: ["refused", "why"] }));
  assert.deepEqual([ran.status, ran.stdout, ran.stderr], [2, "", "refused\nwhy\n"]);
});
