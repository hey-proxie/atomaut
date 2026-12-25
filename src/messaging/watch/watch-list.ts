import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs, promisify } from "node:util";

import { attemptAsync } from "../../lib/attempt.ts";
import { completionPath } from "../../lib/tick-completion.ts";
import { hostFilePath } from "../../install/paths.ts";
import { hostMessagingConfig, MessagingConfigRefusal, messagingOffPlace, messagingSiteOf } from "../config.ts";
import { stateFingerprint } from "./event.ts";
import { STATUS, createLedger, describeError } from "../ledger/ledger.ts";
import { createGhReaders, parsePlaceholders, readPlaceholders } from "../placeholders.ts";
import type { Readers } from "../placeholders.types.ts";
import { assertReadOnlyGh, assertReadOnlySystemctl } from "../replies/reply-cli.ts";
import type { AsyncRowsRun } from "../../plugins/contracts/code-host-rows-facts.ts";
import { rows } from "../../plugins/rows.ts";
import { checkMessage } from "../ledger/record.ts";
import { accountIsDeclared, defaultLedgerPath, trackerRepo } from "../ledger/state.ts";

/**
 * The exit codes: 0 done (or already so), 2 refused (usage, config, a ref or a thing that cannot be used; nothing was written), 1 an unexpected failure. As `chairman:record`'s.
 */
export const EXIT = Object.freeze({ ok: 0, failed: 1, refused: 2 });
/** The ledger `direction` of `add` and `remove`, and the event `kind` the watcher tells (`event.ts`). */
export const WATCH_DIRECTION = "watch";
export const WATCH_KIND = "watch";
const KEY_PREFIX = "watch:";
const NUMBER = /^[1-9]\d*$/;
/** A systemd unit name, as the vocabulary's: it starts with a letter or digit so it can never be read as a flag. */
const UNIT_NAME = /^[A-Za-z0-9][A-Za-z0-9_.@-]*$/;
const EXEC_TIMEOUT_MS = 60_000;
const EXEC_MAX_BUFFER = 64_000_000;
const execFileAsync = promisify(execFile);

/** The values of a workflow run's `conclusion` (GitHub's REST schema): a run that has one has ended. */
const RUN_CONCLUSIONS = Object.freeze(["success", "failure", "cancelled", "skipped", "neutral", "timed_out", "action_required", "stale", "startup_failure"]);

/**
 * What can be watched, by the word the chairman's liaison types. `placeholder` is the vocabulary placeholder whose value IS the state; `terminal` lists the states after
 * which nothing can change (a run's are the conclusions GitHub names, so a status such as `in_progress` or a word it adds later is never taken for an end). A run is read by its
 * status while it runs and by its conclusion once it has one, so a run in progress can be watched.
 */
export const WATCHABLE: Readonly<Record<string, { id: RegExp; placeholder: (id: string) => string; label: (id: string) => string; terminal: readonly string[]; link: ((repo: string, id: string) => string) | null; }>> = Object.freeze({
  row: { id: NUMBER, placeholder: (id) => `{{issue:${id}.state}}`, label: (id) => `Row #${id}`, terminal: ["closed"], link: (repo, id) => `https://github.com/${repo}/issues/${id}` },
  pr: { id: NUMBER, placeholder: (id) => `{{pr:${id}.state}}`, label: (id) => `PR #${id}`, terminal: ["merged", "closed"], link: (repo, id) => `https://github.com/${repo}/pull/${id}` },
  run: { id: NUMBER, placeholder: (id) => `{{run:${id}.status}}`, label: (id) => `Run ${id}`, terminal: RUN_CONCLUSIONS, link: (repo, id) => `https://github.com/${repo}/actions/runs/${id}` },
  unit: { id: UNIT_NAME, placeholder: (id) => `{{unit:${id}.state}}`, label: (id) => `Unit ${id}`, terminal: [], link: null },
});

/**
 * What a command did. `say` is what the command prints. A refusal is a value and not a throw, and nothing is written when it happens.
 */
export type Outcome = { outcome: "done" | "already" | "refused"; say: string };
export type Ports = { ledger: { append: (entry: Record<string, unknown>) => Record<string, any>; read: () => Record<string, any>[] }; readers: Readers; now: () => number };
export type Watch = { thing: string; kind: string; id: string; messageRef: string; addedAt: string; baselineHash: string; toldHash: string | null; active: boolean; ended: boolean };

