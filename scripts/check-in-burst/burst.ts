#!/usr/bin/env node
/**
 * The check-in burst (HEY-660): what makes the board's `/api/host` late, made to happen. Run on the person's machine, never on the board's host:
 *
 * `node burst.ts --host=<ssh name> --checkout=<this repository on the host> --tool=<the board's bin.ts there> --node=<node there> --out=<folder there> --no-inspector [--bursts=10] [--every=30]`
 *
 * One burst is ten calls sent at once, each over an SSH session of its own: one `check_in`, eight `ticket` reads and one direct read of `/api/host`. The board is profiled during `--bursts` of them
 * (`host/record.ts`), and `--quiet` more follow with the inspector closed. With `--no-inspector` the inspector is never opened: the bursts are measured by what the board says of itself, and there are no more after them.
 * The recorder opens no inspector on the live board in any form, only on a second board process named with `--pid`. The person copies THIS FILE ALONE to their machine, so it imports nothing but Node (its types are erased).
 */
import type { ChildProcess, ChildProcessByStdio } from "node:child_process";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { parseArgs } from "node:util";

import type { Answered, Burst, BurstPlan, CallerCall, Clock, Marks, McpAnswer, Opened, Progress, Recorder, Reply, Run, Session, Settings, Since, ToolCall, Wanted } from "./burst.types.ts";

const CALL_LIMIT_MS = 60_000;
const VOIDS_ALLOWED = 3;
const MS_PER_SECOND = 1000;
/** What a late read is said with, in the released tool. */
const LATE = /no answer within [0-9.]+ s/g;

/** The whole run of `settings`. The recorder's session is ended whatever happens, and it closes the inspector when its session ends. */
async function run(settings: Settings): Promise<void> {
  const recorder = recorderOn(settings);
  await measureOrEnd(settings, recorder);
  await recorder.end();
}

/** The run of `settings` with `recorder`, whose session is ended when it fails. */
async function measureOrEnd(settings: Settings, recorder: Recorder): Promise<void> {
  try {
    await measure(settings, recorder);
  } catch (error) {
    await recorder.end();
    throw error;
  }
}

/** Every burst of the run of `settings`, with `recorder`, which saves the caller's timings after each. */
async function measure(settings: Settings, recorder: Recorder): Promise<void> {
  const { started, progress } = await opened(settings, recorder);
  process.stdout.write(`These check_in calls mark the automatic answers as read. At your next check_in pass since=${new Date(started.startedAt).toISOString()} to list them again.\n`);
  await measuredBursts(started, progress);
  await sleepUntil(Date.now() + settings.settleMs);
  await closed(recorder);
  await quiet(started, progress);
  const inspector = settings.isInspected ? "closed" : "never opened";
  process.stdout.write(`${summaryOf(progress)}, inspector ${inspector}\nresults: ${started.folder}\n`);
}

/** How many of the bursts `made` in `progress` count, and how many of their calls failed: a run whose calls fail has not made the burst it says. PURE. */
function summaryOf({ made }: Progress): string {
  const counted = made.filter((burst) => !burst.isVoid);
  const failed = counted.flatMap(({ calls }) => calls).filter(({ isOk }) => !isOk).length;
  return `${counted.length} bursts, ${failed} calls failed`;
}

/** The run of `settings` that `recorder` has just opened, and its progress, with nothing made yet. */
async function opened(settings: Settings, recorder: Recorder): Promise<Opened> {
  const { folder = "", pid = 0, keys: found = [] } = await recorder.ask("open");
  const keys = settings.keys.length === 0 ? found : settings.keys;
  return { started: { settings, recorder, folder, keys, startedAt: Date.now() }, progress: { made: [], voids: 0, pid } };
}

/** The bursts of the run `started` that are measured, noted in `progress`, until there are as many as asked. */
async function measuredBursts(started: Run, progress: Progress): Promise<void> {
  while (progress.made.length - progress.voids < started.settings.bursts) await measuredBurst(started, progress);
}

