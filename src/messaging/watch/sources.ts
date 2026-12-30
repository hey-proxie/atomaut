/**
 * The sources a pass asks: what each one reads, and which of them exist for a given configuration and host.
 */

import { observeIncidents } from "../sources/incidents.ts";
import { observeMilestones, readMilestonesFile, seenMilestoneKeys } from "../sources/milestones.ts";
import { observeReleases, seenKeys } from "../sources/releases.ts";
import type { Observation } from "../sources/stall.types.ts";
import { observeSummary } from "../sources/summary.ts";
import { observeWatched } from "../sources/watched.ts";
import type { IssueRef, Observed, Reading, RepositoryRef, Source, SourcesInput } from "../watch.types.ts";

const SUMMARY: Source = {
  name: "summary",
  async observe({ github, repo, now, summary }) {
    if (summary === null) return { events: [], notes: [] };
    const { events, unread } = await observeSummary({ github, repo, now, summary });
    return { events, notes: unread.map((reason) => ({ reason: `summary read: ${reason}` })) };
  },
};

/**
 * `fleet-watch` runs hourly (`OnCalendar=*:47`), so its state file is up to an hour old on a healthy host. `incidents.ts`'s 30-minute default would read
 * half of every hour as "the watcher stopped"; two missed firings and a margin is what a stopped watcher looks like.
 */
const FLEET_STATE_MAX_AGE_MS = 130 * 60_000;

/**
 * As {@link observed}, for a source whose failure to ask fails the run: all of it but a backlog still being read.
 * @param observation what the source read
 * @param observation.events the events it read
 * @param observation.cannotAsk the sources it could not ask
 * @param observation.notApplicable the sources that do not apply
 */
function failingWhenUnanswered(observation: Observation): Observed {
  return { ...observed(observation), unanswered: observation.cannotAsk.filter(({ progressing }) => !progressing).map(({ source }) => source) };
}

/**
 * The events and notes of a source, with what it could not ask as notes.
 * @param observation what the source read
 * @param observation.events the events it read
 * @param observation.cannotAsk the sources it could not ask
 * @param observation.notApplicable the sources that do not apply
 */
function observed({ events, cannotAsk, notApplicable = [] }: Observation): Reading {
  const asked = cannotAsk.map(({ source, reason }) => ({ reason: `cannot-ask ${source}: ${reason}` }));
  const absent = notApplicable.map(({ source, reason }) => ({ key: `not-applicable:${source}`, reason: `not applicable: ${reason}` }));
  return { events, notes: [...asked, ...absent] };
}

const INCIDENTS: Source = {
  name: "incidents",
  async observe({ now, readers }) {
    return failingWhenUnanswered(await observeIncidents({ now: () => now, readers, config: { fleetStateMaxAgeMs: FLEET_STATE_MAX_AGE_MS }, log: () => {} }));
  },
};

/**
 * A test's fixture reader has no `api`, so releases are read only for a real host. Its first-run baseline is the ledger's `source-note` lines, which `recordNotes` writes once each.
 */
export const RELEASES: Source = {
  name: "releases",
  async observe({ github, history, releaseRepos }) {
    const { events, notes, cannotAsk } = await observeReleases({
      repos: releaseRepos, listReleases: (repository) => github.api(`repos/${repository}/releases?per_page=${RELEASES_PER_PAGE}`), seen: seenKeys(history), log: () => {},
    });
    const asked = failingWhenUnanswered({ events, cannotAsk });
    return { ...asked, notes: [...notes, ...asked.notes] };
  },
};

/**
 * The file is read and validated inside the source, so a malformed one costs only this source its tick.
 */
export const MILESTONES: Source = {
  name: "milestones",
  async observe({ github, repo, history, milestonesPath }) {
    if (milestonesPath === null) return { events: [], notes: [] };
    const readers = {
      readIssue: ({ repo: where, number }: IssueRef) => github.api(`repos/${where}/issues/${number}`),
      readPull: ({ repo: where, number }: IssueRef) => github.api(`repos/${where}/pulls/${number}`),
      readReleases: ({ repo: where }: RepositoryRef) => github.api(`repos/${where}/releases?per_page=${RELEASES_PER_PAGE}`),
    };
    const { events, notes, cannotAsk } = await observeMilestones({
      milestones: readMilestonesFile(milestonesPath), readers, seen: seenMilestoneKeys(history), defaultRepo: repo, log: () => {},
    });
    return { events, notes: [...notes, ...observed({ events: [], cannotAsk }).notes] };
  },
};

/**
 * A watch ends once its final state has been told, which the ledger shows, so nothing here removes one. A caller that hands over no `watchReaders` constructs none and reads nothing for it.
 */
export const WATCHED: Source = {
  name: "watched",
  async observe({ repo, now, history, watchReaders }) {
    if (watchReaders === undefined) return { events: [], notes: [] };
    return observed(await observeWatched({ lines: history, readers: watchReaders, now: () => now, repo, log: () => {} }));
  },
};

/**
 * The sources this program asks, in order. `summary` is not among them: it is added only for a configuration that declares one (`sourcesFor`). `requests.ts` keeps `requestEvent` for `chairman:correct`, which still validates a brief.
 */
export const DEFAULT_SOURCES: readonly Source[] = Object.freeze([]);

/** The sources that read the host (systemd, files) as well as GitHub, asked only when the caller hands over the `readers` they need. */
export const HOST_SOURCES = Object.freeze([INCIDENTS]);

/** The most one `gh api` call returns (GitHub's own cap), so a first read of a repository with a long history records all of it in one call. */
const RELEASES_PER_PAGE = 100;

/**
 * THE SUMMARY SOURCE EXISTS ONLY WHEN DECLARED: an absent `messaging.summary` constructs none, so nothing is read for it and
 * nothing is sent. The source also answers nothing on a `null` summary, so a caller that hands one over in `sources` cannot send one either.
 * THE RELEASES SOURCE EXISTS ONLY FOR A HOST THAT DECLARES REPOSITORIES TO READ (`releaseRepos`), and `main` hands none to a caller that injected its own `github`.
 * THE MILESTONES SOURCE EXISTS ONLY WHEN `messaging.milestones` NAMES A FILE, and a caller that names none constructs none and reads nothing for it.
 * THE WATCHED SOURCE EXISTS ONLY FOR A CALLER THAT HANDS OVER `watchReaders`, and `main` builds them for a real host only.
 * @param need what the sources are chosen from
 * @param need.summary the declared summary, or null
 * @param need.readers the host readers, if any
 * @param need.releaseRepos the repositories whose releases are read
 * @param need.milestonesPath the milestones file, or null
 * @param need.watchReaders the watch readers, if any
 */
export function sourcesFor({ summary, readers, releaseRepos, milestonesPath, watchReaders }: SourcesInput): readonly Source[] {
  const declared = summary === null ? DEFAULT_SOURCES : [...DEFAULT_SOURCES, SUMMARY];
  const withReleases = releaseRepos.length === 0 ? declared : [...declared, RELEASES];
  const withMilestones = milestonesPath === null ? withReleases : [...withReleases, MILESTONES];
  const withWatched = watchReaders === undefined ? withMilestones : [...withMilestones, WATCHED];
  return readers === undefined ? withWatched : [...withWatched, ...HOST_SOURCES];
}
