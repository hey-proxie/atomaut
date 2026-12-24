/**
 * HEY-103: WHICH HERDR SESSION THE SEATS LIVE IN, for the commands that reach a seat by name (`interrupt:session`, `prompt:session`, the listener's live
 * delivery and its drain).
 *
 * A host with a project roster runs its seats in `org`. A ticket-only host (HEY-101's shape rule, {@link hasTicketOnlyShape}) has no roster: its seats live in
 * the board's own herdr session, `tickets.herdrSession`, which is `tickets` when the key is absent, as `ticket-mode/settings/settings.ts` reads it.
 *
 * A LEAF, so `install/terminal.ts` can import it: it imports only `node:fs` and `ticket-mode/settings/ticket-only-shape.ts`. `ORG_SESSION` is restated from `herdr-agents.ts`,
 * which would pull its process and plugin imports into a pure module, and `seat-session.test.ts` pins the two equal.
 * @module
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { hasTicketOnlyShape } from "../ticket-mode/settings/ticket-only-shape.ts";

/** The herdr session a project host's seats run in: `herdr-agents.ts`'s `ORG_SESSION`, pinned equal by a test. */
export const ORG_SESSION = "org";
/** The herdr session the board opens its seats in when `tickets.herdrSession` is absent. */
export const DEFAULT_HERDR_SESSION = "tickets";
/** What a herdr session's name may be: its socket directory is named by it. */
export const HERDR_SESSION_NAME = /^[A-Za-z0-9_-]+$/;

const HOST_ENV = "ATOMAUT_HOST";

/** The words `tickets.herdrSession` is refused in, as `ticket-mode/settings/settings.ts` says them. */
export const BAD_SESSION_NAME = "tickets.herdrSession must be a herdr session name";

/** The seat session cannot be told: a name that is no herdr session's, or a host file that is named and cannot be read. Typing into a guessed session would reach the wrong seat, so callers report it. */
export class SeatSessionRefusal extends Error {
  override name = "SeatSessionRefusal";
}

/** What {@link homeSeatSession} reads: the environment, and a file reader. A test gives both. */
export type SeatSessionSeams = { env?: Record<string, string | undefined>; read?: (path: string) => string };

let memo: string | undefined;

/**
 * The herdr session this machine's seats live in, from the host file `$ATOMAUT_HOST` names. Unset or empty answers {@link ORG_SESSION}, as the row-mode layouts
 * resolve no host file. A file that is named and cannot be read or parsed refuses, naming the path: a host file that is set is a host file, and guessing `org` would type
 * into the wrong session.
 *
 * The process's own answer (no `seams`) is asked once and kept: a process serves one host, and its callers ask on every call.
 */
export function homeSeatSession(seams?: SeatSessionSeams): string {
  if (seams !== undefined) return resolveHome(seams);
  memo ??= resolveHome({});
  return memo;
}

function resolveHome({ env = process.env, read = (path: string) => readFileSync(path, "utf8") }: SeatSessionSeams): string {
  const path = env[HOST_ENV];
  return path === undefined || path === "" ? ORG_SESSION : seatSessionOf(parsedHostFile(path, read));
}

/** The host file at `path` as `read` gives it, parsed; or a refusal naming `path`. */
function parsedHostFile(path: string, read: (path: string) => string): unknown {
  try {
    return JSON.parse(read(path));
  } catch (cause) {
    throw new SeatSessionRefusal(`the host file ${path} (${HOST_ENV}) cannot be read, so the herdr session of the seats is not known: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
  }
}

/**
 * The herdr session the seats of the parsed host file `host` live in. PURE.
 *
 * A ticket-only host answers `tickets.herdrSession`, or {@link DEFAULT_HERDR_SESSION} when the key is absent, and refuses a value that is not a session name.
 * Every other host, a project host that also sets `tickets.herdrSession` included, answers {@link ORG_SESSION}: its liaison is the row-mode seat.
 */
export function seatSessionOf(host: unknown): string {
  if (!hasTicketOnlyShape(host)) return ORG_SESSION;
  const named = (host as { tickets: Record<string, unknown> }).tickets.herdrSession;
  if (named === undefined) return DEFAULT_HERDR_SESSION;
  if (typeof named !== "string" || !HERDR_SESSION_NAME.test(named)) throw new SeatSessionRefusal(BAD_SESSION_NAME);
  return named;
}

/**
 * Where the Claude Code transcripts of a ticket host's liaison are, for the host file at `$ATOMAUT_HOST`: the project folder Claude Code keeps for the liaison's own folder
 * (`<stateDir>/liaison`), and nothing else. The size check before an order (`context-window.ts`) otherwise reads every transcript on the machine and takes the newest that
 * mentions "You are `liaison`" anywhere, so a session that only quoted the liaison was read as its window and the liaison was `/compact`ed before every spoken message.
 * Undefined, keeping that search, on a host with a project (row mode) or with no host file.
 * @param seams what is read
 * @param seams.env where the host file, `HOME` and `CLAUDE_CONFIG_DIR` are read from
 * @param seams.read how the host file is read
 */
export function liaisonTranscripts({ env = process.env, read = (path: string) => readFileSync(path, "utf8") }: SeatSessionSeams = {}): string | undefined {
  const path = env[HOST_ENV];
  if (path === undefined || path === "") return undefined;
  const host = parsedHostFile(path, read) as { stateDir?: unknown };
  if (!hasTicketOnlyShape(host)) return undefined;
  const home = env.HOME ?? "";
  const stateDir = typeof host.stateDir === "string" ? host.stateDir : join(home, ".local", "state", "atomaut");
  return join(env.CLAUDE_CONFIG_DIR ?? join(home, ".claude"), "projects", claudeProjectFolder(join(stateDir, "liaison")));
}

/** The name Claude Code gives the project folder of the working folder `cwd`: every character that is not a letter or a digit becomes `-`. */
export function claudeProjectFolder(cwd: string): string {
  return cwd.replace(/[^A-Za-z0-9]/g, "-");
}
