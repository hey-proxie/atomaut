/**
 * The day's DORA reading, kept as each repository is read, so that a retrospective offered tick after tick reads the registry and GitHub once and resumes where a tick stopped.
 * A cache that cannot be read or written is a miss, never an error.
 */
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readDora, readRepository, doraReport, type Repository } from "../readings/dora.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import { attemptDora, readDeclaredDora, utcDate } from "./retro-window-and-journal-patterns.ts";

/** The day's DORA reading, kept so that a retrospective offered tick after tick (until the wake delivers it) reads the registry and GitHub ONCE. */
export const DORA_CACHE_FILE = "dora-reading.json";

/**
 * THE DORA READING FOR `now`'s UTC DATE, read once. Measured 2026-10-03: two repositories took 40 seconds through the real readers, and `retrospectiveTick`
 * runs inside the work gate on every tick until the offer is delivered. One file, overwritten daily; a cache that cannot be read or written is a cache miss and never an error.
 * ONLY THE GATE'S TICK KEEPS IT (`retrospectiveTick`): a manual `org-retro` run writes nothing, which a test pins.
 * @param given the day's inputs, as one object
 * @param given.stateDir the state directory the cache file is kept in
 * @param given.now the time of this tick, in epoch ms
 * @param given.read reads the DORA reading for a time, `readDeclaredDora` by default
 */
export function cachedDora({ stateDir, now, read = readDeclaredDora }: { stateDir: string; now: number; read?: (now: number) => ReturnType<typeof readDora> | null; }) {
  const path = join(stateDir, DORA_CACHE_FILE);
  const date = utcDate(now);
  const kept = attemptDora(() => JSON.parse(readFileSync(path, "utf8")));
  if (kept?.date === date && kept.report) return kept.report;
  const report = read(now);
  if (report) attemptDora(() => writeFileSync(path, JSON.stringify({ date, report })));
  return report;
}

/**
 * The wall the DORA read may spend in ONE tick before it stops BETWEEN repositories (#3736). Derived from `tick-cost.jsonl`: a tick without the DORA read has a gate phase of
 * 22 to 24 s and the wake after it up to 46 s, against `TimeoutStartSec=600`, and one repository's read is itself bounded (`REPOSITORY_BUDGET_MS`, 240 s). So the worst tick is about
 * 24 + 60 + 240 + 46 = 370 s, with 230 s to spare, and a healthy one reads two or three repositories and leaves the rest to the next tick (every 2 minutes).
 * MEASURED 2026-10-06 (a cold cache, real `gh`, eight repositories): tick 1 read two (263 s: the budget is checked BETWEEN repositories, so one started at 59 s runs to its own end), tick 2 read the other six in 17 s.
 * At least ONE repository is read per tick whatever this is, so a budget below one repository's read still makes progress.
 */
export const DORA_TICK_BUDGET_MS = 60 * 1000;

/**
 * THE DORA READING FOR `now`'s UTC DATE, kept AS IT IS READ (#3736). Each repository's reading is written the moment it is taken, so a tick killed or out of budget leaves the
 * repositories it finished, and the next call resumes at the first unread one. Every repository is read at the SAME `now` (the first one's, kept with the readings), so a report
 * assembled over several ticks measures one window. A repository whose read is refused is `unknown` in the cache, never missing from it.
 * `complete` is true only when EVERY declared repository has a reading: there is no partial report to offer.
 * @param given the day's inputs, as one object
 * @param given.stateDir the state directory the readings are kept in
 * @param given.now the time of this tick, in epoch ms
 * @param given.repositories the declared repositories to read
 * @param given.readOne reads one repository at a time
 * @param given.budgetMs the wall this tick may spend before it starts no further repository
 * @param given.clock the time, in epoch ms
 */
export function resumableDora({ stateDir, now, repositories = homeProjectDeclaration().dora, readOne = readRepository, budgetMs = DORA_TICK_BUDGET_MS, clock = Date.now }: { stateDir: string; now: number; repositories?: Parameters<typeof readRepository>[0]["repository"][]; readOne?: typeof readRepository; budgetMs?: number; clock?: () => number; }): { complete: true; report: ReturnType<typeof doraReport>; } | { complete: false; read: number; of: number; readThisTick: number; elapsedMs: number; } {
  const kept = keptReadings(join(stateDir, DORA_CACHE_FILE), utcDate(now));
  const began = clock();
  const todo = unreadRepositories(repositories, kept.readings);
  for (const [index, repository] of todo.entries()) {
    if (index > 0 && clock() - began >= budgetMs) break;
    kept.readings[repository.repo] = readAndKeep({ stateDir, now, readAt: kept.now ?? now, readings: kept.readings, repository, readOne });
  }
  const read = repositories.filter((repository) => Object.hasOwn(kept.readings, repository.repo)).length;
  if (read < repositories.length) return { complete: false, read, of: repositories.length, readThisTick: todo.filter((repository) => Object.hasOwn(kept.readings, repository.repo)).length, elapsedMs: clock() - began };
  return { complete: true, report: doraReport({ readings: repositories.map((repository) => kept.readings[repository.repo]), now: kept.now ?? now }) };
}

/**
 * The repositories this tick still has to read, in declared order. A repository already kept is not read again, and one named twice is read once, at its first place.
 * @param repositories the declared repositories
 * @param readings the readings kept so far, by repository name
 */
function unreadRepositories(repositories: Repository[], readings: Record<string, any>): Repository[] {
  return repositories.filter((repository, index) => !Object.hasOwn(readings, repository.repo) && repositories.findIndex((other) => other.repo === repository.repo) === index);
}

function readAndKeep({ stateDir, now, readAt, readings, repository, readOne }: { stateDir: string; now: number; readAt: number; readings: Record<string, any>; repository: Repository; readOne: typeof readRepository; }) {
  const reading = readOne({ repository, now: readAt });
  keepReadings(join(stateDir, DORA_CACHE_FILE), { date: utcDate(now), now: readAt, readings: { ...readings, [repository.repo]: reading } });
  return reading;
}

/**
 * What the cache holds for `date`: the `now` the first repository was read at, and each repository's reading by name. The old shape (`{ date, report }`) has no
 * `readings`, so it reads as a miss, as does a file that cannot be read or parses to anything else.
 * @param path @param {string} date @returns {{ now: number | null, readings: Record<string, any> }}
 */
function keptReadings(path: string, date: string): { now: number | null; readings: Record<string, any>; } {
  const kept = attemptDora(() => JSON.parse(readFileSync(path, "utf8")));
  const usable = kept?.date === date && Number.isFinite(kept.now) && kept.readings !== null && typeof kept.readings === "object";
  return usable ? { now: kept.now, readings: kept.readings } : { now: null, readings: {} };
}

/**
 * Written to a sibling and renamed, so a tick killed mid-write leaves the readings it had. A cache that cannot be written is a miss, never an error.
 * @param path the file to write
 * @param content the value to keep, as JSON
 */
export function keepReadings(path: string, content: object) {
  attemptDora(() => {
    writeFileSync(`${path}.tmp`, JSON.stringify(content));
    renameSync(`${path}.tmp`, path);
  });
}
