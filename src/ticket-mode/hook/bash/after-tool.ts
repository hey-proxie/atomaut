// @ts-check
/**
 * The PostToolUse verdict: what a tool call is seen to have created, a ticket or a pull request, is recorded beside the outcome file.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";

import { trackerRenamedTools } from "../../../plugins/registry.ts";
import { standsFor } from "../../../plugins/renamed-tools.ts";
import type { RecordCreatedCall, RecordOpenedCall, ToolPayload } from "../../hook.types.ts";
import { createdPullOf, doesCreatePull, recordOpenedPull } from "../../pull-reading/opened-record.ts";
import type { OpenedPull } from "../../pull-reading/opened-record.types.ts";
import { createdTicketOf } from "../../run-filing/writer/created-tickets.ts";
import { OPENED_FILE, WRITER_FILE } from "../../worker-files/worker-files.ts";
import { appendCreated, trackerWritings, unreadCreation } from "../created-tickets.ts";
import { ALLOW, firstLine, refuse } from "../refusal.ts";
import type { HookResult } from "../refusal.types.ts";

/** The verdict on the `tool` call in `ticketDirectory` after it ran: what `payload` shows it created is recorded, and the opening it leaves is judged on that record. */
export function postToolVerdict(ticketDirectory: string, tool: string, payload: ToolPayload): HookResult {
  const created = recordCreated({ ticketDir: ticketDirectory, toolName: tool, response: payload.tool_response });
  return created.code === 0 ? recordOpened({ ticketDir: ticketDirectory, toolName: tool, input: payload.tool_input ?? {}, response: payload.tool_response }) : created;
}

/**
 * The PostToolUse verdict for a creation a new-ticket run made (A11-135). The ticket the tracker answered with is appended to the record beside the outcome
 * file, which the board checks the outcome's keys against and the PreToolUse hook counts. An answer with no key leaves a line that makes the record
 * unreadable, so no second ticket is filed (HEY-285), and is refused out loud with the answer's start; so is a record that cannot be written. A call that
 * is not a creation by a new-ticket run is ignored.
 * @param call what is recorded
 * @param call.ticketDir the run's ticket folder
 * @param call.toolName the tool that ran
 * @param call.response the tool's answer
 * @param call.writings the filing contracts of the trackers, the registry's by default
 */
export function recordCreated(call: RecordCreatedCall): HookResult {
  const { ticketDir: ticketDirectory, toolName, response, writings = trackerWritings() } = call;
  const name = standsFor(toolName, trackerRenamedTools());
  const writing = writings.find(({ createTool }) => createTool === name);
  if (writing === undefined || !existsSync(join(ticketDirectory, WRITER_FILE))) return ALLOW;
  const ticket = createdTicketOf(response, writing.createdKey);
  const unwritten = appendCreated(ticketDirectory, ticket);
  if (unwritten !== null) return refuse(unwritten);
  return ticket === null ? refuse(unreadCreation(response)) : ALLOW;
}

/** What the hook says when a command that creates a pull request printed no line holding only an address (A11-550): the board watches only an address it read. */
const UNREAD_ADDRESS = "ticket:hook: a command that creates a pull request ran, but its address is not on a line of its own in what it printed (it may have failed, or its output may have been cut short), so the board does not watch one it opened: name it in your outcome";

/**
 * The PostToolUse verdict for a Bash command that opened a pull request (A11-358): the address it printed is appended to the record beside the outcome file, which the board reads so the pull request is the run's and is watched, and which lets a
 * `drafts: false` run mark it ready by that address. A command that opens none is ignored. A record that cannot be written is said out loud, since the board would not watch a pull request it does not know of; the call itself is not undone.
 * @param call what is recorded
 * @param call.ticketDir the run's ticket folder
 * @param call.toolName the tool that ran
 * @param call.input the tool's input
 * @param call.response the tool's answer
 */
export function recordOpened(call: RecordOpenedCall): HookResult {
  const { ticketDir: ticketDirectory, toolName, input, response } = call;
  return toolName === "Bash" ? recordBashOpening(ticketDirectory, String(input.command ?? ""), response) : ALLOW;
}

function recordBashOpening(ticketDirectory: string, command: string, response: unknown): HookResult {
  const pull = createdPullOf(command, response);
  if (pull === null) return doesCreatePull(command) ? { code: 0, say: [UNREAD_ADDRESS] } : ALLOW;
  return recordPull(ticketDirectory, pull);
}

function recordPull(ticketDirectory: string, pull: OpenedPull): HookResult {
  try {
    recordOpenedPull(ticketDirectory, pull);
    return ALLOW;
  } catch (error) {
    return refuse(`${pull.url} was opened, but ${OPENED_FILE} cannot be written (${firstLine(error)}), so the board will not watch it: name it in your outcome`);
  }
}
