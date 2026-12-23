// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the transcript and pane text are fixtures; nothing is read from the machine
import { test } from "node:test";
import assert from "node:assert/strict";
import { lastAssistantText, liveBackgroundWork, liveCount, paneBackgroundWork, paneShowsBackground } from "./background-work.ts";

/** A transcript line for an assistant's call `id` of the tool `name` with `input`, as Claude Code writes it. */
const call = (id: string, name: string, input: Record<string, unknown>) =>
  JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } });

/** A transcript line for the tool result of call `id`, whose text is `text`. */
const result = (id: string, text: string) =>
  JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: text }] } });

/** A transcript line for the `<task-notification>` of task `id` with `body`, as a user message carries it. */
const notice = (id: string, body: string) => JSON.stringify({ type: "user", message: { role: "user", content: `<task-notification>\n<task-id>${id}</task-id>\n${body}</task-notification>` } });

/** A background Bash the session started: its tool call `callId` and the result that names its id, `taskId`. */
const shell = (callId: string, taskId: string) => [
  call(callId, "Bash", { command: "pnpm fleet:patch", run_in_background: true }),
  result(callId, `Command running in background with ID: ${taskId}. Output is being written to: /tmp/tasks/${taskId}.output. You will be notified when it completes.`),
];

/** A Monitor the session armed: its tool call `callId` and the result that names its task, `taskId`. */
const monitor = (callId: string, taskId: string) => [
  call(callId, "Monitor", { command: "until ! kill -0 1313321; do sleep 5; done", description: "fleet patch", timeout_ms: 1800000 }),
  result(callId, `Monitor started (task ${taskId}, expires in 30m unless the source ends first; you get one notice at expiry).`),
];

const transcript = (...lines: string[]) => lines.join("\n");

test("a background shell started and not yet ended is live, and the shell's completion ends it", () => {
  assert.deepEqual(liveBackgroundWork(transcript(...shell("t1", "bjag9qo4g"))), { shells: ["bjag9qo4g"], monitors: [], agents: [], workflows: [] }, "POSITIVE: a background shell with no ending");
  const ended = transcript(...shell("t1", "bjag9qo4g"), notice("bjag9qo4g", "<status>completed</status>\n<summary>Background command \"fleet\" completed (exit code 0)</summary>\n"));
  assert.deepEqual(liveBackgroundWork(ended), { shells: [], monitors: [], agents: [], workflows: [] }, "CONTROL: its completion notice ends it");
  const failed = transcript(...shell("t1", "bjag9qo4g"), notice("bjag9qo4g", "<status>failed</status>\n"));
  assert.deepEqual(liveBackgroundWork(failed).shells, [], "a failed shell is ended too");
});

test("a Monitor that its session stopped with TaskStop is not live, and one still watching is", () => {
  assert.deepEqual(liveBackgroundWork(transcript(...monitor("t2", "bq2zc6tzj"))).monitors, ["bq2zc6tzj"], "POSITIVE: a Monitor still armed");
  const stopped = transcript(...monitor("t2", "bq2zc6tzj"), call("t3", "TaskStop", { task_id: "bq2zc6tzj" }));
  assert.deepEqual(liveBackgroundWork(stopped).monitors, [], "a Monitor its TaskStop named is ended");
});

test("two background shells, one of them ended, leave one live; a Monitor's event notice ends nothing, and its expiry does", () => {
  const two = transcript(...shell("t1", "aaa111"), ...shell("t2", "bbb222"), notice("aaa111", "<status>completed</status>\n"));
  assert.deepEqual(liveBackgroundWork(two).shells, ["bbb222"], "one live of two");
  const event = transcript(...monitor("t3", "ccc333"), notice("ccc333", "<summary>Monitor event: \"fleet\"</summary>\n<event>patch 3 of 9 done</event>\n"));
  assert.deepEqual(liveBackgroundWork(event).monitors, ["ccc333"], "a mid-run event ends nothing");
  const expired = transcript(...monitor("t3", "ccc333"), notice("ccc333", "<summary>Monitor event: \"fleet\"</summary>\n<event>[Monitor expired after 30m with no events delivered.]</event>\n"));
  assert.deepEqual(liveBackgroundWork(expired).monitors, [], "its expiry ends it");
});

