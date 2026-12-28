// @ts-check
/** How the desk makes a lease: from an ask it grants, from what a holder says it has, and from what an elastic holder asks. It reads the desk's seams and ledger and changes neither. */
import { bookedAt } from "./booking.ts";
import type { Maker } from "./desk-leases.types.ts";
import type { Waiter } from "./desk.types.ts";
import type { HoldAsk, Lease, ShareAsk, Wanted } from "./index.types.ts";
import { usedNow } from "./ledger.ts";

/** The lease for what `ask` says its process has, made by `maker`. */
export function heldLease(maker: Maker, ask: HoldAsk): Lease {
  const { pid, name, command, scope, jobs, memoryBytes, allowedBytes, at, asked, single, elastic, baselineBytes } = ask;
  const asker = { pid, unit: maker.seams.unitOf(pid) };
  const has = { pid, name, ...(command === undefined ? {} : { command }), ...(scope === undefined ? {} : { scope }), ...(asked === undefined ? {} : { jobs: asked }), ...(single === true ? { single } : {}) };
  const made = leaseOf(maker, { asker, ask: has }, { jobs, memoryBytes, ...(allowedBytes === undefined ? {} : { allowedBytes }) });
  return { ...made, at, ...(ask.givesBack === true ? { givesBack: true as const } : {}), ...(baselineBytes === undefined ? {} : { baselineBytes }), ...(elastic === undefined ? {} : { elastic, recalled: true as const }) };
}

/** The elastic lease that `ask` names, made by `maker` from what its holder says. */
export function madeAgain(maker: Maker, ask: ShareAsk): Lease {
  const { pid, name, command, scope, most, least, startedJobs, perJobBytes, allowedPerJobBytes, running } = ask;
  const isUnread = "unavailable" in maker.seams.look().sample;
  const jobs = Math.max(1, running, isUnread ? startedJobs : 0);
  const asker = { pid, unit: maker.seams.unitOf(pid) };
  const again = { pid, name, ...(command === undefined ? {} : { command }), ...(scope === undefined ? {} : { scope }), ...(most === undefined ? {} : { jobs: most }) };
  const allowed = allowedPerJobBytes === undefined ? {} : { allowedPerJobBytes };
  const made = leaseOf(maker, { asker, ask: again }, { jobs, ...bookedAt(jobs * (allowedPerJobBytes ?? perJobBytes), jobs * perJobBytes) });
  return { ...made, at: ask.at, elastic: { startedJobs, perJobBytes, ...allowed, ...(most === undefined ? {} : { most }), ...(least === undefined ? {} : { least }) } };
}

/** The lease, made from the `seams` and the `ledger` of a maker, that gives the `ask` of its `asker` what is `wanted`. */
export function leaseOf({ seams, ledger }: Maker, { ask, asker }: Pick<Waiter, "ask" | "asker">, wanted: Wanted): Lease {
  const service = asker.unit === null ? seams.serviceOf(ask.pid) : null;
  const lease = { id: seams.newId(), unit: asker.unit, name: ask.name, ...wanted, pid: ask.pid, at: seams.now(), baselineBytes: usedNow(ledger, seams.look().sample, { unit: asker.unit, service }), ...(service === null ? {} : { service }) };
  const named = { ...lease, ...(ask.command === undefined ? {} : { command: ask.command }), ...(ask.jobs === undefined ? {} : { asked: ask.jobs }), ...(ask.single === true ? { single: true as const } : {}) };
  const scoped = ask.scope === undefined ? named : { ...named, scope: ask.scope };
  return ask.detached === true ? { ...scoped, detached: true } : scoped;
}
