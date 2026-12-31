// @ts-check
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute,join } from "node:path";

import { readBoardKey } from "./board-key.ts";
import type { KeyRemedies } from "./board-key.types.ts";
import type { Connection, ConnectionFileSource, ConnectionsOptions, ConnectionsRead, FileReader, HttpsConnection,KeyIn, ParsedConnectionsFile, Reaching, SshConnection, Target } from "./connections.types.ts";
import { parseConnections } from "./connections/entry-rules.ts";
import { createRemotes, localTerminal, UnreachableError } from "./remote.ts";
import type { Link } from "./remote.types.ts";
import { redact } from "./remote/reason-redaction.ts";
export type { Connection } from "./connections.types.ts";

const IMPLICIT: readonly Connection[] = [{ name: "local", kind: "local" }];
const KEY_FILE_REMEDIES = { missing: "copy that instance's board.key there, with mode 600", remake: "copy that instance's board.key there again, with mode 600" };

/**
 * The connections in `directory`'s `connections.json`, or in its `profiles.json` when there is no `connections.json`. No file reads as this
 * machine's instance alone. A file that cannot be parsed or breaks a rule is refused naming why, and leaves this machine's instance alone.
 * `profiles.json` is read in its place until the next major version, and the log says so.
 * @param directory the directory agent-org's config files are in
 * @param read reads a file's text, given its path
 * @param home the home directory `~/` is read against
 */
export function readConnections(directory: string = configDirectory(), read: FileReader = (file) => readFileSync(file, "utf8"), home: string = homedir()): ConnectionsRead {
  for (const file of ["connections.json", "profiles.json"]) {
    const found = readConnectionsFile({ path: join(directory, file), file, read, home });
    if (found !== null) return found;
  }
  return { connections: IMPLICIT, refusal: null, migrated: null };
}

function readConnectionsFile(source: ConnectionFileSource): ConnectionsRead | null {
  const text = readOneFile(source.path, source.read);
  if (text === null) return null;
  if (typeof text !== "string") return text;
  const migrated = source.file === "profiles.json" ? `read ${source.path} as the connections file: rename it to connections.json, as profiles.json is read only until the next major version` : null;
  return parseConnectionsFile({ text, path: source.path, migrated }, source.home);
}

function parseConnectionsFile(source: ParsedConnectionsFile, home: string): ConnectionsRead {
  try {
    return { connections: parseConnections(JSON.parse(source.text), home), refusal: null, migrated: source.migrated };
  } catch (error) {
    const reason = error instanceof SyntaxError ? "it is not valid JSON" : String((error as Error).message);
    return { connections: IMPLICIT, refusal: `${source.path} is refused, so only this machine's instance is shown: ${reason}`, migrated: source.migrated };
  }
}

function readOneFile(path: string, read: FileReader): string | ConnectionsRead | null {
  try {
    return read(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    return { connections: IMPLICIT, refusal: `${path} cannot be read, so only this machine's instance is shown: ${String((error as Error)?.message ?? error)}`, migrated: null };
  }
}

/**
 * The directory agent-org's config files are in: under `$XDG_CONFIG_HOME` when it is an absolute path, as the XDG rule says, and `~/.config` otherwise.
 * @param environment the environment variables, `process.env` by default
 * @param home the home directory, which `~/.config` is under
 */
export function configDirectory(environment: Readonly<Record<string, string | undefined>> = process.env, home: string = homedir()): string {
  const base = environment.XDG_CONFIG_HOME;
  return join(base !== undefined && isAbsolute(base) ? base : join(home, ".config"), "agent-org");
}

/**
 * How the page names the way a connection is reached, in its messages.
 * @param connection the connection to name
 */
export function via(connection: Connection): string {
  if (connection.kind === "local") return "on this machine";
  return connection.kind === "ssh" ? "over SSH" : `at ${connection.origin}`;
}

/**
 * What reaches each of `connections`. An ssh connection's tunnel is opened the first time it is reached, and held open until `close`. A key file's key is read on each reach, so a key that changed is used at once, and a file another user owns or can read is refused, as the instance's own key file is.
 * @param connections the connections the page can reach
 * @param options this machine's instance, and the seams a test replaces
 */
export function createConnections(connections: readonly Connection[], options: ConnectionsOptions) {
  const context = reachingFor(connections, options);
  return {
    get: (name: string): Connection | undefined => context.byName.get(name),
    reach: (name: string): Promise<Target> => reachConnection(context, name),
    restart: (name: string, failed: Target): Promise<Target> => restartConnection(context, name, failed),
    answered: (name: string, target: Target): void => answeredConnection(context, name, target),
    forget: (name: string): void => forgetConnection(context, name),
    close: (): void => context.remotes.close(),
  };
}

function reachingFor(connections: readonly Connection[], options: ConnectionsOptions): Reaching {
  const byName = new Map(connections.map((connection) => [connection.name, connection]));
  const remotes = options.remotes ?? createRemotes(connections.filter((connection): connection is SshConnection => connection.kind === "ssh"));
  return { byName, remotes, local: options.local, keyIn: keyReader(options.readKey ?? readBoardKey) };
}

function keyReader(readKey: typeof readBoardKey): KeyIn {
  return (path: string, remedies?: KeyRemedies): string => {
    try {
      return readKey(path, { owner: process.getuid?.(), remedies });
    } catch (error) {
      throw new UnreachableError(redact(String((error as Error)?.message ?? error)));
    }
  };
}

async function reachConnection(context: Reaching, name: string): Promise<Target> {
  const connection = context.byName.get(name);
  if (connection === undefined) throw new UnreachableError(`no connection ${name}`);
  if (connection.kind === "local") return reachLocal(context.local, context.keyIn);
  if (connection.kind === "https") return reachHttps(connection, context.keyIn);
  return throughTunnel(await context.remotes.reach(name));
}

function reachLocal(local: ConnectionsOptions["local"], keyIn: KeyIn): Target {
  const { port, keyPath } = local;
  return { key: keyIn(keyPath), host: `127.0.0.1:${port}`, address: { origin: `http://127.0.0.1:${port}` }, terminal: (template) => template };
}

function reachHttps(connection: HttpsConnection, keyIn: KeyIn): Target {
  return { key: keyIn(connection.keyFile, KEY_FILE_REMEDIES), host: new URL(connection.origin).host, address: { origin: connection.origin },
    terminal: (template) => localTerminal(template, null) };
}

async function restartConnection(context: Reaching, name: string, failed: Target): Promise<Target> {
  if (context.byName.get(name)?.kind !== "ssh" || !("socket" in failed.address)) return reachConnection(context, name);
  return throughTunnel(await context.remotes.restart(name, failed.address.socket));
}

function answeredConnection(context: Reaching, name: string, target: Target): void {
  if (context.byName.get(name)?.kind === "ssh" && "socket" in target.address) context.remotes.answered(name, target.address.socket);
}

function forgetConnection(context: Reaching, name: string): void {
  if (context.byName.get(name)?.kind === "ssh") context.remotes.forget(name);
}

/** How a request reaches an ssh connection's instance through `link`, its tunnel: as its own host on the remote's loopback. */
function throughTunnel(link: Link): Target {
  return { key: link.key, host: `127.0.0.1:${link.port}`, address: { socket: link.socket }, terminal: (template) => localTerminal(template, link.terminalLocal) };
}

export type Connections = ReturnType<typeof createConnections>;
