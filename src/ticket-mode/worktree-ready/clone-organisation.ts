/**
 * WHETHER THE BOARD MAY CLONE A REPOSITORY NO PERSON PICKED (`tickets.cloneOrganisation`), what it says when it may not, and the one line a board that used to clone by itself says once.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { attempt, messageOf } from "../../lib/attempt.ts";
import type { HostRepository } from "../../plugins/contracts/code-host/repository-picking.types.ts";
import { hostFilePath } from "../jobserver/ticket-state-directory.ts";
import type { Outcome } from "../queue/queue-entries-and-outcomes.ts";
import { cloneOrganisationOf } from "../settings/run-limits.ts";
import { ticketsBlock } from "../settings/value-readers.ts";
import type { CloningStart, HostFileContext, WrongRepositoryOutcome } from "./clone-organisation.types.ts";

/** The file beside `queue.json` that says the board has been told, so it is told once. */
export const NOTICE_FILE = "clone-organisation-notice";

/** What a board that cloned by itself before says once. */
export const STOPPED_WORDS = "the board no longer clones the repositories of the organisation by itself: it clones only the ones a person picked. To have it clone them all again, set `tickets.cloneOrganisation` to true in the host file";

/** How a person allows one repository that has no clone here. */
const ALLOW = "Add it to `clones` (run `atomaut onboard` and pick it; the board reads `clones` again within a minute), or set `tickets.cloneOrganisation` to true in the host file.";

/** Why a repository was not cloned while the setting is off, with how to allow it. */
export const NOT_PICKED_WORDS = `it has no clone on this machine, and the board clones only the repositories a person picked. ${ALLOW}`;

/**
 * The outcome a person is handed for a `wrong-repo` the board did not move: the worker's own, or, when the board may not clone the repository it names, one that says so first and how to allow it.
 * @param context the pool's context, whose host file is read
 * @param target the repository the worker named
 * @param outcome the worker's `wrong-repo` outcome
 */
export function unmovedOutcome(context: HostFileContext, target: HostRepository, outcome: WrongRepositoryOutcome): Outcome {
  return canCloneOrganisation(context) ? outcome : { ...outcome, where: `${target.fullName}: ${NOT_PICKED_WORDS} The worker wrote: ${outcome.where}` };
}

/**
 * Whether the host file says now that the board may clone by itself, read each time so a change needs no restart. A file that cannot be read or holds a bad value says no.
 * @param context the pool's context, whose host file is read
 */
export function canCloneOrganisation(context: HostFileContext): boolean {
  const read = attempt(() => cloneOrganisationOf(ticketsOf(context)));
  return read.ok && read.value.cloneOrganisation === true;
}

/**
 * The `tickets` block of the host file the pool's context names, or of the default host file.
 * @param context the pool's context, whose host file is read
 */
function ticketsOf(context: HostFileContext): ReturnType<typeof ticketsBlock> {
  return ticketsBlock(hostFileContents(context));
}

/**
 * The host file the pool's context names, or the default one, as parsed JSON.
 * @param context the pool's context, whose host file is read
 */
function hostFileContents(context: HostFileContext): unknown {
  return JSON.parse(readFileSync(context.hostFile ?? hostFilePath(), "utf8"));
}

/**
 * At a board's start: says {@link STOPPED_WORDS} once, to a board that ran before and has no `tickets.cloneOrganisation`. A new board is marked as told. A marker that cannot be written is said, and does not stop the start.
 * @param start what the notice is decided from
 * @param start.queuePath the board's `queue.json`
 * @param start.cloneOrganisation the setting, undefined when the host file has none
 * @param start.say writes a line of the board's log
 */
export function sayCloningStopped({ queuePath, cloneOrganisation, say }: CloningStart): void {
  const marker = join(dirname(queuePath), NOTICE_FILE);
  if (existsSync(marker)) return;
  if (cloneOrganisation === undefined && existsSync(queuePath)) say(STOPPED_WORDS);
  const written = attempt(() => { mkdirSync(dirname(marker), { recursive: true }); writeFileSync(marker, ""); });
  if (!written.ok) say(`${marker} could not be written: ${messageOf(written.error)}`);
}
