#!/usr/bin/env node
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: machinery:flag -- turn a machinery flag on or off, or list them: `on|off <name> [--signals=a,b] --session=<you>`, or `list`
/**
 * A leaf of the gate: it names the flags and reads the file the readers read, and runs no tick.
 */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { writeJsonObject } from "../claims/claim-stall.ts";
import { BOARD_TRUTH_PAIR_FLAG } from "../org-health/board-truth-and-access-readings.ts";
import { CANARY_STATE_FILE } from "../org-health/claim-and-tick-readings.ts";
import { STANDARD_MACHINERY_SIGNALS, emptyCanaryState, machineryFlagOn, parseCanaryState, type CanaryState, type FlagRecord } from "../org-health/fleet-build-readings.ts";
import { withMachineryFlag } from "../org-health.ts";
import { CHAIN_WAIT_FLAG } from "../work-gate/causes/org-health-chain-wait.ts";
import { REENQUEUE_EJECTED_FLAG, REENQUEUE_INFRA_FLAG } from "../work-gate/causes/pr-ejected.ts";
import { QUEUE_ENTRY_NO_RUN_FLAG } from "../work-gate/causes/queue-entry-no-run.ts";
import { CLOSED_UNDER_HALF_FLAG } from "../work-gate/causes/rows-closed-under-half.ts";
import { CHAIRMAN_REFUSAL_FLAG } from "../work-gate/causes/rows-offer.ts";
import { RECHECK_FLAG } from "../work-gate/shared-file-orders.ts";
import { REVIEWER_STATE_DIR } from "../work-gate/vocabulary.ts";
import { AUTO_UNPARK_FLAG } from "../queue/unpark-satisfied.ts";
import { OPEN_PR_HOLD_FLAG } from "../lib/open-pr-hold-flag.ts";
import { REFUSE_ASKING_ANNOUNCEMENTS_FLAG } from "../messaging/core.ts";
import { PACING_FLAG } from "../work-gate/pacing.ts";
import { OWNERLESS_ASK_FLAG } from "../work-gate/pr-orders.ts";
import { PR_OWNER_ROUTING_FLAG, ROW_REVIEW_SKILL_FLAG, SAME_HEAD_REFAIL_FLAG } from "../work-gate/pr-orders/pr-gate-readings.ts";
import { SESSION_PR_OUTSIDE_FLAG } from "../work-gate/outside-session-pr.ts";
import { ACCOUNT_LIMIT_FLAG } from "../accounts/account-limit.ts";
import { REFUSE_AUTHOR_FALLBACK_FLAG } from "../gh/gh-author-fallback.ts";
import { VERDICT_DELIVERY_FLAG } from "../review/review-trust.ts";

const REFUSED = 2;

/**
 * The flags a module reads. A name that is not here is refused by `switchFlag`, because an `on` for it would write a record nothing consults and report success.
 */
export const FLAG_REGISTRY: readonly string[] = Object.freeze([REENQUEUE_EJECTED_FLAG, REENQUEUE_INFRA_FLAG, CHAIN_WAIT_FLAG, CLOSED_UNDER_HALF_FLAG, AUTO_UNPARK_FLAG, QUEUE_ENTRY_NO_RUN_FLAG, RECHECK_FLAG, OPEN_PR_HOLD_FLAG, REFUSE_ASKING_ANNOUNCEMENTS_FLAG, PACING_FLAG, ROW_REVIEW_SKILL_FLAG, ACCOUNT_LIMIT_FLAG, SAME_HEAD_REFAIL_FLAG, PR_OWNER_ROUTING_FLAG, CHAIRMAN_REFUSAL_FLAG, OWNERLESS_ASK_FLAG, REFUSE_AUTHOR_FALLBACK_FLAG, VERDICT_DELIVERY_FLAG, SESSION_PR_OUTSIDE_FLAG, BOARD_TRUTH_PAIR_FLAG]);