/** A background agent the session started: the call `callId` to `tool`, as Claude Code writes it, with no `run_in_background`, and the launch result that names `agentId`. */
const agent = (callId: string, agentId: string, tool = "Agent") => [
  call(callId, tool, { description: "Review the diff", subagent_type: "general-purpose", prompt: "Find every behaviour the diff changes." }),
  result(callId, `Async agent launched successfully. (This tool result is internal metadata.)\nagentId: ${agentId} (internal ID - do not mention to user.)\nThe agent is working in the background.`),
];

/** The `<task-notification>` of task `id` with `body`, as a queue `operation` carries it. Claude Code writes the same text again when it removes it. */
const queued = (operation: "enqueue" | "remove", id: string, body: string) =>
  JSON.stringify({ type: "queue-operation", operation, content: `<task-notification>\n<task-id>${id}</task-id>\n${body}</task-notification>` });

/** A SendMessage `callId` to the agent `to`, and its result, `answer`. */
const message = (callId: string, to: string, answer: Record<string, unknown>) =>
  [call(callId, "SendMessage", { to, summary: "check the fix", message: "Check the fix." }), result(callId, JSON.stringify(answer))];

const DONE = "<status>completed</status>\n<summary>Agent \"Review the diff\" finished</summary>\n";

test("HEY-93: a background Agent with no ending is live", () => {
  const started = agent("a1", "a73566d90b192c058");
  assert.deepEqual(liveBackgroundWork(transcript(...started)), { shells: [], monitors: [], agents: ["a73566d90b192c058"], workflows: [] }, "POSITIVE: launched, not yet ended");
  assert.deepEqual(liveBackgroundWork(transcript(...agent("a1", "a73566d90b192c058", "Task"))).agents, ["a73566d90b192c058"], "POSITIVE: the tool's earlier name");
  const endings = {
    "a queued completion notice": queued("enqueue", "a73566d90b192c058", DONE),
    "a completion notice in a user message": notice("a73566d90b192c058", DONE),
    "a failure": notice("a73566d90b192c058", "<status>failed</status>\n"),
    "a TaskStop": call("k1", "TaskStop", { task_id: "a73566d90b192c058" }),
  };
  for (const [name, ending] of Object.entries(endings)) assert.deepEqual(liveBackgroundWork(transcript(...started, ending)).agents, [], `CONTROL: ${name} ends it`);
  const foreground = transcript(call("a2", "Agent", { description: "d", prompt: "p" }), result("a2", "The diff changes nothing you meant to keep."));
  assert.deepEqual(liveBackgroundWork(foreground).agents, [], "CONTROL: a foreground agent answers with its report, and starts no background work");
});

test("HEY-93: a finished agent that a SendMessage resumes is live again, until it finishes again", () => {
  const first = queued("enqueue", "abc123", `${DONE}<result>first</result>\n`);
  const resumed = [...agent("a1", "abc123"), first, ...message("s1", "abc123", { success: true, message: "Resuming agent abc123", resumedAgentId: "abc123" })];
  assert.deepEqual(liveBackgroundWork(transcript(...resumed)).agents, ["abc123"], "POSITIVE: the resume starts it again");
  const lateCopy = queued("remove", "abc123", `${DONE}<result>first</result>\n`);
  assert.deepEqual(liveBackgroundWork(transcript(...resumed, lateCopy)).agents, ["abc123"], "the queue's copy of the first ending does not end the resumed run");
  const again = queued("enqueue", "abc123", `${DONE}<result>second</result>\n`);
  assert.deepEqual(liveBackgroundWork(transcript(...resumed, lateCopy, again)).agents, [], "CONTROL: its second completion notice ends it");
  const notResumed = [...agent("a1", "abc123"), first, ...message("s1", "abc123", { success: true, message: "Message queued for delivery to abc123 at its next tool round." })];
  assert.deepEqual(liveBackgroundWork(transcript(...notResumed)).agents, [], "CONTROL: a message that resumed nothing starts nothing");
});

