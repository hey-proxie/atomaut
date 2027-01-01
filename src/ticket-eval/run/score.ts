/**
 * The checks of one trial, both inside the sandbox: the required check on the builder's own tree, then the same check with the held-out tests put in place, which decides whether it passed.
 */
import { singleQuoted } from "../../lib/text/single-quoted.ts";
import type { Box, CheckAsk, Judged, Ran, ReadyCase, RunContext } from "./run.types.ts";
import { walled } from "./wall.ts";

/**
 * Scores what the builder left. The held-out tests are given to the sandbox only now, after the builder and everything it started has ended.
 * @param place the trial's folder
 * @param ready the case
 * @param context what starts the checks
 */
export async function score(place: Box, ready: ReadyCase, context: RunContext): Promise<Judged> {
  const command = ready.input.check as string;
  const required = await checkIn(place, ready, { script: command, readable: [], context });
  const accepted = await checkIn(place, ready, { script: acceptanceScript(ready), readable: [ready.heldOut], context });
  const checks = { [command]: required.status === 0 };
  if (required.isTimedOut || accepted.isTimedOut) return { outcome: "timeout", reason: "the check ran past the trial's time", checks };
  return accepted.status === 0 ? { outcome: "passed", reason: null, checks } : { outcome: "failed", reason: "the held-out tests did not pass", checks };
}

/** Puts the `heldOut` tests over the builder's tree, removes the `removed` ones, and runs the check of `input`. */
function acceptanceScript({ input, heldOut, removed }: ReadyCase): string {
  const removals = removed.map((path) => `rm -f -- ${singleQuoted(path)} && `).join("");
  return `${removals}cp -R --remove-destination ${singleQuoted(`${heldOut}/.`)} . && ${input.check}`;
}

/** Runs `script` in the builder's `tree`, in the sandbox `wall` of the folder `box`, reading `readable` besides, for at most the time of `input`, started by `context`. */
function checkIn({ box, tree, wall }: Box, { input }: ReadyCase, { script, readable, context }: CheckAsk): Promise<Ran> {
  const arguments_ = walled({ ...wall, readable: [...wall.readable, ...readable], cwd: tree }, ["/bin/sh", "-c", script]);
  return context.launch({ program: "bwrap", args: arguments_, cwd: box, env: {}, timeoutMs: input.trialMinutes * 60_000 });
}