/** The next measured burst of the run `started`, noted in `progress`. One during which the board's process changed is void: the recorder opens it again and it is made again. */
async function measuredBurst(started: Run, progress: Progress): Promise<void> {
  const number = progress.made.length + 1;
  const calls = await timedBurst(started, progress, number);
  const { pid = 0 } = await started.recorder.ask(`cut ${number}`);
  const isVoid = pid !== progress.pid;
  await noted(started.recorder, progress, { number, isProfiled: started.settings.isInspected, isVoid, calls });
  process.stdout.write(`burst ${number}${isVoid ? " is void: the board's process changed" : ""}\n`);
  if (isVoid) await reopened(started.recorder, progress, pid);
}

/** Notes `burst` in `progress`, and has `recorder` save the timings so far, so that a run that fails later keeps them. */
async function noted(recorder: Recorder, progress: Progress, burst: Burst): Promise<void> {
  progress.made.push(burst);
  await recorder.ask(`save ${JSON.stringify({ bursts: progress.made })}`);
}

/** Opens the recording of the board's new process `pid` with `recorder`, counting a void burst in `progress`, and gives up after too many. */
async function reopened(recorder: Recorder, progress: Progress, pid: number): Promise<void> {
  Object.assign(progress, { voids: progress.voids + 1, pid });
  if (progress.voids > VOIDS_ALLOWED) throw new Error(`the board's process changed during ${progress.voids} bursts`);
  await recorder.ask("open");
}

/** The calls of burst `number` of the run `started`, sent when its turn after those in `progress` comes. */
async function timedBurst(started: Run, progress: Progress, number: number): Promise<CallerCall[]> {
  const { settings, folder, keys, startedAt } = started;
  await sleepUntil(startedAt + progress.made.length * settings.everyMs);
  return burstCalls({ settings, folder, number, keys });
}

const sleepUntil = (at: number): Promise<void> => new Promise((done) => { setTimeout(done, Math.max(0, at - Date.now())); });

async function closed(recorder: Recorder): Promise<void> {
  const { isClosed } = await recorder.ask("close");
  if (isClosed !== true) throw new Error("the inspector did not close");
}

/** The bursts of the run `started` made with the inspector closed, noted in `progress`: they show whether profiling itself slows the board. */
async function quiet(started: Run, progress: Progress): Promise<void> {
  const { quietBursts } = started.settings;
  for (let made = 0; made < quietBursts; made += 1) await quietBurst(started, progress);
}

/** The next quiet burst of the run `started`, noted in `progress`. */
async function quietBurst(started: Run, progress: Progress): Promise<void> {
  const number = progress.made.length + 1;
  const { pid: before } = await started.recorder.ask("pid");
  const calls = await timedBurst(started, progress, number);
  const { pid: after } = await started.recorder.ask("pid");
  await noted(started.recorder, progress, { number, isProfiled: false, isVoid: before !== after, calls });
  process.stdout.write(`burst ${number}, not profiled\n`);
}

/** The calls of one burst `plan`, sent in the same second. */
function burstCalls(plan: BurstPlan): Promise<CallerCall[]> {
  return Promise.all(wantedOf(plan).map((wanted) => oneCall(plan, wanted)));
}

/** The calls a burst with these `settings` and `keys` is made of. With no run on the board there is no ticket to read. PURE. */
function wantedOf({ settings, keys }: BurstPlan): Wanted[] {
  const reads = Array.from({ length: keys.length === 0 ? 0 : settings.tickets }, (_none, index): Wanted => ({ kind: "ticket", id: `ticket-${index}`, key: keys[index % keys.length] }));
  return [{ kind: "check_in", id: "check-in" }, ...reads, { kind: "host-read", id: "host-read" }];
}

/** The `wanted` call of burst `plan`. One that fails or passes `CALL_LIMIT_MS` is kept as failed, with the time it was given up at. */
async function oneCall(plan: BurstPlan, wanted: Wanted): Promise<CallerCall> {
  const { kind, id } = wanted;
  const startedAt = Date.now();
  const since = (): number => Date.now() - startedAt;
  const remote = session(plan.settings, commandOf(plan, wanted));
  const limit = setTimeout(() => remote.kill(), CALL_LIMIT_MS);
  const answered = await answeredOrNot(remote, wanted, since);
  clearTimeout(limit);
  await remote.end();
  return { id, kind, startedAt, ...answered };
}

