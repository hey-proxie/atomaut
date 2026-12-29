/**
 * The owner's hold on purpose and release of a pull request (HEY-561): `POST /api/pulls/hold` and `POST /api/pulls/release`, which `hold_pr` and `release_pr` send.
 *
 * A HOLD makes the pull request a draft, records the hold in `merge-holds.json` and in its run's `held-pulls.jsonl`, puts `hold:board` on and records why in the ticket's Decisions. Unlike `disarm`'s, it also keeps a reviewer from starting.
 *
 * A RELEASE, in order, each step stopping the rest when it fails and the answer naming what was done: the decision recorded, the pull request marked ready, the hold ended and the label lifted (unless something else wants it), the run's file told,
 * a comment posted, the arm bot asked when the head is approved, and the review started. Calling it again finishes what was left. THE BOARD NEVER ARMS (A11-506). A draft a person made by hand on GitHub is theirs to undo (HEY-305).
 *
 * BOTH LIVE UNDER `/api/pulls/`, AND THE TICKET HOOK REFUSES THEM TO EVERY RUN (`BOARD_PULL_ROUTE_REFUSAL`).
 */
import { holdersOf } from "../../holds/hold-label.ts";
import { personHoldWords } from "../../holds/person-hold.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import { commonRefusal, whoOf } from "../board-routes/tracker-write-route.ts";
import { pullsOf } from "../board-view/view-types-and-filters.ts";
import { firstLine, recordDecision } from "../decisions/decision-route.ts";
import { recordHoldEnd } from "../merge-holds/ends.ts";
import { wordsOf } from "../merge-holds/person.ts";
import { amendHolds, readHolds, recordedHolds, without } from "../merge-holds/store.ts";
import { HandReviewRefusal } from "../pool-reviewers/pool-review-by-hand.ts";
import { appendHeldPull, holdReasonRefusal } from "../pull-opening/held-pulls.ts";
import { readOpenedRecord } from "../pull-reading/opened-record.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import type { Answer, Body, HeadingField, PullRef } from "./index.types.ts";
import { approvalOf } from "./pull-arm-route/approval.ts";
import { otherHolderOf } from "./pull-arm-route/hand-hold.ts";
import type { DraftChange, Ended, EndedHold, HeldOnPurpose, HoldingDependencies, HoldRoute, HoldTarget, ListedPull, PullHoldDependencies, PullHoldRequest, Recorded, Released, StatusRefusal } from "./pull-hold-route.types.ts";
import { descriptionOf, resolved } from "./pull-route.ts";

const NOTHING_DONE = "nothing was done";
const FEATURES = ["readPullRecord", "holdFromQueue", "setDraft"] as const;
const ROUTES: Readonly<Record<string, HoldRoute>> = {
  "/api/pulls/hold": { doing: "holding a pull request", reasonRefusal: holdReasonRefusal, carryOut: hold },
  "/api/pulls/release": { doing: "releasing a held pull request", reasonRefusal: releaseReasonRefusal, carryOut: release },
};

const refuse = (status: number, error: string): Answer => [status, { error }];
const short = (sha: string): string => sha.slice(0, 7);

/**
 * The hold and release routes over `dependencies`, for `request`; undefined for any other request. A malformed request, a missing `confirm: true` or a code host without the operations is a 400, a board with no state directory or queue a 501, a pull
 * request that cannot be read a 503, one of no ticket, not open or made a draft by a person a 409, and a host that does not do as asked a 502.
 */
export async function pullHoldRoute(dependencies: PullHoldDependencies, request: PullHoldRequest): Promise<Answer | undefined> {
  const route = ROUTES[request.path];
  if (route === undefined || request.method !== "POST") return undefined;
  const refusal = commonRefusal(request.body, route.doing) ?? route.reasonRefusal(request.body.why);
  if (refusal !== null) return refuse(400, refusal);
  const target = await targetOf(dependencies, request.body);
  return Array.isArray(target) ? target : route.carryOut(target);
}

/** Why the `why` of a release, which it may leave out, is refused. PURE. */
function releaseReasonRefusal(why: unknown): string | null {
  if (why === undefined) return null;
  return typeof why === "string" && why.trim() !== "" ? null : "why must be a non-empty string";
}

/** The open pull request `body` names and the ticket it belongs to, read through `dependencies` before anything is written; else the refusal. */
async function targetOf(dependencies: PullHoldDependencies, body: Body): Promise<HoldTarget | Answer> {
  const { codeHost, stateDir, queue } = dependencies;
  const unable = unableRefusal(dependencies);
  if (unable !== null) return unable;
  if (stateDir === undefined || queue === undefined || !hasFeatures(codeHost, ...FEATURES)) return refuse(501, `this board cannot hold a pull request: ${NOTHING_DONE}`);
  const named = await resolved(dependencies, body.pull);
  return "error" in named ? refuse(400, named.error) : readTarget({ ...dependencies, codeHost, stateDir, queue }, body, named.pull);
}

