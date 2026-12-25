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
 * A HOLD `disarm` PLACED ENDS HERE (HEY-368). Its `hold:board` alone is no unmet condition; any other `hold:` label still is, and so is anything else that wants `hold:board` ({@link otherHolderOf}). Once every condition holds and the decision
 * is recorded, the label is lifted and the record dropped, and only then is the arm bot asked. A pull request found already queued or armed under such a hold has it ended too, so `arm` recovers a disarm the host refused.
 *
 * IT LIVES UNDER `/api/pulls/`, AND THE TICKET HOOK REFUSES IT TO EVERY RUN (`BOARD_PULL_ROUTE_REFUSAL`): runs never arm a pull request this way.
 */
import type { CodeHost, StackMergeFacts } from "../../plugins/contracts/code-host.ts";
import type { PullRecord } from "../../plugins/contracts/code-host-pull-record.ts";
import { BOARD_HOLDER, HOLD_PREFIX, holdersOf } from "../../holds/hold-label.ts";
import { withoutKeys } from "../../lib/without-keys.ts";
import { isPending, isRed } from "../../mcp/check-state.ts";
import { firstLine, recordDecision } from "../decisions/decision-route.ts";
import { askHoldLine, withAsks } from "../merge-holds/ask.ts";
import { holdChanges, type Holds } from "../merge-holds/decide.ts";
import { loadAnswers, sessionAnswersPath } from "../session-asks/session-answers.ts";
import { wordsOf } from "../merge-holds/person.ts";
import { amendHolds, recordedHolds, without } from "../merge-holds/store.ts";
import { descriptionOf, type PullRef, resolved, type PullRouteDeps } from "./pull-route.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { reviewerLogin } from "../reviewer-port/reviewer-port.ts";
import { commonRefusal, whoOf } from "../board-routes/tracker-write-route.ts";

type Body = Readonly<Record<string, unknown>>;
type Answer = [number, unknown];

/** What the route reads and writes beside {@link PullRouteDeps}: the board's state directory and its queue, both absent on a board that serves none, which then ends no hand hold. */
export type PullArmDeps = PullRouteDeps & Readonly<{ stateDir?: string; queue?: () => Queue }>;

/** A request as the route reads it: its method, its path, and its JSON body. */
export type PullArmRequest = Readonly<{ method: string; path: string; body: Body }>;

/** How the head is approved: by a review at it, or by the board reviewer's approval at another commit with an equal patch (A11-482), which names that commit. */
export type Approval = Readonly<{ at: "head" }> | Readonly<{ at: "equal-patch"; commit: string }>;

/** What a dispatched arm answers. */
export type Armed = Readonly<{ url: string; key: string; heading: string; head: string; stacked: boolean; approval: Approval["at"] }>;

/** What an arm that had nothing to do answers: the pull request is already in the merge queue, merged, or armed with auto-merge. */
export type AlreadyArmed = Readonly<{ url: string; key: string; already: "queued" | "merged" | "armed"; handHoldEnded?: true }>;

/** Why a condition is not met. */
type Unmet = Readonly<{ reason: string }>;

/** Everything the arm has read and checked: the ticket, the pull request, its record, its stack facts and how its head is approved. */
type Arming = Readonly<{ key: string; pull: PullRef; record: PullRecord; facts: StackMergeFacts; approval: Approval; byHand: HandHeld | null }>;

/** A hand hold on the pull request being armed, on a board that can end it: the record it is in. */
type HandHeld = Readonly<{ stateDir: string; queue: () => Queue; held: Holds }>;

const BOARD_HOLD_LABEL = `${HOLD_PREFIX}${BOARD_HOLDER}`;

const TICKET_KEY = /^[A-Za-z0-9_-]+$/;
const NOTHING_DONE = "nothing was recorded or dispatched";

const refuse = (status: number, error: string): Answer => [status, { error }];
const short = (sha: string): string => sha.slice(0, 7);
const names = (items: readonly Readonly<{ name: string }>[]): string => items.map(({ name }) => name).join(", ");

/**
 * The arm route over `deps`, for `request`: `POST /api/pulls/arm` with `{ pull, key, who?, confirm }` checks the conditions, records the decision in `key`'s Decisions, then asks the arm bot; undefined for any other request. A malformed
 * request, a missing `confirm: true` or a code host or tracker without the operation is a 400, a ticket the tracker does not have a 404, an unmet condition a 409 that names each one (and a ticket whose Decisions another write holds), an
 * arm bot that could not be asked a 502 that says the decision was recorded, and a read that could not be made a 503.
 */
export async function pullArmRoute(deps: PullArmDeps, request: PullArmRequest): Promise<Answer | undefined> {
  if (request.method !== "POST" || request.path !== "/api/pulls/arm") return undefined;
  return armPull(deps, request.body);
}

