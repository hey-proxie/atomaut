/**
 * The verdicts on a tool call that is neither Bash nor a board or tracker tool: a `Skill` a publish run alone may run, and a file tool's write to a marked file or a host program.
 */
import { defaultCatalog } from "../../plugins/registry.ts";
import type { RenamedTools } from "../../plugins/renamed-tools.types.ts";
import type { TrackerWriting } from "../../plugins/contracts/tracker.ts";
import { isBoardDatabase } from "../shell-reading/board-file-writes.ts";
import { MARK_REFUSAL } from "./bash-refusals.ts";
import { ALLOW, refuse, type HookResult, type Refusal } from "./refusal.ts";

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
  /** The keys the run has created so far, from its record; null when the record cannot be read. */
  created?: readonly string[] | null;
  /** The UUIDs of the tickets in `created` whose creation answered with one. */
  createdIds?: readonly string[];
  /** The renamed tools of the trackers: every tracker plugin of the registry's catalog when absent. */
  renamed?: RenamedTools;
  /** The pull requests a review run may mark ready, by URL. */
  approved?: readonly string[];
  /** The connector tool names a publish run may call, or null for a run that is no publish run. */
  publish?: readonly RegExp[] | null;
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
};

export const FILE_TOOLS: ReadonlySet<string> = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

/**
 * The Claude Code skills the catalog's PUBLISHER plugins declare (`tooling.skills`), read as data: the hook is a process started for every tool call, and must not import a plugin to answer one.
 * Announcing a pull request is the person's, so no run but a publish run (the one a person's Publish started) may run one of them, whichever publisher is enabled or whether any is (A11-161).
 * @param catalog the plugin registry to read, the default one when absent
 */
export const publisherSkills = (catalog = defaultCatalog()): readonly string[] => catalog.plugins.flatMap(({ concern, tooling }) => (concern === "publisher" ? tooling.skills : []));
/** The verdict on the `Skill` tool called with `input`: a publisher skill that is no publish run in `options` may run is refused, announcing a pull request being the person's. */
export function skillVerdict(input: Record<string, unknown>, options: ToolVerdictOptions): HookResult {
  const { publish = null } = options;
  const skill = String(input.skill ?? input.name ?? "");
  const refused = publish === null && (options.publisherSkills ?? publisherSkills()).some((name) => skill.includes(name));
  return refused ? refuse(`the ${skill} skill is refused: announcing a pull request is the person's`) : ALLOW;
}

/** The verdict on a file tool called with `input`: a write to a marked file, to the board's database, or to one of the host's programs `options` names, is refused. */
export function fileVerdict(input: Record<string, unknown>, options: ToolVerdictOptions): HookResult {
  const file = String(input.file_path ?? input.notebook_path ?? "");
  if (MARK_REFUSAL.pattern.test(file) || isBoardDatabase(file, { ticketDir: options.ticketDir })) return refuse(MARK_REFUSAL.why);
  return (options.hostPrograms ?? []).includes(file) ? refuse(`${file} is the host's program, which a worker may not write`) : ALLOW;
}
