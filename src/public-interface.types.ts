/** The part of a package manifest the interface check reads: its name and its `exports` map. */
export type Manifest = { name: string; exports?: Record<string, string> };

/** One subpath to check: the project's `exports` map, the subpath, and the names it must give. */
export type SubpathCheck = { root: string; map: Record<string, string>; subpath: string; names: readonly string[] };
