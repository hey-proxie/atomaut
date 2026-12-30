// @ts-check
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import type { BlockerPullDeclared, PartialOverruled, PullDeclared } from "../../board-view/pull-requests/pull-declared.types.ts";
import { settledByPulls } from "../../board-view/pull-requests/pull-settled.ts";
import { earlierPullsOf } from "../../board-view/steps/plan-steps.ts";
import type { PlanStep } from "../../board-view/steps/plan-steps.types.ts";
import { mergedUrlsOf } from "../../board-view/steps/plan-steps/after-merge.ts";
import { partOfStepOf, repeatingStepOf, stepNamed } from "../../board-view/steps/plan-steps/declaration.ts";
import { pullsOf } from "../../board-view/view-types-and-filters.ts";
import { declarationOf } from "../../ticket-source/ticket-references.ts";
import type { Declaration } from "../../ticket-source/ticket-references.types.ts";
import { doesSayCompletesOnMerge, doesSayNothingRemain, doesSayStepFinishesOnMerge, pullsNamedIn } from "../../ticket-source/ticket-references/partial-line.ts";
import type { Entry, Queue } from "../queue-entries-and-outcomes.ts";
import { replace } from "../queue-entries-and-outcomes.ts";
import type { BlockerDeclarationRead, Part, PartialDeclaration, ReadDeclaration, RecordedDeclaration } from "./queue-declarations.types.ts";

/**
 * The part of a step that `declaration` and the `Part-of:` step `partOf` make, or null: a partial declaration that names that step and is no pass of a repeating step, which keeps its own rule. PURE.
 * @param declaration the pull request's declaration, or null for none
 * @param partOf the step its `Part-of:` line names, or null for none
 */
const partIn = (declaration: Declaration | null, partOf: PlanStep | null): Part | null =>
  partOf && declaration?.kind === "partial" && passOf(declaration) === null ? { remains: declaration.remains, partOf } : null;

/** The part of the latest step among `read`, or null when none is a part. PURE. */
const latestPartOf = (read: readonly ReadDeclaration[]): Part | null =>
  read.map(({ declaration, partOf }) => partIn(declaration, partOf ?? null)).filter((part) => part !== null).toSorted((a, b) => b.partOf.step - a.partOf.step).at(0) ?? null;

/**
 * The merged pull requests of a run, in the order the run lists them. PURE.
 * @param entry the run whose merged pull requests are listed
 */
export const mergedPullUrls = (entry: Entry): string[] => mergedUrlsOf(entry);

/**
 * The addresses the tracker records merged, as last read: what a `Partial:` line that names pull requests is checked against. PURE.
 * @param entry the run whose recorded pull request states are read
 */
export const mergedPullSet = (entry: Entry): ReadonlySet<string> => new Set(Object.entries(entry.pullStates ?? {}).filter(([, state]) => state === "merged").map(([url]) => url.toLowerCase()));

/**
 * The finished runs whose merged pull requests' bodies are still to be read: all their pull requests have merged or closed with one merged, nothing has been recorded yet, the tracker has not
 * canceled the ticket, and no person is known to have completed it. A parked run is read too: the put-back of a ticket the tracker completed does not wait for a workspace to close. A run with a pull
 * request in {@link runPullUrls} still open is read when that has merged, since the sibling rule counts it and the declaration is recorded once. PURE.
 * @param queue the queue whose runs are checked
 */
export const declarationsDue = (queue: Queue): Entry[] => queue.entries.filter((entry) => entry.phase === "finished" && entry.declared === undefined && entry.completedBy !== "person"
  && entry.trackerState !== "canceled" && entry.trackerState !== "duplicate" && settledByPulls(entry) === "completed" && runPullUrls(entry).every((url) => entry.pullStates?.[url] !== "open"));

/**
 * Every pull request the run has, each once: its own ({@link pullsOf}: the outcome's or the round's, and the hook's record of what it opened), then every other the tracker links that is merged or open, less the ones of
 * the plan steps merged before this run and of the earlier runs it continues (the earlier passes of a repeating step). The outcome can leave one out, the tracker's link is the one record that holds it. One that closed unmerged is no work of the run. PURE.
 * @param entry the run whose pull requests are listed
 */
export function runPullUrls(entry: Entry): string[] {
  const earlier = earlierPullsOf(entry);
  const own = pullsOf(entry).map(({ url }) => url);
  const linked = Object.entries(entry.pullStates ?? {}).filter(([url, state]) => (state === "merged" || state === "open") && !earlier.has(url)).map(([url]) => url);
  return [...new Set([...own, ...linked])];
}

