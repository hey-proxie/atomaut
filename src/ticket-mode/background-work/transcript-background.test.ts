// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the transcripts are fixtures in a temporary folder; nothing is read from the machine
/** HEY-94: the board reads a run's background work from its transcript, once per change of the file. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { PaneClaudeStart } from "../run-environment/claude-process-start.types.ts";
import { transcriptBackground } from "./transcript-background.ts";
import type { ClaudeStartReader } from "./transcript-background.types.ts";

/** A transcript line for an assistant's call `id` of the tool `name` with `input`, as Claude Code writes it. */
const call = (id: string, name: string, input: Record<string, unknown>) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } });
/** A transcript line for the tool result of call `id`, whose text is `text`. */
const result = (id: string, text: string) => JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: text }] } });
/** The `<task-notification>` of task `id` that says it completed, as a user message carries it. */
const completed = (id: string) => JSON.stringify({ type: "user", message: { role: "user", content: `<task-notification>\n<task-id>${id}</task-id>\n<status>completed</status>\n</task-notification>` } });

/** A background shell the session started: the call and the result that names `taskId`. */
const shell = (taskId: string) => [
  call("t1", "Bash", { command: "npm run check:changed", run_in_background: true }),
  result("t1", `Command running in background with ID: ${taskId}. Output is being written to: /tmp/tasks/${taskId}.output. You will be notified when it completes.`),
];
/** A background agent the session started, with HEY-93's launch result, naming it `agentId`. */
const agent = (agentId: string) => [
  call("a1", "Agent", { description: "Review the diff", subagent_type: "general-purpose", prompt: "Find every behaviour the diff changes." }),
  result("a1", `Async agent launched successfully. (This tool result is internal metadata.)\nagentId: ${agentId} (internal ID - do not mention to user.)\nThe agent is working in the background.`),
];

/** A Workflow the session launched in the background, naming it `wf1abc`. */
const workflow = () => [
  call("w1", "Workflow", { script: "export const meta = {}" }),
  result("w1", `Workflow launched in background. Task ID: wf1abc\nYou will be notified when it completes.`),
];
/** A Skill forked into the background: its launch answer, with the `agentId` Claude Code records beside it. */
const backgroundSkill = (agentId: string) => [
  call("s1", "Skill", { skill: "bgprobe" }),
  JSON.stringify({ type: "user", toolUseResult: { success: true, commandName: "bgprobe", status: "forked", agentId }, message: { content: [{ type: "tool_result", tool_use_id: "s1", content: 'Skill "bgprobe" launched (forked execution, running in the background).' }] } }),
];

const run = { workspace: "w1" } as unknown as Entry;

/** A pool whose panes' Claude processes started as `starts` gives, counting each ask, over the transcript of `session`. */
function poolStartingAt(session: string, starts: ClaudeStartReader) {
  const pool = poolWith({ w1: session });
  const asked: string[] = [];
  const paneClaudeStart: PaneClaudeStart = (pane) => { asked.push(pane); return starts(); };
  return { ...pool, ctx: Object.assign(pool.ctx, { paneClaudeStart }), asked };
}

/** A pool context that holds only what the reader asks of it: the `sessions` by workspace, where the transcripts are, and a clock. */
function poolWith(sessions: Record<string, string>) {
  const transcripts = temporaryDirectory("transcript-background-");
  const project = join(transcripts, "-ticket-folder");
  mkdirSync(project, { recursive: true });
  const context = { claudeSessions: new Map(Object.entries(sessions)), transcripts, now: () => 1_000 } as unknown as PoolContext;
  const fileOf = (session: string) => join(project, `${session}.jsonl`);
  const write = (session: string, text: string, mtime: number) => {
    writeFileSync(fileOf(session), text);
    utimesSync(fileOf(session), new Date(mtime), new Date(mtime));
  };
  return { ctx: context, write, fileOf };
}

test("a transcript that shows a shell or an agent still running is live, and one that shows every start ended is over", async () => {
  const { ctx, write } = poolWith({ w1: "s-shell" });
  write("s-shell", shell("b5005kl0z").join("\n"), 10_000);
  assert.equal(await transcriptBackground(ctx, run), "live", "POSITIVE: a shell with no ending");
  const other = poolWith({ w1: "s-agent" });
  other.write("s-agent", agent("a73566d90b192c058").join("\n"), 10_000);
  assert.equal(await transcriptBackground(other.ctx, run), "live", "POSITIVE: a lone agent, which the pane cannot show");
  const ended = poolWith({ w1: "s-ended" });
  ended.write("s-ended", [...shell("b5005kl0z"), completed("b5005kl0z")].join("\n"), 10_000);
  assert.equal(await transcriptBackground(ended.ctx, run), "over", "CONTROL: the shell's completion ends it");
  const none = poolWith({ w1: "s-none" });
  none.write("s-none", call("t9", "Bash", { command: "ls" }), 10_000);
  assert.equal(await transcriptBackground(none.ctx, run), "over", "CONTROL: a transcript with no background work is over, not unknown");
});

test("HEY-148: a transcript that shows only a Workflow run or a background skill still running is live, and over once its notice ends it", async () => {
  const flow = poolWith({ w1: "s-flow" });
  flow.write("s-flow", workflow().join("\n"), 10_000);
  assert.equal(await transcriptBackground(flow.ctx, run), "live", "POSITIVE: a lone Workflow run, which the pane cannot show");
  const skill = poolWith({ w1: "s-skill" });
  skill.write("s-skill", backgroundSkill("a3c3b3e4f4d0377a5").join("\n"), 10_000);
  assert.equal(await transcriptBackground(skill.ctx, run), "live", "POSITIVE: a lone background skill");
  const ended = poolWith({ w1: "s-ended" });
  ended.write("s-ended", [...workflow(), completed("wf1abc")].join("\n"), 10_000);
  assert.equal(await transcriptBackground(ended.ctx, run), "over", "CONTROL: the Workflow's completion ends it");
});

