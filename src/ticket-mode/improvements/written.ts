/**
 * `improve propose` with no `--patch` (HEY-642): a model writes the patch. Everything that stops an attempt for nothing is read first; from the question on it has spent, so it counts against
 * the limits however it ends. The switch is read again before the model is asked and again before the evaluation.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { answeredBy, hostAuthor, QUESTION_MAX_USD, questionFor } from "./author.ts";
import type { Answered } from "./author.types.ts";
import { WORK_DIR } from "./folders.ts";
import { appendLedger, attemptsOf, readLedger, triedRefusal } from "./ledger.ts";
import { wordsHash } from "./patch-check.ts";
import type { Asked, Attempting, Stopped, Writing,Written } from "./propose.types.ts";
import { improvementSettingsIn } from "./switch.ts";

export const SWITCHED_OFF = "tickets.improvements.enabled was turned off";

/** The setting as the host file has it at this call, read from the `board`'s or by `settings` when given. THROWS when it cannot be read. */
export const settingsNow = ({ dependencies: { board, settings } }: Pick<Attempting, "dependencies">) =>
  (settings ?? (() => improvementSettingsIn(board.hostPath)))();

/** Has the model write the patch of the attempt `writing`, or says why the attempt ends without one to try. */
export async function writtenPatch(writing: Writing): Promise<Written> {
  const { attempting: { cases, plan } } = writing;
  if (cases.length < plan.minimumCases) return unasked(tooFewCases(writing.attempting));
  const ceiling = ceilingNow(writing.attempting);
  return ceiling === null ? switchedOffUnasked() : askedPatch(writing, Math.min(QUESTION_MAX_USD, ceiling));
}

/** The most the attempt `attempting` may still be spending now: null when the switch is off or the setting cannot be read. */
export function ceilingNow(attempting: Attempting): number | null {
  try {
    const now = settingsNow(attempting);
    return now?.enabled === true ? Math.min(attempting.maxUsd as number, now.maxUsd as number) : null;
  } catch {
    return null;
  }
}

/** Asks the model for the patch of `writing` with at most `budget` dollars, and makes the candidate of what it answers. */
async function askedPatch(writing: Writing, budget: number): Promise<Written> {
  const { draft, costUsd: spentUsd } = await asked(writing, budget);
  if (draft === null) return stopped("the model gave no answer that could be read", { spentUsd });
  const made = await attemptAsync(() => Promise.resolve(writing.candidates.insert(writing.opened, draft)));
  if (!made.ok) return stopped(messageOf(made.error), { spentUsd, draft });
  const tried = patched(writing, wordsHash(made.value.passage));
  if (tried !== null) return stopped(tried, { spentUsd, draft });
  return { made: made.value, hypothesis: draft.hypothesis, spentUsd, assumedUsd: spentUsd ?? budget };
}

export const tooFewCases = ({ cases, plan }: Attempting): string =>
  `too few cases: ${cases.length} holdout cases are free of the evidence, and the plan asks at least ${plan.minimumCases}`;

/** An end before the model was asked, for `reason`: nothing was spent. */
const unasked = (reason: string): Stopped => ({ made: null, hypothesis: "", outcome: { verdict: "inconclusive", reason, costUsd: 0, ran: false } });

/** An end the switch made before the question. It is not held against the same inputs, since turning it on again changes none. */
function switchedOffUnasked(): Stopped {
  const { outcome, ...rest } = unasked(SWITCHED_OFF);
  return { ...rest, outcome: { ...outcome, isRepeatable: true } };
}

/** An end for `reason` after the model was asked, which cost `spentUsd`, with the `draft` when it gave one. */
const stopped = (reason: string, { spentUsd, draft }: Asked): Stopped =>
  ({ made: null, hypothesis: draft?.hypothesis ?? "", outcome: { verdict: "inconclusive", reason, costUsd: spentUsd, ran: true } });

/**
 * Asks the model about the problem `chosen` for what `ask` names, with the brief of `opened`, through `dependencies` and with at most `maxUsd`, and keeps what it printed in `folder`. A run that
 * fails answers nothing.
 */
async function asked({ attempting: { ask, dependencies, chosen }, opened, folder }: Writing, maxUsd: number): Promise<Answered> {
  const { problem, input } = chosen;
  const lesson = input.lessons.find(({ repository, id }) => `lesson:${repository}:${id}` === problem.fingerprint)?.text ?? null;
  const prompt = questionFor({ problem, lesson, days: ask.days, brief: opened.brief });
  const run = await attemptAsync(() => (dependencies.author ?? hostAuthor)({ prompt, cwd: join(folder, WORK_DIR), maxUsd }));
  const stdout = run.ok ? run.value.stdout : "";
  writeFileSync(join(folder, "answer.txt"), run.ok ? `${stdout}${run.value.stderr}` : messageOf(run.error));
  return answeredBy(stdout);
}

/** Puts the patch `patchHash` on the ledger under the attempt `id`, and says why it may not be tried on the problem `chosen`, as read through `dependencies`, or null. */
function patched({ attempting: { dependencies, chosen }, id }: Writing, patchHash: string): string | null {
  const { board: { stateDir }, now } = dependencies;
  const earlier = attemptsOf(readLedger(stateDir)).filter((each) => each.id !== id);
  appendLedger(stateDir, { v: 1, kind: "patch", id, at: now(), patchHash });
  return triedRefusal(earlier, { fingerprint: chosen.problem.fingerprint, patchHash });
}
