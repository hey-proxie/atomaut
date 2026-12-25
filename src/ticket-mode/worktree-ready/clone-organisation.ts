/**
 * WHETHER THE BOARD MAY CLONE A REPOSITORY NO PERSON PICKED (`tickets.cloneOrganisation`), what it says when it may not, and the one line a board that used to clone by itself says once.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { HostRepository } from "../../plugins/contracts/code-host.types.ts";
import { attempt, messageOf } from "../../lib/attempt.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Outcome } from "../queue/queue-entries-and-outcomes.ts";
import { cloneOrganisationOf, hostFilePath, ticketsBlock } from "../settings/settings.ts";

/** The file beside `queue.json` that says the board has been told, so it is told once. */
export const NOTICE_FILE = "clone-organisation-notice";

/** What a board that cloned by itself before says once. */
export const STOPPED_WORDS = "the board no longer clones the repositories of the organisation by itself: it clones only the ones a person picked. To have it clone them all again, set `tickets.cloneOrganisation` to true in the host file";

/** How a person allows one repository that has no clone here. */
const ALLOW = "Add it to `clones` (run `atomaut onboard` and pick it, then restart the board), or set `tickets.cloneOrganisation` to true in the host file.";

/** Why a repository was not cloned while the setting is off, with how to allow it. */
export const NOT_PICKED_WORDS = `it has no clone on this machine, and the board clones only the repositories a person picked. ${ALLOW}`;

/**
 * The outcome a person is handed for a `wrong-repo` the board did not move: the worker's own, or, when the board may not clone the repository it names, one that says so first and how to allow it.
 * @param ctx the pool's context, whose host file is read
 * @param target the repository the worker named
 * @param outcome the worker's `wrong-repo` outcome
 */
export function unmovedOutcome(ctx: Pick<PoolContext, "hostFile">, target: HostRepository, outcome: Extract<Outcome, { kind: "wrong-repo" }>): Outcome {
  return clonesOrganisation(ctx) ? outcome : { ...outcome, where: `${target.fullName}: ${NOT_PICKED_WORDS} The worker wrote: ${outcome.where}` };
}

/**
 * Whether the host file says now that the board may clone by itself, read each time so a change needs no restart. A file that cannot be read or holds a bad value says no.
 * @param ctx the pool's context, whose host file is read
 */
export function clonesOrganisation(ctx: Pick<PoolContext, "hostFile">): boolean {
  const read = attempt(() => cloneOrganisationOf(ticketsBlock(JSON.parse(readFileSync(ctx.hostFile ?? hostFilePath(), "utf8")))));
  return read.ok && read.value.cloneOrganisation === true;
}

/** What the notice is decided from: the board's `queue.json`, which only a board that ran before has, the setting as the board started with it, and where to say it. */
type Start = Readonly<{ queuePath: string; cloneOrganisation: boolean | undefined; say: (line: string) => void }>;

/**
 * At a board's start: says {@link STOPPED_WORDS} once, to a board that ran before and has no `tickets.cloneOrganisation`. A new board is marked as told. A marker that cannot be written is said, and does not stop the start.
 * @param start what the notice is decided from
 * @param start.queuePath the board's `queue.json`
 * @param start.cloneOrganisation the setting, undefined when the host file has none
 * @param start.say writes a line of the board's log
 */
export function sayCloningStopped({ queuePath, cloneOrganisation, say }: Start): void {
  const marker = join(dirname(queuePath), NOTICE_FILE);
  if (existsSync(marker)) return;
  if (cloneOrganisation === undefined && existsSync(queuePath)) say(STOPPED_WORDS);
  const written = attempt(() => { mkdirSync(dirname(marker), { recursive: true }); writeFileSync(marker, ""); });
  if (!written.ok) say(`${marker} could not be written: ${messageOf(written.error)}`);
}
