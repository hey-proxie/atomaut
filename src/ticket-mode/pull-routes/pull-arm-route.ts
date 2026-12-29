// @ts-check
/**
 * A person's ask to the arm bot for an approved, green pull request, through the board (A11-506): `POST /api/pulls/arm`.
 *
 * THE ARM BOT ARMS, NEVER THE BOARD. `atomaut mcp`'s `arm` sends here when an approved, green pull request sits out of the merge queue (agent-org#2097, 2026-12-04, which a person's session dispatched over ssh). The one write to the code
 * host is `requestStackMerge` (contract 1.16), which dispatches `auto-arm.yml`'s `arm-approved` on the default branch: that job re-reads the pull request with its own token, and arms a plain one with auto-merge or merges a stacked one with
 * the stack merge, only when it is open, approved, unheld, of the same repository and into `main`. So this route never merges, and cannot bypass review even if one of its own checks were wrong.
 *
 * THE CHECKS, THEN THE RECORD, THEN THE DISPATCH. In this order, each step stopping everything after it when it fails, and nothing written before the record: `confirm: true` and the operations; the ticket read; the pull request read;
 * a pull request already queued, merged or armed answered as such, with nothing written; every condition checked and each unmet one named in ONE refusal (open, into the default branch, approved at its head or at an equal patch, green on
 * its required checks, no `hold:` label); the person's decision recorded in the ticket's Decisions (`recordDecision`, under its lock); and only then the arm bot asked.
 *
 * A HOLD `disarm` PLACED ENDS HERE (HEY-368). Its `hold:board` alone is no unmet condition, nor are required checks that the hold itself may keep from green; any other `hold:` label still is, and so is anything else that wants `hold:board`
 * ({@link otherHolderOf}). Once every condition holds and the decision is recorded, the label is lifted and the record dropped, and only then is the arm bot asked. A pull request found already queued or armed under such a hold has it ended
 * too, so `arm` recovers a disarm the host refused.
 *
 * A HEAD NOT APPROVED IS NOT REFUSED UNDER A HAND HOLD (HEY-468): the hand hold ends, after the decision, and the arm bot is asked for nothing. Only a closed pull request, another base and unreported labels refuse it. Whatever else holds the
 * pull request goes on holding it, and the answer names it.
 *
 * IT LIVES UNDER `/api/pulls/`, AND THE TICKET HOOK REFUSES IT TO EVERY RUN (`BOARD_PULL_ROUTE_REFUSAL`): runs never arm a pull request this way.
 */
import { workflowRunIdOf } from "../../ci/newest-check-run.ts";
import { BOARD_HOLDER, HOLD_PREFIX, holdersOf } from "../../holds/hold-label.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { isPending, isRed } from "../../mcp/check-state.ts";
import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import type { StackMergeFacts } from "../../plugins/contracts/code-host/merge-queue.types.ts";
import type { PullRecord } from "../../plugins/contracts/code-host-pull-record.types.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import { HOLD_OWN_JOBS } from "../../pulls/red-pr.ts";
import { commonRefusal, whoOf } from "../board-routes/tracker-write-route/request-checks.ts";
import { firstLine, recordDecision } from "../decisions/decision-route.ts";
import { askHoldLine, withAsks } from "../merge-holds/ask.ts";
import { holdChanges, purposeHoldLine } from "../merge-holds/decide.ts";
import type { Holds } from "../merge-holds/decide.types.ts";
import { recordHoldEnd } from "../merge-holds/ends.ts";
import { wordsOf } from "../merge-holds/person.ts";
import { amendHolds, recordedHolds, without } from "../merge-holds/store.ts";
import { REFUSAL_JOB } from "../pool-reviewers/held-review-checks.ts";
import { reviewerLogin } from "../reviewer-port/reviewer-port.ts";
import { loadAnswers, sessionAnswersPath } from "../session-asks/session-answers.ts";
import type { Answer, Body, HeadingField, PullRef, PullRouteDependencies } from "./index.types.ts";
import type { AlreadyArmed, AlreadyFound, Approval, Armed, Arming, ArmingDependencies, ArmingHost, ConditionsInput, ConditionsMet, ConditionsRefused, ConditionsWaiting, DecisionOptions, HandHeld, HandHoldEnded, NamedItem, NamedPull, PullArmDependencies, PullArmRequest, ReviewVerdict, Unmet, UrlHead, Waiting } from "./pull-arm-route.types.ts";
import { descriptionOf, resolved } from "./pull-route.ts";










