/** The tracker's readings of the `tickets` block: its connector patterns, the states taken in Pick, and the keys of a dependency epic and a tool repository. */
import { TicketSettingsRefusalError } from "./settings-refusal.ts";
import { refuseUnlessRegularExpression } from "./value-readers.ts";

const CONNECTOR_SHAPE = "a regular expression anchored at the tool's name, such as \"^mcp__server__(get|list|search)_\"";

/** `value` of `tickets.dependencyEpic`: a ticket's key as the tracker spells it, one word; null when absent. Whether the tracker has that ticket is the board's to read. */
export function ticketKeyOf(value: unknown): string | null {
  if (value === undefined) return null;
  if (typeof value !== "string" || !/^\S+$/.test(value)) throw new TicketSettingsRefusalError("tickets.dependencyEpic", `must be a ticket's key, such as "ENG-12", not ${JSON.stringify(value)}`);
  return value;
}

/** `value` of `tickets.toolRepository`: `owner/name`; null when absent. */
export function repositoryNameOf(value: unknown): string | null {
  if (value === undefined) return null;
  if (typeof value !== "string" || !/^[\w.-]+\/[\w.-]+$/.test(value)) throw new TicketSettingsRefusalError("tickets.toolRepository", `must be a repository as "owner/name", not ${JSON.stringify(value)}`);
  return value;
}

/**
 * The states a list names as taken, each a state's name: refused by name when one is not.
 * @param value the setting as the host file holds it
 * @param at the setting's name, for the refusal
 * @param fallback the states taken when the host file names none
 */
export function takenStatesOf(value: unknown, at: string, fallback: readonly string[]): readonly string[] {
  if (value === undefined) return Object.freeze([...fallback]);
  if (!Array.isArray(value)) throw new TicketSettingsRefusalError(at, `must be a list of state names, such as ["In Progress", "Planned"], not ${JSON.stringify(value)}`);
  return Object.freeze(value.map((name: unknown, index) => {
    if (typeof name !== "string" || name.trim() === "") throw new TicketSettingsRefusalError(`${at}[${index}]`, `must be a state's name, not ${JSON.stringify(name)}`);
    return name.trim();
  }));
}

/**
 * Each pattern must start `^mcp__`, so it is read from the start of a connector tool's name. An unanchored one, such as `Linear`, would also let
 * through any other connector whose tool name happens to contain it.
 * @param value the setting as the host file holds it
 * @param list the setting's name, for the refusal
 */
export function connectorPatterns(value: unknown, list = "tickets.connectors"): readonly string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new TicketSettingsRefusalError(list, `must be a list, each ${CONNECTOR_SHAPE}`);
  return Object.freeze(value.map((pattern: unknown, index) => {
    const field = `${list}[${index}]`;
    if (typeof pattern !== "string" || !pattern.startsWith("^mcp__")) throw new TicketSettingsRefusalError(field, `must be ${CONNECTOR_SHAPE}, not ${JSON.stringify(pattern)}`);
    refuseUnlessRegularExpression(pattern, field);
    return pattern;
  }));
}