/**
 * The `Partial:` words of a declaration that makes the run partial: they name a plan step, or the run has exactly one pull request. Sibling pull requests' free words make none (see {@link declare}). PURE.
 * @param declaration the pull request's declaration, or null for none
 * @param pullCount how many pull requests the run has
 */
const remainsOf = (declaration: Declaration | null, pullCount: number): string | null =>
  declaration?.kind === "partial" && isPartialWordsStanding(declaration, pullCount) ? declaration.remains : null;

/**
 * Whether a partial declaration's `Partial:` words make the run partial: the run has exactly one pull request, or
 * the words name a plan step. PURE.
 * @param declaration the declaration, narrowed to a partial one
 * @param pullCount how many pull requests the run has
 * @returns whether the words make the run partial
 */
function isPartialWordsStanding(declaration: PartialDeclaration, pullCount: number): boolean {
  return pullCount === 1 || stepNamed(declaration.remains) !== null;
}

/**
 * The `Partial:` words of `declaration` when it is a pass of a repeating step, or null. PURE.
 * @param declaration the pull request's declaration, or null for none
 */
const passOf = (declaration: Declaration | null): string | null => (declaration?.kind === "partial" && repeatingStepOf(declaration.remains) !== null ? declaration.remains : null);

/**
 * Whether the words name a plan step that is not the last: `step 1 of 3`. The last step (`step 2 of 2`) is the run's own.
 * @param words the declaration's words
 */
const doesNameLaterStep = (words: string): boolean => {
  const step = stepNamed(words);
  return step !== null && step.step !== step.of;
};

/**
 * What a run's merged pull requests declare, from the bodies read. `closes` when any body closes the ticket, whatever a sibling's `Partial:` line says: a body that closes was reviewed against the whole ticket and the
 * tracker has completed it on that merge, while a sibling's `Partial: step 1 of 2` only says what that sibling delivered, and the merge order is not known. Else `partial`, with the first such body's words, when a body's
 * `Partial:` line names a plan step, or when the run has exactly one pull request and its body has a `Partial:` line; else `partial` when a body is a pass of a repeating step, with the last such body's words; else `none`. A run of several pull requests whose bodies say `Refs` with a `Partial:` line in free words is the brief's own
 * convention for pull requests that finish the ticket together (`worker-files.ts`: each `Partial:` names the run's other pull requests), so that is `none`, not a remainder.
 * A body with a `Part-of:` line (HEY-353) is a part of a step: it is `partial` with that step as `partOf`, however many pull requests the run has, and its words never read as `Closes`. A sibling that names a step and is no part finishes that step, so it wins. Parts that finish their step together finish it too ({@link finishedByParts}, HEY-524). `merged` is what the tracker records merged;
 * a `Partial:` line that only describes the run's own pull requests, all of which are in it ({@link doesFinishRun}), is read as `Closes`. PURE.
 * @param read the merged pull requests' bodies, as read
 * @param pullCount how many pull requests the run has
 * @param merged the addresses the tracker records merged
 */
export function declare(read: readonly ReadDeclaration[], pullCount: number, merged: ReadonlySet<string> = new Set()): PullDeclared {
  const urls = read.map(({ url }) => url);
  const notParts = read.filter(({ declaration, partOf }) => partIn(declaration, partOf ?? null) === null);
  const declarations = notParts.map(({ declaration }): Declaration | null => declaration?.kind === "partial" && doesFinishRun(declaration.remains, merged) ? { kind: "closes" } : declaration);
  if (declarations.some((declaration) => declaration?.kind === "closes")) return { kind: "closes", urls };
  const remains = declarations.map((declaration) => remainsOf(declaration, pullCount)).find((words) => words !== null);
  if (remains !== undefined && remains !== null) return { kind: "partial", remains, urls };
  const part = latestPartOf(read);
  if (part !== null) return finishedByParts(read, part.partOf, merged) ?? { kind: "partial", ...part, urls };
  const pass = declarations.map(passOf).findLast((words) => words !== null);
  return pass === undefined ? { kind: "none", urls } : { kind: "partial", remains: pass, urls };
}

/**
 * What the parts among `read` declare once they finish the latest step together (HEY-524), or null while anything leaves it open: every `Partial:` line read, less those of parts of an earlier step, must be of a
 * part of this step and say it finishes on merges that have happened ({@link isStepFinishedBy}). The last step closes the ticket, as a `Closes` line does; an earlier one is finished in the board's own words, with no `partOf`. PURE.
 * @param read the merged pull requests' bodies, as read
 * @param latest the step those parts name
 * @param merged the addresses the tracker records merged
 */
