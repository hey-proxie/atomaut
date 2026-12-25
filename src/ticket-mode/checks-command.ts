#!/usr/bin/env node
// @ts-check
/**
 * `atomaut ticket:checks <KEY> [--json]`: print how the board's After-merge checks of a ticket stand (HEY-42).
 *
 * A run cannot ask the board: its API answers only to the person's key, which the hook keeps from every run. So a verdict the board reached is read from its checks file, as `ticket:card` reads the queue file. For a
 * check the board takes on by its own data (`after-merge/adopted.ts`) that this board holds no record of, and for a `loop-hour` check it handed to an agent, the verdict over the last hour is worked out here from the
 * instance's minutes and the pages' draw reports.
 * It calls no route, needs no key and writes nothing. Exit 0 when it answered; exit 1 for a host or file that cannot be read; exit 2 for wrong arguments.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { ADOPTED_CHECKS } from "./after-merge/adopted.ts";
import type { CheckRecord } from "./after-merge/checks.ts";
import { loopHourVerdict, verdictLines, type LoopHourVerdict } from "./after-merge/loop-hour.ts";
import { describeObserve, type ObserveSpec } from "./after-merge/observe.ts";
import { afterMergeChecksPath, loadChecks, loadLoopReadings } from "./after-merge/store.ts";
import { hostSettingsOf } from "./worktree-command.ts";

const USAGE = "usage: atomaut ticket:checks <KEY> [--json]";

/** A check as this command answers it: the record's standing, or, for an adopted id the board does not hold, no record of it; with the verdict of the last hour where the board has reached none and a run may need one. */
export type CheckStanding =
  | Readonly<{ id: string; state: CheckRecord["state"]; runner: CheckRecord["runner"]; result?: string; closedBy?: CheckRecord["closedBy"]; watching?: string; undecided?: string; handedOff?: string; verdict?: LoopHourVerdict }>
  | Readonly<{ id: string; state: "no-record"; verdict?: LoopHourVerdict }>;

/** The command's exit code, and what it prints: on stderr when it could not answer (`refused`), else on stdout. */
export type ChecksResult = Readonly<{ code: number; out: string; refused?: true }>;

/** The command as `atomaut ticket:checks` runs it, on the words `argv`: an unknown flag is refused, then its result is printed. */
export function runCommand(argv: string[]): void {
  refuseUnknownFlags(["--json"], { entry: import.meta.url, command: "atomaut ticket:checks" });
  print(main(argv));
}

/** Run the command on its arguments `argv`, for the board `env` names, at the time `now`. */
export function main(argv: readonly string[], env: NodeJS.ProcessEnv = process.env, now: number = Date.now()): ChecksResult {
  const keys = argv.filter((argument) => !argument.startsWith("--"));
  return keys.length === 1 ? answer({ key: keys[0], render: argv.includes("--json") ? asJson : asText }, env, now) : { code: 2, out: USAGE, refused: true };
}

/** What was asked for: the ticket, and how to print its checks. */
type Asked = Readonly<{ key: string; render: (key: string, checks: readonly CheckStanding[]) => string }>;

/** The answer for the ticket `key`, printed by `render`, at the time `now`. A host or a file of `env` that cannot be read is said to be that: it is never a ticket with no check. */
function answer({ key, render }: Asked, env: NodeJS.ProcessEnv, now: number): ChecksResult {
  try {
    return { code: 0, out: render(key, standingsOf(hostSettingsOf(env).stateDir, key, now)) };
  } catch (err) {
    return { code: 1, out: `ticket:checks: ${(err as Error).message}`, refused: true };
  }
}

/** How each check of `key` stands at `now` on the board whose state is in `stateDir`: those it holds, then the adopted ones it does not. */
function standingsOf(stateDir: string, key: string, now: number): CheckStanding[] {
  const { checks } = loadChecks(afterMergeChecksPath(stateDir));
  const lastHour = (spec: ObserveSpec | undefined) => (spec?.kind === "loop-hour" ? { verdict: loopHourVerdict(loadLoopReadings(stateDir), now) } : {});
  const held = Object.values(checks).filter((check) => check.key === key).map((check): CheckStanding => ({ ...standingOf(check), ...lastHour(handedSpec(check)) }));
  const unheld = Object.entries(ADOPTED_CHECKS).filter(([id]) => id.startsWith(`${key}#`) && checks[id] === undefined);
  return [...held, ...unheld.map(([id, { spec }]): CheckStanding => ({ id, state: "no-record", ...lastHour(spec) }))];
}

/** What the board watched for on an open check it has since handed to an agent, read from its `state`, `handedOff` and `observe`, or undefined. PURE. */
const handedSpec = ({ state, handedOff, observe }: CheckRecord): ObserveSpec | undefined => (state === "open" && handedOff !== undefined ? observe?.spec : undefined);

/** The standing of a record the board holds, from its `id`, `state`, `runner`, `result`, `closedBy`, `observe` and `handedOff`. PURE. */
function standingOf({ id, state, runner, result, closedBy, observe, handedOff }: CheckRecord): CheckStanding {
  const watched = state === "open" && runner === "board" && observe !== undefined ? observe : undefined;
  return { id, state, runner, ...(result === undefined ? {} : { result }), ...(closedBy === undefined ? {} : { closedBy }),
    ...(watched === undefined ? {} : { watching: describeObserve(watched.spec), ...(watched.undecided === undefined ? {} : { undecided: watched.undecided }) }),
    ...(state === "open" && handedOff !== undefined ? { handedOff } : {}) };
}

/** The standings `checks` of `key` as a person reads them. PURE. */
const asText = (key: string, checks: readonly CheckStanding[]): string => (checks.length === 0 ? `${key}: no After-merge check on this board` : checks.map(linesOf).join("\n"));

const asJson = (key: string, checks: readonly CheckStanding[]): string => JSON.stringify({ key, checks });

/** The lines of one `check`. PURE. */
const linesOf = (check: CheckStanding): string => (check.state === "no-record" ? unheldLines(check) : heldLines(check)).join("\n");

/** The lines of a check the board holds no record of: its `id`, and the `verdict` of the last hour when there is one. PURE. */
function unheldLines({ id, verdict }: Extract<CheckStanding, { state: "no-record" }>): string[] {
  return [`${id}: no record of it on this board`, ...lastHourLines(verdict)];
}

/** The lines of the `verdict` over the last hour, none when there is no such verdict. PURE. */
const lastHourLines = (verdict: LoopHourVerdict | undefined): string[] => (verdict === undefined ? [] : ["over the last hour:", ...verdictLines(verdict)]);

/** The lines of the record the board holds as `check`. PURE. */
function heldLines(check: Exclude<CheckStanding, { state: "no-record" }>): string[] {
  const { id, state, runner, result, closedBy = "person" } = check;
  const said = [["watching", check.watching], ["not decided", check.undecided], ["handed to an agent", check.handedOff]] as const;
  return [
    `${id}: ${state}, run by ${runner}`,
    ...(result === undefined ? [] : [`closed by ${closedBy}: ${result}`]),
    ...said.flatMap(([name, words]) => (words === undefined ? [] : [`${name}: ${words}`])),
    ...lastHourLines(check.verdict),
  ];
}

/** Print the command's `result`, and set its exit code. */
function print(result: ChecksResult): void {
  (result.refused ? process.stderr : process.stdout).write(`${result.out}\n`);
  process.exitCode = result.code;
}


if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) runCommand(process.argv.slice(2));
