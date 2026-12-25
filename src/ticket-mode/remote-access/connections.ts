// @ts-check
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { readBoardKey, type KeyRemedies } from "./board-key.ts";
import { createRemotes, localTerminal, redact, Unreachable, type Link, type Remotes } from "./remote.ts";

export type LocalConnection = Readonly<{ name: string; kind: "local" }>;
export type SshConnection = Readonly<{ name: string; kind: "ssh"; ssh: string; agentOrg: string; repos?: readonly string[] }>;
export type HttpsConnection = Readonly<{ name: string; kind: "https"; origin: string; keyFile: string; repos?: readonly string[] }>;
export type Connection = LocalConnection | SshConnection | HttpsConnection;

/** The connections read, why the file was refused or null, and the profiles file read in its place or null. */
export type ConnectionsRead = Readonly<{ connections: readonly Connection[]; refusal: string | null; migrated: string | null }>;

/** How the page's call reaches an instance: its key, the `Host` it answers to, where to send, and the terminal address the page is given. */
export type Target = Readonly<{
  key: string;
  host: string;
  address: Readonly<{ socket: string } | { origin: string }>;
  terminal: (template: string | null) => string | null;
}>;

const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const SSH_TARGET = /^[A-Za-z0-9_.@:/[\]%][A-Za-z0-9_.@:/[\]%-]*$/;
const COMMAND = /^[A-Za-z0-9_./~][A-Za-z0-9_./~-]*$/;
const REPOSITORY = /^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+$/;
const DEFAULT_AGENT_ORG = "atomaut";
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const FIELDS = new Set(["local", "ssh", "agentOrg", "https", "keyFile", "repos"]);
const IMPLICIT: readonly Connection[] = [{ name: "local", kind: "local" }];
const KEY_FILE_REMEDIES = { missing: "copy that instance's board.key there, with mode 600", remake: "copy that instance's board.key there again, with mode 600" };

/**
 * The connections in `dir`'s `connections.json`, or in its `profiles.json` when there is no `connections.json`. No file reads as this
 * machine's instance alone. A file that cannot be parsed or breaks a rule is refused naming why, and leaves this machine's instance alone.
 * `profiles.json` is read in its place until the next major version, and the log says so.
 * @param dir the directory agent-org's config files are in
 * @param read reads a file's text, given its path
 * @param home the home directory `~/` is read against
 */
export function readConnections(dir: string = configDir(), read: (path: string) => string = (file) => readFileSync(file, "utf8"), home: string = homedir()): ConnectionsRead {
  for (const file of ["connections.json", "profiles.json"]) {
    const found = readConnectionsFile({ path: join(dir, file), file, read, home });
    if (found !== null) return found;
  }
  return { connections: IMPLICIT, refusal: null, migrated: null };
}

function readConnectionsFile(source: { path: string; file: string; read: (path: string) => string; home: string }): ConnectionsRead | null {
  const text = readOneFile(source.path, source.read);
  if (text === null) return null;
  if (typeof text !== "string") return text;
  const migrated = source.file === "profiles.json" ? `read ${source.path} as the connections file: rename it to connections.json, as profiles.json is read only until the next major version` : null;
  return parseConnectionsFile({ text, path: source.path, migrated }, source.home);
}

function parseConnectionsFile(source: { text: string; path: string; migrated: string | null }, home: string): ConnectionsRead {
  try {
    return { connections: parseConnections(JSON.parse(source.text), home), refusal: null, migrated: source.migrated };
  } catch (error) {
    const reason = error instanceof SyntaxError ? "it is not valid JSON" : String((error as Error).message);
    return { connections: IMPLICIT, refusal: `${source.path} is refused, so only this machine's instance is shown: ${reason}`, migrated: source.migrated };
  }
}

function readOneFile(path: string, read: (path: string) => string): string | ConnectionsRead | null {
  try {
    return read(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    return { connections: IMPLICIT, refusal: `${path} cannot be read, so only this machine's instance is shown: ${String((error as Error)?.message ?? error)}`, migrated: null };
  }
}

/**
 * The connections `value` names, in its order. THROWS naming the rule the first bad entry breaks.
 * @param value the parsed JSON of the connections file
 * @param home the home directory `~/` is read against
 */
export function parseConnections(value: unknown, home: string = homedir()): Connection[] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("it must be a JSON object of connection name to connection");
  const connections = Object.entries(value).map(([name, entry]) => parseConnection(name, entry, home));
  const locals = connections.filter((connection) => connection.kind === "local");
  if (locals.length > 1) throw new Error(`at most one connection can be { "local": true }, this machine's instance, and ${locals.length} are`);
  if (connections.length === 0) throw new Error("it names no connection");
  return connections;
}

