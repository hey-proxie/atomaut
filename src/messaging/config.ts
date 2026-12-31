/**
 * This module is a leaf: it imports nothing from the tool, so it states its own refusal and its own read rather than using `ProjectDeclarationRefusalError`.
 * The key's paths are references, read by `secret.ts` and never here, and `milestones` is a path inside the project; `announcementsFile` is optional.
 */

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

import { settingsRootOf } from "../lib/state-files/settings-root.ts";
import { hasTicketOnlyShape,TICKET_ONLY_CHECKOUT } from "../ticket-mode/settings/ticket-only-shape.ts";
import type { ConfigReadOptions, HostMessagingOptions, MessagingOff, MessagingOn, MessagingRootOptions, MessagingSite, MessagingSiteOptions, ParseOptions, ReadMessagingOptions, TicketSetsOptions } from "./config.types.ts";
import { readKey } from "./config/key.ts";
import { isObject,MessagingConfigRefusalError, PROJECT_FILE } from "./config/refusal.ts";

export { TICKET_ONLY_CHECKOUT } from "../ticket-mode/settings/ticket-only-shape.ts";
export type { MessagingOff, MessagingOn, MessagingSite } from "./config.types.ts";

/** The name of the key in the object that holds it (a project's declaration, or the host file's `tickets` block). */
const KEY_NAME = "messaging";
/** The path of a ticket-only host's messaging key in its host file, which a refusal names. */
export const TICKET_HOST_KEY = "tickets.messaging";
/** What a ticket-only host is told where messaging is set, and what writes it. */
export const TICKET_HOST_SETS_MESSAGING = "A ticket-only host sets messaging in its host file's tickets.messaging; `atomaut plugin install voice` writes it";

/** Why a command that posts a reading on a tracker epic stops on a ticket-only host. */
export const TICKET_HOST_NO_TRACKER_TO_POST = `this is a ticket-only host: it has no tracker to post the reading on, and its messaging is in ${TICKET_HOST_KEY} of its host file`;

/**
 * THE ONE CHOICE OF WHERE THIS HOST HOLDS ITS MESSAGING (HEY-104), for the commands that run on a host and read what it set: `messaging:listen` and `chairman:reply`.
 * A ticket-only host (its `root` is the blank {@link TICKET_ONLY_CHECKOUT}) has no project, so it reads `tickets.messaging` of the host file at `hostPath`; any other reads its project's
 * `messaging` key. An absent key is off in both places. `home` anchors the secret directory.
 * `hostPath` is a parameter and not read here, because this module is a leaf: the caller says which host file it means (`listen.ts` through `hostFilePath`, `reply-cli.ts` through `$ATOMAUT_HOST`).
 */
export function hostMessagingConfig({ root, hostPath, home }: HostMessagingOptions): MessagingOff | MessagingOn {
  return root === TICKET_ONLY_CHECKOUT ? readTicketHostMessagingConfig(hostPath, { home }) : readMessagingConfig(root, { home });
}

/**
 * The root a command that runs from any directory reads its messaging under: the blank {@link TICKET_ONLY_CHECKOUT} when `hostPath` names a ticket-only host's file,
 * else `cwd`. The shape of the file decides, as it does for `HOME_CHECKOUT`. An unset, unreadable or unparseable file is not a ticket host's, so a project's own refusals apply as before.
 * `read` reads the file.
 */
export function messagingRootOf({ cwd, hostPath, read = readFileSync }: MessagingRootOptions): string {
  return isTicketOnlyHostFile(hostPath, read) ? TICKET_ONLY_CHECKOUT : cwd;
}

/**
 * THE ONE RULE FOR WHERE A COMMAND READS MESSAGING (HEY-175). A command that runs from any directory names the directory it was started in (`cwd`) and the host file it runs on
 * (`hostPath`, from `hostFilePath`); the answer is the blank {@link TICKET_ONLY_CHECKOUT} when that file is a ticket-only host's, else `resolve(cwd)`. It never reads the project's file from a
 * blank root, and a stray `.agent-org/project.json` in `cwd` is not a ticket host's project. Hand the result to {@link hostMessagingConfig}. `read` reads the host file.
 */
export function messagingSiteOf({ cwd, hostPath, read = readFileSync }: MessagingSiteOptions): MessagingSite {
  const isTicketOnly = isTicketOnlyHostFile(hostPath, read);
  return { root: isTicketOnly ? TICKET_ONLY_CHECKOUT : resolve(cwd), hostPath, ticketOnly: isTicketOnly };
}

/** The one wording of where messaging is set and was found off, for the `ticketOnly` host whose file is `hostPath`: a command that refuses or reports OFF names it. */
export function messagingOffPlace({ ticketOnly, hostPath }: Pick<MessagingSite, "ticketOnly" | "hostPath">): string {
  return ticketOnly ? `no \`${TICKET_HOST_KEY}\` key, or \`enabled\` is false, in ${hostPath}` : `no \`${KEY_NAME}\` key in ${PROJECT_FILE}`;
}

/** Whether `hostPath`, read with `read`, is the file of a ticket-only host. A path that is unset, or a file that cannot be read or parsed, is not. */
function isTicketOnlyHostFile(hostPath: string | undefined, read: typeof readFileSync): boolean {
  try {
    const text = hostPath === undefined || hostPath === "" ? "" : String(read(hostPath, "utf8"));
    return text !== "" && hasTicketOnlyShape(JSON.parse(text));
  } catch (error) {
    void error;
    return false;
  }
}

