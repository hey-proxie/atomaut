/**
 * Split out of `src/project-config.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: ABSENT_ROUTING, DoraRelease, DoraRepository, FALLBACK_ROUTES, HOST_DECLARATION, HOST_ENV, HomeProject, LeakPattern, PROJECT_DECLARATION_PATH, ProjectDeclarationRefusal, REPO_PATTERN, ROUTES, RouteGuidance, RouteName, RoutingDeclaration, RoutingQuestion, SUPPORTED_SCHEMA, checkRepo, hostDeclaringClone, isInstalled, isObject, isTicketOnlyHost, nonEmptyStrings, oneFolder, readAdopterDocs, readReleasablePaths, readThreshold, readVetoThreshold, requiredField, toolRepoIn. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { sandboxGitEnv } from "./lib/git-env.ts";
import { hasTicketOnlyShape } from "./ticket-mode/ticket-only-shape.ts";

export const PROJECT_DECLARATION_PATH = ".agent-org/project.json";

/** The only `schema` this reader understands. An unknown one REFUSES: it is the one version coupling (ADR 0040, decision 3). */
export const SUPPORTED_SCHEMA = 1;

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/**
 * one thing this project's public prose must never carry: the name a refusal quotes, and a regular expression's SOURCE (no slashes, no flags)
 */
export type LeakPattern = { name: string, pattern: string };

/**
 * where a repository's releases are read: a published npm version (the registry's `time` map), or a `v*` tag with a GitHub Release
 */
export type DoraRelease = { kind: "npm", package: string } | { kind: "tag" };

/**
 * one repository the daily DORA reading covers (`dora.ts`). `adopterFacing` (#4378) is `false` for a repository whose releasable change reaches no outside adopter (the org's own
 * tooling): the PRIMARY milestone's rule reads it, and nothing else does. ABSENT means `true` and is not filled in, so a declaration that never names it reads exactly as before.
 * `adopterDocs` (a11ign/a11ign#4084) lists path prefixes an outside adopter READS but that ship no code (`README.md`, `docs/try-it.md`): they count as adopter-facing for the PRIMARY milestone and for
 * nothing else. It is NOT a second `releasablePaths`: the releasable-change decision (`dora.ts`, `release-behind-main.ts`) and the 60% product share never read it. ABSENT stays absent.
 */
export type DoraRepository = { repo: string, release: DoraRelease, releasablePaths: string[], adopterFacing?: boolean, adopterDocs?: string[] };

/**
 * #4904: THE ENGINEER ROUTES, cheapest first, as `<model>/<effort>`. The ROUTER (`engineer-route.ts`) owns what each one starts; this list is what a declaration may NAME, so a typo is
 * refused at load rather than found as a route nothing can build. It lives here because the reader is a leaf and the router imports it, never the other way.
 */
export const ROUTES = Object.freeze(["haiku/high", "sonnet/medium", "sonnet/high"] as const);

export type RouteName = (typeof ROUTES)[number];

/** The two routes the deterministic fallback (the Region's file count) can take. A declaration that leaves either out has a fallback that cannot be taken, and is refused. */
export const FALLBACK_ROUTES: readonly RouteName[] = Object.freeze(["sonnet/medium", "sonnet/high"]);

/** What the router tells the provider about one route (TypeSafe's Choice option: `what`, `not_for`, signals and examples). Strings only: the router adds the structure. */
export type RouteGuidance = { what: string, signals: string[], notFor: string, examples: string[] };

/** `choice` asks the provider ONE question whose options are the routes; `traits` asks the four questions and composes them (today's rule). */
export type RoutingQuestion = "choice" | "traits";

export type RoutingDeclaration = {
  question: RoutingQuestion,
  routes: RouteName[],
  /** Guidance this project WRITES for a route; a route with none uses the router's own. */
  guidance: Partial<Record<RouteName, RouteGuidance>>,
  /** A pick CHEAPER than the fallback stands at this probability or more... */
  cheaperMinP: number,
  /** ...and one DEARER than the fallback needs this one. A cheap pick is the cheaper one to be wrong about, because a wrong Haiku start moves up one rung (#4630). */
  dearerMinP: number,
  /** The P a Sonnet pick must reach to veto Haiku on a Tests-first row (a11ign#5110). Read between 0.5 and 0.99: under 0.5 the veto is the default, and above 0.99 it is one in name only. */
  sonnetVetoMinP: number,
};

/** What an ABSENT `routing` block reads as (#4904): every route, the four questions composed by hand thresholds, and the chairman's two acceptance thresholds for when `choice` is set. */
export const ABSENT_ROUTING: Readonly<RoutingDeclaration> = Object.freeze({ question: "traits", routes: [...ROUTES], guidance: {}, cheaperMinP: 0.5, dearerMinP: 0.7, sonnetVetoMinP: 0.7 });

