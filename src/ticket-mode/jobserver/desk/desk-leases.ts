// @ts-check
/** How the desk makes a lease: from an ask it grants, from what a holder says it has, and from what an elastic holder asks. It reads the desk's seams and ledger and changes neither. */
import { bookedAt } from "../booking/booking.ts";
import { usedNow } from "../booking/ledger.ts";
import type { Waiter } from "../desk.types.ts";
import type { HoldAsk, Lease, ShareAsk, Wanted } from "../index.types.ts";
import { owedFromStart } from "../resizing/memory-return.ts";
import { wideElastic } from "../resizing/wide.ts";
import type { Maker } from "./desk-leases.types.ts";

/** The lease for what `ask` says its process has, made by `maker`. */
export function heldLease(maker: Maker, ask: HoldAsk): Lease {
  const { pid, name, command, scope, jobs, memoryBytes, allowedBytes, at, asked, single, elastic, baselineBytes } = ask;
  const asker = { pid, unit: maker.seams.unitOf(pid) };
  const has = { pid, name, ...(command !== undefined && { command }), ...(scope !== undefined && { scope }), ...(asked !== undefined && { jobs: asked }), ...(ask.ownJobs === true && { ownJobs: true }), ...(ask.minJobs !== undefined && { minJobs: ask.minJobs }), ...(single === true && { single }) };
  const made = leaseOf(maker, { asker, ask: has }, { jobs, memoryBytes, ...(allowedBytes !== undefined && { allowedBytes }) });
  return { ...made, at, ...learntHeld(ask), ...givingHeld(ask), ...limitHeld(ask), ...(ask.suite !== undefined && { suite: ask.suite }), ...(baselineBytes !== undefined && { baselineBytes }), ...elasticHeld(elastic) };
}

/** What a lease put back keeps of giving memory back: that it does (`givesBack`), and that its command named its memory (`namedMemory`). */
const givingHeld = ({ givesBack, namedMemory }: HoldAsk): Pick<Lease, "givesBack" | "namedMemory"> => ({ ...(givesBack === true && { givesBack: true as const }), ...(namedMemory === true && { namedMemory: true as const }) });

/** What a lease put back by `ask` keeps of a limit that is all its scope has, and what it owes of it when booked under it (HEY-658). */
const limitHeld = (ask: HoldAsk): Pick<Lease, "isLimitBooked" | "startBytes"> => (ask.isLimitBooked === true ? { isLimitBooked: true, ...owedFromStart({ ...ask, isLimitBooked: true }) } : {});

/** What a lease put back keeps of having booked what its command was seen to use (HEY-581): its `learnt` record, and that it was a fixed one (`wasFixed`) of the `jobs` it holds, by which its next memory is worked out. One whose command `runsBreakCheck` keeps its cores (HEY-655). */
const learntHeld = ({ learnt, wasFixed, jobs, runsBreakCheck }: HoldAsk): Pick<Lease, "learnt" | "coresUsed"> => {
  const used = { jobs, ...(wasFixed === true && { wasFixed }), ...(runsBreakCheck === true && { hasParts: true as const }) };
  return { ...(learnt !== undefined && { learnt }), ...((wasFixed === true || runsBreakCheck === true) && { coresUsed: used }) };
};

/** What a lease put back keeps of its `elastic` record. An elastic one is marked `recalled`, for its holder's next `share` to correct; a wide one is not, since no `share` comes, and it keeps the most its workers held (HEY-528). */
function elasticHeld(elastic: HoldAsk["elastic"]): Pick<Lease, "elastic" | "recalled" | "mostJobs"> {
  if (elastic === undefined) return {};
  return elastic.workers === undefined ? { elastic, recalled: true } : { elastic, mostJobs: elastic.workers };
}

/** The elastic lease that `ask` names, made by `maker` from what its holder says. */
export function madeAgain(maker: Maker, ask: ShareAsk): Lease {
  const { pid, name, command, scope, most, least, startedJobs, perJobBytes, allowedPerJobBytes, running } = ask;
  const isUnread = "unavailable" in maker.seams.look().sample;
  const jobs = Math.max(1, running, isUnread ? startedJobs : 0);
  const asker = { pid, unit: maker.seams.unitOf(pid) };
  const again = { pid, name, ...(command !== undefined && { command }), ...(scope !== undefined && { scope }), ...(most !== undefined && { jobs: most }) };
  const allowed = allowedPerJobBytes === undefined ? {} : { allowedPerJobBytes };
  const made = leaseOf(maker, { asker, ask: { ...again, ...(ask.ownJobs === true && { ownJobs: true }) } }, { jobs, ...bookedAt(jobs * (allowedPerJobBytes ?? perJobBytes), jobs * perJobBytes) });
  return { ...made, at: ask.at, elastic: { startedJobs, perJobBytes, ...allowed, ...(most !== undefined && { most }), ...(least !== undefined && { least }) } };
}

/** The lease, made from the `seams` and the `ledger` of a maker, that gives the `ask` of its `asker` what is `wanted`: a wide one when it names `workers`, some of them `added` to what its memory was sized for. */
export function leaseOf({ seams, ledger }: Maker, { ask, asker }: Pick<Waiter, "ask" | "asker">, { workers, added, ...wanted }: Wanted): Lease {
  const service = asker.unit === null ? seams.serviceOf(ask.pid) : null;
  const lease = { id: seams.newId(), unit: asker.unit, name: ask.name, ...wanted, pid: ask.pid, at: seams.now(), baselineBytes: usedNow(ledger, seams.look().sample, { unit: asker.unit, service }), ...(service !== null && { service }) };
  const named = { ...lease, ...(ask.command !== undefined && { command: ask.command }), ...(ask.jobs !== undefined && { asked: ask.jobs }), ...(ask.ownJobs === true && { ownJobs: true as const }), ...leastNamed(ask), ...(ask.single === true && { single: true as const }) };
  const widened = workers === undefined ? named : { ...named, mostJobs: workers, elastic: wideElastic(seams.peaks(), ask, { ...wanted, workers, added }) };
  const scoped = ask.scope === undefined ? widened : { ...widened, scope: ask.scope };
  const told = ask.runsBreakCheck === true ? { ...scoped, coresUsed: { jobs: scoped.jobs, hasParts: true as const } } : scoped;
  return ask.detached === true ? { ...told, detached: true } : told;
}

/**
 * The `--min-jobs` a caller named under its `--jobs`, as `minJobs`, which is what of them it needs (HEY-634). It may be under its `jobs` only. None for atomaut's own (`ownJobs`), whose least is its suite's or its elastic record's, for one the desk set
 * (`isLeastOurs`), and for the caller's own `--elastic` lease (`elastic`), which gives cores back by asking for its share. PURE.
 */
function leastNamed({ jobs, minJobs, ownJobs, elastic, isLeastOurs }: Waiter["ask"]): Pick<Lease, "minJobs"> {
  const isOfAtomaut = ownJobs === true || isLeastOurs === true;
  const isKept = isOfAtomaut || elastic === true || jobs === undefined || minJobs === undefined || minJobs >= jobs;
  return isKept ? {} : { minJobs };
}