/** A foreground Bash call answered `output`, with the `backgroundTaskId` Claude Code records beside the result when it moved the call to the background. */
const foregroundBash = (output: string, backgroundTaskId?: string) => [
  call("t1", "Bash", { command: "pnpm test" }),
  JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: output }] }, toolUseResult: { stdout: "", backgroundTaskId } }),
];

test("HEY-93: a foreground Bash call that Claude Code moved to the background is a live shell, whatever it printed first", () => {
  const moved = "Command did not complete within its 120s timeout and was moved to the background (ID: b8655oc0s). Output is being written to: /tmp/x.";
  for (const output of [moved, `v24.24.0\n16\n${moved}`, "Command was moved to the background (ID: b8655oc0s) so that a message can reach you."]) {
    assert.deepEqual(liveBackgroundWork(transcript(...foregroundBash(output, "b8655oc0s"))).shells, ["b8655oc0s"], output);
  }
  const ended = transcript(...foregroundBash(moved, "b8655oc0s"), notice("b8655oc0s", "<status>completed</status>\n"));
  assert.deepEqual(liveBackgroundWork(ended).shells, [], "CONTROL: its completion ends it");
});

test("HEY-93: a foreground result that only quotes a launch line starts nothing", () => {
  const report = transcript(call("a1", "Agent", { prompt: "p" }), result("a1", "The transcript shows:\nAsync agent launched successfully.\nagentId: a73566d90b192c058"));
  assert.deepEqual(liveBackgroundWork(report), { shells: [], monitors: [], agents: [], workflows: [] }, "a foreground agent's report");
  for (const output of ["Command running in background with ID: zzz999", "Command was moved to the background (ID: zzz999)"]) {
    assert.deepEqual(liveBackgroundWork(transcript(...foregroundBash(output))), { shells: [], monitors: [], agents: [], workflows: [] }, `a foreground command's output: ${output}`);
  }
});

/** The answer text of a Workflow call that launched run `taskId` `where` (in the background, or in a remote session), as Claude Code 2.1.351 builds it: `Task ID` first, more lines after. */
const WORKFLOW_ANSWER = (taskId: string, where = "in background") =>
  `Workflow launched ${where}. Task ID: ${taskId}\nRun ID: run-1\nScript file: /tmp/wf.js\nYou will be notified when it completes.`;

/** A Workflow call `callId` and its answer `text`. */
const workflow = (callId: string, text: string) => [call(callId, "Workflow", { script: "export const meta = {}" }), result(callId, text)];

test("HEY-148: a Workflow launched in the background is live until its notification ends it", () => {
  const started = workflow("w1", WORKFLOW_ANSWER("wf1abc"));
  assert.deepEqual(liveBackgroundWork(transcript(...started)), { shells: [], monitors: [], agents: [], workflows: ["wf1abc"] }, "POSITIVE: launched, not yet ended");
  const remote = workflow("w1", WORKFLOW_ANSWER("wf2def", "in a remote CCR session"));
  assert.deepEqual(liveBackgroundWork(transcript(...remote)).workflows, ["wf2def"], "POSITIVE: a remote run notifies the session too");
  const endings = {
    "a queued completion notice": queued("enqueue", "wf1abc", DONE),
    "a completion notice in a user message": notice("wf1abc", DONE),
    "a failure": notice("wf1abc", "<status>failed</status>\n"),
    "a TaskStop": call("k1", "TaskStop", { task_id: "wf1abc" }),
  };
  for (const [name, ending] of Object.entries(endings)) assert.deepEqual(liveBackgroundWork(transcript(...started, ending)).workflows, [], `CONTROL: ${name} ends it`);
});