const BOARD_HOLD_LABEL = `${HOLD_PREFIX}${BOARD_HOLDER}`;

const TICKET_KEY = /^[A-Za-z0-9_-]+$/;
const NOTHING_DONE = "nothing was recorded or dispatched";
/** What the code host must be able to do for an arm. */
const ARM_FEATURES = ["readPullRecord", "stackMergeFactsOf", "requestStackMerge"] as const;

const refuse = (status: number, error: string): Answer => [status, { error }];
const short = (sha: string): string => sha.slice(0, 7);
const names = (items: readonly NamedItem[]): string => items.map(({ name }) => name).join(", ");

/**
 * The arm route over `dependencies`, for `request`: `POST /api/pulls/arm` with `{ pull, key, who?, confirm }` checks the conditions, records the decision in `key`'s Decisions, then asks the arm bot; undefined for any other request. A malformed
 * request, a missing `confirm: true` or a code host or tracker without the operation is a 400, a ticket the tracker does not have a 404, an unmet condition a 409 that names each one (and a ticket whose Decisions another write holds), an
 * arm bot that could not be asked a 502 that says the decision was recorded, and a read that could not be made a 503.
 */
export async function pullArmRoute(dependencies: PullArmDependencies, request: PullArmRequest): Promise<Answer | undefined> {
  if (request.method !== "POST" || request.path !== "/api/pulls/arm") return undefined;
  return armPull(dependencies, request.body);
}

/** The arm `body` asks for, over `dependencies`, up to the read of the pull request: see the module's header. */
async function armPull(dependencies: PullArmDependencies, body: Body): Promise<Answer> {
  const refusal = armRequestRefusal(body);
  if (refusal !== null) return refuse(400, refusal);
  const { codeHost, source } = dependencies;
  if (!hasFeatures(codeHost, ...ARM_FEATURES)) return refuse(400, cannotArm(codeHost));
  if (source.updateTicketText === undefined) return refuse(400, `this instance's tracker cannot edit a ticket's text, so the decision cannot be recorded: ${NOTHING_DONE}`);
  return armNamed({ ...dependencies, codeHost }, body);
}

/** The arm of the pull request `body` names, over `dependencies`, once the request and the operations it needs are checked. */
async function armNamed(dependencies: ArmingDependencies, body: Body): Promise<Answer> {
  const named = await resolved(dependencies, body.pull);
  if ("error" in named) return refuse(400, named.error);
  const key = body.key as string;
  const ticket = await descriptionOf(dependencies.source, key, NOTHING_DONE);
  return Array.isArray(ticket) ? ticket : armRead(dependencies, { key, pull: named.pull }, body);
}

/** The arm `named` asks for (its pull request, for its ticket's key), over `dependencies`, from the read of the pull request on: already done, refused, or recorded and asked, with `body`'s `who` heading the decision. */
async function armRead(dependencies: ArmingDependencies, named: NamedPull, body: Body): Promise<Answer> {
  const { key, pull } = named;
  const record = await dependencies.codeHost.readPullRecord(pull.url);
  if (record === null) return refuse(503, `could not read ${pull.short} from the code host: ${NOTHING_DONE}`);
  const byHand = handHeldOf(dependencies, pull.url);
  const already = alreadyOf(record);
  if (already !== null) return alreadyAnswer({ key, pull, already, byHand, head: record.head });
  const checked = await conditionsOf(dependencies.codeHost, pull, { record, byHand, asked: askRefusalOf(dependencies, pull.url) });
  if ("status" in checked) return refuse(checked.status, checked.error);
  if ("waitsFor" in checked) return recordThenEnd(dependencies, { key, pull, record, ...checked }, body);
  return recordThenAsk(dependencies, { key, pull, record, byHand, ...checked }, body);
}

