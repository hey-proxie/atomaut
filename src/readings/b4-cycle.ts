// @ts-check
/** This file is pure: it imports nothing from `corpus` and knows nothing of how a reason is worded, on purpose, because the caller in `blocking-impact.ts` reads the pull requests and hands over only the edges. */

/** One shelving the gate computed, resolved to its pull request: the shelved row, the pull request's display name, and the rows its body declares it closes. */
export type Shelving = { shelved: number; pr: string; closes: number[] };
/** `path` runs from the row the pull request closes to the shelved row, each hop waiting on the next: `[4575, 4514, 4516]`. */
export type Deadlock = { shelved: number; pr: string; path: number[] };

/**
 * THE SHELVINGS WHOSE PULL REQUEST CLOSES A ROW THAT TRANSITIVELY WAITS ON THE SHELVED ROW. A pull request closing the shelved row itself is that row's own work (B4 exempts it), so it is never
 * named. One deadlock per shelved row, through the lowest-numbered closed row that leads back, so the line is the same on every tick.
 * Each hop is correct on its own, so the cycle reads as an ordinary shelving, and nothing in it clears itself. A deadlock is named only when a path was actually read, since an absent edge is not proof.
 * @param shelvings the shelvings the gate computed, each with the rows its pull request closes
 * @param blockersOf a function giving the open rows a row waits on
 */
export function deadlocksOf(shelvings: Shelving[], blockersOf: (row: number) => number[]): Deadlock[] {
  const found: Deadlock[] = [];
  for (const { shelved, pr, closes } of shelvings) {
    const path = deadlockPath({ shelved, closes, blockersOf });
    if (path) found.push({ shelved, pr, path });
  }
  return found;
}

function deadlockPath({ shelved, closes, blockersOf }: { shelved: number; closes: number[]; blockersOf: (row: number) => number[] }): number[] | null {
  if (closes.includes(shelved)) return null;
  const paths = [...closes].sort((a, b) => a - b).map((closed) => waitPath(closed, shelved, blockersOf));
  return paths.find((candidate) => candidate !== null) ?? null;
}

/**
 * The shortest chain of waits from `from` to `to`, `from` first, or `null` when `from` does not wait on `to`. A visited set makes a cycle among the rows themselves end the walk.
 * @param from the row the chain of waits starts from
 * @param to the row the walk looks for among the blockers of the rows it walks
 * @param blockersOf the OPEN rows a row waits on
 */
function waitPath(from: number, to: number, blockersOf: (row: number) => number[]): number[] | null {
  const via = new Map<number, number | null>([[from, null]]);
  const queue = [from];
  for (const row of queue) {
    const found = noteBlockers({ row, to, via, queue, blockersOf });
    if (found !== null) return found;
  }
  return null;
}

function noteBlockers({ row, to, via, queue, blockersOf }: { row: number; to: number; via: Map<number, number | null>; queue: number[]; blockersOf: (row: number) => number[] }): number[] | null {
  for (const blocker of blockersOf(row)) {
    const found = noteBlocker({ row, blocker, to, via, queue });
    if (found !== null) return found;
  }
  return null;
}

function noteBlocker({ row, blocker, to, via, queue }: { row: number; blocker: number; to: number; via: Map<number, number | null>; queue: number[] }): number[] | null {
  if (via.has(blocker)) return null;
  via.set(blocker, row);
  if (blocker === to) return chainTo(to, via);
  queue.push(blocker);
  return null;
}

function chainTo(end: number, via: Map<number, number | null>): number[] {
  const chain = [end];
  for (let step = via.get(end); step !== null && step !== undefined; step = via.get(step)) chain.unshift(step);
  return chain;
}

/**
 * The tick's line: `blocking-impact: DEADLOCK #4516 is shelved by control#32, which closes #4575, which waits on #4514, which waits on #4516: no tick will clear it`.
 * @param deadlock the cycle the tick prints
 * @param deadlock.shelved the shelved row
 * @param deadlock.pr the pull request that shelves it
 * @param deadlock.path the rows from the one the pull request closes to the shelved row
 */
export function deadlockLine({ shelved, pr, path }: Deadlock): string {
  return `blocking-impact: DEADLOCK #${shelved} is shelved by ${pr}, which closes ${pathText(path)}: no tick will clear it`;
}

/**
 * A path as prose: `#4575, which waits on #4514, which waits on #4516`.
 * @param path the rows of a chain of waits, the closed row first
 */
export function pathText(path: number[]): string {
  const [closed, ...waits] = path;
  return `#${closed}${waits.map((row) => `, which waits on #${row}`).join("")}`;
}

