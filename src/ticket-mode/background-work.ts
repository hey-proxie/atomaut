/**
 * @file A leaf of ticket mode, run by no command: the background work a worker's session has running, read from its transcript (the stop hook, and the
 * board's {@link ./transcript-background.ts}) or its pane (the board's fallback, when no transcript is found). PURE.
 *
 * CLAUDE CODE WAKES A SESSION ONLY FOR WORK IT STARTED ITSELF: a Bash call with `run_in_background` or one it moved to the background, a Monitor, a
 * background agent, a Workflow run, or a skill forked into the background (a subagent). A process the worker detached on its own (`nohup`, `&`, `setsid`,
 * a unit) wakes nothing when it ends, which is the A11-31 case, so it is not counted here (the control test pins it).
 *
 * BACKGROUND WORK ENDS WITH THE CLAUDE PROCESS THAT STARTED IT. A host boot, a herdr restart or a reseat replaces that process, and the work dies with it, often
 * with no end notice in the transcript. A caller that knows when the current process started passes it, and work launched before it is not live (HEY-182).
 */

/** How long before the process's start a launch may be recorded and still count as live: the wall clock and the tick-based start time disagree by about this much. */
export const PROCESS_START_SLACK_MS = 5_000;

/** The background work a transcript shows as started and not yet ended: the ids of its shells, monitors, agents and Workflow runs, in the order they started. */
export type LiveBackgroundWork = Readonly<{ shells: readonly string[]; monitors: readonly string[]; agents: readonly string[]; workflows: readonly string[] }>;

/** How many pieces of background work `work` holds, of every kind: the one count the stop hook and the board both read, so a kind added later is in both. */
export function liveCount(work: LiveBackgroundWork): number {
  return work.shells.length + work.monitors.length + work.agents.length + work.workflows.length;
}

/**
 * The background work a pane's status line counts: `· 1 shell, 1 monitor`, or `· 2 background tasks` once an agent runs beside a shell, which does not say
 * the kinds (`tasks`). Zero for each kind the line does not show.
 */
export type PaneBackgroundWork = Readonly<{ shells: number; monitors: number; tasks: number }>;

type Kind = "shell" | "monitor" | "agent" | "workflow";

/** What a call was answered with: the result's text, and the fields Claude Code records beside it (`toolUseResult`). */
type Answer = Readonly<{ text: string; fields: unknown }>;

/** A tool whose call can leave background work running: the kind of work, and where its answer names the work's id. `revives`: the id may be one that ended. */
type Launcher = Readonly<{ kind: Kind; idIn: (answer: Answer) => string | undefined; revives?: true }>;

/** The id an answer's text prints where `pattern` captures it. */
const printed = (pattern: RegExp) => ({ text }: Answer) => pattern.exec(text)?.[1];

/** The id an answer's recorded `fields` name under `key`. */
const recorded = (key: string) => ({ fields }: Answer): string | undefined => {
  const id = (fields as Record<string, unknown> | null | undefined)?.[key];
  return typeof id === "string" ? id : undefined;
};

/** The id of a Bash call's shell, as the answer's recorded `fields` name it. */
const recordedShell = recorded("backgroundTaskId");

/** The `agentId` of a forked skill, as the answer's recorded `fields` name it. */
const recordedAgent = recorded("agentId");

/** A Bash call that did not ask for the background and was moved there. Only the field says so: the output can print any words, before or after. */
const MOVED_SHELL: Launcher = { kind: "shell", idIn: recordedShell };

const printedShell = printed(/Command running in background with ID: ([\w-]+)/);

/** A Bash call with `run_in_background`. */
const BACKGROUND_SHELL: Launcher = { kind: "shell", idIn: (answer) => recordedShell(answer) ?? printedShell(answer) };