/** Why an ask holds the pull request at `url`, by the queue and the record now, so one declared since the last pass counts too; null when none does, or the board serves no `queue` and `stateDir`, or its `codeHost` can hold nothing. */
function askRefusalOf({ stateDir, queue, codeHost }: PullArmDependencies, url: string): string | null {
  if (stateDir === undefined || queue === undefined || !hasFeatures(codeHost, "holdFromQueue")) return null;
  const held = recordedHolds(stateDir);
  if (held === null) return null;
  const purpose = held[url]?.onPurpose;
  return purpose === undefined ? askLineOf({ stateDir, queue, held }, url) : purposeHoldLine(purpose);
}

/** {@link askRefusalOf} of `url` over the record `held` of `stateDir` and `queue`: the ask's line, or that the session's answers cannot be read. */
function askLineOf({ stateDir, queue, held }: Pick<HandHeld, "stateDir" | "queue" | "held">, url: string): string | null {
  const answersPath = sessionAnswersPath(stateDir);
  try {
    const hold = withAsks(held, queue(), loadAnswers(answersPath))[url];
    return hold?.ask === undefined ? null : askHoldLine(hold.key, hold.ask);
  } catch (error) {
    return `whether an ask holds it is not known: ${answersPath} cannot be read (${firstLine(error)})`;
  }
}

/** The hand hold on the pull request at `url` that can be ended: null when there is none, or the board has no `stateDir`, `queue` or `codeHost` operation to end one with. `now` dates the end. */
function handHeldOf({ stateDir, queue, codeHost, now }: PullArmDependencies, url: string): HandHeld | null {
  if (stateDir === undefined || queue === undefined || !hasFeatures(codeHost, "holdFromQueue")) return null;
  const held = recordedHolds(stateDir);
  return held?.[url]?.byHand === undefined ? null : { stateDir, queue, held, codeHost, now };
}

/** The answer for the pull request `found` that there is nothing to ask for, its hand hold ended first unless it merged. */
async function alreadyAnswer(found: AlreadyFound): Promise<Answer> {
  const { key, pull, already, byHand } = found;
  const answer: AlreadyArmed = { url: pull.url, key, already };
  if (byHand === null || already === "merged") return [200, answer];
  const failure = await endHandHold(byHand, { url: pull.url, head: found.head });
  if (failure !== null) return refuse(502, `${pull.short} is already ${already}, but the hold disarm placed could not be ended: ${failure}`);
  return [200, { ...answer, handHoldEnded: true } satisfies AlreadyArmed];
}

/**
 * The decision that the hand hold of `waiting` ends before its head is approved, recorded in its ticket's Decisions over `dependencies`, headed by `body`'s `who`, then the hold ended: what the decision route refused, a 502 when the hold could
 * not be ended, else the answer. The arm bot is not asked.
 */
async function recordThenEnd(dependencies: PullRouteDependencies, waiting: Waiting, body: Body): Promise<Answer> {
  const { key, pull, record, byHand, waitsFor } = waiting;
  const [status, written] = await recordDecision(dependencies, key, { text: waitingDecisionText(record, waitsFor), ...whoOf(body), recordOnly: true });
  if (status !== 200) return [status, written];
  const { heading } = written as HeadingField;
  const now = unchangedHoldOf(byHand, pull.url);
  if (typeof now === "string") return stillHeldRefusal(waiting, heading, now);
  const stillHeld = stillHeldOf(waiting, now);
  const failure = await endHandHold(now, { url: pull.url, head: record.head });
  if (failure !== null) return stillHeldRefusal(waiting, heading, failure);
  return [200, { url: pull.url, key, heading, head: record.head, handHoldEnded: true, waitsFor, stillHeld } satisfies HandHoldEnded];
}

/** The 502 for a hand hold on `pull` that is still on for `why`, though the decision stands under `heading` in `key`'s Decisions. */
function stillHeldRefusal({ key, pull }: Pick<Arming, "key" | "pull">, heading: string, why: string): Answer {
  return refuse(502, `the decision was recorded in ${key}'s Decisions under "${heading}", but ${pull.short} is still held: ${why}`);
}

/** What goes on holding `pull`, read as `record`, once the hand hold of `now` ends, `asked` being why an ask holds it: another `hold:` label, whatever else wants `hold:board`, or an ask; null when nothing does. */
function stillHeldOf({ pull, record, asked }: Waiting, now: HandHeld): string | null {
  const held = holdReason(record, now, pull.url);
  const unsaid = asked !== null && held?.includes(asked) === true ? null : asked;
  const holds = present([held, unsaid]);
  return holds.length === 0 ? null : holds.join("; ");
}