/** The arm `body` asks for, over `deps`, up to the read of the pull request: see the module's header. */
async function armPull(deps: PullArmDeps, body: Body): Promise<Answer> {
  const refusal = armRequestRefusal(deps, body);
  if (refusal !== null) return refuse(400, refusal);
  const named = await resolved(deps, body.pull);
  if ("error" in named) return refuse(400, named.error);
  const key = body.key as string;
  const ticket = await descriptionOf(deps.source, key, NOTHING_DONE);
  return Array.isArray(ticket) ? ticket : armRead(deps, { key, pull: named.pull }, body);
}

/** The arm `named` asks for (its pull request, for its ticket's key), over `deps`, from the read of the pull request on: already done, refused, or recorded and asked, with `body`'s `who` heading the decision. */
async function armRead(deps: PullArmDeps, named: Readonly<{ key: string; pull: PullRef }>, body: Body): Promise<Answer> {
  const { key, pull } = named;
  const record = await deps.codeHost.readPullRecord!(pull.url);
  if (record === null) return refuse(503, `could not read ${pull.short} from the code host: ${NOTHING_DONE}`);
  const byHand = handHeldOf(deps, pull.url);
  const already = alreadyOf(record);
  if (already !== null) return alreadyAnswer(deps.codeHost, { key, pull, already, byHand, head: record.head });
  const checked = await conditionsOf(deps.codeHost, pull, { record, byHand, asked: askRefusalOf(deps, pull.url) });
  if ("status" in checked) return refuse(checked.status, checked.error);
  return recordThenAsk(deps, { key, pull, record, byHand, ...checked }, body);
}

/** Why an ask holds the pull request at `url`, by the queue and the record now, so one declared since the last pass counts too; null when none does, or the board serves no `queue` and `stateDir`, or its `codeHost` can hold nothing. */
function askRefusalOf({ stateDir, queue, codeHost }: PullArmDeps, url: string): string | null {
  if (stateDir === undefined || queue === undefined || codeHost.holdFromQueue === undefined) return null;
  const held = recordedHolds(stateDir);
  return held === null ? null : askLineOf({ stateDir, queue, held }, url);
}

/** {@link askRefusalOf} of `url` over the record `held` of `stateDir` and `queue`: the ask's line, or that the session's answers cannot be read. */
function askLineOf({ stateDir, queue, held }: HandHeld, url: string): string | null {
  const answersPath = sessionAnswersPath(stateDir);
  try {
    const hold = withAsks(held, queue(), loadAnswers(answersPath))[url];
    return hold?.ask === undefined ? null : askHoldLine(hold.key, hold.ask);
  } catch (err) {
    return `whether an ask holds it is not known: ${answersPath} cannot be read (${firstLine(err)})`;
  }
}

/** The hand hold on the pull request at `url` that can be ended: null when there is none, or the board has no `stateDir`, `queue` or `codeHost` operation to end one with. */
function handHeldOf({ stateDir, queue, codeHost }: PullArmDeps, url: string): HandHeld | null {
  if (stateDir === undefined || queue === undefined || codeHost.holdFromQueue === undefined) return null;
  const held = recordedHolds(stateDir);
  return held?.[url]?.byHand === undefined ? null : { stateDir, queue, held };
}

/** The answer for the pull request `found` that there is nothing to ask for, its hand hold ended first through `codeHost` unless it merged. */
async function alreadyAnswer(codeHost: CodeHost, found: Readonly<{ key: string; pull: PullRef; already: AlreadyArmed["already"]; byHand: HandHeld | null; head: string }>): Promise<Answer> {
  const { key, pull, already, byHand } = found;
  const answer: AlreadyArmed = { url: pull.url, key, already };
  if (byHand === null || already === "merged") return [200, answer];
  const failure = await endHandHold(codeHost, byHand, { url: pull.url, head: found.head });
  if (failure !== null) return refuse(502, `${pull.short} is already ${already}, but the hold disarm placed could not be ended: ${failure}`);
  return [200, { ...answer, handHoldEnded: true } satisfies AlreadyArmed];
}