test("a run with no session, a session with no transcript, and a transcript that cannot be read answer null", async () => {
  const { ctx, write } = poolWith({ w1: "s-1" });
  assert.equal(await transcriptBackground(ctx, { workspace: "w9" } as unknown as Entry), null, "no session for the workspace");
  assert.equal(await transcriptBackground(ctx, { workspace: undefined } as unknown as Entry), null, "a run with no workspace");
  assert.equal(await transcriptBackground(ctx, run), null, "a session whose transcript is not on disk");
  write("s-1", shell("b1").join("\n"), 10_000);
  assert.equal(await transcriptBackground(poolWith({ w1: "s-1" }).ctx, run), null, "a session whose transcript is in another pool's folder");
  const gone = poolWith({ w1: "s-2" });
  gone.write("s-2", shell("b2").join("\n"), 10_000);
  assert.equal(await transcriptBackground(gone.ctx, run), "live", "POSITIVE: read while it is there");
  rmSync(gone.fileOf("s-2"));
  assert.equal(await transcriptBackground(gone.ctx, run), null, "CONTROL: the file removed after it was found says nothing, and throws nothing");
});

test("a transcript is read again only when its size or its time changed", async () => {
  const { ctx, write } = poolWith({ w1: "s-1" });
  const ending = completed("b5005kl0z");
  const base = shell("b5005kl0z").join("\n");
  const sameLengthAsEnding = "x".repeat(ending.length);
  write("s-1", `${base}\n${sameLengthAsEnding}`, 10_000);
  assert.equal(await transcriptBackground(ctx, run), "live", "POSITIVE: the first read");
  write("s-1", `${base}\n${ending}`, 10_000);
  assert.equal(await transcriptBackground(ctx, run), "live", "the same size and time: not read again, so the ending is not seen");
  write("s-1", `${base}\n${ending}`, 20_000);
  assert.equal(await transcriptBackground(ctx, run), "over", "a new time: read again");
  write("s-1", `${base}\n${ending}\n${shell("b2").join("\n")}`, 20_000);
  assert.equal(await transcriptBackground(ctx, run), "live", "a new size at the same time: read again, and the shell started since is live");
});

/** `lines` of a transcript, each dated `LAUNCHED_AT`. */
const datedAt = (lines: readonly string[]) => lines.map((line) => JSON.stringify({ ...(JSON.parse(line) as object), timestamp: LAUNCHED_AT })).join("\n");

const onPane = { workspace: "w1", pane: "w1:p1" } as unknown as Entry;
const LAUNCHED_AT = "2026-12-18T10:00:00.000Z";
const HOUR_LATER = Date.parse(LAUNCHED_AT) + 3_600_000;

test("HEY-182: a shell launched before its pane's Claude process started reads over, and live when the start cannot be read", async () => {
  const gone = poolStartingAt("s-1", () => HOUR_LATER);
  gone.write("s-1", datedAt(shell("b5005kl0z")), 10_000);
  assert.equal(await transcriptBackground(gone.ctx, onPane), "over", "POSITIVE: the process that launched it is gone");
  const unreadable = poolStartingAt("s-2", () => null);
  unreadable.write("s-2", datedAt(shell("b5005kl0z")), 10_000);
  assert.equal(await transcriptBackground(unreadable.ctx, onPane), "live", "CONTROL: no start time, no change");
  const noSeam = poolWith({ w1: "s-3" });
  noSeam.write("s-3", datedAt(shell("b5005kl0z")), 10_000);
  assert.equal(await transcriptBackground(noSeam.ctx, onPane), "live", "CONTROL: a context with no seam");
  const noPane = poolStartingAt("s-4", () => HOUR_LATER);
  noPane.write("s-4", datedAt(shell("b5005kl0z")), 10_000);
  assert.deepEqual([await transcriptBackground(noPane.ctx, run), noPane.asked], ["over", ["w1:p1"]], "a record with no pane is read at its workspace's root pane");
});

test("HEY-182: a transcript with no live work never asks for the process start", async () => {
  const pool = poolStartingAt("s-1", () => HOUR_LATER);
  pool.write("s-1", datedAt([...shell("b5005kl0z"), completed("b5005kl0z")]), 10_000);
  assert.equal(await transcriptBackground(pool.ctx, onPane), "over");
  assert.deepEqual(pool.asked, []);
});

test("HEY-182: a new process start judges the file again, and an unchanged one does not read it", async () => {
  const launched = Date.parse(LAUNCHED_AT);
  let start: number | null = launched - 60_000;
  const pool = poolStartingAt("s-1", () => start);
  const running = datedAt(shell("b5005kl0z"));
  const ended = `${running}\n${completed("b5005kl0z")}`;
  pool.write("s-1", `${running}\n${"x".repeat(ended.length - running.length - 1)}`, 10_000);
  assert.equal(await transcriptBackground(pool.ctx, onPane), "live", "POSITIVE: started before the launch");
  pool.write("s-1", ended, 10_000);
  assert.equal(await transcriptBackground(pool.ctx, onPane), "live", "the same file and the same start: not read again, so the ending is not seen");
  start = launched - 30_000;
  assert.equal(await transcriptBackground(pool.ctx, onPane), "over", "another start: read again, and the ending is seen");
  start = HOUR_LATER;
  assert.equal(await transcriptBackground(pool.ctx, onPane), "over", "a reseat after it: still over");
});