test("HEY-148: a Workflow answer that launched nothing starts nothing", () => {
  const refused = workflow("w1", "Workflow script has a syntax error and was not launched: Unexpected token");
  assert.deepEqual(liveBackgroundWork(transcript(...refused)).workflows, [], "CONTROL: a script that did not launch");
  const quoted = workflow("w1", "The named workflow's report.\nWorkflow launched in background. Task ID: x");
  assert.deepEqual(liveBackgroundWork(transcript(...quoted)).workflows, [], "CONTROL: a report that quotes a launch line after its first line");
});

/** A Skill call `callId` and its answer `text`, with `fields` recorded beside it as Claude Code's `toolUseResult`. */
const skill = (callId: string, text: string, fields: Record<string, unknown>) => [
  JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: callId, name: "Skill", input: { skill: "bgprobe" } }] } }),
  JSON.stringify({ type: "user", toolUseResult: fields, message: { content: [{ type: "tool_result", tool_use_id: callId, content: text }] } }),
];

test("HEY-148: a Skill forked into the background is a live agent until it ends", () => {
  const started = skill("s1", 'Skill "bgprobe" launched (forked execution, running in the background).', { success: true, commandName: "bgprobe", status: "forked", agentId: "a3c3b3e4f4d0377a5" });
  assert.deepEqual(liveBackgroundWork(transcript(...started)), { shells: [], monitors: [], agents: ["a3c3b3e4f4d0377a5"], workflows: [] }, "POSITIVE: launched in the background");
  assert.deepEqual(liveBackgroundWork(transcript(...started, notice("a3c3b3e4f4d0377a5", DONE))).agents, [], "CONTROL: its completion notice ends it");
});

test("HEY-148: an inline or foreground skill starts nothing", () => {
  const inline = skill("s1", "Launching skill: atomaut:clean-code-review", { success: true, commandName: "atomaut:clean-code-review" });
  assert.deepEqual(liveBackgroundWork(transcript(...inline)).agents, [], "CONTROL: an inline skill");
  const foreground = skill("s1", 'Skill "bgprobe" completed (forked execution).\n\nResult:\nPONG', { success: true, commandName: "bgprobe", status: "forked", agentId: "a3c3b3e4f4d0377a5", result: "PONG" });
  assert.deepEqual(liveBackgroundWork(transcript(...foreground)).agents, [], "CONTROL: a foreground fork records an agentId and still starts nothing");
  const unrecorded = skill("s1", 'Skill "bgprobe" launched (forked execution, running in the background).', { success: true, commandName: "bgprobe" });
  assert.deepEqual(liveBackgroundWork(transcript(...unrecorded)).agents, [], "CONTROL: the background text with no recorded agentId");
});

test("HEY-148: liveCount counts every kind", () => {
  const all = transcript(...shell("t1", "sh1"), ...monitor("t2", "mo1"), ...agent("a1", "ag1"), ...workflow("w1", WORKFLOW_ANSWER("wf1")));
  assert.equal(liveCount(liveBackgroundWork(all)), 4, "one of each");
  assert.equal(liveCount(liveBackgroundWork(transcript(...workflow("w1", WORKFLOW_ANSWER("wf1"))))), 1, "a Workflow alone");
  assert.equal(liveCount(liveBackgroundWork("")), 0, "none");
});

test("garbage lines are skipped, never fatal, and what they hold is not counted", () => {
  const noisy = transcript("not json at all", "{\"type\":", "", ...shell("t1", "ddd444"), "[1, 2, 3]", "[null]", "null");
  assert.deepEqual(liveBackgroundWork(noisy).shells, ["ddd444"], "the live shell is still found around the garbage");
  assert.deepEqual(liveBackgroundWork("garbage\n{not json"), { shells: [], monitors: [], agents: [], workflows: [] });
});