/** Why the board of `dependencies` cannot hold a pull request at all, or null when it can. */
function unableRefusal(dependencies: PullHoldDependencies): Answer | null {
  const { codeHost, source, stateDir, queue } = dependencies;
  const missing = FEATURES.filter((name) => codeHost[name] === undefined);
  if (missing.length > 0) return refuse(400, `this instance's code host cannot ${missing.join(", ")} (code host contracts 4.4, 1.21 and 5.17): ${NOTHING_DONE}`);
  if (source.updateTicketText === undefined) return refuse(400, `this instance's tracker cannot edit a ticket's text, so the decision cannot be recorded: ${NOTHING_DONE}`);
  return stateDir === undefined || queue === undefined ? refuse(501, `this board keeps no state directory or queue, so it cannot hold a pull request: ${NOTHING_DONE}`) : null;
}

/** {@link targetOf} of `pull` that `body` names, once the board of `dependencies` can act: its ticket and its record. */
async function readTarget(dependencies: HoldingDependencies, body: Body, pull: PullRef): Promise<HoldTarget | Answer> {
  const key = ownerOf(dependencies.queue(), dependencies.stateDir, pull.url);
  if (key === null) return refuse(409, `refused: ${pull.short} belongs to no ticket on the board, and only a ticket's pull request is held on purpose: disarm takes any other out of the merge queue: ${NOTHING_DONE}`);
  const ticket = await descriptionOf(dependencies.source, key, NOTHING_DONE);
  if (Array.isArray(ticket)) return ticket;
  dependencies.codeHost.refreshPull?.(pull.url);
  const record = await dependencies.codeHost.readPullRecord(pull.url);
  if (record === null) return refuse(503, `could not read ${pull.short} from the code host: ${NOTHING_DONE}`);
  return record.state === "open" ? { dependencies, body, pull, key, record } : refuse(409, `refused: ${pull.short} is ${record.state}: ${NOTHING_DONE}`);
}

/** The key of the ticket of `queue` whose run has the pull request at `url`, by what the run lists or recorded as opened under `stateDirectory`, or null. */
function ownerOf(queue: Queue, stateDirectory: string, url: string): string | null {
  const isListed = (pulls: readonly ListedPull[]): boolean => pulls.some((pull) => pull.url === url);
  const entry = queue.entries.find((each) => isListed(pullsOf(each)) || isListed(readOpenedRecord(directoryOf(stateDirectory, each.ticket.key)).pulls));
  return entry?.ticket.key ?? null;
}

const directoryOf = (stateDirectory: string, key: string): string => ticketDirectory({ stateDir: stateDirectory } as Parameters<typeof ticketDirectory>[0], key);

/** The pull request of `target` made a draft and held for the `why` of its body. */
async function hold(target: HoldTarget): Promise<Answer> {
  const { dependencies, pull, key, body } = target;
  const reason = (body.why as string).trim();
  const isReplacing = recordedHolds(dependencies.stateDir)?.[pull.url]?.onPurpose !== undefined;
  const drafted = await draftFailureOf(() => dependencies.codeHost.setDraft(pull.url, true));
  if (drafted !== null) return refuse(502, `the code host did not make ${pull.short} a draft: ${drafted}: ${NOTHING_DONE}`);
  const failure = await placeHold(target, reason);
  if (failure !== null) return refuse(502, `${pull.short} is a draft, but it is not held whole: ${failure}. Call hold_pr again, or release_pr to end it`);
  const why = await decisionRecorded(target, `Hold ${pull.url} at ${short(target.record.head)}: it does not merge, and is not reviewed, until it is released with release_pr. It waits for ${reason}`);
  return [200, { url: pull.url, key, reason, replaced: isReplacing, why } satisfies HeldOnPurpose];
}

/** The hold of `target` for `reason` written to the record and the run's file, then the label put on; why it is not whole, or null. The record stays marked `refused` for the sweep to ask the host again. */
async function placeHold(target: HoldTarget, reason: string): Promise<string | null> {
  try {
    writeHold(target, reason);
    return (await target.dependencies.codeHost.holdFromQueue(target.pull.url, true)) ? null : markRefused(target, "the label is not on it on the read back");
  } catch (error) {
    return markRefused(target, firstLine(error));
  }
}

/** The hold on the pull request of `target` for `reason`, on the record it has or a new one, and a line of the run's file. */
function writeHold(target: HoldTarget, reason: string): void {
  const { dependencies, pull, key, body } = target;
  const now = dependencies.now();
  const hold = { reason, who: typeof body.who === "string" ? body.who : "the owner", at: new Date(now).toISOString() };
  amendHolds(dependencies.stateDir, (holds) => {
    const known = holds[pull.url] === undefined ? { key, since: now, forPerson: true as const } : withoutKeys(holds[pull.url], "refused", "why");
    return { ...holds, [pull.url]: { ...known, onPurpose: hold } };
  });
  appendHeldPull(directoryOf(dependencies.stateDir, key), { url: pull.url, held: true, ...hold });
}

