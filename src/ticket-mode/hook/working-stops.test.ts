/**
 * A `working` outcome at a stop: what lets it through (live background work, or a declared wait the board wakes the worker for), and what refuses it.
 */

// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the hook decides on text; nothing here starts a process, so nothing reaches gh, git or the network
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { MAX_STOP_REFUSALS, main, stopVerdict } from "../hook.ts";

/** A transcript that starts a background shell and does not end it: the live work that wakes a worker whose `working` is let through (A11-85). */
const LIVE_SHELL = [
  JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "pnpm fleet:patch", run_in_background: true } }] } }),
  JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "Command running in background with ID: bjag9qo4g. Output is being written to: /tmp/x." }] } }),
].join("\n");

/** A session's transcript at a path in `directory`, holding `text`. */
function transcriptIn(directory: string, text: string): string {
  const path = join(directory, "transcript.jsonl");
  writeFileSync(path, `${text}\n`);
  return path;
}

/**
 * Writes a `working` outcome in `directory`, dated before any stop, and returns its path.
 * @param directory the ticket directory the outcome is written in
 * @param reason why the run is still working
 */
function writeWorkingOutcome(directory: string, reason: string): string {
  const outcome = join(directory, "outcome.json");
  writeFileSync(outcome, JSON.stringify({ kind: "working", reason }));
  utimesSync(outcome, 1000, 1000);
  return outcome;
}

test("A11-80: a working outcome lets one stop through while background work runs; a later stop on the same file is refused until it is written again, at most twice", () => {
  const directory = temporaryDirectory("ticket-hook-working-");
  const outcome = join(directory, "outcome.json");
  const transcriptPath = transcriptIn(directory, LIVE_SHELL);
  const stop = () => stopVerdict(directory, { transcriptPath });
  writeFileSync(outcome, JSON.stringify({ kind: "working", reason: "the Ansible roll is still running; a Monitor wakes me" }));
  utimesSync(outcome, 1000, 1000);
  assert.equal(stop().code, 0, "the stop hook accepts working: the worker ends its turn while its own work runs");
  const woken = stop();
  assert.equal(woken.code, 2, "its background work woke it, and it stopped on the same working outcome");
  assert.match(woken.say[0], /still says working from before your background work woke you/);
  writeFileSync(outcome, JSON.stringify({ kind: "working", reason: "the second play is still running" }));
  utimesSync(outcome, 2000, 2000);
  assert.equal(stop().code, 0, "working written again, while more of its work runs, lets the stop through");
  writeFileSync(outcome, JSON.stringify({ kind: "needs-human", reason: "the roll failed on host 3", escalation: "access" }));
  utimesSync(outcome, 2000, 2000);
  assert.equal(stop().code, 0, "a final outcome lets every stop through, whatever its time");
  assert.equal(stop().code, 0);
  writeFileSync(outcome, JSON.stringify({ kind: "working", reason: "r" }));
  utimesSync(outcome, 3000, 3000);
  assert.deepEqual(Array.from({ length: MAX_STOP_REFUSALS + 2 }, () => stop().code), [0, 2, 2, 0], "bounded by the same count as a missing outcome");
});

test("A11-85: `working` with no live background work is refused with the exact sentence, the count rises, and the stamp is not written", () => {
  const directory = temporaryDirectory("ticket-hook-nothing-");
  writeWorkingOutcome(directory, "the fleet patch runs detached");
  const transcriptPath = transcriptIn(directory, "");
  const first = stopVerdict(directory, { transcriptPath });
  assert.equal(first.code, 2, "POSITIVE: nothing running is refused");
  assert.match(first.say[0], /nothing is running that will wake you; wait in the foreground or arm a Monitor on the process \(its PID or its log\)/);
  assert.equal(existsSync(join(directory, "working-stop")), false, "the stamp is not written");
  assert.equal(readFileSync(join(directory, "stop-refusals"), "utf8").trim(), "1", "the count rises");
  assert.equal(stopVerdict(directory, { transcriptPath }).code, 2, "the second is refused too");
  const third = stopVerdict(directory, { transcriptPath });
  assert.equal(third.code, 0, "the bound: the third stop is allowed");
  assert.match(third.say[0], /2 stops in a row on the same working outcome/, "and the count is said");
});