/**
 * Returns the event key the core dedupes this watch under.
 * @param thing the thing, as `kind:id`
 */
export function watchKey(thing: string): string {
  return `${KEY_PREFIX}${thing}`;
}

const isTold = (line: Record<string, any>): boolean => line.direction !== "in" && (line.status === STATUS.sent || line.status === STATUS.digested);

/**
 * `gh`, as the code host starts it, behind the read-only check: asked when the first call is made, not when the runner is.
 * @param argv the arguments of the `gh` call
 */
const guardedGh: AsyncRowsRun = (argv) => rows().asyncRunnerWith({ timeoutMs: EXEC_TIMEOUT_MS, maxBuffer: EXEC_MAX_BUFFER, echo: false, guard: assertReadOnlyGh })(argv);

/**
 * The files `{{fleet.*}}` and `{{gate.*}}` read, named the way `watch.ts` names them for the watcher: the two files `fleet-watch` writes under the project's `runs/`,
 * and the tick's completion record beside the wake ledger. WITHOUT THEM those placeholders refuse ("this host named no fleet-watch state files"), which is the right
 * failure and, for a `Verify:` over a worker power-on, a procedure that never advances. `host-config.ts` is imported WHEN ASKED, as `reply-cli.ts` does:
 * it resolves the host at import, and a host that cannot name the record must cost `{{gate.*}}` and nothing else.
 * Returns no `gateRecordPath` when the host could not name one, said on `err`
 * @param options the project root and where messages about the files go
 * @param options.root the project's root directory
 * @param options.err the function that prints a line of trouble
 */
export async function hostFiles({ root, err }: { root: string; err: (line: string) => void; }): Promise<{ fleet: { statePath: string; capturesPath: string; }; gateRecordPath?: string; }> {
  const fleet = { statePath: join(root, "runs", "fleet-watch-state.json"), capturesPath: join(root, "runs", "fleet-captures-state.json") };
  try {
    const { stateEntryPath } = await import("../../host/host-config.ts");
    return { fleet, gateRecordPath: completionPath(stateEntryPath("wake-ledger")) };
  } catch (error) {
    err(`this host could not name the work-tick completion record, so {{gate.*}} will refuse: ${describeError(error)}`);
    return { fleet };
  }
}

/** What a caller may leave out. A spread and not parameter defaults, as `record.ts` does. */
const DEFAULT_DEPS = () => ({
  root: process.cwd(), env: process.env as Record<string, string | undefined>, home: homedir(), now: Date.now,
  readers: undefined as Readers | undefined,
  out: (line: string) => console.log(line), err: (line: string) => console.error(line),
});

/** Thrown for a command that cannot start (usage, config, no account): none of those mends itself by retrying. */
class Refusal extends Error {}

/**
 * Runs one command and returns its exit code.
 * @param argv the command's arguments, after the script's name
 * @param deps what the command reads and writes, overriding the defaults
 */
export async function main(argv: string[], deps: Partial<ReturnType<typeof DEFAULT_DEPS>> = {}): Promise<number> {
  const resolved = { ...DEFAULT_DEPS(), ...deps };
  try {
    return await runVerb(argv, resolved);
  } catch (error) {
    return reportError(error, resolved.err);
  }
}

/**
 * Messaging being OFF is a refusal and not a silent success, as `chairman:record`'s: a caller believes it is recording something.
 * @param argv the command's arguments, after the script's name
 * @param deps the environment the command runs in
 * @param deps.root the project's root directory
 * @param deps.env the environment variables
 * @param deps.home the home directory
 * @param deps.now the clock, in epoch milliseconds
 * @param deps.readers the placeholder readers, or undefined for the real ones
 * @param deps.out the function that prints a line of output
 * @param deps.err the function that prints a line of trouble
 */
async function runVerb(argv: string[], { root, env, home, now, readers, out, err }: ReturnType<typeof DEFAULT_DEPS>): Promise<number> {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { message: { type: "string" } } });
  const site = messagingSiteOf({ cwd: root, hostPath: hostFilePath(env, home) });
  if (!hostMessagingConfig({ ...site, home }).enabled) throw new Refusal(`messaging is OFF (${messagingOffPlace(site)}); nothing was written`);
  if (!accountIsDeclared(env)) throw new Refusal("no GitHub account is declared (GH_CONFIG_DIR, or an agent workspace); refusing to read as whoever `gh` last logged in as (#1967)");
  const watches = createWatchList({ ledger: createLedger({ path: defaultLedgerPath(home), now }), readers: readers ?? createWatchReaders(site.ticketOnly ? undefined : trackerRepo(site.root), now), now });
  const [verb = "", ...rest] = positionals;
  const { lines, code } = await perform({ watches, verb, positionals: rest, ref: values.message });
  for (const line of lines) (code === EXIT.ok ? out : err)(code === EXIT.ok ? line : `chairman:watch: ${line}`);
  return code;
}