/**
 * Read the `messaging` key of the declaration of the project checked out at `root`: `<root>/.agent-org/project.json`, or the same file under the
 * settings root the host file declares for that checkout (HEY-2, `settingsRootOf`). An unreadable or unparseable file is a refusal and not "off": the file
 * that says whether to message the chairman being unreadable is not the same fact as its saying no.
 * `home` anchors the secret directory, `read` reads the files and `environment` names the host file the settings root is looked up in.
 */
export function readMessagingConfig(root: string, { home, read = readFileSync, env: environment = process.env }: ReadMessagingOptions = {}): MessagingOff | MessagingOn {
  const settings = settingsRootOf(root, { env: environment, read: (path) => String(read(path, "utf8")) });
  const path = join(settings, PROJECT_FILE);
  return parseMessagingConfig(parsedFile(path, read), { home, source: path, root, settings });
}

/**
 * Read the `tickets.messaging` key of the host file at `hostPath`, which is the messaging of a ticket-only host (HEY-102): it has no project, so the key is not in a `project.json`.
 * The keys and the refusals are the project's own, and a refusal names the host file and `tickets.messaging.<field>`. An absent key is off, as a project's is: a caller that must
 * tell an absent key from a switched-off one asks {@link doesTicketHostSetMessaging}. An unreadable or unparseable file is a refusal and not "off". `home` anchors the secret
 * directory and `read` reads the file.
 */
export function readTicketHostMessagingConfig(hostPath: string, { home, read = readFileSync }: ConfigReadOptions = {}): MessagingOff | MessagingOn {
  return parseTicketHostMessaging(parsedFile(hostPath, read), hostPath, home);
}

/** Whether the host file at `hostPath`, read with `read`, holds a `tickets.messaging` key at all: a host that sets none has not asked for messaging, which `messaging:listen` says and does not read as OFF. */
export function doesTicketHostSetMessaging(hostPath: string, { read = readFileSync }: TicketSetsOptions = {}): boolean {
  const host = parsedFile(hostPath, read);
  return isObject(host) && isObject(host.tickets) && Object.hasOwn(host.tickets, KEY_NAME);
}

/**
 * PURE: the messaging of the parsed host file `host` at `hostPath`, read as a ticket-only host's (a test drives every refusal with a plain object); `home` anchors the secret directory.
 * A host with a project has no such source: it reads its project's key, so a `host` that declares one is refused.
 */
export function parseTicketHostMessaging(host: unknown, hostPath: string, home?: string): MessagingOff | MessagingOn {
  if (!isObject(host)) throw new MessagingConfigRefusalError("(file)", "it must be a JSON object", { source: hostPath });
  if (!hasTicketOnlyShape(host)) throw new MessagingConfigRefusalError(TICKET_HOST_KEY, "this host declares a project: messaging is set in its project.json's messaging key", { source: hostPath });
  return parseMessagingConfig(host.tickets, { home, source: hostPath, key: TICKET_HOST_KEY, projectless: true });
}

/** Refuses the `tickets.messaging` of the host file whose text is `text`, at `hostPath`, when the host is ticket-only and the reader refuses it. A host with a project is left to the tickets reader, which refuses the key there. */
export function refuseTicketHostMessaging(text: string, hostPath: string): void {
  const host: unknown = JSON.parse(text);
  if (hasTicketOnlyShape(host)) parseTicketHostMessaging(host, hostPath);
}

function parsedFile(path: string, read: typeof readFileSync): unknown {
  return parsedDeclaration(declarationText(path, read), path);
}

function declarationText(path: string, read: typeof readFileSync): string {
  try {
    return String(read(path, "utf8"));
  } catch (error) {
    throw new MessagingConfigRefusalError("(file)", "the declaration cannot be read", { source: path, cause: error });
  }
}

function parsedDeclaration(text: string, path: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new MessagingConfigRefusalError("(file)", "it is not valid JSON", { source: path, cause: error });
  }
}

/**
 * PURE: a test drives every refusal with a plain object. `parsed` is the object that holds the `messaging` key: the whole parsed `project.json`, or the `tickets` block of a ticket-only host's host file.
 * A malformed key is refused by name and never read as off, so no chairman is left waiting for a summary that never comes (an unknown key is refused too, and `null` is not absent).
 * `options` say what a refusal names (`source` and `key`) and where things are anchored: `home` is where `~` and the secret directory are, `root` (the checkout) where a `milestones` file of the
 * repository is, and `settings` (the settings root, `root` unless it is kept apart) where one under `.agent-org/` is.
 */
export function parseMessagingConfig(parsed: unknown, options: ParseOptions = {}): MessagingOff | MessagingOn {
  const { home = homedir(), source = PROJECT_FILE, key = KEY_NAME, root = process.cwd(), settings = root, projectless = false } = options;
  if (!isObject(parsed)) throw new MessagingConfigRefusalError("(file)", "it must be a JSON object", { source });
  if (!Object.hasOwn(parsed, KEY_NAME)) return { enabled: false };
  return readKey(parsed[KEY_NAME], { place: { source, key }, home, folders: projectless ? null : { checkout: root, settings } });
}
