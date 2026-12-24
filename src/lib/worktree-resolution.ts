/**
 * COPIED FROM `@hey-proxie/toolchain/lib/worktree-resolution` at 0.18.1 (first copied from `packages/guards/src/worktree-resolution.ts` at f3b5c5f59, #2658, child 3g of #69; ADR 0040, decision 4): the tick's own copy.
 * The tick runs `work-gate.ts`, `work-tick.ts` and `wake.ts` before any install, so this file may import only what it imports now.
 * The original ships compiled in the toolchain, so the two are never compared by text.
 * COMPARED IN `src/packaging/bootstrap-copies-match-toolchain.test.ts` (agent-org#715): by exported names and by behaviour, against the toolchain version `package.json` declares. org-health reads that test before it calls this pair compared.
 * ==== end of copy header ====
 */
// @ts-check
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";

/**
 * NOTHING_LINKED must not be folded into OWN_PACKAGES: a tree with no node_modules is a different fact, and only own packages license a suite run.
 */
export const RESOLUTION = Object.freeze({
  OWN_PACKAGES: "own-packages",
  OTHER_CHECKOUT: "other-checkout",
  STALE_COPY: "stale-copy",
  NOTHING_LINKED: "nothing-linked",
});

/**
 * Worst first: one package reading another checkout or a copy is enough to falsify a run. OTHER_CHECKOUT outranks STALE_COPY because it names the checkout, which the reader can act on in one line.
 */
const SEVERITY = [RESOLUTION.OTHER_CHECKOUT, RESOLUTION.STALE_COPY, RESOLUTION.OWN_PACKAGES];

type ResolutionDeps = { scope?: string; exists?: typeof existsSync; list?: typeof readdirSync; realpath?: typeof realpathSync; };

/** The one named way past `suiteStartVerdict`'s refusal, so a deliberate run against another checkout is possible and loud. */
export const OVERRIDE_ENV = "TOOLCHAIN_ALLOW_FOREIGN_RESOLUTION";

/** The kinds a suite must not start under: both read a source that is not this branch's. */
const REFUSED_KINDS: string[] = [RESOLUTION.OTHER_CHECKOUT, RESOLUTION.STALE_COPY];

/**
 * A suite run in a tree that reads another checkout or a frozen copy measures that code, so the refusal sits where the measurement starts. A tree with nothing linked proceeds, since refusing would bury the runner's own message under a wrong diagnosis.
 * @param worktree the tree the suite is about to start in
 * @param given the environment the override is read from, and the resolution's scope and filesystem calls
 * @param given.env the environment the override is read from
 */
export function suiteStartVerdict(worktree: string, { env = process.env, ...deps }: ResolutionDeps & { env?: Record<string, string | undefined>; } = {}): { action: "refuse" | "warn" | "proceed"; line: string | null; } {
  const result = worktreeResolution(worktree, deps);
  if (!REFUSED_KINDS.includes(result.kind)) return { action: "proceed", line: null };
  const line = resolutionLine(worktree, result);
  if (env[OVERRIDE_ENV] === "1") return { action: "warn", line: `${line} (${OVERRIDE_ENV}=1: running anyway)` };
  return { action: "refuse", line: `${line} Set ${OVERRIDE_ENV}=1 to run here anyway, knowing what it measures.` };
}

export function worktreeResolution(worktree: string, deps: ResolutionDeps = {}): { kind: string; scope: string; entries: ReturnType<typeof resolvedScopeEntries>; checkouts: string[]; } {
  const scope = rootScope(worktree, deps.scope);
  const entries = resolvedScopeEntries(worktree, { ...deps, scope });
  const kinds = new Set(entries.map((e) => e.kind));
  const kind = SEVERITY.find((k) => kinds.has(k)) ?? RESOLUTION.NOTHING_LINKED;
  const checkouts = [...new Set(entries.map((e) => e.checkout).filter((c) => c !== null))].sort();
  return { kind, scope, entries, checkouts };
}

/**
 * It throws for an unscoped root with no option, because a helper that matched nothing would pass a repository it never looked at.
 * @param root the worktree whose package.json names the scope
 * @param scope the scope given as an option, when there is one
 */
function rootScope(root: string, scope?: string): string {
  if (scope !== undefined) return scope;
  const name = (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { name?: unknown }).name;
  const found = typeof name === "string" ? /^(@[^/]+)\//.exec(name)?.[1] : undefined;
  if (found === undefined) throw new Error("worktree-resolution needs `scope`: the root package.json name has none");
  return found;
}

export function resolvedScopeEntries(worktree: string, { scope, exists = existsSync, list = readdirSync, realpath = realpathSync }: ResolutionDeps = {}): Array<{ name: string; kind: string; resolved: string | null; checkout: string | null; }> {
  const scopeDir = join(worktree, "node_modules", rootScope(worktree, scope));
  if (!exists(scopeDir)) return [];
  const realWorktree = realOrNull(worktree, { realpath }) ?? worktree;
  return list(scopeDir).sort().map((name) => {
    const resolved = realOrNull(join(scopeDir, name), { realpath });
    if (resolved === null) return { name, kind: RESOLUTION.NOTHING_LINKED, resolved: null, checkout: null };
    return { name, resolved, ...classifyResolvedPath(realWorktree, resolved) };
  });
}