/** What the host runs for the call of `kind` and `id` in burst `number` of the run whose `settings` and `folder` these are, with the requests it makes to the board timed (`host/tool-preload.ts`). */
function commandOf({ settings, folder, number }: BurstPlan, { kind, id }: Wanted): string[] {
  const program = kind === "host-read" ? [script(settings, "read-host.ts")] : [settings.tool, "mcp"];
  return ["env", `NODE_OPTIONS=--import=${script(settings, "tool-preload.ts")}`, `BURST_CALL_FILE=${folder}/calls/${number}-${id}.json`, settings.node, ...program];
}

const script = ({ checkout }: Settings, name: string): string => `${checkout}/scripts/check-in-burst/host/${name}`;

/** How the `wanted` call over `remote` went, timed with `since`; one given up on is said and kept. */
async function answeredOrNot(remote: Session, wanted: Wanted, since: Since): Promise<Answered> {
  const marks: Marks = {};
  try {
    return await answeredCall(remote, wanted, { since, marks });
  } catch (error) {
    process.stderr.write(`${wanted.id}: ${(error as Error).message}\n`);
    return gaveUp(since(), marks);
  }
}

/** A call given up on after `ms`, with what it reached (`readyMs`, `sentMs`): one never ready was connecting all that time. PURE. */
function gaveUp(ms: number, { readyMs = ms, sentMs = 0 }: Marks): Answered {
  return { readyMs, sentMs, answeredMs: ms, isOk: false, isGivenUp: true, latePhrases: 0 };
}

/** The call of `kind`, reading ticket `key`, over `remote`, timed by `clock`. */
function answeredCall(remote: Session, { kind, key }: Wanted, clock: Clock): Promise<Answered> {
  if (kind === "host-read") return hostRead(remote, clock);
  return toolCall(remote, { name: kind, arguments: key === undefined ? {} : { key } }, clock);
}

/** The direct read of `/api/host` (`host/read-host.ts`) over `remote`, which says a line before it reads and its status after, timed by `since` and noted in `marks`. */
async function hostRead(remote: Session, { since, marks }: Clock): Promise<Answered> {
  await remote.line();
  const readyMs = since();
  Object.assign(marks, { readyMs, sentMs: readyMs });
  const { isOk } = JSON.parse(await remote.line()) as Answered;
  return { readyMs, sentMs: readyMs, answeredMs: since(), isOk, latePhrases: 0 };
}

/** The tool `call` over `remote`'s `atomaut mcp`, timed by `since` and noted in `marks`. Only the count of late phrases is kept of what the tool says: never a ticket's text. */
async function toolCall(remote: Session, call: ToolCall, { since, marks }: Clock): Promise<Answered> {
  remote.say(message(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "check-in-burst", version: "1" } }));
  await answerTo(remote, 1);
  const readyMs = since();
  remote.say(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }));
  const sentMs = since();
  Object.assign(marks, { readyMs, sentMs });
  remote.say(message(2, "tools/call", call));
  const answer = await answerTo(remote, 2);
  return { readyMs, sentMs, answeredMs: since(), ...readingOf(answer) };
}

const message = (id: number, method: string, parameters: object): string => JSON.stringify({ jsonrpc: "2.0", id, method, params: parameters });

/** The answer to request `id` that `remote` writes, past any other line. */
async function answerTo(remote: Session, id: number): Promise<McpAnswer> {
  let answer: McpAnswer = {};
  while (answer.id !== id) answer = JSON.parse(await remote.line()) as McpAnswer;
  return answer;
}

/** Whether the tool answered with its `result`, and how many late reads its text says. PURE. */
function readingOf({ result }: McpAnswer): Pick<Answered, "isOk" | "latePhrases"> {
  const text = (result?.content ?? []).map((part) => part.text ?? "").join("\n");
  return { isOk: result !== undefined && result.isError !== true, latePhrases: text.match(LATE)?.length ?? 0 };
}

/** The recorder on the host of `settings`, which stays for the whole run. */
function recorderOn(settings: Settings): Recorder {
  const { node, out, unit, inspectPort, pid } = settings;
  const inspecting = settings.isInspected ? `--inspect-port=${inspectPort}` : "--no-inspector";
  const form = [inspecting, ...(pid === "" ? [] : [`--pid=${pid}`])];
  const remote = session(settings, [node, script(settings, "record.ts"), `--out=${out}`, `--unit=${unit}`, ...form]);
  return { ask: (command) => askedOf(remote, command), end: async () => { await remote.end(); } };
}

