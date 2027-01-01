/**
 * `improve propose` with no `--patch` (HEY-642): a model writes the patch. Everything that stops an attempt for nothing is read first; from the question on it has spent, so it counts against
 * the limits however it ends. The switch is read again before the model is asked and again before the evaluation.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import type { ExecResult } from "../../plugins/manifest.ts";
import { removeTree } from "../../ticket-eval/run/leftovers.ts";
import { answeredBy, hostAuthor, QUESTION_MAX_USD, questionFor } from "./author.ts";
import type { Asking } from "./author.types.ts";
import { appendLedger, attemptsOf, readLedger, triedRefusal } from "./ledger.ts";
import { wordsHash } from "./patch-check.ts";
import type { Asked, Attempting, Stopped, Writing,Written } from "./propose.types.ts";
import { improvementSettingsIn } from "./switch.ts";

const SWITCHED_OFF = "tickets.improvements.enabled was turned off";
/** A program that never started, by what the exec says of it; one that was cut may have spent. */
const NEVER_STARTED = /ENOENT|EACCES/;

/** The setting as the host file has it at this call, read from the `board`'s or by `settings` when given. THROWS when it cannot be read. */
export const settingsNow = ({ dependencies: { board, settings } }: Pick<Attempting, "dependencies">) =>
  (settings ?? (() => improvementSettingsIn(board.hostPath)))();

/** Has the model write the patch of the attempt `writing`, or says why the attempt ends without one to try. */
export async function writtenPatch(writing: Writing): Promise<Written> {
  const { attempting: { cases, plan } } = writing;
  if (cases.length < plan.minimumCases) return unasked(tooFewCases(writing.attempting));
  const ceiling = ceilingNow(writing.attempting);
  return typeof ceiling === "string" ? unasked(ceiling) : askedPatch(writing, Math.min(QUESTION_MAX_USD, ceiling));
}

/** The most the attempt `attempting` may still be spending now, or why it may spend nothing more: the switch is off, or the setting cannot be read. */
export function ceilingNow(attempting: Attempting): number | string {
  try {
    const now = settingsNow(attempting);
    return now?.enabled === true ? Math.min(attempting.maxUsd as number, now.maxUsd as number) : SWITCHED_OFF;
  } catch (error) {
    return `tickets.improvements could not be read: ${messageOf(error)}`;
  }
}

/** Asks the model for the patch of `writing` with at most `budget` dollars, and makes the candidate of what it answers. */
async function askedPatch(writing: Writing, budget: number): Promise<Written> {
  const { draft, costUsd: spentUsd, isUnspent } = await asked(writing, budget);
  if (draft === null) return isUnspent ? unasked("the model could not be asked") : stopped("the model gave no answer that could be read", { spentUsd });
  const made = await attemptAsync(() => Promise.resolve(writing.candidates.insert(writing.opened, draft)));
  if (!made.ok) return stopped(messageOf(made.error), { spentUsd, draft });
  const tried = patched(writing, wordsHash(made.value.passage));
  if (tried !== null) return stopped(tried, { spentUsd, draft });
  return { made: made.value, hypothesis: draft.hypothesis, spentUsd, assumedUsd: spentUsd ?? budget };
}

export const tooFewCases = ({ cases, plan }: Attempting): string =>
  `too few cases: ${cases.length} holdout cases are free of the evidence, and the plan asks at least ${plan.minimumCases}`;

/** An end for `reason` with nothing spent. */
const unasked = (reason: string): Stopped => ({ made: null, hypothesis: "", outcome: { verdict: "inconclusive", reason, costUsd: 0, ran: false } });

/** An end for `reason` after the model was asked, which cost `spentUsd`, with the `draft` when it gave one. */
const stopped = (reason: string, { spentUsd, draft }: Asked): Stopped =>
  ({ made: null, hypothesis: draft?.hypothesis ?? "", outcome: { verdict: "inconclusive", reason, costUsd: spentUsd, ran: true } });

/**
 * Asks the model about the problem `chosen` for what `ask` names, with the brief of `opened`, through `dependencies` and with at most `maxUsd`, and keeps what it printed in `folder`. A run that
 * fails answers nothing. It starts in an empty folder of its own, since a run of `claude` is told the folder it is in.
 */
async function asked({ attempting: { ask, dependencies, chosen }, opened, folder }: Writing, maxUsd: number): Promise<Asking> {
  const { problem, input } = chosen;
  const lesson = input.lessons.find(({ repository, id }) => `lesson:${repository}:${id}` === problem.fingerprint)?.text ?? null;
  const prompt = questionFor({ problem, lesson, days: ask.days, brief: opened.brief });
  const cwd = mkdtempSync(join(tmpdir(), "improve-ask-"));
  const run = await attemptAsync(() => (dependencies.author ?? hostAuthor)({ prompt, cwd, maxUsd }));
  removeTree(cwd);
  writeFileSync(join(folder, "answer.txt"), run.ok ? printedBy(run.value) : messageOf(run.error));
  return askingOf(run.ok ? run.value : null);
}

const printedBy = ({ stdout, stderr, spawnError = "" }: ExecResult): string => [stdout, stderr, spawnError].join("\n");

/** What the run that answered `result`, null when it threw, says. It spent nothing when it never started or says it cost 0. */
function askingOf(result: ExecResult | null): Asking {
  const answered = answeredBy(result?.stdout ?? "");
  return { ...answered, isUnspent: answered.costUsd === 0 || NEVER_STARTED.test(result?.spawnError ?? "") };
}

/** Puts the patch `patchHash` on the ledger under the attempt `id`, and says why it may not be tried on the problem `chosen`, as read through `dependencies`, or null. */
function patched({ attempting: { dependencies, chosen }, id }: Writing, patchHash: string): string | null {
  const { board: { stateDir }, now } = dependencies;
  const earlier = attemptsOf(readLedger(stateDir)).filter((each) => each.id !== id);
  appendLedger(stateDir, { v: 1, kind: "patch", id, at: now(), patchHash });
  return triedRefusal(earlier, { fingerprint: chosen.problem.fingerprint, patchHash });
}
