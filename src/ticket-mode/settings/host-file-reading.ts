/** Reads a machine's host file, the one `$ATOMAUT_HOST` names or the default one, and parses it into the ticket settings. */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";

import { HOST_FILE_ENV, hostFilePath } from "../jobserver/ticket-state-directory.ts";
import type { HostFileReader } from "./host-file-reading.types.ts";
import type { TicketSettings } from "./index.types.ts";
import { parseTicketSettings } from "./settings-parse.ts";
import { TicketSettingsRefusalError } from "./settings-refusal.ts";
import { sayUnknownSettings } from "./unknown-setting-notice.ts";
import type { SayUnknown } from "./unknown-setting-notice.types.ts";
import { knownHostFile } from "./unknown-settings.ts";

/**
 * {@link readTicketSettings}, saying the settings this version does not know with `say`.
 * @param say says the ignored settings
 */
export const ticketSettingsReader = (say: SayUnknown) =>
  (environment: Record<string, string | undefined> = process.env, read: HostFileReader = (path) => readFileSync(path, "utf8"), home: string = homedir()): TicketSettings => {
    const path = hostFilePath(environment, home);
    const text = readHostFile(path, read);
    return parsedHostFile(text, path, say);
  };

/**
 * The settings from the file `$ATOMAUT_HOST` names, or from `~/.atomaut/host.json` when it is unset or empty. REFUSES naming the file when it cannot be read. A mistyped field is refused by name, never answered with a guess. A setting this version does not know is said once and ignored (HEY-399).
 * @param environment the environment, which may name the host file
 * @param read reads the host file's text at a path
 * @param home the user's home directory, for the default host file
 */
export const readTicketSettings = ticketSettingsReader(sayUnknownSettings);

function readHostFile(path: string, read: HostFileReader): string {
  try {
    return read(path);
  } catch {
    throw new TicketSettingsRefusalError(HOST_FILE_ENV, `names ${path}, which cannot be read`);
  }
}

function parsedHostFile(text: string, path: string, say: SayUnknown): TicketSettings {
  try {
    return parseTicketSettings(saidKnown(JSON.parse(text), say));
  } catch (error) {
    if (error instanceof TicketSettingsRefusalError) throw error;
    throw new TicketSettingsRefusalError(HOST_FILE_ENV, `names ${path}, which is not valid JSON`);
  }
}

/** The known part of the parsed host file `json`, having said the rest with `say`. */
function saidKnown(json: unknown, say: SayUnknown): unknown {
  const { host, unknown } = knownHostFile(json);
  say(unknown);
  return host;
}
