/** Where host.json's `tool` stands against the installed `current` link: unnamed, no link to compare, the link itself, or somewhere else. */
export type HostTool =
  | Readonly<{ kind: "unnamed" }>
  | Readonly<{ kind: "no-link"; tool: string }>
  | Readonly<{ kind: "link"; tool: string; link: string }>
  | Readonly<{ kind: "elsewhere"; tool: string; toolVersion: string | null; link: string; linkVersion: string | null }>;

/** The reads a host file's `tool` is judged with: the file's text and the path resolved, both as the disk gives them. */
export type HostToolReads = Readonly<{ readFile: (path: string) => string; realpath: (path: string) => string | null }>;

/** The host file as far as its `tool` goes. */
export type HostFileWithTool = { tool?: unknown };
