/**
 * The section of a verifier run's brief that names where the evidence of the ticket it checks lies (HEY-482), so that the run need not search the host for it.
 *
 * @module
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { readOpenedPulls } from "../../pull-reading/opened-record.ts";
import { DATA_FOLDERS } from "../../wide-search/data-folders.ts";
import { BRIEF_FILE } from "../../worker-files/run-file-names.ts";
import type { CheckRecord } from "../check-record.types.ts";
import type { EvidenceSettings } from "./evidence-places.types.ts";

/** A path under a data folder, as a line or a brief writes one. */
const DATA_PATH = new RegExp(String.raw`(?<![\w.-])(?:${DATA_FOLDERS.join("|")})(?:/[\w.-]*\w)+`, "g");

const listed = (label: string, paths: readonly string[], none: string): string => (paths.length === 0 ? `- **${label}:** ${none}` : `- **${label}:** ${paths.map((path) => `\`${path}\``).join(", ")}`);

/** The brief's `## Where the evidence lies` section for `check`, naming only paths that are there now under the folders of `settings`. */
export function evidencePlaces(settings: EvidenceSettings, check: CheckRecord): string {
  const ticketDirectory = join(settings.stateDir, "tickets", check.key);
  const worktrees = worktreesOf(join(settings.worktreeRoot, check.key));
  const data = dataFoldersOf(check, ticketDirectory, [...worktrees, ...Object.values(settings.clones)]);
  const places = [
    listed("The ticket's folder (its brief, plan and outcome)", existsSync(ticketDirectory) ? [ticketDirectory] : [], "not on this host."),
    listed("Its worktrees", worktrees, "none is left on this host."),
    listed("Its pull requests", readOpenedPulls(ticketDirectory).map(({ url }) => url), "none is recorded on this host."),
    ...(data.length === 0 ? [] : [listed("Data folders the check names", data, "")]),
  ];
  return ["## Where the evidence lies", "", ...places, "", "Look in these, not across the host: a search over all worktrees, all repositories or the home folder is refused."].join("\n");
}

/** The worktrees there are in `folder`, the ticket's own of the worktree root. */
function worktreesOf(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !entry.name.startsWith(".")).map((entry) => join(folder, entry.name));
}

/** Each data path `check` or the brief stored in `ticketDirectory` names that is there in one of `repositories`. */
function dataFoldersOf(check: CheckRecord, ticketDirectory: string, repositories: readonly string[]): string[] {
  const brief = join(ticketDirectory, BRIEF_FILE);
  const texts = [check.line, check.evidence ?? "", existsSync(brief) ? readFileSync(brief, "utf8") : ""];
  const named = new Set(texts.flatMap((text) => text.match(DATA_PATH) ?? []));
  return [...named].flatMap((path) => repositories.map((repository) => join(repository, path)).filter((each) => existsSync(each)));
}