export const USAGE = [
  "usage: atomaut machinery:flag on|off <name> [--signals=a,b] --session=<you>",
  "       atomaut machinery:flag list",
  `  flags: ${FLAG_REGISTRY.join(", ")}`,
  `  signals: ${STANDARD_MACHINERY_SIGNALS.join(", ")}`,
].join("\n");

export type FlagOutcome = { ok: true; state: CanaryState; line: string } | { ok: false; refusal: string };

/**
 * The command. Returns the exit code: 0 for a switch or a list, 2 for a refusal, with the reason on `err`.
 * The file is written only when it parses: a malformed `machinery-canary.json` is refused and left as it is, since a state read wrong would forget a flag that is on.
 * @param argv what follows `machinery:flag`
 * @param seams what a test replaces
 * @param seams.dir the state directory, which the readers read `machinery-canary.json` from
 * @param seams.now the moment of the switch, in epoch milliseconds
 * @param seams.out where output goes, stdout by default
 * @param seams.err where refusals are written, stderr by default
 */
export function main(argv: readonly string[] = process.argv.slice(2), { dir = REVIEWER_STATE_DIR, now = Date.now(), out = (text: string) => process.stdout.write(text), err = (text: string) => process.stderr.write(text) }: { dir?: string; now?: number; out?: (text: string) => void; err?: (text: string) => void; } = {}): number {
  const [verb, ...rest] = argv;
  const unknown = rest.filter((arg) => arg.startsWith("--") && !/^--(signals|session)=/.test(arg));
  if (unknown.length > 0) return refuse(`REFUSED unknown-flag: ${unknown.join(" ")}\n${USAGE}\n`, err);
  const path = join(dir, CANARY_STATE_FILE);
  const read = readStateOrRefusal(path);
  if ("refusal" in read) return refuse(read.refusal, err);
  if (verb === "list") return printFlagList(read.state, out);
  return switchFromArgs({ verb, rest, path, state: read.state, now, out, err });
}

function readStateOrRefusal(path: string): { state: CanaryState } | { refusal: string } {
  try {
    return { state: readCanaryStateFile(path) };
  } catch (error) {
    return { refusal: `REFUSED: ${path} is unreadable (${String((error as Error).message).split("\n")[0]}); nothing was written\n` };
  }
}

function printFlagList(state: CanaryState, out: (text: string) => void): number {
  out(`${listFlags(state).join("\n")}\n`);
  return 0;
}

function switchFromArgs({ verb, rest, path, state, now, out, err }: { verb: string | undefined; rest: readonly string[]; path: string; state: CanaryState; now: number; out: (text: string) => void; err: (text: string) => void }): number {
  const [name] = rest.filter((arg) => !arg.startsWith("--"));
  const session = flagValueOf(rest, "session") ?? "";
  if (isUsageError(verb, name, session)) return refuse(`${USAGE}\n`, err);
  const signals = namedSignals(flagValueOf(rest, "signals"));
  if (namesNoSignal(signals)) return refuse(`REFUSED: --signals names no signal; a flag that watches nothing passes its hour by default\n`, err);
  const outcome = switchFlag(state, { on: verb === "on", name, signals, session, now });
  if (!outcome.ok) return refuse(`REFUSED: ${outcome.refusal}\n`, err);
  writeJsonObject(path, outcome.state);
  out(`${outcome.line}\n${verb === "on" ? "the canary's hour starts at the gate's next tick" : "a reverted verdict is cleared, so the canary may watch it again"}\n`);
  return 0;
}

function flagValueOf(args: readonly string[], name: string): string | undefined {
  return args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
}

/**
 * The canary state from `path`: the parsed file when it is there, the empty state when it is not. A file that cannot be read or parsed throws, which the caller turns into a refusal.
 * @param path the state file's path
 * @returns the state
 */
function readCanaryStateFile(path: string): CanaryState {
  if (!existsSync(path)) return emptyCanaryState();
  return parseCanaryState(readFileSync(path, "utf8"));
}

