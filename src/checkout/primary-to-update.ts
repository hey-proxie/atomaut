import { basename, dirname } from "node:path";
import { flagValue } from "../lib/cli-flags.ts";
import { hostFilePath } from "../install/paths.ts";

/**
 * The seams `primaryToUpdate` reads through: `git` runs git in a directory and throws as `execFileSync` does, `readHost` answers a host file's
 * parsed JSON or `null` when it cannot be read, and `homeCheckout` answers the host's primary project (`project-config.ts`'s `HOME_CHECKOUT`).
 */
export type PrimaryToUpdateSeams = {
  argv: readonly string[];
  env: Record<string, string | undefined>;
  cwd: string;
  git: (args: string[], cwd: string) => string;
  readHost: (path: string) => unknown;
  homeCheckout?: () => Promise<string>;
};

/**
 * WHICH CHECKOUT `primary:update` MOVES (HEY-224), in this order:
 *
 * 1. `--repo=<name>`: the entry of the host file's `clones` map, else the `checkout` of the `projects[]` with that id. The host file is
 *    `$ATOMAUT_TICKET_HOST` (a ticket run's own host: its profile may set another `$ATOMAUT_HOST`), else `$ATOMAUT_HOST`, else the one
 *    onboard recorded. An unknown name, or a host file that cannot be read, REFUSES: nothing is guessed.
 * 2. The repository `cwd` is in: git's common directory is the primary's `.git`, from the primary and from any linked worktree of it, so a
 *    ticket run moves the primary clone of the repository it works in. No host file is read.
 * 3. `cwd` is in no repository (git exit 128): the host's primary project, as before.
 *
 * @param seams what the answer is read from
 * @param seams.argv the command's arguments, `--repo=<name>` among them
 * @param seams.env the environment: `ATOMAUT_TICKET_HOST` and `ATOMAUT_HOST` name the host file `--repo` reads
 * @param seams.cwd the directory the command is run in
 * @param seams.git runs git in a directory
 * @param seams.readHost reads a host file
 * @param seams.homeCheckout answers the host's primary project when `cwd` is in no repository
 */
export async function primaryToUpdate(seams: PrimaryToUpdateSeams): Promise<string> {
  const { argv, env, cwd, git, readHost, homeCheckout = hostPrimaryCheckout } = seams;
  const named = flagValue(argv, "repo");
  if (named !== undefined) return namedCheckout(named, env, readHost);
  const common = gitCommonDirectory(git, cwd);
  return common === null ? homeCheckout() : checkoutOf(common, cwd);
}

/**
 * The host's primary checkout (`HOME_CHECKOUT`), resolved only when asked: `project-config.ts` resolves the project as it loads and throws in a
 * run whose shell has no `$ATOMAUT_HOST`, so nothing in `update-primary.ts` imports it statically.
 */
export async function hostPrimaryCheckout(): Promise<string> {
  return (await import("../project/project-config.ts")).HOME_CHECKOUT;
}

/** The absolute git common directory of the repository `cwd` is in, asked of `git`, or `null` when it is in none (git's exit 128). Any other failure is thrown. */
function gitCommonDirectory(git: PrimaryToUpdateSeams["git"], cwd: string): string | null {
  try {
    return git(["rev-parse", "--path-format=absolute", "--git-common-dir"], cwd).trim();
  } catch (error) {
    if ((error as { status?: number }).status === 128) return null;
    throw error;
  }
}

/** The checkout whose `.git` is `common`; a git directory of another name (a bare repository) is no checkout, and is refused, naming `cwd`. */
function checkoutOf(common: string, cwd: string): string {
  if (basename(common) === ".git") return dirname(common);
  throw new Error(`${cwd} is in a repository whose git directory is ${common}, not a checkout's .git: pass --repo=<name>.`);
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const nonEmptyString = (value: unknown): value is string => typeof value === "string" && value !== "";

/** The checkout the host file names for `name`: from its `clones`, else from the `projects[]` with that id. The host file is the one `env` names (see `primaryToUpdate`), read through `readHost`. */
function namedCheckout(name: string, env: PrimaryToUpdateSeams["env"], readHost: PrimaryToUpdateSeams["readHost"]): string {
  const hostPath = env.ATOMAUT_TICKET_HOST || env.ATOMAUT_HOST || hostFilePath(env);
  const host = readHost(hostPath);
  if (!isRecord(host)) throw new Error(`--repo=${name}: the host file ${hostPath} cannot be read, so no repository is known by that name.`);
  const clones = isRecord(host.clones) ? host.clones : {};
  const projects = Array.isArray(host.projects) ? host.projects.filter(isRecord) : [];
  const found = clones[name] ?? projects.find((project) => project.id === name)?.checkout;
  if (nonEmptyString(found)) return found;
  const known = [...Object.keys(clones), ...projects.map((project) => String(project.id))];
  throw new Error(`--repo=${name}: the host file ${hostPath} names no such repository. It holds: ${known.length === 0 ? "(none)" : known.join(", ")}.`);
}
