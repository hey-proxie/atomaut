/**
 * What the stall tick reads of each claimed row: its facts and its reading from the stall memory, the verified close it may order, and the moves of its holder the
 * tick hands on. A row whose facts cannot be built is named as skipped, never read as no claim.
 */
import { labelsOf } from "../vocabulary.ts";
import { openBlockers } from "../causes/rows-amended.ts";
import { withChecksPending } from "../reads/read-memo-and-exit.ts";
import { claimFactsFrom, readClaim, Unreadable } from "../../claim-stall/stall-causes-and-claim-readings.ts";
import { nudgeDeliveredAt, nudgeKey } from "../../claims/claim-stall.ts";
import { subjectMention } from "../../review/review-attribution.ts";
import type { VerifiedCloseOrder } from "../../claims/idle-claimant.types.ts";
import { SESSION_PREFIX } from "../../project/project-vocabulary.ts";
import { answersOwedBy } from "../../holds/waiting-condition.ts";
import type { WaitFacts } from "../../holds/wait-condition.types.ts";
import { readDeclarations, lastDeliveredTo, declarationReading } from "../../agents/worker-state.ts";
import { declaredWaitOf, declaredWait } from "../claim-stall-tick/declared-waits.ts";
import { verifiedCloseOrderOf, verifiedCloseOf } from "../claim-stall-tick/verified-close-orders.ts";
import { scopedCauseKey } from "../claim-stall-tick/tracker-scopes.ts";

/**
 * What a claim's holder has DONE, as plain data: the times
 * of the claim and of the holder's newest comment, commit and push, the pull requests that are the claim's own (`ownsPr`, in every tracked repository) and the
 * merge of one since the claim. Data and not `ClaimFacts`, whose `file` and `work` are thunks that a Map in `decide`'s arguments could not carry through the shadow tap
 */
export type ClaimMoves = { claimedAt: number, comment: number | null, commit: number | null, push: number | null,
  openPrs: { createdAt?: string, labels?: ({ name?: string } | string)[], number?: number, repoKey?: string, reviewDecision?: string | null,
  checksPending?: boolean }[], mergedAt: number | null };
/**
 * Every claimed row's moves, and for the rows whose facts could not be
 * built the reason (`skipped`): a row in neither is one this tick did not evaluate at all
 */
export type ClaimFactsOfTick = { moves: Map<number, ClaimMoves>, skipped: Map<number, string> };
type ReadClaimsOptions = {
  held: any[]; byRow: Map<number, any[]>; openPrs: any[]; mergedPrs: any[] | null;
  elsewhere?: import("../../claim-stall/stall-causes-and-claim-readings.ts").ElsewherePrs; io: import("../../claim-stall/stall-causes-and-claim-readings/git-reads.types.ts").HostReads; repo: string; now: number; restart: number | null;
  agents: { label: string; status: string; }[] | null;
  before: import("../../claim-stall/stall-causes-and-claim-readings.ts").StallState; log: (line: string) => void; ledger: () => string; declarations: ReturnType<typeof readDeclarations>;
  key: string; trackerRepo: string; heldBy: Map<string, number>;
  waitFacts: WaitFacts | null;
  watching: ReadonlySet<string> | null;
};
type ClaimReadings = { readings: { facts: import("../../claim-stall/stall-causes-and-claim-readings.ts").ClaimFacts; reading: import("../../claim-stall/stall-causes-and-claim-readings.ts").Reading; }[]; skipped: Map<number, string>; closes: import("../../claims/claim-stall.types.ts").StallOrder[]; };
type HeldRowsScan = ReadClaimsOptions & { where: string; mention: (row: number) => string; sink: ClaimReadings };
/**
 * The readings of one tracker's held rows: each row's facts and its reading from the memory, the rows whose facts could not be built with the reason, and the verified closes.
 * @param options what one tracker's held rows are read with
 * @param options.held the rows that carry the claim label
 * @param options.byRow each claimed row's comments, by row number
 * @param options.openPrs the open pull requests
 * @param options.mergedPrs the merged pull requests, `null` when unread
 * @param options.elsewhere the open pull requests of the other repositories, when read
 * @param options.io the host reads a claim's facts are built with
 * @param options.repo the home repository's checkout
 * @param options.now the tick's time, in milliseconds
 * @param options.restart the herdr restart the no-progress clock may not precede, `null` when there is none
 * @param options.agents herdr's workspace listing, `null` when it could not be read
 * @param options.before the stall memory as the last tick left it
 * @param options.log where the tick's lines go
 * @param options.ledger the wake ledger's text
 * @param options.declarations what each worker's last turn declared, `null` when the directory cannot be read
 * @param options.key the tracker's declared key, `""` for the home tracker
 * @param options.trackerRepo the tracker's `owner/repo`
 * @param options.heldBy how many claimed rows each session holds across every tracker read
 * @param options.waitFacts the home repository's wait facts, `null` for another tracker, whose bare row numbers are not these
 * @param options.watching the machinery flags the canary is still watching, `null` when its file could not be read
 */