/** The recorder's answer to `command` over `remote`. */
async function askedOf(remote: Session, command: string): Promise<Reply> {
  remote.say(command);
  const reply = JSON.parse(await remote.line()) as Reply;
  if (reply.error !== undefined) throw new Error(`the recorder on the host: ${reply.error}`);
  return reply;
}

/** `command` run on the host over `ssh`. Each SSH session has a connection of its own, whatever the person's configuration shares with `host`. */
function session({ ssh, host }: Settings, command: readonly string[]): Session {
  const remoteLine = command.map((word) => quoted(word)).join(" ");
  const child = spawn(ssh, ["-o", "ControlPath=none", "-o", "BatchMode=yes", host, remoteLine], { stdio: ["pipe", "pipe", "inherit"] });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  return held(child, lines, command);
}

/** The `child` that runs `command`, whose `lines` are read, as the caller holds it. */
function held(child: ChildProcessByStdio<Writable, Readable, null>, lines: AsyncIterator<string>, command: readonly string[]): Session {
  const ended = exitOf(child);
  child.stdin.on("error", () => undefined);
  return {
    say: (line) => { child.stdin.write(`${line}\n`); },
    line: () => nextLine(lines, command),
    end: () => { child.stdin.end(); return ended; },
    kill: () => { child.kill(); },
  };
}

/** The exit code `child` ends with. */
function exitOf(child: ChildProcess): Promise<number> {
  return new Promise((done) => {
    child.on("close", (code) => done(code ?? 1));
    child.on("error", () => done(1));
  });
}

/** `text` as one word of the remote shell. PURE. */
function quoted(text: string): string {
  return `'${text.replaceAll("'", String.raw`'\''`)}'`;
}

/** The next of the `lines` that `command` writes; it throws when the session ended. */
async function nextLine(lines: AsyncIterator<string>, command: readonly string[]): Promise<string> {
  const next = await lines.next();
  if (next.done === true) throw new Error(`the SSH session ended without an answer: ${command.join(" ")}`);
  return next.value;
}

/** The run's settings from the command line's `argv`. */
function settingsOf(argv: readonly string[]): Settings {
  const isInspected = !argv.includes("--no-inspector");
  const values = optionsOf(argv.filter((word) => word !== "--no-inspector"));
  const { host, checkout, out, tool, node, ssh, unit, pid } = values;
  const needed = [host, checkout, out, tool];
  if (needed.includes("")) throw new Error("--host, --checkout, --out and --tool are needed");
  return { host, checkout, out, tool, node, ssh, unit, pid, ...countsOf(values), isInspected, ...(!isInspected && { quietBursts: 0 }), keys: values.keys.split(",").filter(Boolean), inspectPort: values["inspect-port"] };
}

/** The numbers among the command line's values: `bursts`, `quietBursts`, `tickets`, `every` and `settle`, the wait for the board to finish its minute after the last burst. PURE. */
function countsOf({ bursts, quiet: quietBursts, tickets, every, settle }: Record<string, string>): Pick<Settings, "bursts" | "quietBursts" | "tickets" | "everyMs" | "settleMs"> {
  return { settleMs: Number(settle) * MS_PER_SECOND, bursts: Number(bursts), quietBursts: Number(quietBursts), tickets: Number(tickets), everyMs: Number(every) * MS_PER_SECOND };
}

/** Every option of `argv`, each a string, with its default. */
function optionsOf(argv: readonly string[]): Record<string, string> {
  const defaults = { host: "", checkout: "", out: "", tool: "", node: "node", ssh: "ssh", bursts: "10", every: "30", quiet: "2", settle: "65", tickets: "8", keys: "", unit: "atomaut-instance.service", pid: "", "inspect-port": "9229" };
  const options = Object.fromEntries(Object.entries(defaults).map(([name, fallback]) => [name, { type: "string" as const, default: fallback }]));
  return parseArgs({ args: [...argv], options }).values as Record<string, string>;
}

await run(settingsOf(process.argv.slice(2)));
