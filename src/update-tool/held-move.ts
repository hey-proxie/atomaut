/** What `update-tool` says when it holds the checkout where it is. */

import type { FailedInstall, LostPrograms } from "../update-tool.types.ts";

/**
 * @param tag the release the move was to make
 * @param sha the commit the checkout stayed at
 * @param lost what the move would take from each holder
 * @returns
 */
export function heldRefusal(tag: string, sha: string, lost: LostPrograms[]): string {
  const holders = lost.map(({ holder, programs }) => `${holder} runs ${programs.join(", ")}`).join("; ");
  return `atomaut HELD at ${sha}, NOT moved to ${tag} (host-install-pending): the move deletes or renames programs the installed units run -- ${holders}. `
    + "`host:check` reports host-install-pending and the gate wakes the installer; the checkout advances on the next update once the install has run.";
}

/**
 * @param tag the release the move was to make
 * @param sha the commit the checkout stayed at
 * @param install what the install reported
 * @param install.names the dependencies the install was for
 * @param install.command the command that runs the install
 * @param install.reason the last lines of the install's output
 * @returns
 */
export function heldOnInstall(tag: string, sha: string, { names, command, reason }: FailedInstall): string {
  return `atomaut HELD at ${sha}, NOT moved to ${tag} (host-install-pending): its dependencies (${names.join(", ")}) are not in node_modules and the install FAILED: ${reason}. `
    + `The command was \`${command}\`. \`host:check\` reports host-install-pending with it; the checkout advances on the next update once the install succeeds.`;
}
