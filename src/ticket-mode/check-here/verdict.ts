/** The verdict of a check run for another ticket (HEY-580): no output, or a command it did not run, is `not run` and never `passed`. PURE. */
// @ts-check
import type { BashCall, HereOutcome, Judged, Judgement } from "./check-here.types.ts";
import { redacted } from "./text.ts";

/** The most characters of a command a reason names it by. */
const NAMED_CHARS = 100;

/**
 * The verdict of a run, why, and the commands to show. A run with no outcome shows every command that did run, but those of its own paperwork.
 * @param judged the run's outcome, its transcript's calls, and the board's reason for one that ended without an outcome
 */
export function judgementOf(judged: Judged): Judgement {
  const { outcome, calls } = judged;
  if (outcome === null) return { verdict: "not run", reason: judged.boardReason, shown: ranForTheCheck(calls ?? [], judged.runDirectory) };
  if (calls === null) return { verdict: "not run", reason: "the run's transcript cannot be read, so nothing shows what its commands printed", shown: [] };
  return listedJudgement(outcome, calls);
}

/** The `calls` that ran and do not name the run's own folder, `runDirectory`. */
function ranForTheCheck(calls: readonly BashCall[], runDirectory: string): BashCall[] {
  return calls.filter((call) => call.refused === undefined && !call.command.includes(runDirectory));
}

/** The judgement of a run that ended on `outcome`, with the `calls` of its transcript. */
function listedJudgement(outcome: HereOutcome, calls: readonly BashCall[]): Judgement {
  const last = new Map(calls.map((call) => [call.command, call]));
  const listed = outcome.commands.map((command) => command.trim());
  const shown = listed.flatMap((command) => last.get(command) ?? []);
  const doubt = listed.length === 0 ? `the run listed no command (it said: ${outcome.reason})` : firstDoubt(listed, last);
  if (doubt !== null) return { verdict: "not run", reason: doubt, shown };
  return { verdict: outcome.kind === "not-run" ? "not run" : outcome.kind, reason: outcome.reason, shown };
}

/** Why the first of the `listed` commands that does not count does not, by the `last` call of each, or null when all count. */
function firstDoubt(listed: readonly string[], last: ReadonlyMap<string, BashCall>): string | null {
  return listed.map((command) => doubtOf(command, last.get(command))).find((doubt) => doubt !== null) ?? null;
}

/** Why the command `listed` does not count, or null when it ran and printed something. `call` is the last call of it. */
function doubtOf(listed: string, call: BashCall | undefined): string | null {
  if (call === undefined) return `a listed command is not in the run's transcript: ${named(listed)}`;
  if (call.refused !== undefined) return `a listed command ${call.refused}: ${named(listed)}`;
  return call.output === "" ? `a listed command printed nothing: ${named(listed)}` : null;
}

/** A `command` as a reason names it: its first line, cut. A secret line goes before the cut, which could leave too little of it to be known. */
function named(command: string): string {
  return redacted(command).text.split("\n", 1)[0].slice(0, NAMED_CHARS);
}
