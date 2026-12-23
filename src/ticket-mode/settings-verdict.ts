// @ts-check
import { dirname } from "node:path";
import { parseTicketSettings } from "./settings.ts";
import { hasTicketOnlyShape } from "./ticket-only-shape.ts";

export type Json = Record<string, unknown>;

/**
 * A message a reader refused a file with, as the page shows it. The page and a save both show this message, so a value the page shows as refused is the value a save refuses, with the same words.
 * @param error the value a reader threw
 */
export const refusalOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * Whether the host file is shaped as a ticket-only one: the shape `isTicketOnlyHost` reads, a `tickets` block, no `primary` and no projects.
 * @param host the host file's parsed content
 */
export const isTicketOnly = (host: Json): boolean => hasTicketOnlyShape(host);

/**
 * The host file's top level as `parseHostConfig` reads it, or null when it accepts it. A ticket-only host names no project to read it against, so it is not read. `host-config.ts` is loaded lazily, because it resolves a project declaration at import and a ticket-only machine has none.
 * @param text the host file's text
 * @param hostPath the host file's path
 * @param host the host file's parsed content
 */
export async function hostLevelRefusal(text: string, hostPath: string, host: Json): Promise<string | null> {
  if (isTicketOnly(host)) return null;
  try {
    const { parseHostConfig } = await import("../host-config.ts");
    parseHostConfig(text, hostPath);
    return null;
  } catch (error) {
    return refusalOf(error);
  }
}

/**
 * The `tickets` block as `parseTicketSettings` reads the host file, or null when it accepts it.
 * @param host the host file's parsed content
 */
export function ticketsRefusal(host: Json): string | null {
  try {
    parseTicketSettings(host);
    return null;
  } catch (error) {
    return refusalOf(error);
  }
}

/**
 * A project's declaration as `parseProjectDeclaration` reads it, or null when it accepts it. `project-config.ts` is loaded lazily, because it resolves a project declaration at import and a ticket-only machine has none.
 * @param text the project declaration's text
 * @param path the declaration's path
 */
export async function projectRefusal(text: string, path: string): Promise<string | null> {
  try {
    const { parseProjectDeclaration } = await import("../project-config.ts");
    parseProjectDeclaration(text, path);
    return null;
  } catch (error) {
    return refusalOf(error);
  }
}

/**
 * The project's `messaging` key as the messaging reader reads it, or null when it accepts it: that reader owns the key, and `parseProjectDeclaration` does not look at it.
 * @param text the project declaration's text
 * @param path the declaration's path
 */
export async function messagingRefusal(text: string, path: string): Promise<string | null> {
  try {
    const { parseMessagingConfig } = await import("../messaging/config.ts");
    parseMessagingConfig(JSON.parse(text), { source: path, root: dirname(dirname(path)) });
    return null;
  } catch (error) {
    return refusalOf(error);
  }
}

/**
 * A ticket-only host's `tickets.messaging` key, in the host file whose text is `text` at `path`, as the messaging reader reads it (HEY-102), or null when it accepts it, or when the host is not ticket-only: it
 * has no such source, and the tickets reader refuses the key there.
 */
export const ticketHostMessagingRefusal = (text: string, path: string): Promise<string | null> => refusalOfAsync(async () => {
  const { refuseTicketHostMessaging } = await import("../messaging/config.ts");
  refuseTicketHostMessaging(text, path);
});

/** The message `read` refuses with, or null when it reads. */
async function refusalOfAsync(read: () => Promise<void>): Promise<string | null> {
  try {
    await read();
    return null;
  } catch (error) {
    return refusalOf(error);
  }
}
