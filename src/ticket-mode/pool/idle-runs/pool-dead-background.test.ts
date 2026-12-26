// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker, the clock and the transcripts are fakes; nothing is spawned
/** HEY-182: background work the transcript shows as live but that an earlier Claude process launched is over, so the idle watch resumes the run instead of waiting for the deadline. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { liveRuns } from "../../claude-account/allowance-fixture.ts";
import { IDLE_RESUME_MS } from "../../pool-resume/pool-resume.ts";
import { RESUME_PROMPT } from "../../pool-resume/resume-prompt.ts";
import { runStatus } from "../../board-view/pull-status-and-notes.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import { ONE_SHELL_PANE, shellStarted } from "../../background-work/background-transcript-fixture.ts";

const KEY = "NBF-1";
const PANE_ID = "w1:p1";
const HOUR = 3_600_000;

/** The prompts of the board that resume `run`. */
const resumes = (run: Awaited<ReturnType<typeof liveRuns>>) => run.prompts().filter((arguments_) => arguments_[3] === "prompt" && String(arguments_.at(-1)).startsWith(RESUME_PROMPT));

/** NBF-1 idle with a shell launched an hour ago, its pane counting it, and its Claude process started `processAgo` ago (or unreadable), the board's first pass made. */
async function idleWithShell(processAgo: number | null) {
  const run = await liveRuns([KEY], 1);
  const launched = new Date(run.now() - HOUR).toISOString();
  run.write(KEY, `${shellStarted.map((line) => JSON.stringify({ ...(JSON.parse(line) as object), timestamp: launched })).join("\n")}\n`);
  if (processAgo !== null) run.claudeStarts.set(PANE_ID, run.now() - processAgo);
  const outcome = join(ticketDirectory(run.settings, KEY), "outcome.json");
  writeFileSync(outcome, JSON.stringify({ kind: "working", reason: "the check is running" }));
  utimesSync(outcome, new Date(run.now()), new Date(run.now()));
  run.herdr.screens.set(PANE_ID, ONE_SHELL_PANE);
  run.status(KEY, "idle");
  await run.advance(0);
  return run;
}

test("HEY-182: a shell launched before the pane's Claude process started is over: the run is resumed after IDLE_RESUME_MS, and the card does not say Waiting", async () => {
  const run = await idleWithShell(10 * 60_000);
  await run.advance(IDLE_RESUME_MS - 1);
  assert.equal(resumes(run).length, 0, "not before IDLE_RESUME_MS");
  await run.advance(1);
  assert.deepEqual([resumes(run).length, run.entry(KEY).idleBackground, runStatus(run.entry(KEY))], [1, undefined, "working"], "POSITIVE: resumed, not Waiting");
});

test("HEY-182: CONTROL: the same run whose process start cannot be read still waits, as HEY-126 pins", async () => {
  const run = await idleWithShell(null);
  await run.advance(IDLE_RESUME_MS * 3);
  assert.deepEqual([resumes(run).length, run.entry(KEY).idleBackground, runStatus(run.entry(KEY))], [0, true, "waiting"], "held while the transcript says live");
});