/** A refusal that carries the field it is about, so a caller (and a test) can tell WHICH rule fired and not merely that one did. */
export class ProjectDeclarationRefusal extends Error {
  field: string;
  /** @param field @param {string} reason @param {string} source @param {{ cause?: unknown }} [options] */
  constructor(field: string, reason: string, source: string, options?: { cause?: unknown; }) {
    super(`${source}: field \`${field}\` REFUSED: ${reason}. Nothing is defaulted to another project's value.`, options);
    this.name = "ProjectDeclarationRefusal";
    this.field = field;
  }
}

/**
 * The variable that names the host file. `host-config.ts` owns it (`HOST_CONFIG_ENV`) and imports THIS module, so this one
 * cannot import it back: the name is written here too, and `standalone-candidate.test.ts` pins that the two agree.
 */
export const HOST_ENV = "ATOMAUT_HOST";

/**
 * Is the tool running from a package manager's `node_modules`? That is the INSTALLED layout (`pnpm add -D github:a11ign/agent-org#...`), and the
 * only one whose directory says nothing about the project: pnpm links the package from a store path
 * (`<project>/node_modules/.pnpm/agent-org@<hash>/node_modules/agent-org/src`), so `src` up three is a directory inside the store. Read off the
 * path and not off a flag, because a flag is one more thing a unit could forget to set.
 * @param toolDir the directory the tool's modules are in @returns {boolean}
 */
export const isInstalled = (toolDir: string): boolean => toolDir.split(sep).includes("node_modules");

/** The host declaration's path inside a checkout. `host-config.ts` imports this module, so it cannot be imported back; the project-config test pins this to `host-config.ts`'s `HOST_DECLARATION_PATH`. */
export const HOST_DECLARATION = ".agent-org/host.json";

/**
 * The two folders of the project the tool serves (HEY-2): `checkout`, the repository its work is done in, and `settings`, the root its `.agent-org/`
 * settings are read from. They are one folder unless the host file's primary project names `settings` apart from its `checkout` (settings kept on
 * the person's machine, `~/.atomaut/projects/<id>/` by convention); every layout without a host file has one folder, as before.
 */
export type HomeProject = { checkout: string, settings: string };

/** A project whose settings sit inside its `checkout`, as every project's did before HEY-2. */
export const oneFolder = (checkout: string): HomeProject => ({ checkout, settings: checkout });

/**
 * The host declaration whose `clones` map names THIS repository's checkout, or `null` (#1433). It is read only to NAME the file: nothing is resolved from
 * it, so the refusal stays a refusal and no project is defaulted. The checkout is the repository's main clone, which a linked worktree's git common
 * directory names; the declarations are the `.agent-org/host.json` files beside that clone (the layout the tool serves). A file that cannot be read, or
 * that names no clone of this one, is skipped, so an absent answer is a refusal without the hint and never a guess.
 * @param cwd @returns {string | null}
 */
export function hostDeclaringClone(cwd: string): string | null {
  let clone: string;
  try {
    const common = execFileSync("git", ["rev-parse", "--git-common-dir"], { cwd, encoding: "utf8", env: sandboxGitEnv(), stdio: ["ignore", "pipe", "pipe"] }).trim();
    clone = dirname(resolve(cwd, common));
  } catch {
    return null;
  }
  let siblings: string[];
  try {
    siblings = readdirSync(dirname(clone)).sort();
  } catch {
    return null;
  }
  for (const name of siblings) {
    let clones: unknown;
    try {
      clones = JSON.parse(readFileSync(join(dirname(clone), name, HOST_DECLARATION), "utf8")).clones;
    } catch {
      continue;
    }
    if (isObject(clones) && Object.values(clones).some((path) => typeof path === "string" && resolve(path) === clone)) return join(dirname(clone), name, HOST_DECLARATION);
  }
  return null;
}

/** @param value @returns {value is Record<string, unknown>} */
export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Is the host file a ticket-only host's? A machine that runs only the ticket board keeps `clones` and `tickets` in its host file, with no project,
 * board or tracker rows: a `tickets` block, no `primary`, and no projects (`projects` absent or empty). The file's shape alone decides, in every run
 * and every command (HEY-101): `update`'s host install step and `messaging:listen` are no ticket run, and are as valid on this host as `ticket:*`.
 * A file that names a `primary`, or names projects without one (a row-mode file that lost its `primary`), still resolves its primary checkout and
 * refuses as before.
 * @param hostPath @returns {boolean}
 */
export function isTicketOnlyHost(hostPath: string): boolean {
  try {
    return hasTicketOnlyShape(JSON.parse(readFileSync(hostPath, "utf8")));
  } catch (error) {
    void error; // an unreadable host file is `primaryCheckout`'s refusal to name
    return false;
  }
}

