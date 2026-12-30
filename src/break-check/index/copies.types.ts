/** The shapes of making the copies of a checkout, and what keeps each apart from the host. */

/** The paths of a checkout, from its root, that a copy links to: the `node_modules` directories, and whatever `--link` named. */
export type Linked = Readonly<{ packages: readonly string[]; paths: readonly string[] }>;

/** One job of a run: the run's directory, the checkout, and whether a sandbox can be made. */
export type Isolated = Readonly<{ directory: string; root: string; job: number; isSandboxed: boolean; folder: string; linked: Linked }>;

/** What a copy is made with. */
export type CopyOptions = Readonly<{ linked: Linked; leftOut: string | null; folder: string }>;

/** Where a copy's links are made from and to. */
export type Places = Readonly<{ root: string; realRoot: string; into: string }>;

/** Why a path cannot be linked. */
export type Refused = Readonly<{ why: string }>;