export function readClaims(options: ReadClaimsOptions): ClaimReadings {
  const where = options.key === "" ? "" : `[${options.key}] `;
  const mention = (row: number) => subjectMention({ repoKey: options.key, number: row });
  const sink: ClaimReadings = { readings: [], skipped: new Map(), closes: [] };
  const scan: HeldRowsScan = { ...options, where, mention, sink };
  for (const row of options.held) {
    readHeldRow(row, scan);
  }
  return sink;
}
function readHeldRow(row: any, scan: HeldRowsScan): void {
  const session = sessionOfHeldRow(row, scan);
  if (session === null) return;
  const built = claimFactsOfHeldRow(row, session, scan);
  if ("skip" in built) {
    skipHeldRow(row, built.skip, scan);
    return;
  }
  recordHeldRow({ built, row, session }, scan);
}
function sessionOfHeldRow(row: any, scan: HeldRowsScan): string | null {
  const sessions = labelsOf(row).filter((n: string) => n.startsWith(SESSION_PREFIX));
  if (sessions.length === 1) return sessions[0].slice(SESSION_PREFIX.length);
  scan.log(`claim-stall: ${scan.where}${scan.mention(row.number)} carries ${sessions.length} session labels -- not evaluated.\n`);
  return null;
}
function claimFactsOfHeldRow(row: any, session: string, scan: HeldRowsScan) {
  return claimFactsFrom({ row: row.number, title: row.title, session, waiting: declaredWait({ row, holder: session, waitFacts: scan.waitFacts, watching: scan.watching }),
    waitKind: declaredWaitOf({ row, holder: session, waitFacts: scan.waitFacts, watching: scan.watching })?.kind ?? null, blockedBy: openBlockers(row),
    comments: scan.byRow.get(Number(row.number)) ?? [], openPrs: withChecksPending(scan.openPrs), mergedPrs: scan.mergedPrs,
    trackerRepo: scan.trackerRepo, sessionRows: scan.heldBy.get(session), now: scan.now,
    ...(scan.elsewhere === undefined ? {} : { elsewhere: { ...scan.elsewhere, open: scan.elsewhere.open === null ? null : withChecksPending(scan.elsewhere.open) } }), repo: scan.repo }, scan.io);
}
function skipHeldRow(row: any, reason: string, scan: HeldRowsScan): void {
  scan.log(`claim-stall: ${scan.where}${reason} -- not evaluated.\n`);
  scan.sink.skipped.set(Number(row.number), reason);
}
function recordHeldRow({ built, row, session }: { built: import("../../claim-stall/stall-causes-and-claim-readings.ts").ClaimFacts; row: any; session: string }, scan: HeldRowsScan): void {
  const one = readOneClaim({ built, row, session, declarations: scan.declarations, ledger: scan.ledger, before: scan.before, trackerRepo: scan.trackerRepo,
    now: scan.now, agents: scan.agents, byRow: scan.byRow, where: scan.where, mention: scan.mention, restart: scan.restart, key: scan.key, log: scan.log });
  scan.sink.readings.push({ facts: one.facts, reading: one.reading });
  if (one.closed !== null) scan.sink.closes.push(verifiedCloseOrderOf(one.closed, { session, subject: scan.mention(one.facts.row), now: scan.now }));
}
/**
 * The reading `one` stands for, of one held row: the declaration read against it, the claim's reading from the memory, the two readings said where they
 * are not the expected ones, and the verified close of the row when it has one. A clock that could not be dated from the label keeps the record's time, and the tick says so in a log line, which is not a reading.
 * A holder with work and a blocker is the expected hold, so it is not said every tick. A claim that names no branch is idle at its prompt by design, so it has no declaration to read.
 */