/** The record of the pull request of `target` marked `refused` for `why`, which is returned. */
function markRefused(target: HoldTarget, why: string): string {
  const { dependencies, pull: { url } } = target;
  amendHolds(dependencies.stateDir, (holds) => (holds[url] === undefined ? holds : { ...holds, [url]: { ...holds[url], refused: true, why } }));
  return why;
}

/** The pull request of `target` released: see the module's header. */
async function release(target: HoldTarget): Promise<Answer> {
  const person = await personDraftOf(target);
  if (person !== null) return refuse(person.status, person.error);
  const why = typeof target.body.why === "string" ? `: ${target.body.why.trim()}` : "";
  const decided = await decisionRecorded(target, `Release ${target.pull.url} at ${short(target.record.head)} from its hold on purpose${why}`);
  if ("notRecorded" in decided) return refuse(409, `refused: ${target.pull.short} is not released, because the decision could not be recorded: ${decided.notRecorded}: ${NOTHING_DONE}`);
  return releaseDecided(target, decided.heading);
}

/** The pull request of `target` marked ready and its hold ended, once the decision stands under `heading`. */
async function releaseDecided(target: HoldTarget, heading: string): Promise<Answer> {
  const { dependencies, pull } = target;
  const ready = await draftFailureOf(() => dependencies.codeHost.setDraft(pull.url, false));
  if (ready !== null) return refuse(502, `the decision was recorded under "${heading}", but the code host did not mark ${pull.short} ready, so nothing was released: ${ready}`);
  const ended = await endPurpose(target);
  if ("failure" in ended) return refuse(502, `the decision was recorded under "${heading}" and ${pull.short} marked ready, but its hold did not end: ${ended.failure}. Call release_pr again`);
  return released(target, { heading, stillHeld: ended.stillHeld });
}

/** Why a person's own draft of the pull request of `target` keeps it from being released by the board, or why that cannot be said; null when none. */
async function personDraftOf(target: HoldTarget): Promise<StatusRefusal | null> {
  const { dependencies, pull } = target;
  const read = (await dependencies.personHold?.(pull.url)) ?? "untold";
  if (read === "unread") return { status: 503, error: `could not read whether a person holds ${pull.short}: ${NOTHING_DONE}` };
  const hold = read === "untold" ? recordedHolds(dependencies.stateDir)?.[pull.url]?.person : read.hold;
  if (hold?.how !== "draft") return null;
  return { status: 409, error: `refused: ${pull.short} is ${personHoldWords(hold)}, which is theirs to undo: mark it ready on GitHub, then release it: ${NOTHING_DONE}` };
}

/** The hold on purpose of `target` ended, or why it did not end, which leaves it. */
async function endPurpose(target: HoldTarget): Promise<EndedHold> {
  try {
    return await endedHold(target);
  } catch (error) {
    return { failure: firstLine(error) };
  }
}

/** The label of the pull request of `target` lifted, unless something else wants it, and its record dropped. A pull request the record does not hold on purpose keeps its label and its record: they are not this release's. */
async function endedHold(target: HoldTarget): Promise<EndedHold> {
  if (recordedHolds(target.dependencies.stateDir)?.[target.pull.url]?.onPurpose === undefined) return leftAsItIs(target);
  const stillHeld = otherHoldOn(target);
  if (stillHeld === null) {
    if (!(await target.dependencies.codeHost.holdFromQueue(target.pull.url, false))) return { failure: "hold:board is still on it on the read back" };
    await recordHoldEnd(target.dependencies.stateDir, { url: target.pull.url, at: target.dependencies.now() });
  }
  dropHold(target, stillHeld);
  return { stillHeld };
}

/** The run's file told that the hold of `target` is over, and what holds the pull request all the same. THROWS when the record of holds cannot be read. */
function leftAsItIs(target: HoldTarget): EndedHold {
  const { dependencies, pull, record } = target;
  const known = readHolds(dependencies.stateDir)[pull.url];
  tellRunReleased(target);
  const labels = holdersOf([...(record.labels ?? [])]);
  const byRecord = known === undefined ? null : wordsOf(known);
  return { stillHeld: byRecord ?? (labels.length === 0 ? null : `it carries ${labels.join(", ")}`) };
}

/** What else wants `hold:board` on the pull request of `target` than its hold on purpose, or null when nothing does. THROWS when the record of holds cannot be read. */
function otherHoldOn(target: HoldTarget): string | null {
  const { dependencies: { stateDir, queue, codeHost, now }, pull, record } = target;
  const held = readHolds(stateDir);
  return held[pull.url] === undefined ? null : otherHolderOf({ stateDir, queue, held, codeHost, now }, { url: pull.url, head: record.head }, "onPurpose");
}

