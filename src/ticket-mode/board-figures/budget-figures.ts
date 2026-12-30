// @ts-check
/**
 * The board's figures for who holds the host's cores and memory and what waits for them (HEY-496), from what the budget already holds. PURE.
 *
 * A lease's `--name` is free text that workers put ticket keys in, so it is cleaned before it is a label, and the names of one figure are capped.
 */
import type { Sample } from "../failure-alerts/remote-write.types.ts";
import type { HostView } from "../host-pressure/admission.types.ts";
import { heldByService, serviceTokens, unleasedServices } from "../host-pressure/resource-use/services.ts";
import { usedCoresOf, usedOf } from "../jobserver/booking/lease-memory.ts";
import { freeMemory, freeTokens } from "../jobserver/booking/ledger.ts";
import { runCores } from "../jobserver/booking/run-cores.ts";
import { isShortOfMemoryWords } from "../jobserver/budget.ts";
import type { WaitingAsk } from "../jobserver/index.types.ts";
import { isWaitingForCores } from "../jobserver/waiting/waiting.ts";
import type { BudgetReads, CoreReads, LeaseUse, MakeSample, Named, NamedFigure, SentNames } from "./figures.types.ts";

/** The most values of `name` that one figure keeps, {@link OTHER} included; the 0 of a name that has gone comes on top. */
export const MAX_NAMES = 20;
/** What the names past {@link MAX_NAMES} are added up under. */
export const OTHER = "other";
/** What a name that was nothing but keys and numbers is sent as. */
export const UNNAMED = "unnamed";

const MAX_NAME_LENGTH = 40;
const MS_PER_SECOND = 1000;

/** The names of `samples` whose last value is above 0: each is owed a 0 once it is gone. PURE. */
export function sentNames(samples: readonly Sample[]): SentNames {
  const named = samples.filter(({ labels, value }) => labels.name !== undefined && value > 0);
  return new Map(Map.groupBy(named, ({ labels }) => labels.__name__).entries().map(([figure, own]) => [figure, own.map(({ labels }) => labels.name)]));
}

/** The cores, memory and waits of `reads`, made with `sample`. PURE. */
export function budgetSamples(sample: MakeSample, reads: BudgetReads): Sample[] {
  const { host, waits } = reads;
  const forCores = waits.filter(isWaitingForCores);
  return [
    ...hostSamples(sample, host),
    ...[...namedFigures(reads, forCores), ...serviceFigures(reads)].flatMap((figure) => namedSamples(sample, figure, reads.earlier.get(figure.name) ?? [])),
    sample("atomaut_memory_waits", waits.filter(({ reason }) => isShortOfMemoryWords(reason)).length),
    sample("atomaut_commands_waiting_otherwise", waits.length - forCores.length),
  ];
}

/** What the host has and has free, made with `sample`, or nothing for a `host` that cannot be read: an estimate must not look like a reading. PURE. */
function hostSamples(sample: MakeSample, host: HostView | undefined): Sample[] {
  if (host === undefined || "unavailable" in host.sample) return [];
  const { sample: read, ledger, runs = 0, couldHold } = host;
  const held = runCores(ledger, read, runs);
  return [
    ...coreSamples(sample, { read, ledger, held }),
    sample("atomaut_memory_free_bytes", freeMemory(ledger, read)),
    ...couldHoldSamples(sample, couldHold),
  ];
}

/** The cores the host has, as `read`, and who holds them on `ledger` beside the `held` cores of the live runs, made with `sample`. PURE. */
function coreSamples(sample: MakeSample, { read, ledger, held }: CoreReads): Sample[] {
  return [
    sample("atomaut_cores_total", read.cores),
    sample("atomaut_cores_free", freeTokens(ledger, read, held)),
    sample("atomaut_cores_runs", held),
    sample("atomaut_cores_services", serviceTokens(unleasedServices(ledger, read.services))),
  ];
}

/** The free cores that leases could hold and how long the oldest line has stood, made with `sample`, for the wide and the fixed leases, or nothing before the first look (`couldHold`). PURE. */
function couldHoldSamples(sample: MakeSample, couldHold: HostView["couldHold"]): Sample[] {
  if (couldHold === undefined) return [];
  return (["wide", "fixed"] as const).flatMap((lease) => [
    sample("atomaut_cores_could_hold", couldHold.cores[lease], { lease }),
    sample("atomaut_could_hold_seconds", couldHold.seconds[lease], { lease }),
  ]);
}

/** The figures with a `name`, each with the values it adds up and how: the leases of the `host`, named by the ticket key prefixes `teams`, and the asks `forCores`. PURE. */
function namedFigures({ host, teams }: BudgetReads, forCores: readonly WaitingAsk[]): NamedFigure[] {
  const leases = leaseFigures(host, teams);
  const asks = askFigures(forCores, teams);
  return [
    { name: "atomaut_cores_leased", values: leases.map(({ name, jobs }) => ({ name, value: jobs })), add: sum },
    ...coreUseFigures(leases),
    { name: "atomaut_memory_leased_bytes", values: leases.map(({ name, memoryBytes }) => ({ name, value: memoryBytes })), add: sum },
    usedFigure("atomaut_memory_lease_used_bytes", leases.map(({ name, usedBytes }) => ({ name, value: usedBytes }))),
    { name: "atomaut_core_waits", values: asks.map(({ name }) => ({ name, value: 1 })), add: sum },
    { name: "atomaut_core_wait_longest_seconds", values: asks.map(({ name, seconds }) => ({ name, value: seconds })), add: longest },
  ];
}

