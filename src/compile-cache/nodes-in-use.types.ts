/** The versions found (`24.21.0`), and why the search cannot be trusted when it cannot: then no folder is taken whole. */
export type NodesInUse = Readonly<{ versions: ReadonlySet<string>; unsure: readonly string[] }>;

/** Where the search for Nodes in use looks: the home, the PATH, and the `/proc` root and version reader it may be given */
export type NodeSearch = Readonly<{
  home: string;
  pathEnv: string;
  procRoot?: string;
  /** The output of `<path> --version`. */
  versionOf?: (path: string) => string;
}>;

/** The places an installed `node` may be looked for in a home: the paths it names */
export type InstalledPlace = (home: string) => string[];

/** Lists the paths of one place to be asked for their version */
export type PathLister = () => string[];

/** The search's findings so far: the versions, the places it could not ask, the paths asked, and the version reader */
export type Found = { versions: Set<string>; unsure: string[]; asked: Set<string>; versionOf: (path: string) => string };
