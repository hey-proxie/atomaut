// @ts-check
/**
 * What is seen of triage (HEY-675): its last run, the notes it left to the owner and the ones it closed, as `check_in` and the monitoring figures tell them. It reads the record and the held list, and changes nothing.
 */
import { attemptAsync, messageOf } from "../../../../lib/attempt.ts";
import { groupHeld } from "../../../board-filing/held/held.ts";
import type { HeldGroup } from "../../../board-filing/held/held.types.ts";
import { heldCounts } from "../../../board-filing/into-ticket/counts.ts";
import { readAll } from "../../../board-filing/route/held-read.ts";
import { REOPEN_DAYS } from "../../../board-filing/route/reopen.ts";
import { record } from "../../../queue-store/triage-record.ts";
import type { TriageFound, TriageRecord, TriageRun, TriageVerdict } from "../../../queue-store/triage-runs.types.ts";
import { isClosingVerdict, UNASKED, UNCHECKED } from "../../proof.ts";
import { proofWords } from "../act/closing.ts";
import { standingOf } from "../standing.ts";
import type { Standing } from "../standing.types.ts";
import type { ClosedNote, OwnerNote, RunSeen, SaysLine, SeenAsk, SeenAt, TriageFigureReads, TriageSeen } from "./seen.types.ts";

const REOPEN_MS = REOPEN_DAYS * 24 * 60 * 60 * 1000;

const NEVER: TriageRecord = { lastRun: null, lastDone: null, verdicts: [], filings: [] };

/** The boards whose figures could not be read, so that it is said once until they can. */
const unreadable = new Set<string>();

/**
 * What the monitoring figures of triage are made of, or null when the held filings cannot be read, which is said once. Never rejects.
 * @param ask the board's state directory, its triage settings and the time
 * @param log where a failure is said
 */
export async function triageFigureReads(ask: SeenAsk, log: SaysLine): Promise<TriageFigureReads | null> {
  const read = await attemptAsync(async () => ({ held: heldCounts(readAll(ask.stateDir).held), seen: await triageSeen(ask) }));
  const failure = read.ok ? failureOf(read.value.seen) : messageOf(read.error);
  if (failure === null) unreadable.delete(ask.stateDir);
  else if (!unreadable.has(ask.stateDir)) {
    unreadable.add(ask.stateDir);
    log(`monitoring: triage could not be read for the board's figures: ${failure}`);
  }
  return read.ok ? read.value : null;
}

const failureOf = (seen: TriageSeen): string | null => (seen.state === "unread" ? seen.failure : null);

/**
 * What is seen of triage. A record that cannot be read is said, and never read as one with no run. Off, or with no goal, the record is not read.
 * @param ask the board's state directory, its triage settings and the time
 */
export async function triageSeen(ask: SeenAsk): Promise<TriageSeen> {
  const { stateDir, settings, now } = ask;
  if (settings === undefined || !settings.enabled) return { state: "off" };
  if (settings.goal === "") return { state: "no-goal" };
  const read = await attemptAsync(async () => seenOf((await record.triageRecord({ stateDir })) ?? NEVER, groupHeld(readAll(stateDir).held), { act: settings.act, now }));
  return read.ok ? read.value : { state: "unread", failure: messageOf(read.error) };
}

/**
 * What `kept` and the held `groups` say. PURE.
 * @param kept the record
 * @param groups the held filings as groups
 * @param at whether the board acts, and the time
 */
function seenOf(kept: TriageRecord, groups: readonly HeldGroup[], at: SeenAt): TriageSeen {
  const { lastDone, verdicts } = kept;
  const lastRun = kept.lastRun !== null && isIdle(kept.lastRun) ? lastDone ?? kept.lastRun : kept.lastRun;
  const last = lastRun === null ? null : runSeen(lastRun, kept);
  const good = lastDone === null ? null : runSeen(lastDone, kept);
  return {
    state: "on", last, good,
    forOwner: standingOf(verdicts, groups).flatMap((each) => ownerNote(each)),
    closed: closedNotes(verdicts, at.now),
    wouldClose: at.act ? [] : wouldClose(last?.hasCounts === true ? lastRun : lastDone, verdicts),
  };
}