/** The hand hold `seen` on the pull request at `url` as the record has it now, or why it cannot be ended: the record cannot be read, or it was disarmed again while the decision was written. */
function unchangedHoldOf(seen: HandHeld, url: string): HandHeld | string {
  const held = recordedHolds(seen.stateDir);
  if (held === null) return "the record of held pull requests cannot be read";
  if (held[url]?.byHand?.at !== seen.held[url].byHand?.at) return "its hold changed while the decision was written";
  return { ...seen, held };
}

/** The hand hold on `url`, whose head is `head`, ended: the label lifted through its code host and the record dropped, or, when something else wants the label, only `byHand` dropped. Why the host did not lift it, else null. */
async function endHandHold(byHand: HandHeld, { url, head }: UrlHead): Promise<string | null> {
  const { stateDir } = byHand;
  if (otherHolderOf(byHand, { url, head }) !== null) {
    amendHolds(stateDir, (holds) => (holds[url] === undefined ? holds : { ...holds, [url]: withoutKeys(holds[url], "byHand") }));
    return null;
  }
  const failure = await liftRefusalOf(byHand, url);
  if (failure !== null) return failure;
  await recordHoldEnd(stateDir, { url, at: byHand.now() });
  amendHolds(stateDir, (holds) => lifted(holds, url, byHand.held));
  return null;
}

/**
 * `holds` once the label of `url` is lifted: its record dropped, or, when it was disarmed again since `seen` while the host was asked, kept and marked `refused`, so the sweep puts the label back. A hand hold that ended meanwhile
 * (the pull request merged or closed) leaves the record to the sweep. PURE.
 */
function lifted(holds: Holds, url: string, seen: Holds): Holds {
  const at = holds[url]?.byHand?.at;
  if (at === undefined) return holds;
  if (at === seen[url].byHand?.at) return without(holds, url);
  return { ...holds, [url]: { ...holds[url], refused: true } };
}

/**
 * What else wants `hold:board` on the pull request at `url` than the hand hold (or, `ended`, the hold on purpose), in words, or null when nothing does: the record without it is asked whether the sweep would then lift it, so this is no second rule.
 * The record is `held`, the runs are what `queue` says, and the session's answers are those in `stateDir`. The hold after three removals is of the head it was made at: a push since, to `head`, has lifted it, though the card under a hand hold still says held.
 */
export function otherHolderOf({ queue, held, stateDir }: HandHeld, { url, head }: UrlHead, ended: "byHand" | "onPurpose" = "byHand"): string | null {
  const other = withoutKeys(held[url], ended);
  const current = queue();
  const changes = holdChanges(current, { ...held, [url]: other }, loadAnswers(sessionAnswersPath(stateDir)));
  if (changes.lift.includes(url)) return null;
  const person = wordsOf(other);
  if (person !== null) return person;
  const card = current.entries.find((entry) => entry.ticket.key === other.key)?.queueHeads?.[url];
  const queued = card?.holding?.before ?? card;
  if (queued?.step === "held" && changes.forget.includes(url)) return queued.head === head ? "the merge queue removed it three times, which a new push lifts" : null;
  return `a round of ${other.key} has not answered`;
}

/** Why `codeHost`, the one the hand hold is on, did not take `hold:board` off the pull request at `url`, or null once it has. */
async function liftRefusalOf({ codeHost }: HandHeld, url: string): Promise<string | null> {
  try {
    return (await codeHost.holdFromQueue(url, false)) ? null : `${BOARD_HOLD_LABEL} is still on it on the read back`;
  } catch (error) {
    return firstLine(error);
  }
}

/** The decision on `arming` recorded in its ticket's Decisions over `dependencies`, headed by `body`'s `who`, then the arm bot asked: what the decision route refused, else what {@link askArmBot} answers. */
async function recordThenAsk(dependencies: ArmingDependencies, arming: Arming, body: Body): Promise<Answer> {
  const text = decisionText(arming.record, arming.facts, { approval: arming.approval, endsHandHold: arming.byHand !== null });
  const [status, written] = await recordDecision(dependencies, arming.key, { text, ...whoOf(body), recordOnly: true });
  if (status !== 200) return [status, written];
  const { heading } = written as HeadingField;
  const held = arming.byHand === null ? null : await endUnchangedHold(arming.byHand, arming);
  if (held !== null) return stillHeldRefusal(arming, heading, held);
  return askArmBot(dependencies.codeHost, arming, heading);
}

