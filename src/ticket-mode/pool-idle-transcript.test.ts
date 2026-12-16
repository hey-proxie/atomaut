// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker, the clock and the transcripts are fakes; nothing is spawned
/** HEY-126: the idle watch reads a run's background work from its transcript first, as the stall watch and the card do, and a transcript's live work counts only until the run's wait deadline. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { liveRuns, MIN } from "./allowance-fixture.ts";
import { herdrName } from "./pool.ts";
import { ticketDir } from "./ticket-paths.ts";
import { IDLE_RESUME_MS, RESUME_PROMPT, transcriptLiveUntil } from "./pool-resume.ts";
import { BACKGROUND_WAIT_MS } from "./board-view/wait-deadline.ts";
import { logOf } from "./queue/run-log.ts";
import { replace } from "./queue/queue-entries-and-outcomes.ts";
import { withoutKeys } from "../lib/without-keys.ts";

const KEY = "NBF-1";
const PANE_ID = "w1:p1";
const SHELL = "b5005kl0z";
const AGENT = "a73566d90b192c058";

/** The status line of a lone background agent, read on Claude Code 2.1.347 on 2026-12-15: no count at all. */
const LONE_AGENT_PANE = "❯\n────\n  ⏵⏵ bypass permissions on (shift+tab to cycle) · esc to interrupt · ↓ to manage";
const ONE_SHELL_PANE = "❯\n────\n  ⏵⏵ bypass permissions on · 1 shell";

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
const agentEnded = [...agentStarted, completed(AGENT)];

type Run = Awaited<ReturnType<typeof liveRuns>>;

const writeTranscript = (run: Run, lines: readonly string[]) => run.write(KEY, `${lines.join("\n")}\n`);

/** The prompts of the board that resume `run`. */
const resumes = (run: Run) => run.prompts().filter((args) => args[3] === "prompt" && String(args.at(-1)).startsWith(RESUME_PROMPT));

/** Make `passes` passes of the board over `run`, a minute apart. */
async function minutes(run: Run, passes: number) {
  for (let i = 0; i < passes; i += 1) await run.advance(MIN);
}

/** Whether the board replaced the agent of `run` with a fresh one. */
const replaced = (run: Run) => logOf(run.store.get(), KEY).some((event) => event.kind === "requeued" && event.why === "fallback");

/** NBF-1 whose one resume is spent: it sat idle with its agent ended and was sent the resume prompt. */
async function resumedOnce() {
  const run = await idleOnNote(agentEnded);
  await run.advance(IDLE_RESUME_MS);
  assert.equal(resumes(run).length, 1, "the run's one resume");
  return run;
}

/** NBF-1 wrote `working` with no declared wait, ending at `untilIn` from now when given, and went idle with `transcript` and `screen`; the board made its first pass. */
async function idleOnNote(transcript: readonly string[], { screen = LONE_AGENT_PANE, untilIn }: Readonly<{ screen?: string; untilIn?: number }> = {}) {
  const run = await unwritten(transcript, screen);
  const outcome = join(ticketDir(run.settings, KEY), "outcome.json");
  const until = untilIn === undefined ? {} : { until: new Date(run.now() + untilIn).toISOString() };
  writeFileSync(outcome, JSON.stringify({ kind: "working", reason: "the review runs", ...until }));
  utimesSync(outcome, new Date(run.now()), new Date(run.now()));
  await run.advance(0);
  return run;
}

/** NBF-1 idle with `transcript`, `screen` and no outcome file, never seen working by the board, which made its first pass. A run SEEN working is ended by the no-outcome rule before the idle watch. */
async function idleWithNoOutcome(transcript: readonly string[], screen = LONE_AGENT_PANE) {
  const run = await unwritten(transcript, screen);
  run.store.set(replace(run.store.get(), KEY, (entry) => withoutKeys(entry, "seenWorking")));
  await run.advance(0);
  return run;
}

/** NBF-1 with `transcript` on disk and `screen` on its pane, its agent idle and no outcome file yet; no pass made. */
async function unwritten(transcript: readonly string[], screen: string) {
  const run = await liveRuns([KEY], 1);
  writeTranscript(run, transcript);
  run.herdr.screens.set(PANE_ID, screen);
  run.status(KEY, "idle");
  return run;
}

test("HEY-126: a run waiting on a lone background agent is not idle: no resume prompt, still running, marked as waiting on background work", async () => {
  const run = await idleOnNote(agentStarted);
  await minutes(run, 25);
  assert.deepEqual([resumes(run).length, run.entry(KEY).phase, run.entry(KEY).idleBackground], [0, "running", true]);
});

