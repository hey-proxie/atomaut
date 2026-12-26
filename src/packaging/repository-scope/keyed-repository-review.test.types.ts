/** The clone the host file names for a key, which `reviewCloneOf` answers with. */
export interface CloneAnswer {
  clone: string;
}

/** The refusal a keyed review gets instead of a clone or a checkout. */
export interface RefusalAnswer {
  refusal: string;
}

/** A checkout that is made, with a note saying which dependencies were not installed. */
export interface CheckoutNote {
  note: string;
}

/** One order of a scope's tick, as far as these tests read it. */
export interface ScopeOrder {
  session: string;
  cause: string;
  causeKey: string;
  prompt: string;
}

/** The tree and the clone that `linkKeyedDependencies` links between. */
export interface KeyedLinkRequest {
  path: string;
  repoRoot: string;
}

/** The directory an install runs in. */
export interface InstallRequest {
  cwd: string;
}

/** Installs a tree's dependencies, and throws when the install fails. */
export type InstallStep = (request: InstallRequest) => void;

/** Reads a host file, and answers its text. */
export type HostFileReader = () => string;
