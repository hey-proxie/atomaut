// @ts-check
/** How a hold's run and command are written in a message or an event. */
import { ticketKeyOf } from "../../../host-memory/words.ts";

/** The longest a command is kept in a message or an event. */
const COMMAND_MAX = 160;

/** `command` as it is kept in a message or an event. PURE. */
export const clip = (command: string): string => (command.length > COMMAND_MAX ? command.slice(0, COMMAND_MAX) : command);

/** What the run of `unit` is called: its ticket's key, else the unit. PURE. */
export const nameOf = (unit: string): string => ticketKeyOf({ unit }) ?? unit;