/** An Agent call's input does not say whether it runs in the background (they do by default), so only its result tells: anchored, as a report can QUOTE a launch. */
const AGENT: Launcher = { kind: "agent", idIn: printed(/^Async agent launched successfully[\s\S]*?\bagentId: ([\w-]+)/) };

/** A Workflow call: only its answer tells whether it ran, anchored, as a report can QUOTE a launch (a script's syntax error launches nothing). A remote run notifies the session too. */
const WORKFLOW: Launcher = { kind: "workflow", idIn: printed(/^Workflow launched (?:in background|in a remote CCR session)\. Task ID: ([\w-]+)/) };

/**
 * A Skill call forked into the background runs as a subagent, so it counts as an agent, under the `agentId` Claude Code records. The text says it is in the background:
 * a foreground fork records an `agentId` too, and an inline skill none, so the record alone is not enough.
 */
const BACKGROUND_SKILL: Launcher = { kind: "agent", idIn: (answer) => /^Skill "[^"]*" launched \(forked execution, running in the background\)/.test(answer.text) ? recordedAgent(answer) : undefined };

/** A message to a finished agent starts it again, under the same id. */
const RESUMED_AGENT: Launcher = { kind: "agent", idIn: printed(/"resumedAgentId":"([\w-]+)"/), revives: true };

