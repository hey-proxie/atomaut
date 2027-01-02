/** What the ranking reads of the board's own files under its state directory (HEY-642). It writes none, and asks neither a model nor the code host. */
import { homedir } from "node:os";

import { attempt, messageOf } from "../../lib/attempt.ts";
import { loadHeld } from "../board-filing/held/held.ts";
import { HOST_FILE_ENV, hostFilePath } from "../jobserver/ticket-state-directory.ts";
import type { PriceRow } from "../outcomes/index.types.ts";
import { latestOutcomes } from "../outcomes/outcome-record.ts";
import { pricesNow } from "../outcomes/route.ts";
import { readLessons, reposWithLessons } from "../retro/lessons-store.ts";
import type { OwnSources, Window } from "../retro-figures/figures.types.ts";
import { readOwnSources } from "../retro-figures/sources.ts";
import { ticketsOf } from "../scorecard/tickets.ts";
import { SAME_REASON_PREFIX } from "../sibling-results/proposal.ts";
import { hostSettingsOf, TICKET_ENV } from "../worktree-command.ts";
import type { Problem, RankInput, RepositoryLesson } from "./rank.types.ts";
import type { Board, Read } from "./sources.types.ts";

/** What the fingerprint of a shared reason starts with. */
export const CAUSE_PREFIX = "cause:";

/** The board the variables of `environment` name: its state directory, and the host file its settings were read from. */
export function boardOf(environment: Readonly<Record<string, string | undefined>>): Board {
  const hostPath = hostFilePath({ [HOST_FILE_ENV]: environment[TICKET_ENV.host] ?? environment[HOST_FILE_ENV] }, homedir());
  return { stateDir: hostSettingsOf(environment).stateDir, hostPath };
}

/** What {@link RankInput} needs of the board at `stateDir`, priced as `hostPath` says, for the window from `since` to `until`, and a line for each source that was not read. */
export async function readRankInput({ stateDir, hostPath }: Board, since: number, until: number): Promise<Read> {
  const own = await readOwnSources({ stateDir, repositories: [] });
  const notRead = [...own.notRead];
  const lessons = lessonsOf(stateDir, notRead);
  const prices = pricesOrNone(hostPath, notRead);
  const causes = causesOf(stateDir, notRead);
  const input: RankInput = {
    sendBacks: own.sendBacks ?? [], lessons, causes, tickets: activeTickets(own, prices, { since, until }), ticketByPull: ticketsByPull(own),
    personSince: own.record?.personSince, since, until,
  };
  return { input, notRead };
}

/** Each shared reason the board of `stateDirectory` holds, as a problem of the tickets whose places give it; what cannot be read is added to `notRead`. */
function causesOf(stateDirectory: string, notRead: string[]): Problem[] {
  const read = attempt(() => loadHeld(stateDirectory));
  if (!read.ok) {
    notRead.push(`shared reasons: not read (${messageOf(read.error)})`);
    return [];
  }
  return read.value.filter(({ why }) => why === "same-reason")
    .map(({ id, title, tickets = [] }) => ({ fingerprint: `${CAUSE_PREFIX}${id.slice(SAME_REASON_PREFIX.length)}`, label: title, tickets }));
}

function lessonsOf(stateDirectory: string, notRead: string[]): RepositoryLesson[] {
  const repositories = attempt(() => reposWithLessons(stateDirectory));
  if (!repositories.ok) notRead.push(`lessons: not read (${messageOf(repositories.error)})`);
  return (repositories.ok ? repositories.value : []).flatMap((repository) => {
    const read = attempt(() => readLessons(stateDirectory, repository));
    if (read.ok) return read.value.map((lesson) => ({ ...lesson, repository }));
    notRead.push(`lessons of ${repository}: not read (${messageOf(read.error)})`);
    return [];
  });
}

function pricesOrNone(hostPath: string, notRead: string[]): readonly PriceRow[] {
  const read = attempt(() => pricesNow(hostPath));
  if (read.ok) return read.value;
  notRead.push(`the price table: not read (${messageOf(read.error)})`);
  return [];
}

/** The tickets of `own` with an event or a round from `since` to `until`, each spend priced at `prices`. */
function activeTickets(own: OwnSources, prices: readonly PriceRow[], { since, until }: Window) {
  const seen = [...(own.record?.events ?? []), ...latestOutcomes(own.outcomes ?? [])];
  const active = new Set(seen.filter(({ at }) => at >= since && at < until).map(({ ticket }) => ticket));
  const sources = { ...own, pulls: null, removals: [], pullsBeforeRead: false, queue: null, prices };
  return ticketsOf(sources).filter(({ ticket }) => active.has(ticket));
}

/** The ticket of each pull request the outcome log, `outcomes`, or the `record` names. */
function ticketsByPull({ outcomes, record }: OwnSources): ReadonlyMap<string, string> {
  const ofRuns = (outcomes ?? []).flatMap(({ ticket, prs = [] }) => prs.map((url) => [url, ticket] as const));
  const ofEvents = (record?.events ?? []).flatMap(({ ticket, url }) => (url === undefined ? [] : [[url, ticket] as const]));
  return new Map([...ofEvents, ...ofRuns]);
}
