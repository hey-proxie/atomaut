/** Reads a machine's host file, the one `$ATOMAUT_HOST` names or the default one, and parses it into the ticket settings. */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { HOST_FILE_ENV, hostFilePath } from "../jobserver/ticket-state-directory.ts";
import { TicketSettingsRefusal } from "./settings-refusal.ts";
import { parseTicketSettings } from "./settings-parse.ts";
import type { TicketSettings } from "./index.types.ts";
import type { HostFileReader } from "./host-file-reading.types.ts";

/**
 * The settings from the file `$ATOMAUT_HOST` names, or from `~/.atomaut/host.json` when it is unset or empty. REFUSES naming the file when it cannot be read. A mistyped field is refused by name, never answered with a guess.
 * @param environment the environment, which may name the host file
 * @param read reads the host file's text at a path
 * @param home the user's home directory, for the default host file
 */
export function readTicketSettings(environment: Record<string, string | undefined> = process.env, read: HostFileReader = (path) => readFileSync(path, "utf8"), home: string = homedir()): TicketSettings {
  const path = hostFilePath(environment, home);
  const text = readHostFile(path, read);
  return parsedHostFile(text, path);
}

function readHostFile(path: string, read: HostFileReader): string {
  try {
    return read(path);
  } catch {
    throw new TicketSettingsRefusal(HOST_FILE_ENV, `names ${path}, which cannot be read`);
  }
}

function parsedHostFile(text: string, path: string): TicketSettings {
  try {
    return parseTicketSettings(JSON.parse(text));
  } catch (error) {
    if (error instanceof TicketSettingsRefusal) throw error;
    throw new TicketSettingsRefusal(HOST_FILE_ENV, `names ${path}, which is not valid JSON`);
  }
}
