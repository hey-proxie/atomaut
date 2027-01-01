/**
 * What `capture` makes of the code host's answers: the ticket's pull requests, its later fixes and the check recipe of the commit the work started from.
 */
import type { CheckRecipe, CheckScript, Environment, LaterFix, Manifest, PastCodeHost, Pull, ReadFile, Recipe } from "./case.types.ts";

const PULL_URL = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)$/;
const MANAGERS = [
  { name: "pnpm", lockfile: "pnpm-lock.yaml", install: "pnpm install --frozen-lockfile" },
  { name: "npm", lockfile: "package-lock.json", install: "npm ci" },
  { name: "yarn", lockfile: "yarn.lock", install: "yarn install --frozen-lockfile" },
] as const;

/** The `check` of a captured recipe without the dependency install it starts with, for a tree whose dependencies are installed already. PURE. */
export function withoutInstall(check: string): string {
  const found = MANAGERS.find(({ install }) => check.startsWith(`${install} && `));
  return found === undefined ? check : check.slice(found.install.length + " && ".length);
}

/**
 * The pull request an address names. THROWS on an address that names none, and on a code host that cannot answer.
 * @param codeHost the code host's reads
 * @param url the pull request's address
 */
export function readPull(codeHost: PastCodeHost, url: string): Pull {
  const found = PULL_URL.exec(url);
  if (found === null) throw new Error(`${url} is not the address of a pull request`);
  const [, repository, number] = found;
  return { url, repository, number: Number(number), ...codeHost.pullOf(repository, Number(number)) };
}

/**
 * The commits made after the last of the ticket's pull requests merged whose message names the ticket, as a later fix of it does. The code host's search is looser than
 * that, so each message is held to the exact key. A merge commit is no fix.
 * @param codeHost the code host's reads
 * @param merged the ticket's merged pull requests, at least one
 * @param key the ticket's key
 */
export function laterFixes(codeHost: PastCodeHost, merged: readonly Pull[], key: string): LaterFix[] {
  const lastMerge = Math.max(...merged.map(({ mergedAt }) => Date.parse(String(mergedAt))));
  const named = new RegExp(`(?<![A-Za-z0-9])${RegExp.escape(key)}(?![0-9])`, "i");
  return codeHost.commitsNaming(merged[0].repository, key).filter(({ at, message }) => Date.parse(at) > lastMerge && named.test(message) && !message.startsWith("Merge "));
}

/** The environment of a repository that stated none. */
export const unstatedEnvironment = (): Environment => ({ platform: process.platform, node: null, packageManager: null });

/**
 * The environment and the check recipe the repository stated at the commit the work started from.
 * @param codeHost the code host's reads
 * @param repository the repository, as `owner/name`
 * @param sha the pre-work commit
 */
export function recipeAt(codeHost: PastCodeHost, repository: string, sha: string): Recipe {
  const fileAt: ReadFile = (path) => codeHost.fileAt(repository, path, sha);
  const manifest = JSON.parse(fileAt("package.json") ?? "{}") as Manifest;
  const environment = { platform: process.platform, node: manifest.engines?.node ?? null, packageManager: manifest.packageManager ?? null };
  return { environment, check: checkOf(manifest, fileAt, sha) };
}

/**
 * The check of the commit `sha` whose manifest lists `scripts`, for a repository whose package manager is known: stated as `packageManager`, or shown by the lockfile `fileAt` finds. A command is never guessed.
 */
function checkOf({ scripts = {}, packageManager }: Manifest, fileAt: ReadFile, sha: string): CheckRecipe | null {
  const chosen = checkScriptOf({ scripts, packageManager }, fileAt);
  return chosen === null ? null : { command: `${chosen.install} && ${chosen.run}`, from: `package.json's "${chosen.script}" script at ${sha}` };
}

/** The check script that a `package.json` states in `scripts` and how its package manager, named by `packageManager` or shown by the lockfile `fileAt` finds, installs and runs it; null when there is no such script or the manager is not known. */
export function checkScriptOf({ scripts = {}, packageManager }: Manifest, fileAt: ReadFile): CheckScript | null {
  const script = ["check:changed", "test"].find((name) => scripts[name] !== undefined);
  if (script === undefined) return null;
  const manager = MANAGERS.find(({ name, lockfile }) => (packageManager === undefined ? fileAt(lockfile) !== null : packageManager.startsWith(`${name}@`)));
  return manager === undefined ? null : { script, install: manager.install, run: `${manager.name} run ${script}` };
}
