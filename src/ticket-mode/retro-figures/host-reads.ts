/**
 * What `retro` reads of the code host (HEY-440): the merged pull requests one day at a time, {@link AT_ONCE} days at once, the removals of approved pull requests still open, and the test behind each removal for failed checks. Everything ends
 * by the ask's deadline, and what was not back by then is named, never counted as none.
 */
import { attemptAsync } from "../../lib/attempt.ts";
import { present } from "../../lib/present.ts";
import type { MergedPull, MergedPullsRepository } from "../../plugins/contracts/code-host-merged-pulls.types.ts";
import type { UnqueuedPull, UnqueuedRepository } from "../../plugins/contracts/code-host-unqueued.types.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import { jobFailureOf } from "../check-failures/job-failure.ts";
import { entryName, loadDayCache, loadStaleEntries, saveDayCache } from "./day-cache.ts";
import type { HeldDays } from "./day-cache.types.ts";
import type { QueueRemoval, Window } from "./figures.types.ts";
import type { Act, AskedDay, DayAsk, DaysRead, FoundTest, HostAsk, HostRead, Limit, MergedPullsAsk, RawRemoval, Read, Removals } from "./host-reads.types.ts";
import { DAY_MS } from "./record.ts";

/** The most reads at once, of days and of the tests behind removals. */
const AT_ONCE = 8;
/** How long the reading of stale days has: the rest is for the days not held, the removals and their tests. */
const STALE_MS = 5000;
/** The share of the reading that the tests behind removals have. */
const TESTS_MS = 8000;

/** Tests already read, by merge group, for as long as the process lives. */
const TESTS = new Map<string, FoundTest>();

/**
 * The code host's part of the answer of `ask` for `period`. Days are read from the start of the period before up to now, since a removal of the period can be of a pull request merged after it.
 */
export async function readHost(ask: HostAsk, period: Window): Promise<HostRead> {
  const { codeHost, repositories } = ask;
  if (!hasFeatures(codeHost, "readMergedPulls")) return nothingRead("this instance's code host has no readMergedPulls (code host contract 5.9)");
  return repositories.length === 0 ? nothingRead("the board names no repositories") : readPeriod({ ...ask, codeHost }, period);
}

/** The answer when the code host cannot be asked at all, for the reason `missing`. PURE. */
const nothingRead = (missing: string): HostRead => ({ pulls: null, removals: [], pullsBeforeRead: false, notRead: [`pull request and queue figures: ${missing}`] });

/** {@link readHost} of a code host that reads merged pull requests, for `ask` and `period`. */
async function readPeriod(ask: MergedPullsAsk, period: Window): Promise<HostRead> {
  const periodDay = Math.floor(period.since / DAY_MS) * DAY_MS;
  const read = await readDays(ask, daysToRead(ask, period));
  const pulls = pullsOf(ask, read, periodDay);
  const { removals, isOpenRead } = await removalsOf(ask, pulls);
  const notRead = [...unreadNotes(ask, read, periodDay), ...(isOpenRead ? [] : ["removals of pull requests still open: not read"])];
  const pullsBeforeRead = read.unread.values().every((days) => days.length === 0);
  return { pulls, removals: await withTests(ask, removals, period), pullsBeforeRead, notRead };
}

/** The days from the start of the period before the one from `since` to `until` up to the present of `clock`. PURE. */
function daysToRead({ clock }: HostAsk, { since, until }: Window): number[] {
  const previousSince = since - (until - since);
  return daysOf(previousSince, Math.max(clock.now(), previousSince + 1));
}

/** The start of each day from the one of `from` to the one before `to`. PURE. */
export function daysOf(from: number, to: number): number[] {
  const first = Math.floor(from / DAY_MS) * DAY_MS;
  return Array.from({ length: Math.ceil((to - first) / DAY_MS) }, (_, index) => first + index * DAY_MS);
}

/** Each of `days` of `ask`, the newest first, and by repository the days not read. */
async function readDays(ask: MergedPullsAsk, days: readonly number[]): Promise<DaysRead> {
  const cache = { days: loadDayCache(ask.stateDir), stale: loadStaleEntries(ask.stateDir) };
  const staleDeadline = Math.min(ask.deadline, ask.clock.now() + STALE_MS);
  const read = new Map<number, Record<string, readonly MergedPull[]>>();
  await inTurns(days.toReversed(), async (day) => { read.set(day, await readDay({ ...ask, staleDeadline }, cache, day)); });
  saveDayCache(ask.stateDir, cache, ask.clock.now());
  const unread = new Map(ask.repositories.map((repository) => [repository, days.filter((day) => read.get(day)?.[repository] === undefined)] as const));
  return { days: read, unread };
}