/**
 * The record of the pull request of `target` dropped, or only its hold on purpose when something else (`stillHeld`) wants the label; then the run's file told, at once, so the sweep does not take the old line in again.
 */
function dropHold(target: HoldTarget, stillHeld: string | null): void {
  const { dependencies: { stateDir }, pull: { url } } = target;
  amendHolds(stateDir, (holds) => (stillHeld === null || holds[url] === undefined ? without(holds, url) : { ...holds, [url]: withoutKeys(holds[url], "onPurpose") }));
  tellRunReleased(target);
}

/** A line of the run's file that says the hold on the pull request of `target` is over. */
function tellRunReleased(target: HoldTarget): void {
  const { dependencies, pull: { url }, key } = target;
  const { stateDir } = dependencies;
  appendHeldPull(directoryOf(stateDir, key), { url, held: false, reason: "released", who: null, at: new Date(dependencies.now()).toISOString() });
}

/** The comment, the ask of the arm bot and the review of `target`, once its hold has `ended`. None of them undoes the release: each says what became of it. */
async function released(target: HoldTarget, ended: Ended): Promise<Answer> {
  const { heading, stillHeld } = ended;
  const comment = await commentSaid(target);
  const arm = stillHeld === null ? await armSaid(target) : "not asked, since it is still held";
  const review = await reviewSaid(target);
  return [200, { url: target.pull.url, key: target.key, heading, stillHeld, comment, arm, review } satisfies Released];
}

/** The comment that says the pull request of `target` is released, its description still saying it is held. */
async function commentSaid(target: HoldTarget): Promise<string> {
  try {
    return await commented(target.dependencies.codeHost, target.pull.url);
  } catch (error) {
    return `not posted: ${firstLine(error)}`;
  }
}

/** The release said in a comment on the pull request at `url` through `codeHost`. */
async function commented(codeHost: CodeHost, url: string): Promise<string> {
  if (codeHost.commentOnPull === undefined) return "not posted: the code host cannot comment";
  await codeHost.commentOnPull(url, "Released from its hold on purpose by the owner. The \"Held until\" line in the description is from before the release.");
  return "posted";
}

/** The arm bot asked when the head of the pull request of `target` is already approved, as `arm` asks it. */
async function armSaid(target: HoldTarget): Promise<string> {
  try {
    return await askedArmBot(target);
  } catch (error) {
    return `not asked: ${firstLine(error)}`;
  }
}

/** What became of asking the arm bot for the pull request of `target`. */
async function askedArmBot(target: HoldTarget): Promise<string> {
  const { dependencies: { codeHost }, pull, record } = target;
  if (codeHost.requestStackMerge === undefined) return "not asked: the code host cannot ask the arm bot";
  const approval = await approvalOf(codeHost, record);
  if ("reason" in approval) return "not asked: it is not approved yet, and is armed once it is";
  await codeHost.requestStackMerge({ repo: pull.repository, number: pull.number });
  return "asked";
}

/** The review of the pull request of `target` started, as `review` starts it. */
async function reviewSaid(target: HoldTarget): Promise<string> {
  try {
    return await startedReview(target);
  } catch (error) {
    if (!(error instanceof HandReviewRefusal)) return `not started: ${firstLine(error)}`;
    return `not started now: ${error.message}. Where only checks not yet green keep it, it starts by itself once they are`;
  }
}

/** What the pool says of the review it is asked to start for the pull request of `target`. */
async function startedReview(target: HoldTarget): Promise<string> {
  const { dependencies, pull } = target;
  if (dependencies.review === undefined) return "not started: this board's pool starts no review by hand";
  dependencies.codeHost.refreshPull?.(pull.url);
  const { said } = await dependencies.review(pull.url, { restart: false });
  return said;
}

/** Why the change of draft state `change` asks for did not happen, or null once it has. */
async function draftFailureOf(change: DraftChange): Promise<string | null> {
  try {
    return (await change()) ? null : "it is not so on the read back";
  } catch (error) {
    return firstLine(error);
  }
}

/** `text` appended to the Decisions of the ticket of `target`, headed by the body's `who`. Never throws. */
async function decisionRecorded(target: HoldTarget, text: string): Promise<Recorded> {
  const { dependencies, key, body } = target;
  try {
    const [status, written] = await recordDecision(dependencies, key, { text, ...whoOf(body), recordOnly: true });
    return status === 200 ? { heading: (written as HeadingField).heading } : { notRecorded: (written as Readonly<Record<"error", string>>).error };
  } catch (error) {
    return { notRecorded: firstLine(error) };
  }
}