function parseConnection(name: string, entry: unknown, home: string): Connection {
  if (!NAME.test(name)) throw new Error(`connection name "${name}" must be 1 to 32 letters, digits, - or _, starting with a letter or digit`);
  if (entry === null || typeof entry !== "object" || Array.isArray(entry)) throw new Error(`connection ${name} must be an object`);
  const fields = entry as Record<string, unknown>;
  refuseUnknownFields(name, fields);
  const kinds = ["local", "ssh", "https"].filter((kind) => fields[kind] !== undefined);
  if (kinds.length !== 1) throw new Error(`connection ${name} must name exactly one of local, ssh or https, and names ${kinds.length === 0 ? "none" : kinds.join(" and ")}`);
  if (fields.local !== undefined) return parseLocal(name, fields);
  if (fields.ssh !== undefined) return parseSsh(name, fields);
  return parseHttps(name, fields, home);
}

/**
 * Refuses the entry's fields that no connection takes. THROWS naming them.
 * @param name the connection's name
 * @param fields the entry's fields as read
 */
function refuseUnknownFields(name: string, fields: Record<string, unknown>): void {
  const unknown = Object.keys(fields).filter((field) => !FIELDS.has(field));
  if (unknown.length > 0) throw new Error(`connection ${name} has a field no connection takes: ${unknown.join(", ")}`);
}

/**
 * The local connection `fields` name: `{ "local": true }`, and no field but it. THROWS for anything else.
 * @param name the connection's name
 * @param fields the entry's fields as read
 * @returns the local connection
 */
function parseLocal(name: string, fields: Record<string, unknown>): LocalConnection {
  if (fields.local !== true) throw new Error(`connection ${name}: local must be true, or left out`);
  takesOnly({ name, fields, allowed: ["local"], kind: "local" });
  return { name, kind: "local" };
}

/**
 * Refuses a field this kind of connection does not take. THROWS naming them.
 * @param refusal the connection's name, the entry's fields, the fields this kind takes, and the kind's words for the message
 * @param refusal.name the connection's name
 * @param refusal.fields the entry's fields as read
 * @param refusal.allowed the fields this kind takes
 * @param refusal.kind the kind's words for the message
 */
function takesOnly(refusal: { name: string; fields: Record<string, unknown>; allowed: readonly string[]; kind: string; }): void {
  const others = Object.keys(refusal.fields).filter((field) => !refusal.allowed.includes(field));
  if (others.length > 0) throw new Error(`connection ${refusal.name} is ${refusal.kind}, so it takes no ${others.join(" or ")}`);
}

/**
 * The ssh connection `fields` name: its target, the command the remote runs for it, and the repositories its board owns. THROWS for a target or command that is not of its shape. The target reaches ssh's arguments, so it may not start with `-`, which ssh would read as an option. `agentOrg` is run by the remote's shell, so it is held to a plain path.
 * @param name the connection's name
 * @param fields the entry's fields as read
 * @returns the ssh connection
 */
function parseSsh(name: string, fields: Record<string, unknown>): SshConnection {
  takesOnly({ name, fields, allowed: ["ssh", "agentOrg", "repos"], kind: "reached over ssh" });
  if (typeof fields.ssh !== "string" || !SSH_TARGET.test(fields.ssh)) {
    throw new Error(`connection ${name}: ssh must be an ssh target such as "agents" or "me@host", not starting with - and with no spaces or shell characters`);
  }
  const agentOrg = fields.agentOrg ?? DEFAULT_AGENT_ORG;
  if (typeof agentOrg !== "string" || !COMMAND.test(agentOrg)) throw new Error(`connection ${name}: agentOrg must be a plain path to atomaut on that machine`);
  return { name, kind: "ssh", ssh: fields.ssh, agentOrg, ...ownedRepos(name, fields.repos) };
}

/**
 * The https connection `fields` name: the instance's address and the mode-600 file its key is in, and the repositories its board owns. THROWS for one that is not of its shape.
 * @param name the connection's name
 * @param fields the entry's fields as read
 * @param home the home directory `~/` key files are read against
 * @returns the https connection
 */
function parseHttps(name: string, fields: Record<string, unknown>, home: string): HttpsConnection {
  takesOnly({ name, fields, allowed: ["https", "keyFile", "repos"], kind: "reached over https" });
  return { name, kind: "https", origin: instanceOrigin(name, fields.https), keyFile: keyFilePath(name, fields.keyFile, home), ...ownedRepos(name, fields.repos) };
}

/**
 * The `repos` of connection `name` as its entry holds them, or nothing when it names none. THROWS for a value that is not a list of `owner/name`.
 *
 * A CONNECTION TO ANOTHER INSTANCE MAY NAME THE REPOSITORIES ITS BOARD OWNS (HEY-138): the board files there what it would otherwise file here for a repository that moved to one of them (`repo-holds/owning-board.ts`). This
 * machine's instance takes none: it is the board that is filing, so it is never another one to file on.
 *
 * @param name the connection's name
 * @param value its entry's `repos`
 */
