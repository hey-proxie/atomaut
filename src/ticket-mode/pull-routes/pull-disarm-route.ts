// @ts-check
/**
 * Takes a pull request out of the merge queue and holds it there, for a person (HEY-368): `POST /api/pulls/disarm`, which `disarm` sends. A branch in the queue cannot be pushed, and `arm` alone had no opposite.
 *
 * A HOLD, NOT A BARE DEQUEUE. The board acts as its own account, whose removals are no person's hold, so an approved pull request merely dequeued would be armed again by the next approval or push. The route records a hand hold in
 * `merge-holds.json` and calls the code host's `holdFromQueue`, which puts `hold:board` on, turns auto-merge off and dequeues. Every arm bot skips a `hold:` label, and only `arm` ends this one.
 *
 * THE RECORD, THEN THE HOST. The record is written first and without `refused`, so the sweep cannot race the call; a host that refuses leaves it, marked `refused` for the sweep to ask again, and `disarm` again or `arm` recovers. The pull request is read again afterwards, since the
 * queue may have merged it meanwhile. `why` is recorded only after that, so a slow tracker never delays the dequeue.
 *
 * IT HOLDS A MERGE, NOT A REVIEW (HEY-468). The answer says whether an approval covers the head, by the arm route's own reading, so a person is told when it could not have merged as it was. It is read after the hold is on the host, so a slow
 * read never delays the dequeue.
 *
 * IT LIVES UNDER `/api/pulls/`, AND THE TICKET HOOK REFUSES IT TO EVERY RUN (`BOARD_PULL_ROUTE_REFUSAL`).
 */
import { BOARD_HOLDER, HOLD_PREFIX } from "../../holds/hold-label.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import type { PullRecord } from "../../plugins/contracts/code-host-pull-record.types.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import { commonRefusal, whoOf } from "../board-routes/tracker-write-route/request-checks.ts";
import { pullsOf } from "../board-view/view-types-and-filters.ts";
import { firstLine, recordDecision } from "../decisions/decision-route.ts";
import type { GivenDecision } from "../decisions/decision-route.types.ts";
import type { HandHold, Hold } from "../merge-holds/decide.types.ts";
import { amendHolds, readHolds, without } from "../merge-holds/store.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { Answer, Body, ErrorBody, HeadingField, PullRef, PullRouteDependencies } from "./index.types.ts";
import { equalPatchApprovalOf, isApprovedAtHead } from "./pull-arm-route/approval.ts";
import type { AlreadyDisarmed, Disarmed, Disarming, HeldRead, HoldingHost, PullDisarmDependencies, PullDisarmRequest, RecordedWhy, RecordedWhyInput } from "./pull-disarm-route.types.ts";
import { resolved } from "./pull-route/pull-reference.ts";






const BOARD_HOLD_LABEL = `${HOLD_PREFIX}${BOARD_HOLDER}`;
const NOTHING_DONE = "nothing was done";
/** What the code host must be able to do for a disarm. */
const DISARM_FEATURES = ["readPullRecord", "holdFromQueue"] as const;

const refuse = (status: number, error: string): Answer => [status, { error }];
const short = (sha: string): string => sha.slice(0, 7);

/**
 * The disarm route over `dependencies`, for `request`: `POST /api/pulls/disarm` with `{ pull, why?, who?, confirm }`; undefined for any other request. A malformed request, a missing `confirm: true` or a code host without the operations is a 400,
 * a board with no state directory or queue a 501, a pull request or record of holds that cannot be read a 503, one that is merged, closed, neither queued nor armed, a run's with no `why`, or merged while taken out a 409, and a host that
 * does not take the hold a 502.
 */
export async function pullDisarmRoute(dependencies: PullDisarmDependencies, request: PullDisarmRequest): Promise<Answer | undefined> {
  if (request.method !== "POST" || request.path !== "/api/pulls/disarm") return undefined;
  const refusal = disarmRequestRefusal(request.body);
  if (refusal !== null) return refuse(400, refusal);
  const { stateDir, queue, codeHost } = dependencies;
  if (!hasFeatures(codeHost, ...DISARM_FEATURES)) return refuse(400, cannotDisarm(codeHost));
  if (stateDir === undefined || queue === undefined) return refuse(501, `this board keeps no state directory or queue, so it cannot hold a pull request: ${NOTHING_DONE}`);
  const named = await resolved(dependencies, request.body.pull);
  if ("error" in named) return refuse(400, named.error);
  return readThenDisarm({ ...dependencies, stateDir, queue, codeHost }, named.pull, request.body);
}