/**
 * A dangling link is not an error: a hybrid node_modules keeps links to packages this branch deleted, and throwing would hide the report in the tree most likely to need it. Null is an absence, not a swallowed failure, and the caller reports it as nothing-linked.
 * @param path the link to resolve
 * @param given the realpath call, injectable
 * @param given.realpath the realpath call used to resolve the link
 */
function realOrNull(path: string, { realpath = realpathSync }: { realpath?: typeof realpathSync; } = {}): string | null {
  try {
    return realpath(path);
  } catch {
    return null;
  }
}

/**
 * node_modules is asked before containment, because a copy under the tree's own node_modules is inside the tree yet is not its source. Trees that predate pnpm still carry the symlink, so this classifier stays.
 * @param realWorktree the worktree's own real path
 * @param resolved the real path a link resolves to
 */
export function classifyResolvedPath(realWorktree: string, resolved: string): { kind: string; checkout: string | null; } {
  if (isUnder(resolved, join(realWorktree, "node_modules"))) return { kind: RESOLUTION.STALE_COPY, checkout: null };
  if (isUnder(resolved, join(realWorktree, "packages"))) return { kind: RESOLUTION.OWN_PACKAGES, checkout: null };
  return { kind: RESOLUTION.OTHER_CHECKOUT, checkout: checkoutOf(resolved) };
}

function checkoutOf(resolved: string): string {
  for (const marker of ["/packages/", "/node_modules/"]) {
    const at = resolved.indexOf(marker);
    if (at !== -1) return resolved.slice(0, at);
  }
  return resolved;
}

/**
 * Never a bare startsWith, which would match `packages-old` against `packages`.
 * @param path the path to test
 * @param prefix the directory it must sit under
 */
function isUnder(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}

export function resolutionLine(worktree: string, { kind, scope, entries, checkouts }: ReturnType<typeof worktreeResolution>): string {
  if (kind === RESOLUTION.NOTHING_LINKED) {
    return nothingLinkedLine(worktree, scope);
  }
  if (kind === RESOLUTION.OWN_PACKAGES) {
    return ownPackagesLine(worktree, scope, entries);
  }
  if (kind === RESOLUTION.STALE_COPY) {
    return staleCopyLine(worktree, scope, entries);
  }
  return otherCheckoutLine(worktree, { scope, entries, checkouts });
}

function nothingLinkedLine(worktree: string, scope: string): string {
  return `${worktree}: no ${scope}/* resolve here -- node_modules is absent or empty of them. Not "safe": `
    + "nothing has been measured. `pnpm install --frozen-lockfile` gives this tree its own (`corepack pnpm "
    + "install --frozen-lockfile` if pnpm is not on PATH); a symlink to the primary's node_modules would make "
    + "it read the PRIMARY's packages instead, and pnpm refuses to install through one.";
}

function ownPackagesLine(worktree: string, scope: string, entries: ReturnType<typeof resolvedScopeEntries>): string {
  return `${worktree}: all ${entries.length} ${scope}/* resolve to this worktree's own packages/ -- a suite run here `
    + "measures this branch. Cross-package imports still read `dist/`, so `npm run build` after a source edit.";
}

function staleCopyLine(worktree: string, scope: string, entries: ReturnType<typeof resolvedScopeEntries>): string {
  return `${worktree}: ${countOf(entries, RESOLUTION.STALE_COPY)} of ${entries.length} ${scope}/* resolve to a COPY under `
    + "this tree's own node_modules/, not to its packages/. Inside the worktree and still not its source: a "
    + "run here measures whenever that copy was installed. Remove node_modules and run "
    + "`pnpm install --frozen-lockfile`, which links " + scope + "/* to this tree's packages/.";
}

/**
 * The outside case names the checkouts being read, because that is the fact that ends the reader's investigation.
 * @param worktree the tree being reported on
 * @param given the answer for the tree, of which these fields are used
 * @param given.scope the scope its links sit under
 * @param given.entries the links counted, with what each resolved to
 * @param given.checkouts the checkouts being read
 */
function otherCheckoutLine(worktree: string, { scope, entries, checkouts }: Pick<ReturnType<typeof worktreeResolution>, "scope" | "entries" | "checkouts">): string {
  return `${worktree}: ${countOf(entries, RESOLUTION.OTHER_CHECKOUT)} of ${entries.length} ${scope}/* resolve OUTSIDE this `
    + `worktree, to ${checkouts.join(", ")} -- a suite run here measures that checkout and not this branch. `
    + "That is how 7,253 passed at a head CI was failing (#2181). If node_modules is itself a symlink, "
    + "`rm node_modules` (the link: no trailing slash, no -r) and run `pnpm install --frozen-lockfile`, which "
    + "links " + scope + "/* to this tree's packages/.";
}

function countOf(entries: Array<{ kind: string; }>, kind: string): number {
  return entries.filter((e) => e.kind === kind).length;
}
