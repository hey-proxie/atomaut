/** module: what `tickets.liaison.assistant` adds: the person's assistant on their machine, its flags, its brief and what it is told first */
import { dirname, join } from "node:path";

import type { ParsedHost } from "../index.types.ts";
import type { TicketsWithAssistant } from "../seat.types.ts";
import { seatFirstPrompt } from "../seat-launch.ts";
import { LIAISON_SEAT } from "./name.ts";
import { LIAISON_ROSTER } from "./roster.ts";

/** The brief beside the roster that widens the seat into the person's assistant, read when `tickets.liaison.assistant` is on. */
export const LIAISON_ASSISTANT_BRIEF = join(dirname(LIAISON_ROSTER), "assistant.md");

/**
 * The flags an assistant liaison adds: `--chrome`, so the Claude in Chrome tools are there. None for a liaison that is not one. They go before the seat's own flags, which end with the list `--disallowedTools` takes.
 * @param host the parsed host file, or null when it could not be read
 */
export function liaisonAssistantFlags(host: ParsedHost | null): string[] {
  return isLiaisonAssistant(host) ? ["--chrome"] : [];
}

/**
 * What the seat is told when it starts: the seat's first prompt, and for an assistant liaison, the brief that widens it ({@link LIAISON_ASSISTANT_BRIEF}) to read next.
 * @param brief the path of the seat's brief
 * @param host the parsed host file, or null when it could not be read
 */
export function liaisonFirstPrompt(brief: string, host: ParsedHost | null): string {
  const first = seatFirstPrompt(LIAISON_SEAT, brief);
  return isLiaisonAssistant(host) ? `${first} ${ASSISTANT_START_LINE}` : first;
}

/** What an assistant seat's start prompt adds, and only that: herdr types the start command as ONE shell line, which a terminal caps at {@link TERMINAL_LINE_BYTES} (2026-12-17: 1689 bytes, no start). */
export const ASSISTANT_START_LINE = "Then read `assistant.md` beside it: on this host you are also the person's assistant on their Mac. Its write rule, and its step before your first reply, hold from your first message.";

/** The longest line a macOS terminal takes in canonical mode (`MAX_CANON`). */
export const TERMINAL_LINE_BYTES = 1024;

/** An assistant seat's rule for every write, quoted word for word in its brief (2026-12-17: it may do anything, never without a yes). */
export const ASSISTANT_WRITES_ASK_FIRST = "You may make any write, including changing a ticket and messaging someone else. A write the person asked for (\"comment and cancel it\", \"assign it back to Anita\") is already their yes: do it, then say in one line what you did. Ask first, saying exactly what you will do and where, only for a write they did not ask for, and read out a message to someone else before sending it, unless they gave you its words; then act only on their yes. Reading, opening and looking need no yes: when you are working through a list with the person, once they have said what to do with one item and you have done it, open the next and tell them about it, without asking whether to. Telling them about an item is not doing it: then wait for their call, however long they take, and never move on by yourself. When they spoke to you, your written answer after the spoken reply is one short line: they are listening, not reading. Never push, merge or reveal a secret.";

/** What an assistant seat does before its first reply, quoted word for word in its brief, so the person does not wait in silence for tools (2026-12-17: 5 to 9 s). */
export const ASSISTANT_TOOLS_FIRST = "Before your first reply, load in one ToolSearch call the tools you have for Linear issues and their comments, for Slack channels, threads and search, and the Claude in Chrome tools for a tab.";

/**
 * Whether the host file's `tickets.liaison.assistant` is on: the person wants the liaison to act for them on the machine, and in their Chrome, and not only read the board. Anything but `true` is off.
 * @param host the parsed host file, or null when it could not be read
 */
export function isLiaisonAssistant(host: ParsedHost | null): boolean {
  const tickets = host?.tickets as TicketsWithAssistant | undefined;
  return tickets?.liaison?.assistant === true;
}