/** Why the disarm `body` asks for is refused before anything is read: `confirm`, `who` and `why`. Null when none. PURE. */
function disarmRequestRefusal(body: Body): string | null {
  const refusal = commonRefusal(body, "taking a pull request out of the merge queue");
  if (refusal !== null) return refusal;
  return isBadReason(body.why) ? "why must be a non-empty string" : null;
}

/** The refusal that names the operations of a disarm that `codeHost` lacks. PURE. */
function cannotDisarm(codeHost: CodeHost): string {
  const missing = DISARM_FEATURES.filter((name) => codeHost[name] === undefined);
  return `this instance's code host cannot ${missing.join(", ")} (code host contracts 4.4 and 1.21): ${NOTHING_DONE}`;
}

/** Whether `why` is given and is no reason: not a text, or an empty one. PURE. */
function isBadReason(why: unknown): boolean {
  if (why === undefined) return false;
  return typeof why !== "string" || why.trim() === "";
}

/** The disarm of `pull` that `body` asks for, over `dependencies`, from the reads of the pull request and the record of holds on. */
async function readThenDisarm(dependencies: Disarming["dependencies"], pull: PullRef, body: Body): Promise<Answer> {
  const record = await freshRecord(dependencies, pull.url);
  if (record === null) return refuse(503, `could not read ${pull.short} from the code host: ${NOTHING_DONE}`);
  const read = heldRead(dependencies.stateDir);
  if ("error" in read) return refuse(503, `could not read merge-holds.json (${read.error}): ${NOTHING_DONE}`);
  return decided({ dependencies, body, pull, record, held: read.held });
}

/**
 * The record of holds in `stateDirectory`, or why it cannot be read.
 * @param stateDirectory the board's state directory
 */
function heldRead(stateDirectory: string): HeldRead {
  try {
    return { held: readHolds(stateDirectory) };
  } catch (error) {
    return { error: firstLine(error) };
  }
}

/** The pull request at `url` read fresh through `codeHost`, or null when it cannot be. */
async function freshRecord({ codeHost }: Disarming["dependencies"], url: string): Promise<PullRecord | null> {
  codeHost.refreshPull?.(url);
  return recordOrNull(codeHost, url);
}

/** The record of the pull request at `url` as `codeHost` reads it, or null when the read throws or cannot answer. */
async function recordOrNull(codeHost: HoldingHost, url: string): Promise<PullRecord | null> {
  try {
    return await codeHost.readPullRecord(url);
  } catch {
    return null;
  }
}

/** What `disarming` comes to: already held whole, refused, or held. */
async function decided(disarming: Disarming): Promise<Answer> {
  const { dependencies, body, pull, record, held } = disarming;
  if (record.state !== "open") return refuse(409, `refused: ${pull.short} is ${record.state}: ${NOTHING_DONE}`);
  const hold = held[pull.url];
  if (hold?.byHand !== undefined && isWhole(hold, record)) return [200, { url: pull.url, already: true } satisfies AlreadyDisarmed];
  if (isNothingToTakeOut(hold, record)) return refuse(409, `refused: ${pull.short} is neither in the merge queue nor armed with auto-merge, so there is nothing to take out: ${NOTHING_DONE}`);
  const owner = ownerOf(dependencies.queue(), pull.url);
  if (owner !== null && body.why === undefined) return refuse(409, `refused: ${pull.short} belongs to the run of ${owner}: say why it is taken out of the queue, as why, which is recorded in ${owner}'s Decisions: ${NOTHING_DONE}`);
  return holdIt(disarming, owner);
}

/** Whether the pull request `record` reads is neither queued nor armed and `hold` is no hand hold, which would be made again, nor a review's, which a hand hold may be put on top of (HEY-371). PURE. */
const isNothingToTakeOut = (hold: Hold | undefined, record: PullRecord): boolean => hold?.byHand === undefined && hold?.review === undefined && !record.merge.queued && !record.merge.armed;

/** Whether the hand `hold` on the pull request `record` reads is all there: the host took it, the label is on, and it is neither queued nor armed. PURE. */
const isWhole = (hold: Hold, record: PullRecord): boolean =>
  hold.refused !== true && record.labels?.includes(BOARD_HOLD_LABEL) === true && !record.merge.queued && !record.merge.armed;

/** The key of the run of `queue`, in any phase, that the pull request at `url` belongs to, or null when none. PURE. */
const ownerOf = (queue: Queue, url: string): string | null => queue.entries.find((entry) => pullsOf(entry).some((each) => each.url === url))?.ticket.key ?? null;