function reportError(error: unknown, err: (line: string) => void): number {
  if (!(error instanceof Error)) throw error;
  err(`chairman:watch: ${error instanceof MessagingConfigRefusal ? "MALFORMED -- " : ""}${describeError(error)}`);
  return exitCodeFor(error);
}

/**
 * The watch list over the ledger. A watch is recorded in the ledger, so it survives the conversation being cleared or compacted: before this, a thing the chairman asked about
 * lived only in the conversation's context, and the follow-up never came. Removing a watch sends no message.
 * @param ports the ledger, the readers and the clock the list uses
 * @param ports.ledger the ledger the watch lines are kept in
 * @param ports.readers the placeholder readers
 * @param ports.now the clock, in epoch milliseconds
 */
export function createWatchList({ ledger, readers, now }: Ports) {
  return {
    add: ({ kind, id, ref }: { kind: string; id: string; ref: string; }) => addWatch({ kind, id, ref }, { ledger, readers, now }),
    list: () => listWatches(ledger),
    remove: ({ kind, id }: { kind: string; id: string; }) => removeWatch({ kind, id }, ledger),
  };
}

async function addWatch({ kind, id, ref }: { kind: string; id: string; ref: string; }, { ledger, readers, now }: Ports): Promise<Outcome> {
  const early = outcomeBeforeRead(ledger, { kind, id, ref });
  return early ?? watchFromNow({ kind, id, ref }, { ledger, readers, now });
}

function listWatches(ledger: Ports["ledger"]): { thing: string; label: string; since: string; messageRef: string; }[] {
  return activeWatches(ledger.read()).map((watch) => ({ thing: watch.thing, label: WATCHABLE[watch.kind].label(watch.id), since: watch.addedAt, messageRef: watch.messageRef }));
}

function removeWatch({ kind, id }: { kind: string; id: string; }, ledger: Ports["ledger"]): Outcome {
  const bad = whyNotWatchable(kind, id);
  if (bad !== null) return { outcome: "refused", say: bad };
  const thing = `${kind}:${id}`;
  const label = WATCHABLE[kind].label(id);
  if (!activeWatches(ledger.read()).some((watch) => watch.thing === thing)) return { outcome: "refused", say: `${label} is not being watched` };
  ledger.append({ direction: WATCH_DIRECTION, op: "remove", thing });
  return { outcome: "done", say: `no longer watching ${label}. Nothing was sent.` };
}

function outcomeBeforeRead(ledger: Ports["ledger"], { kind, id, ref }: { kind: string; id: string; ref: string; }): Outcome | null {
  const bad = whyNotWatchable(kind, id);
  if (bad !== null) return { outcome: "refused", say: bad };
  const checked = checkMessage(ledger.read(), { ref, text: null });
  if (!checked.ok) return { outcome: "refused", say: checked.why };
  if (!activeWatches(ledger.read()).some((watch) => watch.thing === `${kind}:${id}`)) return null;
  return { outcome: "already", say: `${WATCHABLE[kind].label(id)} is already being watched. Nothing was written.` };
}

/**
 * Writes the `add` line for a thing that can be read now and is not final. The line carries no `key`, so `foldLedger` never takes one for a notification. A thing removed
 * and added again while the core still holds its old `watch:<thing>` delivery is compared by the core against that older state, so a first change back to exactly the state
 * last told is not told; a thing that has ended is refused here, which is the common form of this.
 * @param start the thing to watch and the chairman's message that asked for it
 * @param start.kind the kind of thing: row, pr, run or unit
 * @param start.id the id of that thing
 * @param start.ref the chairman's message the ledger took in
 * @param ports the ledger, the readers and the clock
 * @param ports.ledger the ledger the add line is appended to
 * @param ports.readers the placeholder readers
 * @param ports.now the clock, in epoch milliseconds
 */