test("A11-85: `working` with a live background shell or Monitor is accepted and stamped; a Monitor its TaskStop ended is not live", () => {
  const directory = temporaryDirectory("ticket-hook-live-");
  const outcome = writeWorkingOutcome(directory, "the roll runs under a Monitor");
  const monitor = [
    JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "m1", name: "Monitor", input: { command: "until false; do sleep 5; done" } }] } }),
    JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "m1", content: "Monitor started (task bk1caggue, expires in 30m)." }] } }),
  ].join("\n");
  const accepted = stopVerdict(directory, { transcriptPath: transcriptIn(directory, monitor) });
  assert.deepEqual(accepted, { code: 0, say: [] }, "POSITIVE: a live Monitor lets it through, silently");
  assert.equal(readFileSync(join(directory, "working-stop"), "utf8"), "1000000", "and the stamp is written with the file's time, in ms");
  const stopped = `${monitor}\n${JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "k1", name: "TaskStop", input: { task_id: "bk1caggue" } }] } })}`;
  writeFileSync(outcome, JSON.stringify({ kind: "working", reason: "the roll is done, the Monitor stopped" }));
  utimesSync(outcome, 2000, 2000);
  assert.equal(stopVerdict(directory, { transcriptPath: transcriptIn(directory, stopped) }).code, 2, "CONTROL: a Monitor its TaskStop ended wakes nothing, so the stop is refused");
});

test("HEY-93: working with a live background agent is accepted", () => {
  const directory = temporaryDirectory("ticket-hook-agent-");
  const outcome = writeWorkingOutcome(directory, "the review subagent is still running");
  const agent = [
    JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "a1", name: "Agent", input: { description: "Review the diff", prompt: "p" } }] } }),
    JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "a1", content: [{ type: "text", text: "Async agent launched successfully.\nagentId: a73566d90b192c058 (internal ID)" }] }] } }),
  ].join("\n");
  assert.deepEqual(stopVerdict(directory, { transcriptPath: transcriptIn(directory, agent) }), { code: 0, say: [] }, "POSITIVE: a live agent lets it through, silently");
  assert.equal(readFileSync(join(directory, "working-stop"), "utf8"), "1000000", "and the stamp is written with the file's time, in ms");
  const finished = `${agent}\n${JSON.stringify({ type: "queue-operation", operation: "enqueue", content: "<task-notification>\n<task-id>a73566d90b192c058</task-id>\n<status>completed</status>\n</task-notification>" })}`;
  utimesSync(outcome, 2000, 2000);
  const refused = stopVerdict(directory, { transcriptPath: transcriptIn(directory, finished) });
  assert.equal(refused.code, 2, "CONTROL: a finished agent wakes nothing");
  assert.match(refused.say[0], /nothing is running that will wake you; .*\(a background shell, a Monitor or a background agent\) is running/);
});

test("HEY-148: working with a live background Workflow is accepted, and refused once its notification ends it", () => {
  const directory = temporaryDirectory("ticket-hook-workflow-");
  const outcome = writeWorkingOutcome(directory, "the workflow is still running");
  const workflow = [
    JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "w1", name: "Workflow", input: { script: "export const meta = {}" } }] } }),
    JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "w1", content: [{ type: "text", text: "Workflow launched in background. Task ID: wf1abc\nYou will be notified when it completes." }] }] } }),
  ].join("\n");
  assert.deepEqual(stopVerdict(directory, { transcriptPath: transcriptIn(directory, workflow) }), { code: 0, say: [] }, "POSITIVE: a live Workflow lets it through, silently");
  const finished = `${workflow}\n${JSON.stringify({ type: "queue-operation", operation: "enqueue", content: "<task-notification>\n<task-id>wf1abc</task-id>\n<status>completed</status>\n</task-notification>" })}`;
  utimesSync(outcome, 2000, 2000);
  const refused = stopVerdict(directory, { transcriptPath: transcriptIn(directory, finished) });
  assert.equal(refused.code, 2, "CONTROL: a finished Workflow wakes nothing");
  assert.match(refused.say[0], /nothing is running that will wake you/);
});

