import type { KeyRemedies } from "./board-key.types.ts";
import type { readBoardKey } from "./board-key.ts";
import type { Remotes } from "./remote.ts";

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

export type ConnectionsOptions = Readonly<{
  /** This machine's instance: its port, and the file its key is in. */
  local: Readonly<{ port: number; keyPath: string }>;
  remotes?: Remotes;
  readKey?: typeof readBoardKey;
}>;

export type Reaching = Readonly<{ byName: ReadonlyMap<string, Connection>; remotes: Remotes; local: ConnectionsOptions["local"]; keyIn: KeyIn }>;

export type KeyIn = (path: string, remedies?: KeyRemedies) => string;

/** How a file is read: given its path, the text it holds. */
export type FileReader = (path: string) => string;

/** The file a connections list is read from: its path, its name in the folder, how it is read, and the home directory. */
export type ConnectionFileSource = Readonly<{ path: string; file: string; read: FileReader; home: string }>;

/** A connections file as it was read: its text, its path, and the note on the profiles file it was read from in its place, when it was. */
export type ParsedConnectionsFile = Readonly<{ text: string; path: string; migrated: string | null }>;

/** A connection's fields that the connection kind does not take: the connection's name, its fields, and the fields it allows. */
export type UnknownFieldsRefusal = Readonly<{ name: string; fields: Record<string, unknown>; allowed: readonly string[]; kind: string }>;

/** The repositories a connection is limited to, when its entry names any. */
export type OwnedRepos = Readonly<{ repos?: readonly string[] }>;