async function watchFromNow({ kind, id, ref }: { kind: string; id: string; ref: string; }, { ledger, readers, now }: Ports): Promise<Outcome> {
  const label = WATCHABLE[kind].label(id);
  const read = await attemptAsync(() => readState({ kind, id }, { readers, now }));
  if (!read.ok) return { outcome: "refused", say: `${label} cannot be read, so it was not watched: ${describeError(read.error)}` };
  const state = read.value;
  if (isTerminal(kind, state)) return { outcome: "refused", say: `${label} is already ${state}: nothing will change, so it was not watched` };
  ledger.append({ direction: WATCH_DIRECTION, op: "add", thing: `${kind}:${id}`, messageRef: ref, state, stateHash: stateFingerprint({ state }) });
  return { outcome: "done", say: `watching ${label} (now ${state}); the chairman is told when its state changes, and it ends when it does.` };
}

/**
 * Returns why `kind id` is not something that can be watched, or null.
 * @param kind the kind of thing
 * @param id the id of that thing
 */
function whyNotWatchable(kind: string, id: string): string | null {
  if (!Object.hasOwn(WATCHABLE, kind)) return `"${kind}" is not something that can be watched (the kinds: ${Object.keys(WATCHABLE).join(", ")})`;
  return WATCHABLE[kind].id.test(id) ? null : `"${id}" is not the id of a ${kind}`;
}

/**
 * The state of one thing, read through the placeholder vocabulary's own readers. A reader that cannot answer THROWS, never returns an empty state. This is the same reading
 * a reply to the chairman gets, so a thing the vocabulary cannot read is refused at `add`, not at the first tick.
 * @param target the thing to read
 * @param target.kind the kind of thing: row, pr, run or unit
 * @param target.id the id of that thing
 * @param ports the readers and the clock
 * @param ports.readers the placeholder readers
 * @param ports.now the clock, in epoch milliseconds
 */
export async function readState({ kind, id }: { kind: string; id: string; }, { readers, now }: { readers: Readers; now: () => number; }): Promise<string> {
  const { placeholders, problems } = parsePlaceholders(WATCHABLE[kind].placeholder(id));
  if (problems.length > 0) throw new TypeError(problems[0].reason);
  const { values, failures } = await readPlaceholders(placeholders, { readers, now });
  if (failures.length > 0) throw new Error(failures[0].reason);
  return String(values.get(placeholders[0].raw));
}

/**
 * Returns the watches still running: added, not removed, and not yet told their final state.
 * @param lines the ledger's lines
 */
export function activeWatches(lines: Record<string, any>[]): Watch[] {
  return [...foldWatches(lines).values()].filter((watch) => watch.active && !watch.ended);
}

/**
 * Every thing ever watched, as the ledger now says it is. Lines are applied in order, so a thing added again after it was removed starts afresh. Every watch is a fold of the
 * ledger's watch lines and the core's telling lines, so nothing else has to be kept in step with it.
 * @param lines the ledger's lines
 */
export function foldWatches(lines: Record<string, any>[]): Map<string, Watch> {
  const watches: Map<string, Watch> = new Map();
  for (const line of lines) {
    if (line.direction === WATCH_DIRECTION && typeof line.thing === "string") noteWatchLine({ line, watches });
    else if (typeof line.key === "string" && line.key.startsWith(KEY_PREFIX) && isTold(line)) noteToldLine({ line, watches });
  }
  return watches;
}

function noteWatchLine({ line, watches }: { line: Record<string, any>; watches: Map<string, Watch>; }): void {
  const existing = watches.get(line.thing);
  if (line.op === "add") watches.set(line.thing, { ...splitThing(line.thing), thing: line.thing, messageRef: String(line.messageRef), addedAt: String(line.ts), baselineHash: String(line.stateHash), toldHash: null, active: true, ended: false });
  else if (line.op === "remove" && existing !== undefined) existing.active = false;
}

/**
 * A watch ends when its final state has been told, not when it was observed. The end is derived: the ledger holds a `sent` or `digested` delivery for the thing whose
 * `stateHash` is a terminal state's. A final telling that FAILED or was deferred leaves the watch listed, and the next tick offers it again; a line written at observation
 * time could not do that. The same fold gives the second tick nothing to tell, which is why removal-on-terminal needs no separate "ended" line.
 * @param entry the core's telling line and the watches folded so far
 * @param entry.line the core's delivery line for a watch
 * @param entry.watches the watches folded so far, by thing
 */