/** By tool name, for a call whose input asks for nothing else. `Task` is the Agent tool's earlier name. */
const LAUNCHERS: ReadonlyMap<unknown, Launcher> = new Map([
  ["Bash", MOVED_SHELL],
  ["Monitor", { kind: "monitor", idIn: printed(/Monitor started \(task ([\w-]+)/) }],
  ["Agent", AGENT],
  ["Task", AGENT],
  ["SendMessage", RESUMED_AGENT],
  ["Workflow", WORKFLOW],
  ["Skill", BACKGROUND_SKILL],
]);

/** What the lines read so far say: the calls awaiting a result, the work started and when its launch was recorded (when the record says),  the ids ended, and the notices already counted. */
type Tally = Readonly<{ pending: Map<string, Launcher>; started: Map<string, Kind>; launchedAt: Map<string, number>; ended: Set<string>; notices: Set<string> }>;

/**
 * The background work a session's `transcript` shows as live. A shell is a Bash call with `run_in_background` answered `Command running in background
 * with ID: <id>`, or any Bash call whose record has a `backgroundTaskId` (Claude Code moved it there); a monitor is a Monitor answered
 * `Monitor started (task <id>, ...`; an agent is an Agent call answered `Async agent launched successfully ... agentId: <id>`, or a SendMessage
 * answered with the `resumedAgentId` it started again, or a Skill answered `Skill "<name>" launched (forked execution, running in the background)` with the
 * `agentId` recorded beside it; a workflow is a Workflow call answered `Workflow launched in background. Task ID: <id>` (or `... in a remote CCR session.`).
 * Each ends on its `<task-notification>` (in a user message or a queue operation) with a `<status>` of completed, failed, killed or stopped, or an expiry
 * notice (a Monitor that ran out of time), or on a TaskStop call naming its id. A notification with no status and no expiry is an event of a running monitor,
 * and ends nothing.
 *
 * With `startedAt`, the epoch ms when the Claude process that now holds the session started, work whose launch record is dated more than
 * {@link PROCESS_START_SLACK_MS} before it is not live: it belonged to a process that is gone. A launch record with no readable `timestamp` is judged
 * as without `startedAt`, and a SendMessage that revives an agent after the start is a new launch.
 */
export function liveBackgroundWork(transcript: string, startedAt?: number): LiveBackgroundWork {
  const tally: Tally = { pending: new Map(), started: new Map(), launchedAt: new Map(), ended: new Set(), notices: new Set() };
  for (const record of recordsOf(transcript)) readRecord(record, tally);
  return liveIn(tally, startedAt);
}

/** Each line of `transcript` that is a JSON record. */
function recordsOf(transcript: string): Record<string, unknown>[] {
  return transcript.split("\n").map(recordOf).filter((record) => record !== null);
}

/** Adds what one `record` says to the `tally`. */
function readRecord(record: Record<string, unknown>, tally: Tally): void {
  for (const block of blocksOf(record, "assistant")) readCall(block, tally);
  for (const block of blocksOf(record, "user")) readResult(block, record, tally);
  readNotice(record, tally);
}

/** The content blocks of a `record` of `type`, or none for any other record. */
function blocksOf(record: Record<string, unknown>, type: "assistant" | "user"): readonly Record<string, unknown>[] {
  const content = contentOf(record);
  return record.type === type && Array.isArray(content) ? content as Record<string, unknown>[] : [];
}

/** The content of a `record`'s message. */
function contentOf(record: Record<string, unknown>): unknown {
  return (record.message as { content?: unknown } | undefined)?.content;
}

/** An assistant's `block`: a tool call that can start background work awaits its result, and a TaskStop ends the ids it names, in the `tally`. */
function readCall(block: Record<string, unknown>, tally: Tally): void {
  if (block.type !== "tool_use") return;
  const launcher = launcherOf(block);
  if (launcher !== undefined) tally.pending.set(String(block.id), launcher);
  if (block.name === "TaskStop") endNamed(block.input, tally);
}

/** How the tool call `block` would start background work, or undefined when it cannot. */
function launcherOf(block: Record<string, unknown>): Launcher | undefined {
  const input = block.input as { run_in_background?: unknown } | undefined;
  return block.name === "Bash" && input?.run_in_background === true ? BACKGROUND_SHELL : LAUNCHERS.get(block.name);
}

/** Ends in the `tally` every id a TaskStop's `input` names. */
function endNamed(input: unknown, tally: Tally): void {
  for (const value of Object.values(input ?? {})) if (typeof value === "string") tally.ended.add(value);
}

/** A user's `block` of `record`: an awaited call's answer that names an id started that work in the `tally`, at the record's time; any other started nothing. */
function readResult(block: Record<string, unknown>, record: Record<string, unknown>, tally: Tally): void {
  const callId = String(block.tool_use_id);
  const launcher = tally.pending.get(callId);
  if (block.type !== "tool_result" || launcher === undefined) return;
  tally.pending.delete(callId);
  const id = launcher.idIn({ text: textOf(block.content), fields: record.toolUseResult });
  if (id !== undefined) markStarted(id, { launcher, at: launchTime(record) }, tally);
}

/** The epoch ms a `record`'s `timestamp` names, or undefined when it has none or it does not parse. */
function launchTime(record: Record<string, unknown>): number | undefined {
  const time = typeof record.timestamp === "string" ? Date.parse(record.timestamp) : Number.NaN;
  return Number.isNaN(time) ? undefined : time;
}

/** Records in the `tally` the work `id` as started by `launch`'s launcher at its time, live again when the launcher revives one that ended. */
function markStarted(id: string, launch: Readonly<{ launcher: Launcher; at: number | undefined }>, tally: Tally): void {
  const { launcher, at } = launch;
  tally.started.set(id, launcher.kind);
  if (at === undefined) tally.launchedAt.delete(id);
  else tally.launchedAt.set(id, at);
  if (launcher.revives) tally.ended.delete(id);
}

/**
 * A `record`'s notification that says its work is over ends it in the `tally`. Claude Code writes one notice more than once (queued, then delivered),
 * so a repeat is skipped: a late copy of an agent's first ending would otherwise end the run that resumed it.
 */
function readNotice(record: Record<string, unknown>, tally: Tally): void {
  const notice = notificationOf(record);
  if (notice === null || tally.notices.has(notice.body)) return;
  tally.notices.add(notice.body);
  if (saysWorkIsOver(notice.body)) tally.ended.add(notice.id);
}

/** Whether a notification's `body` says its work ended: a final status, or a Monitor's expiry. */
function saysWorkIsOver(body: string): boolean {
  return /^<status>(completed|failed|killed|stopped)<\/status>$/m.test(body) || /\[Monitor expired/.test(body);
}

/** The work the `tally` shows as started and not ended, and, with `startedAt`, not launched by a process that was gone before it. */
function liveIn(tally: Tally, startedAt: number | undefined): LiveBackgroundWork {
  const ofEarlierProcess = (id: string) => {
    const launched = tally.launchedAt.get(id);
    return startedAt !== undefined && launched !== undefined && launched < startedAt - PROCESS_START_SLACK_MS;
  };
  const live = [...tally.started].filter(([id]) => !tally.ended.has(id) && !ofEarlierProcess(id));
  const idsOf = (wanted: Kind) => live.filter(([, kind]) => kind === wanted).map(([id]) => id);
  return { shells: idsOf("shell"), monitors: idsOf("monitor"), agents: idsOf("agent"), workflows: idsOf("workflow") };
}

/** A `line`'s JSON record, or null when the line is not JSON: such a line is skipped, never fatal. */
function recordOf(line: string): Record<string, unknown> | null {
  try {
    const record = JSON.parse(line) as unknown;
    return record !== null && typeof record === "object" ? record as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/** The text of a message's `content`: a string, or the text blocks of a list. */
function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((block) => (block as { text?: unknown })?.text).filter((text): text is string => typeof text === "string").join("\n");
}

/**
 * The last text the assistant wrote in a session's `transcript`, or "" when it wrote none: the question a grill run asked before its turn ended, when
 * the Stop payload does not carry the message (A11-129). A turn of tool calls only leaves the text of the turn before it. PURE.
 */
export function lastAssistantText(transcript: string): string {
  const said = recordsOf(transcript).filter((record) => record.type === "assistant").map((record) => textOf(contentOf(record)).trim());
  return said.findLast((text) => text !== "") ?? "";
}

/** A `<task-notification>` that a user message or a queue operation `record` carries: its task id and its text. Null for any other record. */
function notificationOf(record: Record<string, unknown>): { id: string; body: string } | null {
  if (record.type !== "user" && record.type !== "queue-operation") return null;
  const text = textOf(record.type === "user" ? contentOf(record) : record.content);
  if (!text.trimStart().startsWith("<task-notification>")) return null;
  const id = /<task-id>([\w-]+)<\/task-id>/.exec(text)?.[1];
  return id === undefined ? null : { id, body: text };
}

/** Whether a `pane`'s status line counts any background work running, of any kind: the worker is waiting on it, not idle. PURE. */
export function paneShowsBackground(pane: string): boolean {
  const { shells, monitors, tasks } = paneBackgroundWork(pane);
  return shells + monitors + tasks > 0;
}

/**
 * The background work a `pane`'s status line counts: `⏵⏵ bypass permissions on · 1 shell, 1 monitor` (verified on a live pane, 2026-10-17), and
 * `· 2 background tasks` when a background agent runs with a shell or a Monitor (read on Claude Code 2.1.347, 2026-12-15), whose kinds the line does not
 * say. A background agent ALONE leaves no count on the status line (it shows only as a row below), so a pane that counts none may still have an agent
 * running: the transcript is the board's first source. Zero for each kind the pane does not show, so a pane with no background work reads as zero, and a
 * pane that cannot be read is the caller's to judge.
 */
export function paneBackgroundWork(pane: string): PaneBackgroundWork {
  const count = (pattern: RegExp) => {
    const matches = [...pane.matchAll(pattern)];
    return matches.length === 0 ? 0 : Number.parseInt(matches[matches.length - 1][1], 10);
  };
  return { shells: count(/[·,]\s*(\d+) shells?\b/g), monitors: count(/[·,]\s*(\d+) monitors?\b/g), tasks: count(/[·,]\s*(\d+) background tasks?\b/g) };
}