/**
 * The hand hold `seen` when the conditions of the arm of `pull` were checked, ended: left, with why, when it was disarmed again or something else came to hold it while the decision was written. `record` gives the head.
 */
async function endUnchangedHold(seen: HandHeld, { pull, record }: Arming): Promise<string | null> {
  const now = unchangedHoldOf(seen, pull.url);
  if (typeof now === "string") return now;
  return otherHolderOf(now, { url: pull.url, head: record.head }) ?? endHandHold(now, { url: pull.url, head: record.head });
}

/** The arm bot asked through `codeHost` for `arming`, whose decision stands under `heading`: what was done, or a 502 that says the decision was recorded. */
async function askArmBot(codeHost: ArmingHost, arming: Arming, heading: string): Promise<Answer> {
  const { key, pull, record, facts, approval } = arming;
  try {
    await codeHost.requestStackMerge({ repo: pull.repository, number: pull.number });
    return [200, { url: pull.url, key, heading, head: record.head, stacked: facts.stacked, approval: approval.at } satisfies Armed];
  } catch (error) {
    return refuse(502, `the decision was recorded in ${key}'s Decisions under "${heading}", but the arm bot could not be asked: ${firstLine(error)}`);
  }
}

/** Why the arm `body` asks for is refused before anything is read: `confirm`, `who` and the key. Null when none. PURE. */
function armRequestRefusal(body: Body): string | null {
  const refusal = commonRefusal(body, "arming a pull request");
  if (refusal !== null) return refusal;
  if (typeof body.key !== "string" || !TICKET_KEY.test(body.key)) return "key must be the ticket's key, such as A11-506, whose Decisions receive the decision to arm";
  return null;
}

/** The refusal that names the operations of an arm that `codeHost` lacks. PURE. */
function cannotArm(codeHost: CodeHost): string {
  const missing = ARM_FEATURES.filter((name) => codeHost[name] === undefined);
  return `this instance's code host cannot ${missing.join(", ")} (code host contracts 1.16 and 4.4): ${NOTHING_DONE}`;
}

/** What the pull request `record` reads as already is, so there is nothing to ask: in the merge queue, merged, or armed with auto-merge; null when none. PURE. */
export function alreadyOf(record: PullRecord): AlreadyArmed["already"] | null {
  if (record.merge.queued) return "queued";
  if (record.state === "merged") return "merged";
  return record.merge.armed ? "armed" : null;
}

/**
 * Every condition the arm of `pull` needs, read through `codeHost` with its `record`, the hand hold `byHand` and why an ask holds it (`asked`), if either does: the stack facts and how the head is approved when all are met; else the refusal, which names every one that is not (409), or a stack read the host
 * could not make (503). Under a hand hold a head that is not approved is not refused for that, for its checks or for what else holds it: why it waits is answered instead. Nothing is written.
 */
async function conditionsOf(codeHost: ArmingHost, pull: PullRef, { record, byHand, asked }: ConditionsInput): Promise<ConditionsMet | ConditionsWaiting | ConditionsRefused> {
  const facts = await codeHost.stackMergeFactsOf(pull.url);
  if (facts === null) return { status: 503, error: `could not read whether ${pull.short} is stacked: ${NOTHING_DONE}` };
  const approval = await approvalOf(codeHost, record);
  if (byHand !== null && "reason" in approval) return waitingConditions(pull, [openReason(record), baseReason(facts), labelsReason(record), answersReason(byHand)], { byHand, asked, waitsFor: approval.reason });
  const checks = byHand !== null && isKeptByHoldAlone(record) ? [] : checksReasons(record);
  const reasons = present([openReason(record), baseReason(facts), "reason" in approval ? approval.reason : null, ...checks, holdReason(record, byHand, pull.url), asked]);
  if (reasons.length > 0 || "reason" in approval) return notArmed(pull, reasons);
  return { facts, approval };
}

/** The reasons among `candidates`. PURE. */
const present = (candidates: readonly (string | null)[]): string[] => candidates.filter((reason): reason is string => reason !== null);