/** Do `act` to each of `items`, at most {@link AT_ONCE} at a time, in order. */
async function inTurns<T>(items: readonly T[], act: Act<T>): Promise<void> {
  const rest = items.values();
  const turn = async (): Promise<void> => {
    for (const item of rest) await act(item);
  };
  await Promise.all(Array.from({ length: AT_ONCE }, turn));
}

/**
 * Read `day` of the repositories of `ask` that the `cache` lacks or holds stale; what stays unread is absent from the answer, or stale in it. A day ended more than 24 hours ago is kept.
 */
async function readDay(ask: DayAsk, cache: HeldDays, day: number): Promise<Record<string, readonly MergedPull[]>> {
  const name = new Date(day).toISOString().slice(0, 10);
  const held = { ...cache.days[name] };
  const missing = ask.repositories.filter((repository) => held[repository] === undefined || cache.stale.has(entryName(name, repository)));
  if (missing.length === 0) return held;
  const answered = await answeredDay(ask, held, { day, repositories: missing });
  Object.assign(held, answered);
  for (const repository of Object.keys(answered)) cache.stale.delete(entryName(name, repository));
  if (ask.clock.now() - (day + DAY_MS) > DAY_MS) Object.assign(cache.days, { [name]: held });
  return held;
}

/** What the code host of `ask` answers for the `asked` repositories of a day: those `held` already, read apart, have until the stale deadline only. */
async function answeredDay(ask: DayAsk, held: Record<string, readonly MergedPull[]>, asked: AskedDay): Promise<Record<string, readonly MergedPull[]>> {
  const { day, repositories } = asked;
  const isHeld = (repository: string): boolean => held[repository] !== undefined;
  const [reread, fresh] = await Promise.all([
    askedDay({ ...ask, deadline: ask.staleDeadline }, { day, repositories: repositories.filter(isHeld) }),
    askedDay(ask, { day, repositories: repositories.filter((repository) => !isHeld(repository)) }),
  ]);
  return { ...reread, ...fresh };
}

/** The pulls the code host of `ask` answers for the `repositories` of `day` by its deadline; none is asked for no repository. */
async function askedDay(ask: DayAsk, { day, repositories }: AskedDay): Promise<Record<string, readonly MergedPull[]>> {
  if (repositories.length === 0) return {};
  const window = { since: new Date(day).toISOString(), until: new Date(day + DAY_MS).toISOString() };
  const read = await byDeadline(() => ask.codeHost.readMergedPulls(repositories, window), ask);
  return Object.fromEntries((read ?? []).flatMap(({ repository, pulls }) => (pulls === null ? [] : [[repository, pulls]])));
}

/** What `read` answers, or null when it fails or is not back by the `limit`. */
export async function byDeadline<T>(read: Read<T>, limit: Limit): Promise<T | null> {
  const left = limit.deadline - limit.clock.now();
  if (left <= 0) return null;
  const answered = attemptAsync(read);
  const late = async (): Promise<null> => {
    await limit.clock.wait(left);
    return null;
  };
  const first = await Promise.race([answered, late()]);
  return first !== null && first.ok ? first.value : null;
}

/** The pulls of each repository of `ask` over the days `read`. A repository with a day of the period (from `periodDay`) unread is null. PURE. */
function pullsOf(ask: HostAsk, read: DaysRead, periodDay: number): MergedPullsRepository[] {
  return ask.repositories.map((repository) => {
    if (present(read.unread.get(repository), "the unread days of the repository").some((day) => day >= periodDay)) return { repository, pulls: null };
    return { repository, pulls: read.days.values().toArray().flatMap((byRepository) => byRepository[repository] ?? []) };
  });
}