/** A cycle as the tick read it. `repo` is the keyed tracker the shelved row is in (absent for the home tracker's); `holder` is the session holding the pull request, `null` when none is known; `files` is the overlap B4 named, when its reason did. */
export type Sighting = Deadlock & { repo?: string; holder: string | null; files?: string };
/** A cycle standing across ticks. `woke` is the session its first sighting was put to (`null` when nobody was known to hold the pull request, which goes straight to the escalation, so `escalated` starts true). */
export type DeadlockEpisode = { shelved: number; pr: string; repo?: string; since: number; woke: string | null; escalated: boolean };
/** A cycle that was read on one tick and not on the next. `minutes` runs from the first tick that read it to the first that did not, so it can exceed the time it stood by up to one tick. */
export type BrokenDeadlock = { key: string; shelved: number; pr: string; since: number; minutes: number; escalated: boolean };
export type DeadlockMove =
  | { kind: "wake-holder"; deadlock: Sighting; holder: string; since: number }
  | { kind: "escalate"; deadlock: Sighting; woke: string | null; since: number };

const MS_PER_MINUTE = 60 * 1000;

/**
 * A cycle's identity across ticks: the tracker its shelved row is in (two trackers' row numbers are different rows) and the pair that shelves.
 * @param sighting the cycle the tick read
 * @param sighting.repo the tracker the shelved row is in, absent for the home tracker
 * @param sighting.shelved the shelved row
 * @param sighting.pr the pull request that shelves it
 */
export const deadlockKey = ({ repo, shelved, pr }: Pick<Sighting, "repo" | "shelved" | "pr">): string => `${repo ?? ""}#${shelved}<-${pr}`;

/**
 * THE NEXT EPISODES, AND WHAT THIS TICK MUST DO ABOUT THEM. A cycle not read last tick is put to its holder. One read last tick and again now has had its one wake and is escalated, once. One that was
 * read last tick and is not read now has been broken and is returned for the record. A cycle named twice in one tick is one cycle. A line that prints every tick resolves nothing, so the escalation comes on the second tick a cycle is still read.
 * @param previous the last tick's episodes, `{}` for none or for a tick after a gap in observation
 * @param seen the cycles this tick reads
 * @param now the time of this tick, in milliseconds
 */
export function advanceDeadlocks(previous: Record<string, DeadlockEpisode>, seen: Sighting[], now: number): { episodes: Record<string, DeadlockEpisode>; moves: DeadlockMove[]; broken: BrokenDeadlock[] } {
  const episodes: Record<string, DeadlockEpisode> = {};
  const moves: DeadlockMove[] = [];
  for (const deadlock of seen) {
    const step = advanceEpisode({ deadlock, previous, episodes, now });
    if (step !== null) {
      episodes[step.key] = step.episode;
      moves.push(...step.moves);
    }
  }
  return { episodes, moves, broken: brokenEpisodesOf(previous, episodes, now) };
}

function brokenEpisodesOf(previous: Record<string, DeadlockEpisode>, episodes: Record<string, DeadlockEpisode>, now: number): BrokenDeadlock[] {
  return Object.entries(previous).filter(([key]) => !Object.hasOwn(episodes, key))
    .map(([key, { shelved, pr, since, escalated }]) => ({ key, shelved, pr, since, minutes: Math.max(0, Math.round((now - since) / MS_PER_MINUTE)), escalated }));
}

/** What one cycle read this tick does to the episodes: the episode it leaves under its key, and the moves it asks for. */
type EpisodeStep = { key: string; episode: DeadlockEpisode; moves: DeadlockMove[] };

function advanceEpisode({ deadlock, previous, episodes, now }: {
  deadlock: Sighting; previous: Record<string, DeadlockEpisode>; episodes: Record<string, DeadlockEpisode>; now: number;
}): EpisodeStep | null {
  const key = deadlockKey(deadlock);
  if (Object.hasOwn(episodes, key)) return null;
  const prior = Object.hasOwn(previous, key) ? previous[key] : undefined;
  if (prior === undefined) return openEpisode({ key, deadlock, now });
  if (prior.escalated) return { key, episode: prior, moves: [] };
  return escalateEpisode({ key, deadlock, prior });
}

function openEpisode({ key, deadlock, now }: { key: string; deadlock: Sighting; now: number }): EpisodeStep {
  const { shelved, pr, repo, holder } = deadlock;
  const identity = { shelved, pr, ...(repo === undefined ? {} : { repo }) };
  const move: DeadlockMove = holder === null ? { kind: "escalate", deadlock, woke: null, since: now } : { kind: "wake-holder", deadlock, holder, since: now };
  return { key, episode: { ...identity, since: now, woke: holder, escalated: holder === null }, moves: [move] };
}

function escalateEpisode({ key, deadlock, prior }: { key: string; deadlock: Sighting; prior: DeadlockEpisode }): EpisodeStep {
  return { key, episode: { ...prior, escalated: true }, moves: [{ kind: "escalate", deadlock, woke: prior.woke, since: prior.since }] };
}
