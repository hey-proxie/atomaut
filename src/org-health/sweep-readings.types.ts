import type { ReadText, RunCommand, LogLine } from "./index.types.ts";
import type { SweepRead, TeamRepository } from "./board-truth-and-access-readings.types.ts";
import type { openIncidentsOf } from "../ticket-port/open-incidents.ts";
import type { FirstError } from "../lib/text/first-error-line.types.ts";
import type { ReleaseFailureRead, ReleaseRuns } from "./release-run-readings.types.ts";

/** agent-org#1418: `sweepMinutes` is `GRAPHQL_SWEEP_MINUTES`, the longest a repository may go unread on a webhook tick. */
export type SweepFact = { sweepMinutes: number, repos: SweepRead[] };

/** The input of the sweep-overdue reading: the time, and the sweep's allowed gap with each repository's last whole read. */
export type SweepOverdueInput = { now: number; sweeps: SweepFact; };

/** A repository that has gone unread longer than the sweep promises: its name, and the sentence that says how long. */
export type LateSweepRepository = { name: string; text: string; };

/** The team exceptions as the declaration gives them, for one team. */
export type TeamExceptionInput = { team: string; exceptions?: any; };

/** Where the team declaration and the project file are read from: the checkout, the settings root, and how a file's text is read; each is defaulted. */
export type TeamAccessSource = { root?: string; settings?: string; read?: ReadText; };

/** One team as the declaration gives it: its slug, its layer, and what it keeps below the layer on each repository. */
export type TeamLayer = { team: string; layer: string; exceptions: Record<string, string>; };

/** A team declaration that was read: the one org, the repositories it declares, and each team's layer. */
export type TeamDeclaration = { org: string; declared: string[]; teams: TeamLayer[]; };

/** What reading the team declaration gave: no declaration at all, the reason it could not be read, or the declaration. */
export type TeamDeclarationRead = { declaration: undefined; } | { unreadable: string; } | TeamDeclaration;

/** The inputs of reading the named team declaration: the project file, the checkout it is read from, and how a file's text is read. */
export type NamedTeamDeclarationInput = { project: string; root: string; read: ReadText; };

/** The repositories one team reaches, and the reason the read gave when it could not say. */
export type TeamReach = { reached: TeamRepository[] | null; why: string; };

/** Reads a file's modified time, in epoch ms, by its path. */
export type MtimeOf = (path: string) => number;

/** How far the primary checkout is behind `origin/main`, and its dirty tracked files. */
export type PrimaryStandingDrift = { behind: number; dirty: string[]; };

/** The inputs of the primary's standing time: the checkout, and the reads of git and of file times. */
export type PrimaryStandingInput = { root: string; run?: RunCommand; mtimeOf?: MtimeOf; };

/** The inputs of the diverged times: the git reader, and the file-time reader. */
export type DivergedTimesInput = { run: RunCommand; mtimeOf: MtimeOf; };

/** One repository's last merge: when it landed (`null` for a repository with no merged PR in its window). */
export type LastMerge = { at: number | null; };

/** The newest merge across the repositories: when it landed, and which repository it was in. */
export type LatestMerge = { at: number; repo: string; };

/** The input of the release-failed reading: the release runs of `release.yml` on `main`, or `null` when they were refused. */
export type ReleaseFailedInput = { releaseRuns: ReleaseRuns | null; };

/** The input of the release-failure readings: each repository's release read, or `null` when the repositories could not be listed. */
export type ReleaseFailuresInput = { failures: ReleaseFailureRead[] | null; };

/** One repository's release read with its runs known: the runs are not `null`, and the failed job's first error line when it was read. */
export type ReleaseRunsRead = { repo: string; runs: ReleaseRuns; firstError?: FirstError; };

/** What filing incidents reads and writes through: the `gh` runner, the tracker, the tick's log, and what was done. */
export type IncidentFilingInput = { run: RunCommand; tracker: string; say?: LogLine; };

/** What filing incidents did: the titles filed and the numbers closed. `out` collects it, so a failure part-way keeps it. */
export type IncidentOutcome = { filed: string[]; closed: number[]; };

/** What filing incidents reads and writes through; `out` collects what was done, so a failure part-way keeps it. */
export type IncidentFiling = { run: RunCommand; tracker: string; say: LogLine; out: IncidentOutcome; };

/** The open incidents of the tracker, as `openIncidentsOf` gives them. */
export type OpenIncidents = NonNullable<ReturnType<typeof openIncidentsOf>>;

/** One failed release, as an incident item: the repository, the streak's first failed run, and the item's title and body. */
export type FailedRelease = { repo: string; episode: number; title: string; body: string };

/** The inputs of closing the incidents of repositories that released again: the open incidents, and the repositories that released. */
export type ReleasedIncidentsInput = { open: OpenIncidents; released: Set<string>; };

/** The incident to close: its number, and the repository whose release succeeded again. */
export type ClosedIncidentInput = { number: number; repo: string; };

/** The inputs of filing the incidents not yet open: the open incidents, and the failed releases. */
export type UnopenedIncidentsInput = { open: OpenIncidents; failed: FailedRelease[]; };

/** One failed release's incident item, as built from its runs: the streak's first run, the title and the body. */
export type ReleaseIncidentItem = { title: string; body: string; episode: number; };

/** The `Release-failure:` line of an incident item: the repository, and the first failed run of its streak. */
export type ReleaseFailureLine = { repo: string; episode: number; };