test("A11-31 CONTROL: a process the worker detached itself, with no background flag and no Monitor, is not live work that wakes the session", () => {
  const detached = transcript(
    call("t1", "Bash", { command: "nohup pnpm fleet:patch > patch.log 2>&1 & echo $!" }),
    result("t1", "1313321"),
  );
  assert.deepEqual(liveBackgroundWork(detached), { shells: [], monitors: [], agents: [], workflows: [] }, "nothing the board can count will wake the session");
  const foreground = transcript(call("t2", "Bash", { command: "pnpm fleet:patch" }), result("t2", "patched 3 boxes"));
  assert.deepEqual(liveBackgroundWork(foreground), { shells: [], monitors: [], agents: [], workflows: [] }, "a foreground call is not background work either");
});

test("a result that names no task id, or a notice for a task never started, changes nothing", () => {
  const unnamed = transcript(call("t1", "Bash", { command: "x", run_in_background: true }), result("t1", "the output, with no id in it"));
  assert.deepEqual(liveBackgroundWork(unnamed), { shells: [], monitors: [], agents: [], workflows: [] });
  assert.deepEqual(liveBackgroundWork(notice("zzz999", "<status>completed</status>\n")), { shells: [], monitors: [], agents: [], workflows: [] });
});

test("the pane's status line counts shells and monitors: `· 1 shell, 1 monitor` is one of each, and a pane with no background work counts none", () => {
  assert.deepEqual(paneBackgroundWork("  ⏵⏵ bypass permissions on · 1 shell, 1 monitor"), { shells: 1, monitors: 1, tasks: 0 }, "POSITIVE: both");
  assert.deepEqual(paneBackgroundWork("  ⏵⏵ bypass permissions on · 2 shells"), { shells: 2, monitors: 0, tasks: 0 }, "shells only");
  assert.deepEqual(paneBackgroundWork("  ⏵⏵ bypass permissions on · 1 monitor"), { shells: 0, monitors: 1, tasks: 0 }, "a monitor only");
  assert.deepEqual(paneBackgroundWork("  ⏵⏵ bypass permissions on (shift+tab to cycle)"), { shells: 0, monitors: 0, tasks: 0 }, "CONTROL: none");
  assert.deepEqual(paneBackgroundWork(""), { shells: 0, monitors: 0, tasks: 0 }, "an empty pane counts none");
});

test("HEY-94: the pane's `N background tasks` is counted, as the lines read on Claude Code 2.1.347 (2026-12-15) show it, and a lone agent's status line counts none", () => {
  assert.deepEqual(paneBackgroundWork("  ⏵⏵ bypass permissions on · 2 background tasks · esc to interrupt"), { shells: 0, monitors: 0, tasks: 2 }, "POSITIVE: a shell and an agent");
  assert.deepEqual(paneBackgroundWork("  ⏵⏵ bypass permissions on · 3 background tasks"), { shells: 0, monitors: 0, tasks: 3 }, "two shells and an agent");
  assert.equal(paneShowsBackground("  ⏵⏵ bypass permissions on · 2 background tasks · esc to interrupt"), true, "POSITIVE: tasks are background work");
  assert.equal(paneShowsBackground("  ⏵⏵ bypass permissions on · 1 shell, 1 monitor"), true, "shells and monitors still are");
  const lone = "  ⏵⏵ bypass permissions on (shift+tab to cycle) · esc to interrupt · ↓ to manage";
  assert.deepEqual(paneBackgroundWork(lone), { shells: 0, monitors: 0, tasks: 0 }, "CONTROL: a lone agent leaves no count, and the transcript is what shows it");
  assert.equal(paneShowsBackground(lone), false, "CONTROL: the lone agent's pane shows none");
  assert.equal(paneShowsBackground(""), false, "an empty pane shows none");
});

test("A11-129: the question a grill run asked is the last text its assistant wrote, and a turn of tool calls only keeps the text before it", () => {
  const transcript = [
    JSON.stringify({ type: "user", message: { content: "Read the brief" } }),
    JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "Q1: editable or read-only?" }] } }),
    JSON.stringify({ type: "user", message: { content: "read-only" } }),
    JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } }] } }),
    "not json",
  ].join("\n");
  assert.equal(lastAssistantText(transcript), "Q1: editable or read-only?", "the tool call after it says no text, so the question stands");
  assert.equal(lastAssistantText(JSON.stringify({ type: "assistant", message: { content: "Q2: which goal?" } })), "Q2: which goal?", "a message that is one string");
  assert.equal(lastAssistantText(""), "", "a transcript with no assistant text says none");
});