function finishedByParts(read: readonly ReadDeclaration[], latest: PlanStep, merged: ReadonlySet<string>): PullDeclared | null {
  const { step, of } = latest;
  if (read.some((body) => isHoldingStepOpen(body, latest, merged))) return null;
  const urls = read.map(({ url }) => url);
  return step === of ? { kind: "closes", urls } : { kind: "partial", remains: `step ${step} of ${of} finished: every pull request its parts name has merged`, urls };
}

/**
 * Whether one body keeps the step `latest` from finishing: it has a `Partial:` line and is no part of an earlier step, and it is either no part of this one or its line does not say the step finishes on merges that have happened. PURE.
 * @param read the body, as read
 * @param latest the step, and the plan's size
 * @param merged the addresses the tracker records merged
 */
function isHoldingStepOpen(read: ReadDeclaration, latest: PlanStep, merged: ReadonlySet<string>): boolean {
  const { declaration, partOf } = read;
  if (declaration?.kind !== "partial") return false;
  if (partOf !== undefined && partOf.step < latest.step) return false;
  return partOf?.step !== latest.step || partOf.of !== latest.of || !isStepFinishedBy(declaration.remains, latest, merged);
}

/**
 * Whether a `Partial:` line's words say that the step `planStep` finishes once pull requests have merged ({@link doesSayStepFinishesOnMerge}), every `step N of M` they name is that step or the one before it in the same plan,
 * and they name at least one pull request, all of them in `merged`. PURE.
 * @param words the `Partial:` line's words
 * @param planStep the step, and the plan's size
 * @param merged the addresses of merged pull requests, lower-cased
 */
function isStepFinishedBy(words: string, planStep: PlanStep, merged: ReadonlySet<string>): boolean {
  const { step, of } = planStep;
  const isOfThisStep = stepsWrittenIn(words).every((named) => named.of === of && (named.step === step || named.step === step - 1));
  const named = pullsNamedIn(words);
  return isOfThisStep && doesSayStepFinishesOnMerge(words, planStep) && named.length > 0 && named.every((url) => merged.has(url));
}

/**
 * Every `step N of M` the words write, step 0 included, emphasis ignored. PURE.
 * @param words the words of a `Partial:` line
 */
