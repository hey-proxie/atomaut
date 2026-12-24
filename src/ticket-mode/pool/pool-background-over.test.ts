// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker, the clock and the transcripts are fakes; nothing is spawned
/** HEY-94: the board reads a run's background work from its transcript first, so a wait on a shell that has finished stops reading Waiting. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { liveRuns } from "../claude-account/allowance-fixture.ts";
import { herdrName } from "./pool.ts";
import { ticketDir } from "../ticket-source/ticket-paths.ts";
import { BACKGROUND_GONE, BACKGROUND_GONE_MS } from "../queue/queue-entries-and-outcomes.ts";
import { runStatus, workingNote } from "../board-view/pull-status-and-notes.ts";

const KEY = "NBF-1";
const PANE_ID = "w1:p1";
const GONE_PROMPT = "your background work is gone; check it and carry on";
const SHELL = "b5005kl0z";
const AGENT = "a73566d90b192c058";

/** A pane's bottom lines as Claude Code draws them, its status line counting the `counts` given (`2 background tasks`), or none. */
const pane = (counts = "") => `❯\n────\n  5h ╸─────── 5%\n  ⏵⏵ bypass permissions on${counts ? ` · ${counts}` : ""}`;
/** The status line of a lone background agent, read on Claude Code 2.1.347 on 2026-12-15: no count at all. */
const LONE_AGENT_PANE = "❯\n────\n  ⏵⏵ bypass permissions on (shift+tab to cycle) · esc to interrupt · ↓ to manage";

/** A transcript line for an assistant's call `id` of the tool `name` with `input`, as Claude Code writes it. */
const call = (id: string, name: string, input: Record<string, unknown>) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } });
/** A transcript line for the tool result of call `id`, whose text is `text`. */
const result = (id: string, text: string) => JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: text }] } });
/** The notification that background task `id` completed, as a user message carries it. */
const completed = (id: string) => JSON.stringify({ type: "user", message: { role: "user", content: `<task-notification>\n<task-id>${id}</task-id>\n<status>completed</status>\n</task-notification>` } });

/** A background shell the worker started. */
const shellStarted = [
  call("t1", "Bash", { command: "npm run check:changed", run_in_background: true }),
  result("t1", `Command running in background with ID: ${SHELL}. Output is being written to: /tmp/tasks/${SHELL}.output. You will be notified when it completes.`),
];
/** A background agent the worker started. */
const agentStarted = [
  call("a1", "Agent", { description: "Review the diff", subagent_type: "general-purpose", prompt: "Find every behaviour the diff changes." }),
  result("a1", `Async agent launched successfully. (This tool result is internal metadata.)\nagentId: ${AGENT} (internal ID - do not mention to user.)\nThe agent is working in the background.`),
];

type Idle = Readonly<{
  /** What the worker's transcript holds, or null for a session whose transcript was never written. */
  transcript: readonly string[] | null;
  /** What the pane shows. */
  screen: string;
  /** What the note names it waits on (an undeclared wait), or nothing. */
  waitingOn?: string;
}>;

/** What the worker's note names it waits on. */
const WAITING_ON = `background shell ${SHELL} (npm run check:changed)`;

test("HEY-94: an undeclared wait whose transcript shows its shell ended is stalled after BACKGROUND_GONE_MS", async () => {
  const run = await idleWith({ transcript: [...shellStarted, completed(SHELL)], screen: pane(), waitingOn: WAITING_ON });
  assert.deepEqual([run.note()?.waiting, runStatus(run.entry(KEY))], [true, "waiting"], "the first read: Waiting, inside the grace");
  await run.advance(BACKGROUND_GONE_MS - 1);
  assert.deepEqual([run.note()?.waiting, run.note()?.stalled, run.gonePrompts().length], [true, undefined, 0], "one millisecond short of the grace: still Waiting, not prompted");
  await run.advance(1);
  await run.advance(0);
  assert.deepEqual([run.note()?.stalled, run.note()?.stallReason, run.note()?.waiting], [true, BACKGROUND_GONE, undefined], "POSITIVE: Stalled, background work gone, no longer waiting");
  assert.equal(workingNote(run.entry(KEY))?.text, `Stalled: background work gone since it said: the check is running`, "the card says so");
  assert.equal(runStatus(run.entry(KEY)), "working", "In progress, not Waiting");
  assert.equal(run.entry(KEY).phase, "running", "a stall ends nothing");
  assert.equal(run.gonePrompts().length, 1, "the worker is prompted once, and not again by the passes after it");
});