/** The hand hold on `url`, whose head is `head`, ended: the label lifted through `codeHost` and the record dropped, or, when something else wants the label, only `byHand` dropped. Why the host did not lift it, else null. */
async function endHandHold(codeHost: CodeHost, byHand: HandHeld, { url, head }: Readonly<{ url: string; head: string }>): Promise<string | null> {
  const { stateDir } = byHand;
  if (otherHolderOf(byHand, url, head) !== null) {
    amendHolds(stateDir, (holds) => (holds[url] === undefined ? holds : { ...holds, [url]: withoutKeys(holds[url], "byHand") }));
    return null;
  }
  const failure = await liftRefusalOf(codeHost, url);
  if (failure === null) amendHolds(stateDir, (holds) => lifted(holds, url, byHand.held));
  return failure;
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
 * What else wants `hold:board` on the pull request at `url` than the hand hold, in words, or null when nothing does: the record without `byHand` is asked whether the sweep would then lift it, so this is no second rule.
 * The record is `held`, the runs are what `queue` says, and the session's answers are those in `stateDir`. The hold after three removals is of the head it was made at: a push since, to `head`, has lifted it, though the card under a hand hold still says held.
 */
function otherHolderOf({ queue, held, stateDir }: HandHeld, url: string, head: string): string | null {
  const other = withoutKeys(held[url], "byHand");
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

/** Why `codeHost` did not take `hold:board` off the pull request at `url`, or null once it has. */
async function liftRefusalOf(codeHost: CodeHost, url: string): Promise<string | null> {
  try {
    return (await codeHost.holdFromQueue!(url, false)) ? null : `${BOARD_HOLD_LABEL} is still on it on the read back`;
  } catch (err) {
    return firstLine(err);
  }
}

/** The decision on `arming` recorded in its ticket's Decisions over `deps`, headed by `body`'s `who`, then the arm bot asked: what the decision route refused, else what {@link askArmBot} answers. */
async function recordThenAsk(deps: PullRouteDeps, arming: Arming, body: Body): Promise<Answer> {
  const text = decisionText(arming.record, arming.facts, { approval: arming.approval, endsHandHold: arming.byHand !== null });
  const [status, written] = await recordDecision(deps, arming.key, { text, ...whoOf(body), recordOnly: true });
  if (status !== 200) return [status, written];
  const { heading } = written as { heading: string };
  const held = arming.byHand === null ? null : await endUnchangedHold(deps.codeHost, arming.byHand, arming);
  if (held !== null) return refuse(502, `the decision was recorded in ${arming.key}'s Decisions under "${heading}", but ${arming.pull.short} is still held: ${held}`);
  return askArmBot(deps.codeHost, arming, heading);
}

/**
 * The hand hold `seen` when the conditions of the arm of `pull` were checked, ended through `codeHost`: left, with why, when it was disarmed again or something else came to hold it while the decision was written. `record` gives the head.
 */
async function endUnchangedHold(codeHost: CodeHost, seen: HandHeld, { pull, record }: Arming): Promise<string | null> {
  const held = recordedHolds(seen.stateDir);
  if (held === null) return "the record of held pull requests cannot be read";
  if (held[pull.url]?.byHand?.at !== seen.held[pull.url].byHand?.at) return "its hold changed while the decision was written";
  const now = { ...seen, held };
  return otherHolderOf(now, pull.url, record.head) ?? endHandHold(codeHost, now, { url: pull.url, head: record.head });
}

/** The arm bot asked through `codeHost` for `arming`, whose decision stands under `heading`: what was done, or a 502 that says the decision was recorded. */
async function askArmBot(codeHost: CodeHost, arming: Arming, heading: string): Promise<Answer> {
  const { key, pull, record, facts, approval } = arming;
  try {
    await codeHost.requestStackMerge!({ repo: pull.repository, number: pull.number });
    return [200, { url: pull.url, key, heading, head: record.head, stacked: facts.stacked, approval: approval.at } satisfies Armed];
  } catch (err) {
    return refuse(502, `the decision was recorded in ${key}'s Decisions under "${heading}", but the arm bot could not be asked: ${firstLine(err)}`);
  }
}

/** Why the arm `body` asks for is refused before anything is read: `confirm`, `who`, the key, and the operations `deps`' code host and tracker must have. Null when none. */
function armRequestRefusal(deps: PullRouteDeps, body: Body): string | null {
  const refusal = commonRefusal(body, "arming a pull request");
  if (refusal !== null) return refusal;
  if (typeof body.key !== "string" || !TICKET_KEY.test(body.key)) return "key must be the ticket's key, such as A11-506, whose Decisions receive the decision to arm";
  const { codeHost } = deps;
  const missing = (["readPullRecord", "stackMergeFactsOf", "requestStackMerge"] as const).filter((name) => codeHost[name] === undefined);
  if (missing.length > 0) return `this instance's code host cannot ${missing.join(", ")} (code host contracts 1.16 and 4.4): ${NOTHING_DONE}`;
  if (deps.source.updateTicketText === undefined) return `this instance's tracker cannot edit a ticket's text, so the decision cannot be recorded: ${NOTHING_DONE}`;
  return null;
}

/** What the pull request `record` reads as already is, so there is nothing to ask: in the merge queue, merged, or armed with auto-merge; null when none. PURE. */
export function alreadyOf(record: PullRecord): AlreadyArmed["already"] | null {
  if (record.merge.queued) return "queued";
  if (record.state === "merged") return "merged";
  return record.merge.armed ? "armed" : null;
}

/**
 * Every condition the arm of `pull` needs, read through `codeHost` with its `record`, the hand hold `byHand` and why an ask holds it (`asked`), if either does: the stack facts and how the head is approved when all are met; else the refusal, which names every one that is not (409), or a stack read the host
 * could not make (503). Nothing is written.
 */
async function conditionsOf(codeHost: CodeHost, pull: PullRef, { record, byHand, asked }: Readonly<{ record: PullRecord; byHand: HandHeld | null; asked: string | null }>): Promise<Readonly<{ facts: StackMergeFacts; approval: Approval }> | Readonly<{ status: number; error: string }>> {
  const facts = await codeHost.stackMergeFactsOf!(pull.url);
  if (facts === null) return { status: 503, error: `could not read whether ${pull.short} is stacked: ${NOTHING_DONE}` };
  const approval = await approvalOf(codeHost, record);
  const reasons = [openReason(record), baseReason(facts), "reason" in approval ? approval.reason : null, ...checksReasons(record), holdReason(record, byHand, pull.url), asked].filter((reason): reason is string => reason !== null);
  if (reasons.length > 0 || "reason" in approval) return { status: 409, error: `refused: ${pull.short} is not armed, because ${reasons.join("; ")}: ${NOTHING_DONE}` };
  return { facts, approval };
}

/** Why the pull request `record` reads is not open, or null when it is. PURE. */
const openReason = (record: PullRecord): string | null => (record.state === "open" ? null : `it is ${record.state}`);

/** Why the pull request `facts` describe is not into the default branch, which is all the arm bot arms, or null when it is. PURE. */
const baseReason = (facts: StackMergeFacts): string | null =>
  (facts.base === facts.defaultBranch ? null : `its base is ${facts.base}, not ${facts.defaultBranch}: the arm bot arms only a pull request into the default branch`);

/**
 * How the head of `record` is approved, or why it is not, asking `codeHost` only when no review approves the head: the host's review decision must be `approved`, as the arm bot requires, and an approval must sit at the head (a review
 * whose author's newest verdict it is) or be the board reviewer's at a commit with an equal patch (`readEqualPatchApproval`, A11-482).
 */
async function approvalOf(codeHost: CodeHost, record: PullRecord): Promise<Approval | Unmet> {
  const approval: Approval | Unmet = approvedAtHead(record) ? { at: "head" } : await approvalAtEqualPatch(codeHost, record);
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
export function approvedAtHead(record: PullRecord): boolean {
  const newest = new Map<string, Readonly<{ state: string; commit: string | null }>>();
  for (const review of record.reviews) if (review.state !== "COMMENTED") newest.set(review.author, review);
  return [...newest.values()].some(({ state, commit }) => state === "APPROVED" && commit === record.head);
}

/** What `codeHost` reads of the board reviewer's approval at an equal patch of the head of `record`: the approval, `"none"`, or null when it cannot say (no such read, or one that could not answer or threw). Never throws. */
async function equalPatchApprovalOf(codeHost: CodeHost, record: PullRecord): Promise<Awaited<ReturnType<NonNullable<CodeHost["readEqualPatchApproval"]>>>> {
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
  if (record.labels === undefined) return "this instance's code host does not report the pull request's labels in full (code host contract 4.6), so a hold cannot be ruled out";
  const other = byHand === null ? null : otherHolderOf(byHand, url, record.head);
  const holds = holdersOf([...record.labels]).filter((label) => byHand === null || other !== null || label !== BOARD_HOLD_LABEL);
  const named = holds.length === 0 ? null : `it is held by ${holds.join(", ")}`;
  if (other === null) return named;
  return `${named ?? `it is held by ${BOARD_HOLD_LABEL}`} (${other})`;
}

/** The decision recorded before the arm bot is asked: what was checked of `record` at its head, how it is approved (`approval`), whether a hand hold ends with it (`endsHandHold`), and what the arm bot is asked to do given `facts`. PURE. */
export function decisionText(record: PullRecord, facts: StackMergeFacts, { approval, endsHandHold }: Readonly<{ approval: Approval; endsHandHold: boolean }>): string {
  const approved = approval.at === "head" ? "at its head" : `at an equal patch, approved at ${short(approval.commit)}`;
  const green = names(record.checks.filter((check) => check.required));
  const asked = facts.stacked ? "merge it with the stack merge" : "arm it with auto-merge";
  const holds = endsHandHold ? `no hold: label but the ${BOARD_HOLD_LABEL} disarm placed, which is lifted` : "no hold: label";
  return `Arm ${record.url} at ${short(record.head)}: approved (${approved}), required checks green (${green}), ${holds}. The arm bot (auto-arm.yml) is asked to ${asked}; atomaut never merges it.`;
}