/** The cores that each of the `leases` has on loan (HEY-616), and those it uses. PURE. */
const coreUseFigures = (leases: ReturnType<typeof leaseFigures>): NamedFigure[] => [
  { name: "atomaut_cores_lent", values: leases.flatMap(({ name, lent }) => (lent === undefined ? [] : { name, value: lent })), add: sum },
  usedFigure("atomaut_cores_lease_used", leases.map(({ name, usedCores }) => ({ name, value: usedCores }))),
];

/** The figure `name` of what the leases use, of the `values` that are seen; a lease's name whose use is not seen is held, so it is not sent as 0. PURE. */
function usedFigure(name: string, values: readonly LeaseUse[]): NamedFigure {
  const seen = values.flatMap(({ name: lease, value }) => (value === undefined ? [] : { name: lease, value }));
  return { name, values: seen, add: sum, held: new Set(values.filter(({ value }) => value === undefined).map((each) => each.name)) };
}

/** The name, jobs, booked memory and, when seen, used memory and cores of each lease of the `host`, named by the ticket key prefixes `teams`. PURE. */
function leaseFigures(host: HostView | undefined, teams: ReadonlySet<string>) {
  if (host === undefined) return [];
  return host.ledger.map((lease) => ({ name: cleanedName(lease.name, teams), jobs: lease.jobs, lent: lease.lent, memoryBytes: lease.memoryBytes, ...usedOf(lease, host.sample), ...usedCoresOf(lease, host.sample) }));
}

/** The name, by the ticket key prefixes `teams`, and the seconds waited of each of the asks `forCores`. PURE. */
function askFigures(forCores: readonly WaitingAsk[], teams: ReadonlySet<string>) {
  return forCores.map((ask) => ({ name: cleanedName(ask.name, teams), seconds: ask.waitedMs / MS_PER_SECOND }));
}

/** The memory held for each service that no lease of the `host` covers, over what it uses, named by its unit less the ticket keys of `teams`; no figure for a host that cannot be read. PURE. */
function serviceFigures({ host, teams }: BudgetReads): NamedFigure[] {
  if (host === undefined || "unavailable" in host.sample) return [];
  const held = heldByService(unleasedServices(host.ledger, host.sample.services));
  const values = held.map(({ name, bytes }) => ({ name: cleanedName(name, teams), value: bytes }));
  return [{ name: "atomaut_memory_services_bytes", values, add: sum }];
}

const sum = (one: number, other: number): number => one + other;

const longest = (one: number, other: number): number => Math.max(one, other);

/**
 * The lease name `name` as a label: the parts of it that are no number and no ticket key, or a piece of one, of the `teams` or any other. PURE.
 * @param name the `--name` of a lease or of an ask
 * @param teams the team prefixes of the tickets on the queue, in lower case
 */
export function cleanedName(name: string, teams: ReadonlySet<string>): string {
  const parts = name.toLowerCase().split(/[^\p{L}\p{N}]+/u);
  const kept = parts.filter((part) => part !== "" && !isKeyPiece(part, teams));
  return kept.join("-").slice(0, MAX_NAME_LENGTH) || UNNAMED;
}

/** Whether `part` of a name is a number, a ticket key, or a prefix of one of the `teams`. */
function isKeyPiece(part: string, teams: ReadonlySet<string>): boolean {
  if (/^(?:\d+|\p{L}+\d{2,})$/u.test(part)) return true;
  return teams.values().some((team) => part === team || (part.startsWith(team) && /^\d/.test(part.slice(team.length))));
}

/** One sample of `figure` for each name, made with `sample`, and a 0 for each of the `earlier` names that is gone: not for one still `held`, whose value is only unseen. PURE. */
function namedSamples(sample: MakeSample, figure: NamedFigure, earlier: readonly string[]): Sample[] {
  const values = capped(totals(figure.values, figure.add), figure.add);
  const gone = earlier.filter((name) => !values.has(name) && figure.held?.has(name) !== true).map((name): [string, number] => [name, 0]);
  return [...values, ...gone].map(([name, value]) => sample(figure.name, value, { name }));
}

/** The `values` of each name, put together by `add`. PURE. */
function totals(values: readonly Named[], add: NamedFigure["add"]): Map<string, number> {
  const all = new Map<string, number>();
  for (const { name, value } of values) {
    const held = all.get(name);
    all.set(name, held === undefined ? value : add(held, value));
  }
  return all;
}

/** `all` with at most {@link MAX_NAMES} names: the largest are kept, and the rest put together by `add` under {@link OTHER}. PURE. */
function capped(all: ReadonlyMap<string, number>, add: NamedFigure["add"]): ReadonlyMap<string, number> {
  if (all.size <= MAX_NAMES) return all;
  const largest = [...all].filter(([name]) => name !== OTHER).toSorted(([, one], [, other]) => other - one);
  const kept = new Map(largest.slice(0, MAX_NAMES - 1));
  const rest = [...all].filter(([name]) => !kept.has(name)).map(([, value]) => ({ name: OTHER, value }));
  return new Map([...kept, ...totals(rest, add)]);
}