function ownedRepos(name: string, value: unknown): Readonly<{ repos?: readonly string[] }> {
  if (value === undefined) return {};
  if (!Array.isArray(value) || !value.every((repository): repository is string => typeof repository === "string" && REPOSITORY.test(repository))) {
    throw new Error(`connection ${name}: repos must be a list of the repositories its board owns, each as "owner/name"`);
  }
  return { repos: value };
}

function keyFilePath(name: string, value: unknown, home: string): string {
  const path = typeof value === "string" && value.startsWith("~/") ? join(home, value.slice(2)) : value;
  if (typeof path !== "string" || !isAbsolute(path)) throw new Error(`connection ${name}: keyFile must be an absolute path, or one starting ~/, to a mode-600 file holding that instance's key`);
  return path;
}

/**
 * The instance's address as an origin. THROWS for one that is not an address alone, and for plain http to a host other than this machine.
 * @param name the connection's name
 * @param value the `https` field as read
 */
function instanceOrigin(name: string, value: unknown): string {
  const url = parseAddressOrNull(value);
  if (!httpsUrl(url)) {
    throw new Error(`connection ${name}: https must be the instance's address, such as "https://agents.example.com"`);
  }
  refuseAddressParts(name, url);
  refuseClearHttp(name, url);
  return url.origin;
}

function parseAddressOrNull(value: unknown): URL | null {
  try {
    return typeof value === "string" ? new URL(value) : null;
  } catch {
    return null;
  }
}

function refuseAddressParts(name: string, url: URL): void {
  const hasExtraParts = url.username !== "" || url.password !== "" || url.pathname !== "/" || url.search !== "" || url.hash !== "";
  if (hasExtraParts) {
    throw new Error(`connection ${name}: https must be the instance's address alone, with no user, path, query or fragment`);
  }
}

function refuseClearHttp(name: string, url: URL): void {
  if (url.protocol === "http:" && !LOOPBACK_HOSTS.has(url.hostname)) {
    throw new Error(`connection ${name}: plain http to ${url.host} is refused, because it would send the instance's key in the clear: use https`);
  }
}

/**
 * Whether `url` is an instance's address that can be reached at: an https or http URL, and not null.
 * @param url the connection's address as it was parsed, when it parsed
 * @returns whether the URL is one a connection may be reached at
 */
function httpsUrl(url: URL | null): url is URL {
  return url !== null && (url.protocol === "https:" || url.protocol === "http:");
}

/**
 * The directory agent-org's config files are in: under `$XDG_CONFIG_HOME` when it is an absolute path, as the XDG rule says, and `~/.config` otherwise.
 * @param env the environment variables, `process.env` by default
 * @param home the home directory, which `~/.config` is under
 */
export function configDir(env: Readonly<Record<string, string | undefined>> = process.env, home: string = homedir()): string {
  const base = env.XDG_CONFIG_HOME;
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

type Options = Readonly<{
  /** This machine's instance: its port, and the file its key is in. */
  local: Readonly<{ port: number; keyPath: string }>;
  remotes?: Remotes;
  readKey?: typeof readBoardKey;
}>;

/**
 * What reaches each of `connections`. An ssh connection's tunnel is opened the first time it is reached, and held open until `close`. A key file's key is read on each reach, so a key that changed is used at once, and a file another user owns or can read is refused, as the instance's own key file is.
 * @param connections the connections the page can reach
 * @param options this machine's instance, and the seams a test replaces
 */
export function createConnections(connections: readonly Connection[], options: Options) {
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

type Reaching = Readonly<{ byName: ReadonlyMap<string, Connection>; remotes: Remotes; local: Options["local"]; keyIn: KeyIn }>;

type KeyIn = (path: string, remedies?: KeyRemedies) => string;

function reachingFor(connections: readonly Connection[], options: Options): Reaching {
  const byName = new Map(connections.map((connection) => [connection.name, connection]));
  const remotes = options.remotes ?? createRemotes(connections.filter((connection): connection is SshConnection => connection.kind === "ssh"));
  return { byName, remotes, local: options.local, keyIn: keyReader(options.readKey ?? readBoardKey) };
}

function keyReader(readKey: typeof readBoardKey): KeyIn {
  return (path: string, remedies?: KeyRemedies): string => {
    try {
      return readKey(path, process.getuid?.(), remedies);
    } catch (error) {
      throw new Unreachable(redact(String((error as Error)?.message ?? error)));
    }
  };
}

async function reachConnection(context: Reaching, name: string): Promise<Target> {
  const connection = context.byName.get(name);
  if (connection === undefined) throw new Unreachable(`no connection ${name}`);
  if (connection.kind === "local") return reachLocal(context.local, context.keyIn);
  if (connection.kind === "https") return reachHttps(connection, context.keyIn);
  return throughTunnel(await context.remotes.reach(name));
}

function reachLocal(local: Options["local"], keyIn: KeyIn): Target {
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