/**
 * Whether the arguments are a usage error: the verb is neither `on` nor `off`, or no flag name is given, or no session.
 * @param verb the command's verb
 * @param name the flag's name, if given
 * @param session the session, empty when none is given
 * @returns whether it is a usage error
 */
function isUsageError(verb: string | undefined, name: string | undefined, session: string): boolean {
  if (verb !== "on" && verb !== "off") return true;
  if (name === undefined) return true;
  return session === "";
}

/**
 * Whether `--signals=` was given but names no signal, which a flag that watches nothing would pass its hour by default.
 * @param signals the parsed signals, or undefined when the flag is absent
 * @returns whether it names no signal
 */
function namesNoSignal(signals: string[] | undefined): boolean {
  return signals !== undefined && signals.length === 0;
}

/**
 * The signals `--signals=` names, split on commas with the blank ones dropped; undefined when the flag is absent.
 * @param signalText what `--signals=` names, or undefined when the flag is absent
 * @returns the signals, or undefined
 */
function namedSignals(signalText: string | undefined): string[] | undefined {
  return signalText === undefined ? undefined : signalText.split(",").filter(Boolean);
}

/**
 * One line per flag a module reads, and any other flag the file holds (which no module reads), with who set it.
 * @param state the canary state whose flags are listed
 */
export function listFlags(state: CanaryState): string[] {
  const names = [...new Set([...FLAG_REGISTRY, ...Object.keys(state.flags)])];
  return names.map((name) => {
    const record = state.flags[name] as (FlagRecord & { setBy?: string; setAt?: number }) | undefined;
    const detail = record === undefined ? "" : [record.verdict === null ? null : `verdict ${record.verdict}`, record.setBy === undefined ? null : `set by ${record.setBy} at ${new Date(record.setAt as number).toISOString()}`].filter(Boolean).join(", ");
    const reader = FLAG_REGISTRY.includes(name) ? "" : " (no module reads it)";
    return `${name}  ${machineryFlagOn(state, name) ? "ON " : "OFF"}${detail === "" ? "" : `  ${detail}`}${reader}`;
  });
}

/**
 * The state a switch makes, or the refusal that leaves the file as it was. PURE.
 * The record it writes is the one the canary and the readers consult, so `on` starts the canary's hour at the gate's next tick, and `off` clears a `reverted` verdict so a flag the canary turned off can be tried again.
 * @param state the file's state as it stands
 * @param switch the switch to make: which flag, on or off, watched by which signals, and by whom
 * @param switch.on whether the flag is turned on or off
 * @param switch.name the flag's name, which must be one any module reads
 * @param switch.signals the signals the flag watches; absent is the standard set
 * @param switch.session who makes the switch
 * @param switch.now the moment of the switch, recorded with who made it
 */
export function switchFlag(state: CanaryState, { on, name, signals, session, now }: { on: boolean; name: string; signals?: readonly string[]; session: string; now: number; }): FlagOutcome {
  if (!FLAG_REGISTRY.includes(name)) return { ok: false, refusal: `${name} is not a flag any module reads (${FLAG_REGISTRY.join(", ")}); nothing was written` };
  const unknown = (signals ?? []).filter((signal) => !STANDARD_MACHINERY_SIGNALS.includes(signal));
  if (unknown.length > 0) return { ok: false, refusal: `${unknown.join(", ")} is not a signal the tick records (${STANDARD_MACHINERY_SIGNALS.join(", ")}); nothing was written` };
  const next = withMachineryFlag(state, { name, on, signals: signals ?? STANDARD_MACHINERY_SIGNALS });
  const record: FlagRecord & { setBy: string; setAt: number } = { ...next.flags[name], setBy: session, setAt: now };
  const when = new Date(now).toISOString();
  return { ok: true, state: { ...next, flags: { ...next.flags, [name]: record } }, line: `${name} ${on ? "ON" : "OFF"}, set by ${session} at ${when}` };
}

function refuse(text: string, err: (text: string) => void): number {
  err(text);
  return REFUSED;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) process.exitCode = main();
