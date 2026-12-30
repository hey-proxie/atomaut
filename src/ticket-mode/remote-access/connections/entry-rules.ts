// @ts-check
/** What the connections file's JSON must be: each entry read into a connection, or refused by the rule it breaks. It reads no file. */
import { homedir } from "node:os";
import { isAbsolute,join } from "node:path";

import type { Connection, HttpsConnection,LocalConnection, SshConnection } from "../connections.types.ts";
import type { OwnedRepos,UnknownFieldsRefusal } from "./entry-rules.types.ts";

const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const SSH_TARGET = /^[A-Za-z0-9_.@:/[\]%][A-Za-z0-9_.@:/[\]%-]*$/;
const COMMAND = /^[A-Za-z0-9_./~][A-Za-z0-9_./~-]*$/;
const REPOSITORY = /^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+$/;
const DEFAULT_AGENT_ORG = "atomaut";
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const FIELDS = new Set(["local", "ssh", "agentOrg", "https", "keyFile", "repos"]);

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
function takesOnly(refusal: UnknownFieldsRefusal): void {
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
function ownedRepos(name: string, value: unknown): OwnedRepos {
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
  if (!isHttpsUrl(url)) {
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
function isHttpsUrl(url: URL | null): url is URL {
  return url !== null && (url.protocol === "https:" || url.protocol === "http:");
}
