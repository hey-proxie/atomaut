// @ts-check
/**
 * The state of the line for GitHub's jobs (HEY-690): how a reading changes a hold, and the file that keeps it, so a restart forgets neither the last reading nor a hold.
 *
 * A hold begins once jobs have waited longer than the threshold and ends once they wait under a third of it. Between the two it stays as it was, so it does not switch on and off at the edge. A reading that failed changes no hold.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { attemptAsync } from "../../lib/attempt.ts";
import type { JobLine } from "../../plugins/contracts/code-host/ci.types.ts";
import type { GithubLine, LineFigures, OrganisationLine } from "./line.types.ts";

/** GitHub ends a queued job at this age, so an older record of one is dead. */
const DEAD_MS = 24 * 60 * 60_000;

const MINUTE_MS = 60_000;

/** The minutes under which a hold that began past `minutes` ends. PURE. */
export const releaseMinutes = (minutes: number): number => minutes / 3;

/** `before` after `line` was read at `now`, null for a reading that failed. PURE. */
export function afterReading(before: OrganisationLine | undefined, line: JobLine | null, now: number): OrganisationLine {
  if (line === null) return { ...before, attemptedAt: now, isUnread: true };
  const held = before?.isHolding === true ? { isHolding: true as const } : {};
  return { ...held, attemptedAt: now, readAt: now, figures: figuresOf(line, now), openPulls: line.openPulls };
}

/** The figures of `line` as at `now`. The second longest wait is judged: one job alone that never gets a runner would otherwise hold a whole organisation for a day. PURE. */
export function figuresOf(line: JobLine, now: number): LineFigures {
  const waits = line.waitingSince.map((since) => Math.max(0, now - since)).filter((wait) => wait <= DEAD_MS).toSorted((first, second) => second - first);
  return { running: line.running, waiting: waits.length, longestMs: waits[0] ?? 0, judgedMs: waits[1] ?? 0 };
}

/**
 * `organisation` with its hold judged by the threshold `minutes`, 0 for none. Only a whole reading begins or ends one, but a threshold of 0 ends it whatever was read. PURE.
 * @param organisation what was read of it
 * @param minutes the threshold
 */
export function judged(organisation: OrganisationLine, minutes: number): OrganisationLine {
  const { isHolding: wasHolding, ...rest } = organisation;
  const isHolding = minutes > 0 && isHeldBy({ ...rest, isHolding: wasHolding }, minutes);
  return isHolding ? { ...rest, isHolding } : rest;
}

/** Whether the threshold `minutes` holds `organisation`, judged by its `figures`, unless `isUnread`; its `isHolding` says whether it was held before. PURE. */
function isHeldBy({ figures, isUnread, isHolding }: OrganisationLine, minutes: number): boolean {
  if (isUnread === true || figures === undefined) return isHolding === true;
  if (isHolding === true) return figures.judgedMs >= releaseMinutes(minutes) * MINUTE_MS;
  return figures.judgedMs > minutes * MINUTE_MS;
}

/** Where the board of the state directory `stateDirectory` keeps the line. PURE. */
export const githubLinePath = (stateDirectory: string): string => join(stateDirectory, "tickets", "github-line.json");

/** What the state file of `stateDirectory` holds, or undefined before the first reading and for a file that cannot be read. */
export async function readGithubLine(stateDirectory: string): Promise<GithubLine | undefined> {
  const read = await attemptAsync(async () => JSON.parse(await readFile(githubLinePath(stateDirectory), "utf8")) as Partial<GithubLine> | null);
  return read.ok && read.value?.organisations && read.value.repositories ? (read.value as GithubLine) : undefined;
}

/** Keep `line` in `stateDirectory`. The file is replaced whole, so a reader never sees a part of it. */
export async function writeGithubLine(stateDirectory: string, line: GithubLine): Promise<void> {
  const path = githubLinePath(stateDirectory);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.tmp`, JSON.stringify(line));
  await rename(`${path}.tmp`, path);
}