test("A11-245: a `working` that declares what it waits on stops with no background work running, because the board wakes the worker; a second stop on the same file is refused, and an undeclared one still is", () => {
  const directory = temporaryDirectory("ticket-hook-declared-");
  const outcome = join(directory, "outcome.json");
  const transcriptPath = transcriptIn(directory, "");
  const stop = () => stopVerdict(directory, { transcriptPath });
  writeFileSync(outcome, JSON.stringify({ kind: "working", reason: "the capture runs on the fleet", waitingOn: [{ fleetJob: "fj-1" }] }));
  utimesSync(outcome, 1000, 1000);
  assert.deepEqual(stop(), { code: 0, say: [] }, "POSITIVE: a declared wait stops with an empty transcript, silently");
  assert.equal(readFileSync(join(directory, "working-stop"), "utf8"), "1000000", "and the stamp is written with the file's time");
  const woken = stop();
  assert.equal(woken.code, 2, "the board woke the worker and it stopped on the same file");
  assert.match(woken.say[0], /still says working from before the board woke you for the wait it declares/);
  writeFileSync(outcome, JSON.stringify({ kind: "working", reason: "r", waitingOn: "the capture shell" }));
  utimesSync(outcome, 2000, 2000);
  const undeclared = stop();
  assert.equal(undeclared.code, 2, "CONTROL: a string waitingOn is the worker's own work, and with none running it is refused as before");
  assert.match(undeclared.say[0], /nothing is running that will wake you; .*declare what you wait on in waitingOn/);
  assert.match(undeclared.say[0], /a fleet lease with `\{ "fleetLease": "<holder or label>" \}`, or a free fleet with `\{ "fleet": "free" \}`\)/, "the hook names both lease items");
  const bad = temporaryDirectory("ticket-hook-declared-bad-");
  writeFileSync(join(bad, "outcome.json"), JSON.stringify({ kind: "working", reason: "r", waitingOn: [{ fleetJob: "bad id" }] }));
  assert.match(stopVerdict(bad, { transcriptPath: transcriptIn(bad, LIVE_SHELL) }).say[0], /working waitingOn\[0\] fleetJob needs a job ID/, "a declaration that does not parse is refused by name, whatever runs");
});

test("A11-85: a transcript that cannot be read lets `working` through, out loud, and the board's stall check is the backstop", () => {
  const directory = temporaryDirectory("ticket-hook-unreadable-");
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "working", reason: "r" }));
  const missing = stopVerdict(directory, { transcriptPath: join(directory, "no-such-transcript.jsonl") });
  assert.equal(missing.code, 0, "allowed");
  assert.match(missing.say[0], /ticket:hook: could not read the transcript \(.*no-such-transcript\.jsonl: .*\), so working is ALLOWED\./, "said out loud");
  const unnamedDirectory = temporaryDirectory("ticket-hook-unnamed-");
  writeFileSync(join(unnamedDirectory, "outcome.json"), JSON.stringify({ kind: "working", reason: "r" }));
  const named = stopVerdict(unnamedDirectory);
  assert.equal(named.code, 0);
  assert.match(named.say[0], /could not read the transcript \(the Stop payload names no transcript_path\), so working is ALLOWED\./, "no transcript named at all is the same");
});

test("A11-85: the stop payload's transcript_path is what the hook reads, through main", () => {
  const directory = temporaryDirectory("ticket-hook-payload-");
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "working", reason: "r" }));
  const transcript = transcriptIn(directory, LIVE_SHELL);
  assert.equal(main(JSON.stringify({ hook_event_name: "Stop", transcript_path: transcript }), ["stop", directory]).code, 0, "POSITIVE: the payload's transcript shows live work");
  const elsewhere = temporaryDirectory("ticket-hook-payload-elsewhere-");
  writeFileSync(join(elsewhere, "outcome.json"), JSON.stringify({ kind: "working", reason: "r" }));
  const elsewherePayload = JSON.stringify({ hook_event_name: "Stop", transcript_path: join(directory, "elsewhere.jsonl") });
  assert.equal(main(elsewherePayload, ["stop", elsewhere]).code, 0, "unreadable: allowed out loud");
  const nothing = temporaryDirectory("ticket-hook-payload-nothing-");
  writeFileSync(join(nothing, "outcome.json"), JSON.stringify({ kind: "working", reason: "r" }));
  writeFileSync(join(nothing, "transcript.jsonl"), "");
  const nothingPayload = JSON.stringify({ hook_event_name: "Stop", transcript_path: join(nothing, "transcript.jsonl") });
  assert.equal(main(nothingPayload, ["stop", nothing]).code, 2, "an empty transcript: nothing will wake it");
});