/** Whether `run` only did what an earlier one left, such as queueing: it is not told as the last run, whose counts it would hide. One with a failed step is. */
function isIdle(run: TriageRun): boolean {
  const { state, notes, found } = run;
  return state === "done" && notes === 0 && closedCount(found) === 0 && (found?.acted?.filed.length ?? 0) === 0 && (found?.failures.length ?? 0) === 0;
}

/** The run `run` as it is told, its filed notes counted by the filings the record `kept`. */
function runSeen(run: TriageRun, kept: TriageRecord): RunSeen {
  const { at, endedAt = at, state, reason, found } = run;
  const { acted, failures = [] }: Partial<TriageFound> = found ?? {};
  return {
    at: endedAt, state, hasCounts: found !== undefined, isActed: acted !== undefined, filed: new Set(filedIds(run, kept)).size,
    closed: closedCount(found), tickets: acted?.filed ?? [], failures, ...(reason !== undefined && { reason }),
  };
}

/** How many notes a run that `found` this closed, or, when it did not act, would have. */
function closedCount(found: TriageRun["found"]): number {
  if (found === undefined) return 0;
  return found.acted === undefined ? found.closing.length : found.acted.closed.length;
}

/** The ids of the notes `run` filed, by the filings the record `kept`, or, when it did not act, of those it would have. */
function filedIds(run: TriageRun, kept: TriageRecord): readonly string[] {
  const { found } = run;
  if (found === undefined) return [];
  const { acted, groups } = found;
  if (acted === undefined) return groups.flatMap(({ ids }) => ids);
  return kept.filings.filter(({ key }) => key !== undefined && acted.filed.includes(key)).flatMap(({ ids }) => ids);
}

const titleOf = ({ id, text }: TriageVerdict): string => text[0]?.title ?? id;

/** The `standing` note as one left to the owner, or nothing when triage has more to do with it, or it is filed or closed in its turn. */
function ownerNote(standing: Standing): OwnerNote[] {
  const { kept, note } = standing;
  const settles = whatSettles(kept, note.escalation ?? kept.verdict.escalation);
  return settles === null ? [] : [{ id: kept.id, title: titleOf(kept), settles }];
}

/** What would settle the note of `kept`, which is in the area of the item `escalation` when one is named; null when it is not the owner's. */
function whatSettles(kept: TriageVerdict, escalation: string | undefined): string | null {
  const { owner, verdict } = kept;
  if (owner !== undefined) return owner;
  if (escalation !== undefined) return `a person's answer: it is in the area of the escalation item "${escalation}"`;
  if (verdict.verdict === "unsure") return isAskedAgain(kept) ? null : verdict.settledBy ?? verdict.refused ?? verdict.impact;
  if (isClosingVerdict(verdict) && verdict.secondLook?.answer === "disagrees") return `the second reader disagrees that it is ${verdict.verdict}: ${verdict.secondLook.reason}`;
  return null;
}

/** Whether a later run asks about the unsure note of `kept` again: its proof could not be checked, or its second try is to come. */
function isAskedAgain(kept: TriageVerdict): boolean {
  const { refused, settledBy } = kept.verdict;
  return [UNASKED, UNCHECKED].some((start) => refused?.startsWith(start) === true) || (settledBy !== undefined && kept.isRetried !== true);
}

/** The notes of `verdicts` triage closed that can still be opened again at `now`, the newest first. */
function closedNotes(verdicts: readonly TriageVerdict[], now: number): ClosedNote[] {
  const reopenable = verdicts.filter(({ closed }) => closed !== undefined && now - closed.at <= REOPEN_MS);
  return reopenable.toSorted((a, b) => Number(b.closed?.at) - Number(a.closed?.at)).map((kept) => ({ id: kept.id, title: titleOf(kept), proof: kept.closed?.reason ?? "" }));
}

/** The notes the run `run` would close, of those `verdicts` still keeps. */
function wouldClose(run: TriageRun | null, verdicts: readonly TriageVerdict[]): ClosedNote[] {
  const closing = new Set(run?.found?.closing);
  return verdicts.filter(({ id }) => closing.has(id)).map((kept) => ({ id: kept.id, title: titleOf(kept), proof: `${kept.verdict.verdict}, ${proofWords(kept.verdict.proof)}` }));
}
