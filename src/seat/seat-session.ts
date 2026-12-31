/**
 * HEY-103: WHICH HERDR SESSION THE SEATS LIVE IN, for the commands that reach a seat by name (`interrupt:session`, `prompt:session`, the listener's live
 * delivery and its drain).
 *
 * A host with a board (a `tickets` block) has its seats in the board's own herdr session, `tickets.herdrSession`, which is `tickets` when the key is absent, as
 * `ticket-mode/settings/settings-parse.ts` reads it. A host with no board has them in `org`.
 *
 * A LEAF, so `install/terminal.ts` can import it: it imports only `node:fs` and `ticket-mode/settings-view/json-value.ts`. `ORG_SESSION` is restated from `herdr-agents.ts`,
 * which would pull its process and plugin imports into a pure module, and `seat-session.test.ts` pins the two equal.
 * @module
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { defaultStateDirectory } from "../host/default-state-directory.ts";
import { isObject } from "../ticket-mode/settings-view/json-value.ts";
import type { HostFileReader, HostFileWithStateDirectory, HostFileWithTickets, SeatSessionSeams } from "./seat-session.types.ts";

/** The herdr session a project host's seats run in: `herdr-agents.ts`'s `ORG_SESSION`, pinned equal by a test. */
export const ORG_SESSION = "org";
/** The herdr session the board opens its seats in when `tickets.herdrSession` is absent. */
export const DEFAULT_HERDR_SESSION = "tickets";
/** What a herdr session's name may be: its socket directory is named by it. */
export const HERDR_SESSION_NAME = /^[A-Za-z0-9_-]+$/;

const HOST_ENV = "ATOMAUT_HOST";

/** The words `tickets.herdrSession` is refused in, as `ticket-mode/settings/settings-parse.ts` says them. */
export const BAD_SESSION_NAME = "tickets.herdrSession must be a herdr session name";

/** The seat session cannot be told: a name that is no herdr session's, or a host file that is named and cannot be read. Typing into a guessed session would reach the wrong seat, so callers report it. */
export class SeatSessionRefusalError extends Error {
  override name = "SeatSessionRefusalError";
}


/** The process's own answer, kept once: a process serves one host. */
const processHome = { session: undefined as string | undefined };

/**
 * The herdr session this machine's seats live in, from the host file `$ATOMAUT_HOST` names. Unset or empty answers {@link ORG_SESSION}, as the row-mode layouts
 * resolve no host file. A file that is named and cannot be read or parsed refuses, naming the path: a host file that is set is a host file, and guessing `org` would type
 * into the wrong session.
 *
 * The process's own answer (no `seams`) is asked once and kept: a process serves one host, and its callers ask on every call.
 */
export function homeSeatSession(seams?: SeatSessionSeams): string {
  if (seams !== undefined) return resolveHome(seams);
  processHome.session ??= resolveHome({});
  return processHome.session;
}

function resolveHome({ env: environment = process.env, read = (path: string) => readFileSync(path, "utf8") }: SeatSessionSeams): string {
  const path = environment[HOST_ENV];
  return path === undefined || path === "" ? ORG_SESSION : seatSessionOf(parsedHostFile(path, read));
}

/** Whether the parsed host file `host` runs a board, which is what opens the liaison: it has a `tickets` block. */
const hasBoard = (host: unknown): boolean => isObject(host) && isObject(host.tickets);

/** The host file at `path` as `read` gives it, parsed; or a refusal naming `path`. */
function parsedHostFile(path: string, read: HostFileReader): unknown {
  try {
    return JSON.parse(read(path));
  } catch (error) {
    throw new SeatSessionRefusalError(`the host file ${path} (${HOST_ENV}) cannot be read, so the herdr session of the seats is not known: ${Error.isError(error) ? error.message : String(error)}`, { cause: error });
  }
}

/**
 * The herdr session the seats of the parsed host file `host` live in. PURE.
 *
 * A host with a board answers `tickets.herdrSession`, or {@link DEFAULT_HERDR_SESSION} when the key is absent, and refuses a value that is not a session name: the board opens the liaison there,
 * with or without a project. A host with no board answers {@link ORG_SESSION}.
 */
export function seatSessionOf(host: unknown): string {
  if (!hasBoard(host)) return ORG_SESSION;
  const named = (host as HostFileWithTickets).tickets.herdrSession;
  if (named === undefined) return DEFAULT_HERDR_SESSION;
  if (typeof named !== "string" || !HERDR_SESSION_NAME.test(named)) throw new SeatSessionRefusalError(BAD_SESSION_NAME);
  return named;
}

/**
 * Where the Claude Code transcripts of the liaison of a host with a board are, for the host file at `$ATOMAUT_HOST`: the project folder Claude Code keeps for the liaison's own folder
 * (`<stateDir>/liaison`), and nothing else. The size check before an order (`context-window.ts`) otherwise reads every transcript on the machine and takes the newest that
 * mentions "You are `liaison`" anywhere, so a session that only quoted the liaison was read as its window and the liaison was `/compact`ed before every spoken message.
 * Undefined, keeping that search, on a host with no board or with no host file.
 * @param seams what is read
 * @param seams.env where the host file, `HOME` and `CLAUDE_CONFIG_DIR` are read from
 * @param seams.read how the host file is read
 */
export function liaisonTranscripts({ env: environment = process.env, read = (path: string) => readFileSync(path, "utf8") }: SeatSessionSeams = {}): string | undefined {
  const path = environment[HOST_ENV];
  if (path === undefined || path === "") return undefined;
  const host = parsedHostFile(path, read) as HostFileWithStateDirectory;
  if (!hasBoard(host)) return undefined;
  const home = environment.HOME ?? "";
  const stateDirectory = typeof host.stateDir === "string" ? host.stateDir : defaultStateDirectory(home);
  return join(environment.CLAUDE_CONFIG_DIR ?? join(home, ".claude"), "projects", claudeProjectFolder(join(stateDirectory, "liaison")));
}

/** The name Claude Code gives the project folder of the working folder `cwd`: every character that is not a letter or a digit becomes `-`. */
export function claudeProjectFolder(cwd: string): string {
  return cwd.replaceAll(/[^A-Za-z0-9]/g, "-");
}