/** The 409 that names every one of `reasons` `pull` is not armed for. PURE. */
const notArmed = (pull: PullRef, reasons: readonly string[]): ConditionsRefused => ({ status: 409, error: `refused: ${pull.short} is not armed, because ${reasons.join("; ")}: ${NOTHING_DONE}` });

/** `waiting`, the conditions of a hand hold that ends before the head of `pull` is approved, unless one of `refusing` is a reason. PURE. */
function waitingConditions(pull: PullRef, refusing: readonly (string | null)[], waiting: ConditionsWaiting): ConditionsWaiting | ConditionsRefused {
  const reasons = present(refusing);
  return reasons.length > 0 ? notArmed(pull, reasons) : waiting;
}

/** Why the session's answers in `stateDir`, which say what else holds a pull request under a hand hold, cannot be read; null when they can. Read before anything is written. */
function answersReason({ stateDir }: HandHeld): string | null {
  const path = sessionAnswersPath(stateDir);
  try {
    loadAnswers(path);
    return null;
  } catch (error) {
    return `what else holds it is not known: ${path} cannot be read (${firstLine(error)})`;
  }
}

/**
 * Whether the hold may be all that keeps the required checks of `record` from green: `deliberateRefusals`, which waits while it is on and then fails, is red or pending, each required check that is red or pending is a job of the hold's
 * (`HOLD_OWN_JOBS`), and no other check of their workflow runs is, since `gate` is red for any job it needs, required or not. No log is read.
 */
function isKeptByHoldAlone(record: PullRecord): boolean {
  const unmet = record.checks.filter((check) => isRed(check) || isPending(check));
  if (unmet.every(({ name }) => name !== REFUSAL_JOB) || record.checks.every((check) => !check.required)) return false;
  const holdRuns = new Set<number | null>(record.checks.filter(({ name }) => HOLD_OWN_JOBS.includes(name)).map(workflowRunIdOf).filter((run) => run !== null));
  return unmet.every((check) => HOLD_OWN_JOBS.includes(check.name) || (!check.required && !holdRuns.has(workflowRunIdOf(check))));
}

/** Why a `hold:` label cannot be ruled out on `record`: the host did not report its labels in full (a plugin of contract 4.5, or a list cut short). Null when it did. PURE. */
const labelsReason = (record: PullRecord): string | null =>
  (record.labels === undefined ? "this instance's code host does not report the pull request's labels in full (code host contract 4.6), so a hold cannot be ruled out" : null);

/** Why the pull request `record` reads is not open, or null when it is. PURE. */
const openReason = (record: PullRecord): string | null => (record.state === "open" ? null : `it is ${record.state}`);

/** Why the pull request `facts` describe is not into the default branch, which is all the arm bot arms, or null when it is. PURE. */
const baseReason = (facts: StackMergeFacts): string | null =>
  (facts.base === facts.defaultBranch ? null : `its base is ${facts.base}, not ${facts.defaultBranch}: the arm bot arms only a pull request into the default branch`);

/**
 * How the head of `record` is approved, or why it is not, asking `codeHost` only when no review approves the head: the host's review decision must be `approved`, as the arm bot requires, and an approval must sit at the head (a review
 * whose author's newest verdict it is) or be the board reviewer's at a commit with an equal patch (`readEqualPatchApproval`, A11-482).
 */
export async function approvalOf(codeHost: CodeHost, record: PullRecord): Promise<Approval | Unmet> {
  const approval: Approval | Unmet = isApprovedAtHead(record) ? { at: "head" } : await approvalAtEqualPatch(codeHost, record);
  const { reviewDecision } = record.merge;
  if (reviewDecision === "approved") return approval;
  const decided = `its review decision is ${reviewDecision ?? "none"}, not approved`;
  return { reason: "reason" in approval ? `${decided}, and ${approval.reason}` : decided };
}

/** The board reviewer's approval at a commit whose patch equals the head of `record`'s, as `codeHost` reads it, or why there is none. Never throws. */
async function approvalAtEqualPatch(codeHost: CodeHost, record: PullRecord): Promise<Approval | Unmet> {
  const equal = await equalPatchApprovalOf(codeHost, record);
  if (equal !== null && equal !== "none") return { at: "equal-patch", commit: equal.commit };
  return { reason: `no approval at its head ${short(record.head)} or at an equal patch${equal === null ? " (the equal-patch read could not answer)" : ""}` };
}

