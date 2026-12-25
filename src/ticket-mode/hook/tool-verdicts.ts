/**
 * The verdicts on a tool call that is neither Bash nor a board or tracker tool: a `Skill` a publish run alone may run, and a file tool's write to a marked file or a host program.
 */
import { defaultCatalog } from "../../plugins/registry.ts";
import { isBoardDatabase } from "../shell-reading/board-file-writes.ts";
import { MARK_REFUSAL } from "./bash-refusals.ts";
import { ALLOW, refuse } from "./refusal.ts";
import type { HookResult } from "./refusal.types.ts";
import type { ToolVerdictOptions } from "./tool-verdicts.types.ts";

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