/** The hand hold recorded, the pull request of `disarming` held on the code host, read again, and `why` recorded for its `owner`. */
async function holdIt(disarming: Disarming, owner: string | null): Promise<Answer> {
  const { dependencies, body, pull, record } = disarming;
  recordHandHold(disarming, owner ?? pull.short);
  const failure = await holdRefusalOf(dependencies, pull.url);
  if (failure !== null) return hostRefused(dependencies, pull, failure);
  const after = await freshRecord(dependencies, pull.url);
  if (after?.state === "merged") return mergedFirst(dependencies, pull);
  const why = owner === null ? null : await recordedWhy(dependencies, owner, { record, body });
  const approved = await headApprovalOf(dependencies.codeHost, record);
  return [200, { url: pull.url, head: record.head, queued: record.merge.queued, armed: record.merge.armed, place: record.merge.queuePosition ?? null, checks: record.checks, why, approved } satisfies Disarmed];
}

/** Whether an approval covers the head of `record`, at it or at an equal patch as `codeHost` reads it; null when that read cannot answer. Never throws. */
async function headApprovalOf(codeHost: PullRouteDependencies["codeHost"], record: PullRecord): Promise<boolean | null> {
  if (isApprovedAtHead(record)) return true;
  const equal = await equalPatchApprovalOf(codeHost, record);
  return equal === null ? null : equal !== "none";
}

/** The 502 for a `pull` the host did not hold, for `failure`: the record in `stateDir` says so, so the card does and the sweep asks again. */
function hostRefused({ stateDir }: Disarming["dependencies"], pull: PullRef, failure: string): Answer {
  amendHolds(stateDir, (holds) => (holds[pull.url] === undefined ? holds : { ...holds, [pull.url]: { ...holds[pull.url], refused: true, why: failure } }));
  return refuse(502, `the code host did not take ${pull.short} out of the merge queue: ${failure}. The board records it as held and asks again on its next pass: disarm again to make the hold now, or arm to end it`);
}

/** The hand hold on `pull`, named for the `who` of `body` and dated by `dependencies`' clock, written to the record: on the record it has, or as a new one for `key`. */
function recordHandHold({ dependencies, body, pull }: Disarming, key: string): void {
  const now = dependencies.now();
  const byHand: HandHold = { who: typeof body.who === "string" ? body.who : null, at: new Date(now).toISOString() };
  amendHolds(dependencies.stateDir, (holds) => {
    const known = holds[pull.url] === undefined ? { key, since: now, forPerson: true as const } : withoutKeys(holds[pull.url], "refused", "why");
    return { ...holds, [pull.url]: { ...known, byHand } };
  });
}

/** Why `codeHost` did not hold the pull request at `url` from the queue, or null once it has. */
async function holdRefusalOf({ codeHost }: Disarming["dependencies"], url: string): Promise<string | null> {
  try {
    return (await codeHost.holdFromQueue(url, true)) ? null : "it is not so on the read back";
  } catch (error) {
    return firstLine(error);
  }
}

/** The 409 for a `pull` that merged while it was taken out: its record is dropped and its label lifted through `dependencies`. */
async function mergedFirst(dependencies: Disarming["dependencies"], pull: PullRef): Promise<Answer> {
  amendHolds(dependencies.stateDir, (holds) => without(holds, pull.url));
  const failure = await liftFailureOf(dependencies, pull.url);
  const left = failure === null ? "" : `, and ${BOARD_HOLD_LABEL} could not be taken off it: ${failure}`;
  return refuse(409, `refused: ${pull.short} merged before it could be taken out of the merge queue${left}`);
}

/** Why `codeHost` threw on taking the hold off the pull request at `url`, or null when it did not. */
async function liftFailureOf({ codeHost }: Disarming["dependencies"], url: string): Promise<string | null> {
  try {
    await codeHost.holdFromQueue(url, false);
    return null;
  } catch (error) {
    return firstLine(error);
  }
}

/** `body`'s `why` recorded through `dependencies` in the Decisions of the run `key`, as the reason the pull request `record` reads left the queue: the heading, or why it was not recorded. */
async function recordedWhy(dependencies: PullRouteDependencies, key: string, { record, body }: RecordedWhyInput): Promise<RecordedWhy> {
  const text = `Take ${record.url} out of the merge queue at ${short(record.head)}, and leave it held until it is armed again with arm: ${(body.why as string).trim()}`;
  return decisionWritten(dependencies, key, { text, ...whoOf(body), recordOnly: true });
}

/** The `decision` appended to `key`'s Decisions through `dependencies`: the heading it stands under, or why it was not. Never throws. */
async function decisionWritten(dependencies: PullRouteDependencies, key: string, decision: GivenDecision): Promise<RecordedWhy> {
  try {
    const [status, written] = await recordDecision(dependencies, key, decision);
    return status === 200 ? { key, heading: (written as HeadingField).heading } : { key, notRecorded: (written as ErrorBody).error };
  } catch (error) {
    return { key, notRecorded: firstLine(error) };
  }
}
