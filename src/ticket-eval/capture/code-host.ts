/**
 * What `capture` makes of the code host's answers: the ticket's pull requests, its later fixes and the check recipe of the commit the work started from.
 */
import type { CheckRecipe, Environment, LaterFix, Manifest, PastCodeHost, Pull, Recipe } from "./case.types.ts";

const PULL_URL = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)$/;
/** What atomaut's own check is, for a repository that has one (`AGENTS.md`). */
const CHECK_CHANGED = "pnpm install --frozen-lockfile && pnpm run check:changed";
const TEST = "pnpm install --frozen-lockfile && pnpm test";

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
 * The commits made after the merge that name the ticket, as a later fix of it does.
 * @param codeHost the code host's reads
 * @param merged the ticket's first merged pull request
 * @param key the ticket's key
 */
export function laterFixes(codeHost: PastCodeHost, merged: Pull, key: string): LaterFix[] {
  return codeHost.commitsNaming(merged.repository, key).filter(({ at }) => Date.parse(at) > Date.parse(String(merged.mergedAt)));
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
  const text = codeHost.manifestAt(repository, sha);
  const manifest = (text === null ? {} : JSON.parse(text)) as Manifest;
  const environment = { platform: process.platform, node: manifest.engines?.node ?? null, packageManager: manifest.packageManager ?? null };
  return { environment, check: checkOf(manifest, sha) };
}

function checkOf({ scripts = {} }: Manifest, sha: string): CheckRecipe | null {
  const script = ["check:changed", "test"].find((name) => scripts[name] !== undefined);
  return script === undefined ? null : { command: script === "test" ? TEST : CHECK_CHANGED, from: `package.json's "${script}" script at ${sha}` };
}
