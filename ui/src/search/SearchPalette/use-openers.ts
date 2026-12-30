import { useState } from "react";

import { ANYONE, UNASSIGNED, YOU } from "../../../../src/ticket-mode/ticket-picking/assignee-filter.ts";
import { runHref, ticketsHref } from "../../shell/routes.ts";
import type { Page } from "../../shell/routes.types.ts";
import type { ShellValue } from "../../shell/ShellProvider.types.ts";
import { browserStorage } from "../../shell/storage.ts";
import { MINE } from "../../tickets/tickets-model.ts";
import { HANDOFF_EVENT, HANDOFF_TTL_MS, handOver, rememberOpened } from "../search-memory.ts";
import type { Match } from "../search-model.types.ts";
import type { PaletteAction } from "../SearchPalette.types.ts";
import type { OpenDependencies } from "./use-openers.types.ts";

/**
 * What opening a row does: the ticket is handed to the Tickets page, ticked, and a run's page is loaded. Both are remembered in Recently opened.
 * The reason the last Open ticket could not hand its ticket over is shown in the palette, which stays open.
 * Recently opened is a convenience: a browser that refuses to keep it still opens the ticket, and the palette says it cannot read the list the next time it opens.
 * On Tickets already, the page takes it where it is; from any other page, Tickets is loaded and takes it then.
 * @param shell the shell's value, with the project and scope the ticket is handed over from
 * @param page the page the palette is open over
 * @param onClose closes the palette
 */
export function useOpeners(shell: ShellValue, page: Page, onClose: PaletteAction) {
  const storage = browserStorage();
  const [refusal, setRefusal] = useState<string | null>(null);
  const dependencies: OpenDependencies = { storage, shell, page, onClose, refuse: (message: string) => setRefusal(message) };
  return { openTicket: (match: Match) => openTicketOf(dependencies, match), viewRun: (match: Match) => viewRunOf(storage, match), rememberRun: (match: Match) => rememberOpened(storage, match), refusal };
}

/**
 * Hands a row's ticket over to the Tickets page and closes the palette, or says why it could not.
 * @param dependencies what opening needs: the storage, the shell, the page, closing, and how a refusal is shown
 * @param match the row opened
 */
function openTicketOf(dependencies: OpenDependencies, match: Match): void {
  if (match.ticket === null) return;
  const refused = handOver(dependencies.storage, {
    key: match.key, project: match.ticket.project, assignee: match.ticket.assignee ?? null, fromProject: dependencies.shell.project, fromScope: dependencies.shell.scope, fromScopeName: scopeNameOf(dependencies.shell), expires: Date.now() + HANDOFF_TTL_MS,
  });
  if (refused !== null) return dependencies.refuse(`The ticket could not be handed to the Tickets page: ${refused}.`);
  rememberOpened(dependencies.storage, match);
  dependencies.onClose();
  goToTickets(dependencies.page);
}

/**
 * Takes the Tickets page to the ticket that was handed over: ticked on it already, or loaded to take it.
 * @param page the page the palette is open over
 */
function goToTickets(page: Page): void {
  if (page === "tickets") globalThis.dispatchEvent(new Event(HANDOFF_EVENT));
  else globalThis.location.assign(ticketsHref);
}

/**
 * Loads a row's run page, and remembers the row in Recently opened.
 * @param storage the browser's storage
 * @param match the row whose run is viewed
 */
function viewRunOf(storage: ReturnType<typeof browserStorage>, match: Match): void {
  if (match.run === null) return;
  rememberOpened(storage, match);
  globalThis.location.assign(runHref(match.key));
}

/**
 * The scope the person is in, as the Tickets page names it: Mine, Anyone, Unassigned, or the person's name.
 * @param shell the shell's value, with the scope the person is in
 */
function scopeNameOf(shell: ShellValue): string {
  if (shell.scope === YOU) return MINE;
  if (shell.scope === ANYONE) return "Anyone";
  if (shell.scope === UNASSIGNED) return "Unassigned";
  return shell.allTickets.find((ticket) => ticket.assignee?.id === shell.scope)?.assignee?.name ?? "that person's tickets";
}
