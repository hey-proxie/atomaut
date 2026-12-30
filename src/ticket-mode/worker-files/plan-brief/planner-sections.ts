// @ts-check
/** What both planning briefs say of the machine: the planner's instruction, the repositories to choose from, and the paths other tickets hold. */
import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import { instructionText } from "../../brief-text/instruction-text.ts";
import { claimsText } from "../../plan-claims/path-claims.ts";
import type { HeldClaim } from "../../plan-claims/path-claims.types.ts";
import { repositoryOfProject } from "../../ticket-picking/project-repository.ts";

/**
 * The host file's `tickets.planner.run` with the tickets it plans, comma-separated, and the folder their plans go in filled in.
 * @param run the host file's `tickets.planner.run` text, with its placeholders
 * @param keys the keys of the tickets the planner plans
 * @param directory the folder the plans go in
 */
export const plannerInstruction = (run: string, keys: readonly string[], directory: string): string =>
  instructionText(run, { keys: keys.join(", "), key: keys.join(", "), dir: directory });

/**
 * The `clones` keys, each quoted, for a brief that asks for one of them by name.
 * @param clones the host file's clones: each repository's key and its checkout path
 */
export const cloneNames = (clones: Readonly<Record<string, string>>): string => Object.keys(clones).map((name) => `\`${name}\``).join(", ");

/**
 * What a planner is told of a ticket's repository: its project's, from the address in the project's summary (`project-repository.ts`), which is the default for
 * its `repo` unless the work belongs in another repository. A project naming none leaves the choice to the planner. PURE.
 * @param ticket the ticket whose project names the repository
 * @param clones the host file's clones: each repository's key and its checkout path
 * @param uncloned the organisation's repositories with no clone on this machine
 */
export const projectRepositoryLine = (ticket: Ticket, clones: Readonly<Record<string, string>>, uncloned: readonly string[] = []): string => {
  const repository = repositoryOfProject(ticket.projectSummary ?? undefined, [...Object.keys(clones), ...uncloned]);
  const project = ticket.project === null ? "No project" : `Its project, ${ticket.project},`;
  return repository === null
    ? `${project} names no repository on this machine, so the plan names the one its work lands in.`
    : `${project} names the repository \`${repository}\`: the plan's \`repo\` is \`${repository}\` unless the work belongs in another repository, which the plan names.`;
};

/**
 * The organisation's live repositories this machine has no clone of (A11-355), for a planner to choose from beside the clones: the board clones one when a plan names it, so a ticket whose work belongs in a repository nobody cloned is planned
 * into it. Empty when there are none, or the organisation could not be listed. PURE.
 * @param uncloned the names of the organisation's repositories with no clone on this machine
 */
export const unclonedText = (uncloned: readonly string[]): string => (uncloned.length === 0 ? "" : `

These repositories of the organisation are not cloned on this machine yet. They are as good a choice as the ones above: name one, and the board clones it before a worker starts. You cannot read them, so plan from the ticket.

${uncloned.map((name) => `- \`${name}\``).join("\n")}`);

/**
 * The brief's section on the paths other tickets hold and how to plan beside them (A11-212): the list, printed from the same array the board writes to the run's claims file, and the rules that keep tickets side by side.
 * `extra` is a bullet added after the rules. PURE.
 * @param claims the paths other tickets hold
 * @param extra a bullet added after the rules, or nothing
 */
export function claimsSection(claims: readonly HeldClaim[], extra = ""): string {
  return `## Paths other tickets hold

Every other ticket queued or running holds these paths. The board holds this ticket back for any file it shares with one of them, so plan it to run beside them:

${claimsText(claims)}

- **Claim the narrowest paths that hold the change:** files, or a folder only this ticket writes into. Never a shared parent such as a repository's whole \`test/\` or \`captures/\`. The board refuses a plan that claims a folder another queued or running ticket writes into, and names the narrower paths to use.
- **Plan around the held paths where the design allows:** per-feature folders, per-feature test data beside its tests, and no edit to a shared registration point that another ticket already prepared. Say in the plan, under \`## Overlaps that remain\`, which held paths it still shares and why.
- **A shared integration point many tickets would edit** (a route table, a registry, a fixtures file) is named in the plan of the ticket that first creates it. That ticket prepares it, with per-feature entries or placeholders, so later tickets do not edit it.
- **Steps:** prefer steps that can be worked side by side over a chain. A step depends on another only when it needs that step's code, never just because they touch the same folder. The board queues a ticket's next step after the last one has merged, so "side by side" is between tickets, and between a step and the tickets beside it: give each step only the paths it needs.
${extra}`;
}
