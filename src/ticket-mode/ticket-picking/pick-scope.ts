// @ts-check
/**
 * Nothing here reads the tracker or the key: the caller names the key's person.
 */
import type { PickScope } from "../settings/index.types.ts";
import { PICK_SETTING } from "./assignee-filter.ts";
import type { CreatedTicket } from "./pick-scope.types.ts";

/**
 * The team a ticket goes in when the form names no parent: the team `tickets.pick` lists, or null.
 * @param pick the Pick view's scope, from the `tickets.pick` setting
 */
export const pickTeamOf = (pick: PickScope): string | null => (typeof pick === "object" && "team" in pick ? pick.team : null);

/**
 * Whether a created ticket is in the Pick view's list, so the board can say when it is not. The key's own tickets are, since they are assigned to it.
 * @param pick the Pick view's scope, from the `tickets.pick` setting
 * @param ticket the created ticket's team and project, each null when it has none
 */
export function isInPickScope(pick: PickScope, ticket: CreatedTicket): boolean {
  if (pick === "assigned") return true;
  if ("team" in pick) return ticket.team === pick.team;
  return ticket.project === pick.project;
}

/**
 * What the Pick view's count line says the tickets are, after "<n> of <m>": "assigned to you", or which team or project they are open in.
 * @param scope the Pick view's scope, from the `tickets.pick` setting
 */
export function pickLabel(scope: PickScope): string {
  if (scope === "assigned") return "assigned to you";
  return "team" in scope ? `open in team ${scope.team}` : `open in project ${scope.project}`;
}

/**
 * What the Pick view says when the tracker answers no tickets: what was asked, by whom, and the setting that changes it. An empty list says what it asked for and which setting widens it, so the person does not have to guess whether the list is the key's or the team's.
 * @param scope the Pick view's scope, which names what was asked
 * @param user the name of the person whose key the board reads with, or null when the source cannot say, which reads as "you"
 */
export function pickEmptyText(scope: PickScope, user: string | null): string {
  if (scope === "assigned") {
    return `No open tickets are assigned to ${user === null ? "you" : user}, whose key this board reads the tracker with. ${PICK_SETTING}`;
  }
  if ("team" in scope) {
    return `Team ${scope.team} has no open tickets, or the tracker has no team with that key. tickets.pick in the host file names it: a team's key is the start of its tickets' keys, such as A11 in A11-69.`;
  }
  return `Project "${scope.project}" has no open tickets, or the tracker has no project of that name. tickets.pick in the host file names it, spelled as the tracker spells the project.`;
}
