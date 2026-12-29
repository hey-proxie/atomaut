import type { Unreadable } from "../../lib/unreadable.types.ts";
import type { TrackerWriting } from "../../plugins/contracts/tracker-records.types.ts";
import type { RenamedTools } from "../../plugins/renamed-tools.types.ts";
import type { SearchRoots } from "../wide-search/wide-search.types.ts";
import type { Refusal } from "./refusal.types.ts";

/** What a tool's verdict is asked for: the machine's own refusals and allowed connectors, the run's kind and grants, and the pull requests and programs its calls may touch. */
export type ToolVerdictOptions = {
  /** This machine's own Bash refusals, after the built-in ones. */
  machine?: readonly Refusal[];
  /** The connector tool names this machine allows. */
  connectors?: readonly RegExp[];
  /** A new-ticket run: it may call only the allowed connectors that only read the tracker, and the filing tools the board granted it. */
  writer?: boolean;
  /** The filing tools the board granted a new-ticket run, by name. */
  grants?: readonly string[];
  /** What the tracker plugins declare a new-ticket run files with: every tracker plugin of the registry's catalog when absent. */
  trackers?: readonly TrackerWriting[];
  /** The keys the run has created so far, from its record; unreadable when the record cannot be read. */
  created?: readonly string[] | Unreadable;
  /** The UUIDs of the tickets in `created` whose creation answered with one. */
  createdIds?: readonly string[];
  /** The renamed tools of the trackers: every tracker plugin of the registry's catalog when absent. */
  renamed?: RenamedTools;
  /** The pull requests the run's record says are held on purpose (HEY-561), by URL, and why the record cannot be read whole. */
  held?: Readonly<{ urls: readonly string[]; problem: string | null }>;
  /** The pull requests a review run may mark ready, by URL. */
  approved?: readonly string[];
  /** The connector tool names a publish run may call, or null for a run that is no publish run. */
  publish?: readonly RegExp[];
  /** The skills only a publish run may run: every publisher plugin of the registry's catalog declares them when absent. */
  publisherSkills?: readonly string[];
  /** A run on a machine with `tickets.drafts: false` may open its pull request ready, and mark its own pull requests ready (A11-358). */
  ready?: boolean;
  /** The pull requests this run opened, by URL, from the hook's own record: a `drafts: false` run may mark these ready. */
  opened?: readonly string[];
  /** The host's own programs a worker may not write, by path. */
  hostPrograms?: readonly string[];
  /** The repository's default branch, read when a pull request command names a `--base` (HEY-184); `main` when absent. */
  defaultBranch?: () => string;
  /** The run's ticket folder, by which a board file's real place is told. */
  ticketDir?: string;
  /** The directory the command runs in. */
  cwd?: string;
  /** The folders no search may start at (HEY-482); with none, no search is refused. */
  searchRoots?: SearchRoots;
};