/** Whether a review of `record` approves its head: an APPROVED review at it that is still its author's newest review other than a comment. PURE. */
export function isApprovedAtHead(record: PullRecord): boolean {
  const newest = new Map<string, ReviewVerdict>();
  for (const review of record.reviews) if (review.state !== "COMMENTED") newest.set(review.author, review);
  return newest.values().some(({ state, commit }) => state === "APPROVED" && commit === record.head);
}

/** What `codeHost` reads of the board reviewer's approval at an equal patch of the head of `record`: the approval, `"none"`, or null when it cannot say (no such read, or one that could not answer or threw). Never throws. */
export async function equalPatchApprovalOf(codeHost: CodeHost, record: PullRecord): Promise<Awaited<ReturnType<NonNullable<CodeHost["readEqualPatchApproval"]>>>> {
  try {
    return (await codeHost.readEqualPatchApproval?.(record.url, record.head, reviewerLogin())) ?? null;
  } catch {
    return null;
  }
}

/** Why the required checks of `record` are not green: none reported, some red, some pending. Empty when every required check passed. PURE. */
function checksReasons(record: PullRecord): string[] {
  const required = record.checks.filter((check) => check.required);
  if (required.length === 0) return ["the host reports no required check at its head"];
  const red = required.filter(isRed);
  const pending = required.filter(isPending);
  return [...(red.length === 0 ? [] : [`required checks red: ${names(red)}`]), ...(pending.length === 0 ? [] : [`required checks pending: ${names(pending)}`])];
}

/**
 * Why a hold on the pull request at `url` that `record` reads cannot be ruled out: a `hold:` label, named, or labels the host did not report in full (a plugin of contract 4.5, or a list cut short). `hold:board` of a hand hold (`byHand`) is
 * none, unless something else wants it too, which is named. Null when nothing holds it.
 */
function holdReason(record: PullRecord, byHand: HandHeld | null, url: string): string | null {
  if (record.labels === undefined) return labelsReason(record);
  const other = byHand === null ? null : otherHolderOf(byHand, { url, head: record.head });
  const holds = holdersOf([...record.labels]).filter((label) => byHand === null || other !== null || label !== BOARD_HOLD_LABEL);
  const named = holds.length === 0 ? null : `it is held by ${holds.join(", ")}`;
  if (other === null) return named;
  return `${named ?? `it is held by ${BOARD_HOLD_LABEL}`} (${other})`;
}

/** The decision recorded before a hand hold ends on a head of `record` that is not approved, because `waitsFor`. PURE. */
export function waitingDecisionText(record: PullRecord, waitsFor: string): string {
  return `End the hold disarm placed on ${record.url} at ${short(record.head)}: it is not approved, because ${waitsFor}. The arm bot (auto-arm.yml) is not asked now; it arms it once it is approved and green.`;
}

/** The decision recorded before the arm bot is asked: what was checked of `record` at its head, how it is approved (`approval`), whether a hand hold ends with it (`endsHandHold`), and what the arm bot is asked to do given `facts`. PURE. */
export function decisionText(record: PullRecord, facts: StackMergeFacts, { approval, endsHandHold }: DecisionOptions): string {
  const approved = approval.at === "head" ? "at its head" : `at an equal patch, approved at ${short(approval.commit)}`;
  const asked = facts.stacked ? "merge it with the stack merge" : "arm it with auto-merge";
  const holds = endsHandHold ? `no hold: label but the ${BOARD_HOLD_LABEL} disarm placed, which is lifted` : "no hold: label";
  return `Arm ${record.url} at ${short(record.head)}: approved (${approved}), ${checksWords(record)}, ${holds}. The arm bot (auto-arm.yml) is asked to ${asked}; atomaut never merges it.`;
}

/** What the decision says of the required checks of `record`: all green, or those that are not under the hand hold. PURE. */
function checksWords(record: PullRecord): string {
  const required = record.checks.filter((check) => check.required);
  const unmet = required.filter((check) => isRed(check) || isPending(check));
  return unmet.length === 0 ? `required checks green (${names(required)})` : `required checks not green under the hold disarm placed (${names(unmet)})`;
}