const stepsWrittenIn = (words: string): PlanStep[] => words.replaceAll(/[*_`]/g, "").matchAll(/\bstep\s+(\d+)\s+of\s+(\d+)\b/gi).map(([, step, of]) => ({ step: Number(step), of: Number(of) })).toArray();

/**
 * Whether a `Partial:` line only describes the run's own pull requests, every one of which has merged: its words say the ticket completes when pull requests have merged ({@link doesSayCompletesOnMerge}), they
 * name no step that is not the last (`step 2 of 2` is the run's own), and every pull request they name is in `merged`. A line that names a step before the last, a pull request not recorded merged (another ticket's,
 * say), or work to do (`step 2 of 2: the docs`, which asks a person) is a remainder. PURE.
 * @param words the `Partial:` line's words
 * @param merged the addresses the tracker records merged
 */
function doesFinishRun(words: string, merged: ReadonlySet<string>): boolean {
  if (merged.size === 0 || !doesSayCompletesOnMerge(words) || doesNameLaterStep(words)) return false;
  return pullsNamedIn(words).every((url) => merged.has(url));
}

/**
 * What one merged pull request of a BLOCKER declares of the blocker's ticket `key`, by the grammar and the rule ({@link remainsOf}) {@link declare} reads a run's with: a `Partial:` line leaves the ticket open when it names a plan
 * step, a pass of a repeating one included, the blocker has exactly one pull request (`pullCount`), or the body is a part of a step (HEY-353); sibling pull requests that finish the ticket together, each with free words, declare `none`. PURE.
 * @param body the pull request's body
 * @param key the blocker's ticket key
 * @param options how many pull requests the blocker has, and the closing keywords the body is read with
 * @param options.pullCount how many pull requests the blocker has
 * @param options.keywords the closing keywords the body is read with
 */
export function declaredByBlockerPull(body: string, key: string, { pullCount, keywords }: BlockerDeclarationRead): BlockerPullDeclared {
  const declaration = declarationOf(body, key, keywords);
  const remains = partIn(declaration, partOfStepOf(body))?.remains ?? remainsOf(declaration, pullCount) ?? passOf(declaration);
  if (remains !== null) return { kind: "partial", remains };
  return { kind: declaration?.kind === "closes" ? "closes" : "none" };
}

/**
 * Record what `key`'s merged pull requests declared, and let it decide the run's `partial`: `closes` drops it, `partial` replaces it with the body's words, `none` leaves the outcome's as it is.
 * Where that overrules the outcome, the outcome's words and the declaration are kept beside it (see {@link followed}). A run that is not finished is left as it is. PURE.
 * Where the outcome's own words decided the declaration (HEY-530), nothing overruled them.
 * A worker can get the outcome's words wrong, as when the outcome listed what was done while the pull request said `Closes` and delivered the whole ticket.
 * @param queue the queue holding the run
 * @param key the key of the run's ticket
 * @param options what the merged pull requests declared, and the closing keyword the card names a `closes` declaration with
 * @param options.declared what the merged pull requests declared
 * @param options.closing the closing keyword the card names a `closes` declaration with
 * @param options.isFromOutcome whether the outcome's words changed what the bodies declare
 */
export function recordDeclared(queue: Queue, key: string, { declared, closing, isFromOutcome = false }: RecordedDeclaration): Queue {
  return replace(queue, key, (entry) => {
    if (entry.phase !== "finished") return entry;
    const rest = withoutKeys(entry, "partialOverruled", "declarationUnread");
    const pull = declared.kind === "partial" ? `Partial: ${declared.remains}` : `${closing} ${key}`;
    const next = { ...followed(rest, declared, pull), declared };
    return isFromOutcome ? withoutKeys(next, "partialOverruled") : next;
  });
}

/**
 * Whether an outcome's `partial` words agree with a body that closes the ticket: nothing remains, the ticket completes when the run's pull requests merge and no earlier step is named, or the last step finishes on the merge of pull requests among them (HEY-524).
 * @param outcome the outcome's `partial` words
 * @param urls the run's merged pull requests
 */
const doesAgreeWithClose = (outcome: string, urls: readonly string[]): boolean => doesSayNothingRemain(outcome) || (doesSayCompletesOnMerge(outcome) && !doesNameLaterStep(outcome)) || doesSayLastStepFinishes(outcome, urls);

/**
 * Whether the words say that the last step of the plan they name finishes on the merge of pull requests among `urls`: `step 1 of 2; step 2 finishes when <url> has merged`. PURE.
 * @param words the outcome's `partial` words
 * @param urls the run's merged pull requests
 */
function doesSayLastStepFinishes(words: string, urls: readonly string[]): boolean {
  return stepsWrittenIn(words).some(({ of }) => isStepFinishedBy(words, { step: of, of }, lowerCased(urls)));
}

const lowerCased = (urls: readonly string[]): ReadonlySet<string> => new Set(urls.map((url) => url.toLowerCase()));

/**
 * `entry` with its `partial` as the declaration says. A disagreement is a `Closes` against an outcome that has a `partial` naming work to do (not one that says nothing remains), or a `Partial:` against an outcome with none or one that names another step;
 * different words for the same step are none. `pull` is the declaration as the card names it. PURE.
 * @param entry the run, with its `partial` as the outcome has it
 * @param declared what the merged pull requests declared
 * @param pull the declaration as the card names it
 */
function followed(entry: Entry, declared: PullDeclared, pull: string): Entry {
  const { partial: outcome, ...whole } = entry;
  const overruled = (words: string | null): PartialOverruled => ({ outcome: words, pull, urls: declared.urls });
  switch (declared.kind) {
    case "none": { return entry; }
    case "closes": { return outcome === undefined || doesAgreeWithClose(outcome, declared.urls) ? whole : { ...whole, partialOverruled: overruled(outcome) }; }
    case "partial": {
      const isAgrees = outcome !== undefined && doesAgreeWithPartial(outcome, declared.remains, declared.urls);
      return { ...whole, partial: declared.remains, ...(!isAgrees && { partialOverruled: overruled(outcome ?? null) }) }; }
  }
}

/**
 * Whether an outcome's `partial` words agree with a `Partial:` declaration: they name the same step, or say that the step it names finishes on the merge of pull requests among `urls` (HEY-524). PURE.
 * @param outcome the outcome's `partial` words
 * @param pull the declaration's words
 * @param urls the run's merged pull requests
 */
function doesAgreeWithPartial(outcome: string, pull: string, urls: readonly string[]): boolean {
  const finished = stepNamed(pull);
  return !doesNameOtherStep(outcome, pull) || (finished !== null && isStepFinishedBy(outcome, finished, lowerCased(urls)));
}

/**
 * Whether two `partial` declarations name different steps of the plan: no step at all on both is the same, and different words for the same step are too. PURE.
 * @param outcome the outcome's `partial` words
 * @param pull the declaration's `Partial:` words
 */
function doesNameOtherStep(outcome: string, pull: string): boolean {
  const [fromOutcome, fromPull] = [stepNamed(outcome), stepNamed(pull)];
  return fromOutcome === null || fromPull === null ? fromOutcome !== fromPull : fromOutcome.step !== fromPull.step || fromOutcome.of !== fromPull.of;
}
