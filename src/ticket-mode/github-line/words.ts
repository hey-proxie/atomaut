// @ts-check
/** What the board says of the line for GitHub's jobs (HEY-690): on a held card, and in the host lines of `check_in` and `board_status`. PURE. */
import type { GithubLine, LineFigures, OrganisationLine, WaitWords } from "./line.types.ts";
import { releaseMinutes } from "./state.ts";

const minutesWords = (ms: number): string => `${Math.round(ms / 60_000)} min`;

/** The time of day `at` (ms) as `15:50Z`. */
const clockWords = (at: number): string => `${new Date(at).toISOString().slice(11, 16)}Z`;

const releaseWords = (minutes: number): string => `${Number(releaseMinutes(minutes).toFixed(1))} min`;

/** Why a new ticket of `organisation` waits, on its card and in a few words: its `waiting` jobs, the `longestMs` of their waits, and the threshold `minutes`. */
export function holdWait(organisation: string, { waiting, longestMs }: LineFigures, minutes: number): WaitWords {
  const jobs = `${waiting} job${waiting === 1 ? "" : "s"} waiting`;
  return { wait: `Waits for GitHub: ${organisation} has ${jobs}, the longest for ${minutesWords(longestMs)}. It starts once jobs wait under ${releaseWords(minutes)}.`, brief: `GitHub ${organisation}: ${jobs}` };
}

/** Why a new ticket waits at the open pull request limit of `repository`: it has `open`, and `limit` is the most. */
export function limitWait(repository: string, open: number, limit: number): WaitWords {
  return { wait: `Waits for an open pull request to close: ${repository} has ${open} and its limit is ${limit}.`, brief: `${repository}: ${open} open pull requests, limit ${limit}` };
}

/** One line for each organisation of `line`, none before the watch has asked about one. */
export function githubLines(line: GithubLine | undefined): string[] {
  return Object.entries(line?.organisations ?? {}).map(([name, organisation]) => `GitHub ${name}: ${organisationWords(organisation, line?.minutes ?? 0)}`);
}

function organisationWords({ figures, readAt, isUnread, isHolding }: OrganisationLine, minutes: number): string {
  if (figures === undefined || readAt === undefined) return "not read yet";
  const longest = figures.waiting === 0 ? "" : `, the longest for ${minutesWords(figures.longestMs)}`;
  const holding = isHolding === true ? `: no new ticket starts there until jobs wait under ${releaseWords(minutes)}` : "";
  const said = `${figures.running} jobs running, ${figures.waiting} waiting${longest}${holding}`;
  return isUnread === true ? `not read since ${clockWords(readAt)}; then ${said}` : `${said} (read ${clockWords(readAt)})`;
}