/** The epoch ms of the ISO `at`. */
const ms = (at: string) => Date.parse(at);
/** `line`, a transcript record, dated `at`. */
const dated = (line: string, at: string) => JSON.stringify({ ...JSON.parse(line) as object, timestamp: at });
/** Every line of `lines` dated `at`. */
const allDated = (lines: readonly string[], at: string) => lines.map((line) => dated(line, at));

const LAUNCHED = "2026-12-18T10:00:00.000Z";
const NO_WORK = { shells: [], monitors: [], agents: [], workflows: [] };

/** Asserts that the work `live` that `text` launched at LAUNCHED is gone for a process that started a minute later, and live for one inside the slack, before it, or none. */
function assertLiveOnlyFromItsProcess(text: string, live: ReturnType<typeof liveBackgroundWork>): void {
  assert.deepEqual(liveBackgroundWork(text, ms(LAUNCHED) + 60_000), NO_WORK, "a process that started a minute later did not launch it");
  assert.deepEqual(liveBackgroundWork(text, ms(LAUNCHED) + 2_000), live, "CONTROL: inside the slack it stays live");
  assert.deepEqual(liveBackgroundWork(text), live, "CONTROL: with no start time, nothing changes");
  assert.deepEqual(liveBackgroundWork(text, ms(LAUNCHED) - 60_000), live, "CONTROL: a process that started before the launch launched it");
}

test("HEY-182: work launched before the Claude process started is not live: a shell, a Monitor, an agent and a Workflow", () => {
  const launches = [
    { work: allDated(shell("t1", "sh1"), LAUNCHED), live: { ...NO_WORK, shells: ["sh1"] } },
    { work: allDated(monitor("t2", "mo1"), LAUNCHED), live: { ...NO_WORK, monitors: ["mo1"] } },
    { work: allDated([call("a1", "Agent", { prompt: "p" }), result("a1", "Async agent launched successfully. (internal)\nagentId: ag1 (internal ID)")], LAUNCHED), live: { ...NO_WORK, agents: ["ag1"] } },
    { work: allDated([call("w1", "Workflow", { script: "s" }), result("w1", "Workflow launched in background. Task ID: wf1\nYou will be notified.")], LAUNCHED), live: { ...NO_WORK, workflows: ["wf1"] } },
  ];
  for (const { work, live } of launches) assertLiveOnlyFromItsProcess(transcript(...work), live);
});

test("HEY-182: an agent launched before the process started and revived by SendMessage after it is live", () => {
  const launched = allDated([call("a1", "Agent", { prompt: "p" }), result("a1", "Async agent launched successfully. (internal)\nagentId: ag1 (internal ID)")], LAUNCHED);
  const revived = allDated([call("m1", "SendMessage", { to: "ag1", message: "go on" }), result("m1", 'Agent resumed {"resumedAgentId":"ag1"}')], "2026-12-18T10:30:00.000Z");
  assert.deepEqual(liveBackgroundWork(transcript(...launched, ...revived), ms("2026-12-18T10:10:00.000Z")).agents, ["ag1"], "POSITIVE: the new launch is after the start");
  assert.deepEqual(liveBackgroundWork(transcript(...launched), ms("2026-12-18T10:10:00.000Z")).agents, [], "CONTROL: without the revival it is not live");
});

test("HEY-182: a launch record with no timestamp, or one that does not parse, is judged as without a start time", () => {
  const undated = transcript(...shell("t1", "sh1"));
  assert.deepEqual(liveBackgroundWork(undated, ms(LAUNCHED)).shells, ["sh1"], "no timestamp");
  const garbled = transcript(...allDated(shell("t1", "sh1"), "not a time"));
  assert.deepEqual(liveBackgroundWork(garbled, ms(LAUNCHED)).shells, ["sh1"], "a timestamp that does not parse");
});