export function readOneClaim(one: { built: import("../../claim-stall/stall-causes-and-claim-readings.ts").ClaimFacts; row: any; session: string; declarations: ReturnType<typeof readDeclarations>; ledger: () => string;
  before: import("../../claim-stall/stall-causes-and-claim-readings.ts").StallState; trackerRepo: string; now: number; agents: { label: string; status: string; }[] | null; byRow: Map<number, any[]>; where: string; mention: (row: number) => string; restart: number | null; key: string; log: (line: string) => void; }):
  { facts: import("../../claim-stall/stall-causes-and-claim-readings.ts").ClaimFacts; reading: import("../../claim-stall/stall-causes-and-claim-readings.ts").Reading; closed: VerifiedCloseOrder | null } {
  if (one.built.clockHeld !== undefined) one.log(`claim-stall: ${one.where}${one.mention(one.built.row)} (${one.session}) clock kept at the claim record: ${one.built.clockHeld}.\n`);
  const facts = one.declarations === null || one.built.nothing === true ? one.built : { ...one.built, declared: declarationReading(one.declarations.byClaimant.get(one.session), {
    row: one.built.row, claimedAt: one.built.claimedAt, turnStartedAt: lastDeliveredTo(one.ledger(), one.session), ownPrs: one.built.ownPrs ?? [], mergedPr: one.built.mergedPr, answersOwed: answersOwedBy(one.row).filter((owed) => owed !== one.session), repo: one.trackerRepo }) };
  const reading = readClaim(facts, { now: one.now, restartAt: one.restart, agents: one.agents, ...rememberedFor({ entry: one.before[facts.row], session: one.session, row: facts.row, ledger: one.ledger, key: one.key }) });
  if (reading.kind === "holding" && reading.expected !== true) one.log(`claim-stall: ${one.where}${one.mention(facts.row)} (${one.session}) is HELD, not released: ${reading.why}.\n`);
  if (reading.kind === "release" && reading.why === "gone") one.log(`claim-stall: ${one.where}${one.mention(facts.row)} (${one.session}) is GONE from herdr's own listing -- releasing.\n`);
  const verified = verifiedCloseOf({ row: facts.row, labels: labelsOf(one.row), session: one.session, facts, comments: one.byRow.get(Number(one.row.number)) ?? [], agents: one.agents, now: one.now });
  return { facts, reading, closed: verified };
}
/**
 * What the memory says about ONE claim's holder, as the reading's context: the nudge it was sent (with its delivery, read from the wake ledger),
 * the tick its session was first found gone, and the tick it was first found idle (#2999). A memory written for ANOTHER session is nobody's.
 * `key` is the row's tracker: the delivery is looked up under the key the order carried (`scopedCauseKey`), not under the home tracker's spelling of it.
 * @param options the memory of one claim's holder, and the row, session and tracker it is read for
 * @param options.entry the memory's entry for the row
 * @param options.session the claim's holder session
 * @param options.row the row's number
 * @param options.ledger the wake ledger's text
 * @param options.key the row's tracker key
 */
export function rememberedFor({ entry, session, row, ledger, key }: { entry: import("../../claim-stall/stall-causes-and-claim-readings.ts").StallState[string] | undefined; session: string; row: number; ledger: () => string; key: string; }) {
  const remembered = entry?.session === session ? entry : undefined;
  const nudge = remembered?.nudgedAt !== undefined ? { nudgedAt: remembered.nudgedAt, idle: remembered.idle === true,
    deliveredAt: nudgeDeliveredAt(ledger(), scopedCauseKey(key, nudgeKey(session, row, remembered.nudgedAt))),
    ...(remembered.nudges === undefined ? {} : { count: remembered.nudges }) } : null;
  return { nudge, goneSince: remembered?.goneSince ?? null, idleSince: remembered?.idleSince ?? null };
}
/**
 * The claimed rows' comments by row number; `null` (unread) is an empty map here, and the caller has already said it was not read.
 * @param claimedComments the claimed rows with their comments, or `null` when unread
 */
export function commentsByRow(claimedComments: any[] | null): Map<number, any[]> {
  return new Map((claimedComments ?? []).map((r) => [Number(r?.number), r?.comments ?? []]));
}
/**
 * The home tracker's moves for `onFacts`, the ONE reader that asks every row for its commit and push (its consumers, `org-health` and
 * `blockerClearedOrders`, hold them as plain numbers). A row whose git would not answer is left out of `moves` and named in `skipped`, as it was when the
 * build itself read git: its reading is `holding` (agent-org#1083), and a missing move is "not read", never "no commit".
 * @param home the home tracker's readings and the rows it skipped
 * @param home.readings the list of object with `facts`
 * @param home.skipped A row whose git would not answer is left out of `moves` and named in `skipped`, as it was when the build itself read git: its reading is `holding` (agent-org#1083), and a missing move is "not read", never "no commit".
 */
export function movesOfTick(home: { readings: { facts: import("../../claim-stall/stall-causes-and-claim-readings.ts").ClaimFacts; }[]; skipped: Map<number, string>; }): ClaimFactsOfTick {
  const moves = new Map<number, ClaimMoves>();
  const skipped = new Map(home.skipped);
  home.readings.forEach(({ facts }) => {
    const found = movesOrSkip(facts);
    if (typeof found === "string") skipped.set(facts.row, found);
    else moves.set(facts.row, found);
  });
  return { moves, skipped };
}
function movesOrSkip(facts: import("../../claim-stall/stall-causes-and-claim-readings.ts").ClaimFacts): ClaimMoves | string {
  try {
    return movesOf(facts);
  } catch (err) {
    if (!(err instanceof Unreadable)) throw err;
    return `#${facts.row}: ${err.message}`;
  }
}

/**
 * The fields `idleClaimantReading` reads a holder's wait from (a review, a check, an approval, a hold) are already on `ownPrs`, so this makes no new read.
 * @param facts the claim's facts
 */
export function movesOf(facts: import("../../claim-stall/stall-causes-and-claim-readings.ts").ClaimFacts): ClaimMoves {
  return { claimedAt: facts.claimedAt, comment: facts.comment, commit: facts.commit(), push: facts.push(),
    openPrs: (facts.ownPrs ?? []).map((pr: any) => ({ createdAt: pr.createdAt, labels: pr.labels, number: pr.number, repoKey: pr.repoKey,
      reviewDecision: pr.reviewDecision, checksPending: pr.checksPending })),
    mergedAt: facts.mergedPr?.mergedAt ?? null };
}