function noteToldLine({ line, watches }: { line: Record<string, any>; watches: Map<string, Watch>; }): void {
  const watch = watches.get(line.key.slice(KEY_PREFIX.length));
  if (watch !== undefined && watch.active && !watch.ended) Object.assign(watch, { toldHash: String(line.stateHash), ended: isTerminalHash(watch.kind, String(line.stateHash)) });
}

/**
 * Returns whether `hash` is the fingerprint of a final state (a delivery line holds the hash, not the state).
 * @param kind the kind of thing
 * @param hash the fingerprint a delivery line holds
 */
function isTerminalHash(kind: string, hash: string): boolean {
  return WATCHABLE[kind].terminal.some((state) => stateFingerprint({ state }) === hash);
}

/**
 * Splits `kind:id` into its parts.
 * @param thing the thing, as `kind:id`
 */
export function splitThing(thing: string): { kind: string; id: string; } {
  const at = thing.indexOf(":");
  return { kind: thing.slice(0, at), id: thing.slice(at + 1) };
}

/**
 * Returns whether nothing can change after `state`.
 * @param kind the kind of thing
 * @param state the state, as the vocabulary reads it
 */
export function isTerminal(kind: string, state: string): boolean {
  return WATCHABLE[kind].terminal.includes(state);
}

async function perform({ watches, verb, positionals, ref }: { watches: ReturnType<typeof createWatchList>; verb: string; positionals: string[]; ref: string | undefined; }): Promise<{ lines: string[]; code: number; }> {
  if (verb === "list") {
    const rows = watches.list();
    return { lines: rows.length === 0 ? ["nothing is being watched"] : rows.map((row) => `${row.thing}\t${row.label}\tsince ${row.since}\tmessage ${row.messageRef}`), code: EXIT.ok };
  }
  if (verb !== "add" && verb !== "remove") throw new Refusal("usage: chairman:watch add <row|pr|run|unit> <id> --message=<ref> | list | remove <row|pr|run|unit> <id>");
  const [kind, id] = expectArguments(positionals, 2, `chairman:watch ${verb} <row|pr|run|unit> <id>${verb === "add" ? " --message=<the chairman's message ref>" : ""}`);
  if (verb === "remove") return report(watches.remove({ kind, id }));
  if (ref === undefined || ref === "") throw new Refusal("--message=<the chairman's message ref> is required");
  return report(await watches.add({ kind, id, ref }));
}

function report(outcome: Outcome): { lines: string[]; code: number; } {
  return { lines: [outcome.say], code: outcome.outcome === "refused" ? EXIT.refused : EXIT.ok };
}

function expectArguments(positionals: string[], count: number, usage: string): string[] {
  if (positionals.length !== count) throw new Refusal(`usage: ${usage}`);
  return positionals;
}

function exitCodeFor(error: Error): number {
  const isUsage = (error as NodeJS.ErrnoException).code?.startsWith?.("ERR_PARSE_ARGS") === true;
  return isUsage || error instanceof Refusal || error instanceof MessagingConfigRefusal ? EXIT.refused : EXIT.failed;
}

/**
 * Returns the real reads, over `gh` and `systemctl` runners that make no write.
 * @param repo the tracker repository the GitHub reads are for, or undefined when the host has none
 * @param now the clock, in epoch milliseconds
 * @param files what `hostFiles` names: the fleet state files and the gate's completion record
 * @param files.fleet the two fleet-watch files, or none
 * @param files.fleet.statePath the state file `fleet-watch` writes
 * @param files.fleet.capturesPath the roster file that stamps every answering worker
 * @param files.gateRecordPath the work-tick completion record, when the host can name it
 */
export function createWatchReaders(repo: string | undefined, now: () => number = Date.now, files: { fleet?: { statePath: string; capturesPath: string; }; gateRecordPath?: string; } = {}): Readers {
  return createGhReaders({ gh: guardedGh, systemctl: guardedRunner("systemctl", assertReadOnlySystemctl), repo, now, ...files });
}

/**
 * Returns a runner that refuses every argv a reader does not build.
 * @param file the program to run
 * @param assertRead the check that refuses an argv a reader does not build
 */
function guardedRunner(file: string, assertRead: (argv: readonly string[]) => void): (argv: string[]) => Promise<string> {
  return async (argv) => {
    assertRead(argv);
    const { stdout } = await execFileAsync(file, argv, { timeout: EXEC_TIMEOUT_MS, maxBuffer: EXEC_MAX_BUFFER, encoding: "utf8" });
    return stdout;
  };
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
