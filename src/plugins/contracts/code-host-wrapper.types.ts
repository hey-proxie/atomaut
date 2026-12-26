/** Types of code-host-wrapper. */

/**
 * The routing wrapper's contract for a code host: the file the plugin owns, the inputs it is rendered from, and the checks core runs before it writes it.
 */

/** How a role authenticates: as the person's account, or as an installation token of a GitHub App named by id, key file and, when it has several, the installation (`slug` is the login the App's writes carry, without `[bot]`). */
export type RoleIdentity = Readonly<{ mode: "user-accounts" }> | Readonly<{ mode: "github-apps"; appId: string; keyPath: string; installationId?: string; slug?: string }>;

/**
 * Where this machine keeps what a code host's routing is rendered from: the host file's own facts, which are not the plugin's settings and which a plugin cannot import the reader of. `stateEntry(name)` is
 * where the host keeps one named entry of its state directory.
 */
export type HostPlace = Readonly<{
  /** Where the host puts the programs it ships on PATH. */
  binDir: string;
  /** The installed tool's checkout, or undefined on a host that runs the primary project's own `packages/agent-org`. */
  tool: string | undefined;
  /** The primary project's checkout, where the tool's programs are found when `tool` is undefined. */
  checkout: string;
  stateEntry(name: string): string;
}>;

/** What the wrapper is rendered from: the place, the folders of the workers' and the leads' accounts, and each role's identity as the host file declares it (every role is present). */
export type WrapperInputs = Readonly<{ place: HostPlace; accounts: Readonly<{ workers: string; leads: string }>; identity: Readonly<Record<string, RoleIdentity>> }>;

/** The wrapper as an owned file: where it is installed, its mode and the text it must hold, which is null when the plugin's shipped copy cannot be read (never the empty string). */
export type WrapperFile = Readonly<{ target: string; mode: number; expected: string | null }>;

/**
 * One write of the wrapper that is about to happen: `text` over what `installed` holds at `target` (null: nothing there). `allowNoApps` is the host's say-so that it really dropped its Apps.
 * `under` and `realBin` are for a test run: `under` says the process is one, and `realBin` is the real home's bin directory, which a test run may never write.
 */
export type WrapperWrite = Readonly<{ inputs: WrapperInputs; target: string; text: string; installed: string | null; allowNoApps: boolean; under?: boolean; realBin?: string }>;

/**
 * The routing wrapper (contract 1.3). Every operation is synchronous and answers about the inputs it is given; none writes: core writes the file, after asking {@link CodeHostWrapper.refusal}.
 */
export interface CodeHostWrapper {
  /**
   * The wrapper as an owned file. THROWS, naming it, when the shipped text cannot be rendered from the inputs.
   * @param inputs the wrapper's inputs: the host's place, its accounts and each role's identity
   */
  file(inputs: WrapperInputs): WrapperFile;
  /**
   * The roles the inputs declare as Apps, in the order the wrapper lists them.
   * @param inputs the wrapper's inputs
   */
  appRoles(inputs: WrapperInputs): readonly string[];
  /**
   * Why `write.text` must not be written, or null when it may be. A wrapper that names no App while the inputs declare one is refused, and so is one that would drop the Apps the installed copy names unless
   * `allowNoApps`, one that runs its minter from a temporary directory, and, in a test run, any write into the real home's bin directory.
   * @param write the write about to happen: its text, its target and what is installed there
   */
  refusal(write: WrapperWrite): string | null;
  /**
   * What is wrong with the wrapper installed at `target`, said as a reason, or null when it is the one the inputs declare. `installed` is null when there is no file there.
   * @param inputs the wrapper's inputs
   * @param current the wrapper installed at its target, or null where there is no file
   */
  divergence(inputs: WrapperInputs, current: Readonly<{ target: string; installed: string | null }>): string | null;
  /**
   * Whether the installed wrapper's identity block is not the one the inputs declare, which is the one drift a tick mends itself.
   * @param inputs the wrapper's inputs
   * @param installed the installed wrapper's text
   */
  identityStale(inputs: WrapperInputs, installed: string): boolean;
  /**
   * Why `role`'s token cannot be minted with the App the inputs declare for it, or null when it can mint or the role has no App.
   * @param inputs the wrapper's inputs
   * @param role the role whose token is minted
   */
  mintFailure(inputs: WrapperInputs, role: string): string | null;
}