test("HEY-94: CONTROL: the same run whose transcript shows the shell still running stays Waiting past BACKGROUND_GONE_MS and is not prompted", async () => {
  const run = await idleWith({ transcript: shellStarted, screen: pane(), waitingOn: WAITING_ON });
  await run.advance(BACKGROUND_GONE_MS * 3);
  assert.deepEqual([run.note()?.waiting, run.note()?.stalled, runStatus(run.entry(KEY))], [true, undefined, "waiting"], "Waiting on its shell");
  assert.equal(run.prompts().length, 0, "not prompted");
});

/** Asserts that a run waiting on a lone background agent, named in its note as `waitingOn` or not, stays Waiting well past BACKGROUND_GONE_MS and is not prompted. */
async function assertWaitsOnAgent(waitingOn: string | undefined): Promise<void> {
  const run = await idleWith({ transcript: agentStarted, screen: LONE_AGENT_PANE, ...(waitingOn === undefined ? {} : { waitingOn }) });
  await run.advance(BACKGROUND_GONE_MS * 3);
  assert.deepEqual([run.note()?.waiting, run.note()?.stalled, runStatus(run.entry(KEY))], [true, undefined, "waiting"], `Waiting on its agent (waitingOn: ${waitingOn ?? "none"})`);
  assert.equal(run.prompts().length, 0, "not prompted");
}

/** NBF-1 wrote `working` (naming `waitingOn`, when given) and went idle with `transcript` on disk and `screen` on its pane, and the board made its first pass. */
async function idleWith({ transcript, screen, waitingOn }: Idle) {
  const run = await liveRuns([KEY], 1);
  if (transcript === null) rmSync(join(run.root, "transcripts", "-ticket-folder", `session-${herdrName(KEY)}.jsonl`));
  else run.write(KEY, `${transcript.join("\n")}\n`);
  const outcome = join(ticketDir(run.settings, KEY), "outcome.json");
  writeFileSync(outcome, JSON.stringify({ kind: "working", reason: "the check is running", ...(waitingOn === undefined ? {} : { waitingOn }) }));
  utimesSync(outcome, new Date(run.now()), new Date(run.now()));
  run.herdr.screens.set(PANE_ID, screen);
  run.status(KEY, "idle");
  await run.advance(0);
  const note = () => run.entry(KEY).working;
  const gonePrompts = () => run.prompts().filter((args) => args.at(-1) === GONE_PROMPT);
  return { ...run, note, gonePrompts };
}

test("HEY-94: CONTROL: a run whose transcript shows its background agent running and whose pane counts none stays Waiting, with a note that names a job or none", async () => {
  await assertWaitsOnAgent(WAITING_ON);
  await assertWaitsOnAgent(undefined);
});

test("HEY-94: CONTROL: with no transcript found, a pane with no count keeps today's behaviour: Waiting until the deadline for a named job, and Stalled for a note that names none", async () => {
  const named = await idleWith({ transcript: null, screen: pane(), waitingOn: WAITING_ON });
  await named.advance(BACKGROUND_GONE_MS * 3);
  assert.deepEqual([named.note()?.waiting, named.note()?.stalled, named.gonePrompts().length], [true, undefined, 1], "a named job: Waiting inside its deadline, and told once its background work is gone, as A11-236 and A11-85 have it");
  const unnamed = await idleWith({ transcript: null, screen: pane() });
  await unnamed.advance(BACKGROUND_GONE_MS);
  assert.deepEqual([unnamed.note()?.stalled, unnamed.note()?.stallReason, unnamed.gonePrompts().length], [true, BACKGROUND_GONE, 1], "no job named: the pane's A11-85 rule stalls it and prompts it once");
});

test("HEY-94: a pane that counts `2 background tasks` is background work for the board's fallback, and a transcript that shows none outranks a pane that counts some", async () => {
  const fallback = await idleWith({ transcript: null, screen: pane("2 background tasks") });
  await fallback.advance(BACKGROUND_GONE_MS * 3);
  assert.deepEqual([fallback.note()?.waiting, fallback.note()?.stalled, fallback.prompts().length], [true, undefined, 0], "POSITIVE: the pane's tasks read as live, not as nothing running");
  const stale = await idleWith({ transcript: [...shellStarted, completed(SHELL)], screen: pane("2 background tasks") });
  await stale.advance(BACKGROUND_GONE_MS);
  assert.deepEqual([stale.note()?.stalled, stale.note()?.stallReason, stale.gonePrompts().length], [true, BACKGROUND_GONE, 1], "a transcript that shows the work ended is read before the pane");
});