/**
 * The tool's own repository as `entries` (a declaration's `tracker` or `code` list) declare it under the key `agent-org`, or null when they do not: a project without that entry, or a ticket-only run, whose one
 * entry is blank (HEY-8). A caller does nothing with null, and never puts another project's repository in its place. The list is an argument, so an operation given a declaration reads that one and no other.
 */
export function toolRepoIn(entries: readonly { key: string; repo: string }[]): string | null {
  const repo = entries.find((entry) => entry.key === "agent-org")?.repo;
  return repo === undefined || repo === "" ? null : repo;
}

/** @param field @param {string} repo @param {string} source */
export function checkRepo(field: string, repo: string, source: string) {
  if (!REPO_PATTERN.test(repo)) throw new ProjectDeclarationRefusal(field, `\`${repo}\` is not \`owner/name\``, source);
}

/**
 * a11ign/a11ign#4084: `adopterDocs` when the entry names it: a non-empty list of non-empty path prefixes, refused on an entry declared `adopterFacing: false` (a tooling repository's documents reach no
 * outside adopter, so naming them is a contradiction and not an override). Absent stays absent, so nothing that does not name it changes.
 * @param entry @param {string} at @param {string} source @returns {{ adopterDocs?: string[] }}
 */
export function readAdopterDocs(entry: Record<string, unknown>, at: string, source: string): { adopterDocs?: string[]; } {
  if (!Object.hasOwn(entry, "adopterDocs")) return {};
  const paths = entry.adopterDocs;
  const isMalformedPaths = !Array.isArray(paths) || paths.length === 0 || paths.some((path) => typeof path !== "string" || path === "");
  if (isMalformedPaths) {
    throw new ProjectDeclarationRefusal(`${at}.adopterDocs`, "it must be a non-empty list of path prefixes an outside adopter reads", source);
  }
  if (entry.adopterFacing === false) {
    throw new ProjectDeclarationRefusal(`${at}.adopterDocs`, "the repository is declared `adopterFacing: false`, so its documents reach no outside adopter and cannot be declared as ones an adopter reads", source);
  }
  return { adopterDocs: paths };
}

/** @param entry @param {string} at @param {string} source @returns {string[]} */
export function readReleasablePaths(entry: Record<string, unknown>, at: string, source: string): string[] {
  const paths = requiredField(entry, "releasablePaths", `${at}.`, source);
  const isMalformedPaths = !Array.isArray(paths) || paths.length === 0 || paths.some((path) => typeof path !== "string" || path === "");
  if (isMalformedPaths) {
    throw new ProjectDeclarationRefusal(`${at}.releasablePaths`, "it must be a non-empty list of path prefixes (a pull request touching none of them is not a releasable change)", source);
  }
  return paths;
}

/**
 * @param holder @param {string} name @param {string} path @param {string} source
 * @returns
 */
export function requiredField(holder: Record<string, unknown>, name: string, path: string, source: string): unknown {
  if (!Object.hasOwn(holder, name)) throw new ProjectDeclarationRefusal(`${path}${name}`, "it is missing", source);
  return holder[name];
}

/** The veto's bar is read only between 0.5 and 0.99 (a11ign#5110): outside it the field names itself, so a typo cannot silently flip Haiku's default. */
export function readVetoThreshold(block: Record<string, unknown>, source: string): number {
  if (!Object.hasOwn(block, "sonnetVetoMinP")) return ABSENT_ROUTING.sonnetVetoMinP;
  const value = block.sonnetVetoMinP;
  const probabilityRefused = typeof value !== "number" || !(value >= 0.5 && value <= 0.99);
  if (probabilityRefused) throw new ProjectDeclarationRefusal("routing.sonnetVetoMinP", `it must be a probability from 0.5 to 0.99, not ${JSON.stringify(value)}`, source);
  return value;
}

export function readThreshold(block: Record<string, unknown>, name: "cheaperMinP" | "dearerMinP", source: string): number {
  if (!Object.hasOwn(block, name)) return ABSENT_ROUTING[name];
  const value = block[name];
  const probabilityRefused = typeof value !== "number" || !(value > 0 && value <= 1);
  if (probabilityRefused) throw new ProjectDeclarationRefusal(`routing.${name}`, `it must be a probability above 0 and at most 1, not ${JSON.stringify(value)}`, source);
  return value;
}

/** A list of non-empty strings with at least one entry, or the refusal naming `field`. */
export function nonEmptyStrings(value: unknown, field: string, source: string): string[] {
  const isMalformedList = !Array.isArray(value) || value.length === 0 || value.some((entry) => typeof entry !== "string" || entry === "");
  if (isMalformedList) {
    throw new ProjectDeclarationRefusal(field, "it must be a non-empty list of non-empty strings", source);
  }
  return value;
}