/** The removals of the merged `pulls`, and the last one of each approved open one that `ask` reads, each once. */
async function removalsOf(ask: HostAsk, pulls: readonly MergedPullsRepository[]): Promise<Removals> {
  const merged = pulls.flatMap(mergedRemovalsOf);
  const { codeHost } = ask;
  if (!hasFeatures(codeHost, "readApprovedUnqueued")) return { removals: merged, isOpenRead: false };
  const unqueued = await byDeadline(() => codeHost.readApprovedUnqueued(ask.repositories), ask);
  const open = (unqueued ?? []).flatMap(openRemovalsOf);
  const all = new Map([...open, ...merged].map((removal) => [`${removal.url} ${removal.at}`, removal]));
  return { removals: all.values().toArray(), isOpenRead: unqueued !== null && unqueued.every(({ pulls: own }) => own !== null) };
}

/** The removals of the merged pull requests of one repository, from its `pulls`. PURE. */
const mergedRemovalsOf = ({ pulls }: MergedPullsRepository): RawRemoval[] => (pulls === null ? [] : pulls.flatMap(({ url, removals }) =>
  removals.map(({ at, reason, groupCommit }): RawRemoval => ({ url, at: Date.parse(at), reason, groupCommit }))));

/** The last removal of each approved open one of the `pulls` of a repository. PURE. */
const openRemovalsOf = ({ pulls }: UnqueuedRepository): RawRemoval[] => (pulls === null ? [] : pulls.flatMap(openRemovalOf));

function openRemovalOf({ url, removal }: UnqueuedPull): RawRemoval[] {
  return removal === null ? [] : [{ url, at: Date.parse(removal.at), reason: removal.reason, groupCommit: null }];
}

/** Each of `removals` with its test, read through `ask` for those for failed checks in `period` or the one before, {@link AT_ONCE} at once, the newest first, within the time the tests share. */
async function withTests(ask: HostAsk, removals: readonly RawRemoval[], period: Window): Promise<QueueRemoval[]> {
  const limit = { clock: ask.clock, deadline: Math.min(ask.deadline, ask.clock.now() + TESTS_MS) };
  const from = period.since - (period.until - period.since);
  const wanted = removals.filter(({ reason, at }) => reason === "failed_checks" && at >= from && at < period.until);
  const tests = new Map<RawRemoval, string | null>();
  await inTurns(wanted.toSorted((one, two) => two.at - one.at), async (removal) => { tests.set(removal, await knownTestOf(ask, removal, limit)); });
  return removals.map((removal): QueueRemoval => ({ url: removal.url, at: removal.at, reason: removal.reason, test: tests.get(removal) ?? null }));
}

/** The test of `removal`, read through `ask` by the `limit`, once: that a merge group failed on no test is kept as well as a name. */
async function knownTestOf(ask: HostAsk, removal: RawRemoval, limit: Limit): Promise<string | null> {
  const key = `${removal.url} ${removal.groupCommit}`;
  const found = TESTS.get(key) ?? await byDeadline(() => testOf(ask, removal), limit);
  if (found === null) return null;
  TESTS.set(key, found);
  return found.name;
}

/** The test the merge group `groupCommit` of the pull request at `url` failed on, its `name` null when it failed on none, or null when `codeHost` could not say. */
async function testOf({ codeHost }: HostAsk, { url, groupCommit }: RawRemoval): Promise<FoundTest | null> {
  if (groupCommit === null || codeHost.readQueueFailure === undefined || codeHost.readCheckLog === undefined) return null;
  const failure = await codeHost.readQueueFailure(url, groupCommit);
  if (failure === null) return null;
  const logs = await Promise.all(failure.jobs.map((job) => codeHost.readCheckLog(job.detailsUrl)));
  const test = logs.map(failureIn).find((each) => each?.kind === "test");
  if (test === undefined && logs.includes(null)) return null;
  return { name: test?.text ?? null };
}

const failureIn = (log: string | null) => (log === null ? null : jobFailureOf(log));

/** What the answer says of the days of `read` not had for the repositories of `ask`, the period beginning on `periodDay`. PURE. */
function unreadNotes(ask: HostAsk, read: DaysRead, periodDay: number): string[] {
  return ask.repositories.flatMap((repository) => {
    const days = present(read.unread.get(repository), "the unread days of the repository");
    if (days.length === 0) return [];
    const part = days.some((day) => day >= periodDay) ? "its pull request and queue figures are not read" : "the period before is not read whole";
    return `${repository}: ${days.length} days of merged pull requests not read in time or refused, so ${part}`;
  });
}
