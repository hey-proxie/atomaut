/**
 * The checks of one trial, both inside the sandbox: the required check on the builder's own tree, then the same check with the held-out tests put in place, which decides whether it passed.
 * The recipe's dependency install is left out: it was done before any builder ran, and the sandbox has no registry to repeat it from.
 */
import { singleQuoted } from "../../lib/text/single-quoted.ts";
import { withoutInstall } from "../capture/code-host.ts";
import type { Box, CheckAsk, Judged, Ran, ReadyCase, RunContext } from "./run.types.ts";
import { inWall } from "./wall.ts";

/**
 * Scores what the builder left. The held-out tests are given to the sandbox only now, after the builder and everything it started has ended.
 * @param place the trial's folder
 * @param ready the case
 * @param context what starts the checks
 */
export async function score(place: Box, ready: ReadyCase, context: RunContext): Promise<Judged> {
  const command = ready.input.check as string;
  const required = await checkIn(place, ready, { script: withoutInstall(command), readable: [], context });
  const accepted = await checkIn(place, ready, { script: acceptanceScript(ready), readable: [ready.heldOut], context });
  const checks = { [command]: required.status === 0 };
  if (required.isTimedOut || accepted.isTimedOut) return { outcome: "timeout", reason: "the check ran past the trial's time", checks };
  return accepted.status === 0 ? { outcome: "passed", reason: null, checks } : { outcome: "failed", reason: "the held-out tests did not pass", checks };
}

/** Puts the `heldOut` tests over the builder's tree, removes the `removed` ones, and runs the check of `input`. */
function acceptanceScript({ input, heldOut, removed }: ReadyCase): string {
  const removals = removed.map((path) => `rm -f -- ${singleQuoted(path)} && `).join("");
  return `${removals}cp -R --remove-destination ${singleQuoted(`${heldOut}/.`)} . && ${withoutInstall(input.check as string)}`;
}

/** Runs `script` in the builder's `tree`, in its sandbox `wall`, reading `readable` besides, for at most the time of `input`, started by `context`. */
function checkIn({ tree, wall }: Box, { input }: ReadyCase, { script, readable, context }: CheckAsk): Promise<Ran> {
  return context.launch(inWall({ ...wall, readable: [...wall.readable, ...readable], cwd: tree }, ["/bin/sh", "-c", script], input.trialMinutes * 60_000));
}