test("HEY-126: CONTROL: the same run whose agent has ended is sent the resume prompt once it has sat idle for IDLE_RESUME_MS", async () => {
  const run = await idleOnNote(agentEnded);
  await run.advance(IDLE_RESUME_MS - 1);
  assert.equal(resumes(run).length, 0, "not before ten minutes");
  await run.advance(1);
  assert.deepEqual(resumes(run).map((args) => args.at(-1)), [RESUME_PROMPT]);
});

test("HEY-126: a run already resumed that waits on a lone background agent is not given a fresh agent, which would kill it, nor handed to a person", async () => {
  const run = await resumedOnce();
  writeTranscript(run, agentStarted);
  await run.advance(IDLE_RESUME_MS);
  await minutes(run, 5);
  assert.deepEqual([replaced(run), run.entry(KEY).phase, run.entry(KEY).outcome, resumes(run).length], [false, "running", undefined, 1]);
});

test("HEY-126: CONTROL: a run already resumed whose agent has ended is given a fresh agent IDLE_RESUME_MS later", async () => {
  const run = await resumedOnce();
  await run.advance(IDLE_RESUME_MS);
  assert.equal(replaced(run), true);
});

test("HEY-126: a transcript still live at the note's `until` holds nothing past it: the one wake at the deadline, and no resume beside or after it", async () => {
  const run = await idleOnNote(agentStarted, { untilIn: 20 * MIN });
  await minutes(run, 19);
  assert.equal(run.prompts().length, 0, "inside its wait, nothing is sent");
  await run.advance(MIN);
  assert.deepEqual([run.prompts().length, resumes(run).length], [1, 0], "the late wake alone");
  await minutes(run, 30);
  assert.deepEqual([run.prompts().length, resumes(run).length], [1, 0], "the idle watch sends nothing more");
});

test("HEY-126: CONTROL: the same note with an ended agent is resumed inside its `until`: the transcript is what held it", async () => {
  const run = await idleOnNote(agentEnded, { untilIn: 20 * MIN });
  await minutes(run, 10);
  assert.equal(resumes(run).length, 1);
});

test("HEY-126: a run with no outcome file holds on a live transcript for BACKGROUND_WAIT_MS of its idle clock, and is resumed once that has passed", async () => {
  const run = await idleWithNoOutcome(agentStarted);
  await run.advance(BACKGROUND_WAIT_MS - 1);
  assert.deepEqual([resumes(run).length, run.entry(KEY).idleBackground], [0, true], "held inside the bound");
  await run.advance(1);
  assert.deepEqual([resumes(run).length, run.entry(KEY).idleBackground, run.entry(KEY).phase], [1, undefined, "running"]);
});

test("HEY-126: CONTROL: past the bound the pane decides, so a shell it still counts keeps the run waiting", async () => {
  const run = await idleWithNoOutcome(shellStarted, ONE_SHELL_PANE);
  await run.advance(BACKGROUND_WAIT_MS + IDLE_RESUME_MS);
  assert.deepEqual([resumes(run).length, run.entry(KEY).idleBackground, run.entry(KEY).phase], [0, true, "running"]);
});

test("HEY-126: a transcript that shows every start ended outranks a pane that counts a shell, as it does for the card", async () => {
  const run = await idleOnNote([...shellStarted, completed(SHELL)], { screen: ONE_SHELL_PANE });
  await run.advance(IDLE_RESUME_MS);
  assert.equal(resumes(run).length, 1);
});

test("HEY-126: CONTROL: with no transcript found, a pane that counts a shell keeps the run waiting", async () => {
  const run = await idleOnNote(shellStarted, { screen: ONE_SHELL_PANE });
  rmSync(join(run.root, "transcripts", "-ticket-folder", `session-${herdrName(KEY)}.jsonl`));
  await minutes(run, 25);
  assert.deepEqual([resumes(run).length, run.entry(KEY).idleBackground], [0, true]);
});

test("HEY-126: a transcript's live work counts until the note's `until`, else BACKGROUND_WAIT_MS after the note, else after the idle clock, and is unbounded before there is a clock", () => {
  const at = 1_000;
  const note = { reason: "r", at };
  assert.equal(transcriptLiveUntil({ working: { ...note, until: 5_000 }, idleSince: 9 }), 5_000);
  assert.equal(transcriptLiveUntil({ working: note, idleSince: 9 }), at + BACKGROUND_WAIT_MS);
  assert.equal(transcriptLiveUntil({ idleSince: 2_000 }), 2_000 + BACKGROUND_WAIT_MS);
  assert.equal(transcriptLiveUntil({}), Number.POSITIVE_INFINITY);
});
