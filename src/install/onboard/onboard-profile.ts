import { isAbsolute, join } from "node:path";
import type { ProviderBlock } from "../../plugins/concerns.ts";
import type { Catalog } from "../../plugins/manifest.ts";
import { defaultCatalog } from "../../plugins/registry.ts";
import { choosable } from "../../ticket-mode/providers/providers.ts";
import { agentOrgHome } from "../paths.ts";
import type { Env } from "../paths.types.ts";

/** A profile keeps schema 1 and its block shape, so one saved before still reads. */
export const PROFILE_SCHEMA = 1;

/** A provider's block as the profile holds it: its provider's name, and its settings beside it. */
export type ProfileBlock = Readonly<{ provider: string } & Record<string, unknown>>;

/** The reviewer App a profile names: its slug as its page on GitHub names it, its id, and the installation the key mints tokens for. */
export type ReviewerApp = Readonly<{ slug: string; appId: number; installationId: number }>;

/** A repository a worker can choose from: its clone's name, its GitHub `owner/repo` (to clone it when it is missing), and where its checkout is. */
export type ProfileRepo = Readonly<{ name: string; remote?: string; path: string }>;

/**
 * The answers a person gives, as the profile file holds them. It is plain JSON with no secret in it: the Linear key and the reviewer App's key are asked for, or read from where the OS keeps them. It is copyable to another machine, and it is never shipped in this repository.
 */
export type Profile = Readonly<{
  schema: typeof PROFILE_SCHEMA;
  tracker: ProfileBlock;
  codeHost: ProfileBlock;
  publish: ProfileBlock;
  reviewer: ProfileBlock;
  exposure: ProfileBlock;
  /** The conventions plugin a worker's session loads, as `name@marketplace`, and the GitHub repository its marketplace is in. */
  conventions?: Readonly<{ plugin: string; marketplace: string; prReview?: boolean }>;
  repos: readonly ProfileRepo[];
  /** The answer to whether the board may clone every other repository of the organisation by itself; absent, onboard asks at a terminal, and without one it is no. */
  cloneOrganisation?: boolean;
  /** Markdown files copied to the house notes instead of the ones atomaut ships, so an organisation's own rules travel with the profile. */
  notes?: Readonly<{ worker?: string; review?: string }>;
}>;

/** A profile that is not one onboard can use, refused by the field it names. */
export class ProfileRefusal extends Error {}

/** The keys a profile file may hold. Messaging is no profile key: it is configured in a project's `project.json`, which a ticket-only laptop has none of. */
const TOP_KEYS = ["schema", "tracker", "codeHost", "publish", "reviewer", "exposure", "conventions", "repos", "cloneOrganisation", "notes"] as const;
const PROFILE_NAME = /^[A-Za-z0-9._-]+$/;
const PLUGIN = /^[\w.-]+@[\w.-]+$/;
const REPOSITORY = /^[\w.-]+\/[\w.-]+$/;
const REPO_NAME = /^[A-Za-z0-9._-]+$/;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The profile's path: `<ATOMAUT_HOME>/profiles/<name>.json` for a name, the path itself for one with a `/` (`~` expanded).
 * @param profile the profile's name, or its path
 * @param env the environment the agent-org home is read from
 * @param home the user's home folder
 */
export function profilePathOf(profile: string, env: Env, home: string): string {
  if (!profile.includes("/")) {
    if (!PROFILE_NAME.test(profile)) throw new ProfileRefusal(`--profile ${profile}: a profile's name is letters, digits, \`.\`, \`_\` and \`-\`, or a path with a \`/\` in it`);
    return join(agentOrgHome(env, home), "profiles", `${profile}.json`);
  }
  const path = profile === "~" || profile.startsWith("~/") ? join(home, profile.slice(1)) : profile;
  if (!isAbsolute(path)) throw new ProfileRefusal(`--profile ${profile}: a profile given as a path must be an absolute path`);
  return path;
}

/**
 * The profile's text, as a person can copy it: two-space JSON, with no secret in it.
 * @param profile the profile to write
 */
export const profileText = (profile: Profile): string => `${JSON.stringify(profile, null, 2)}\n`;

/**
 * The plugins a profile's block may name: the catalog's for the block's concern (`providers.ts` names the same), and `none` where a concern may have no plugin. The list is the catalog's, not written here, so a plugin added to the registry can be named by a profile with no change to this file.
 * @param name the block whose concern is asked
 * @param catalog the plugins the registry holds
 */
const providersOf = (name: ProviderBlock, catalog: Catalog): readonly string[] => choosable(name, catalog);

/**
 * The plugins a question offers for a block, as the question words them: the catalog's, in its order, `none` last.
 * @param name the block the question is for
 * @param catalog the plugins the registry holds
 */
const choicesOf = (name: ProviderBlock, catalog: Catalog): string => providersOf(name, catalog).join(" or ");

/** The questions onboard asks when a profile is absent, with the answer each takes by default. */
export type ProfileAnswers = Readonly<{ ask: (question: string) => Promise<string> }>;

/**
 * The profile a person answers at a terminal: the team whose tickets the Pick view lists, the conventions plugin and its marketplace, the publisher, the
 * reviewer and its GitHub App's identity, the exposure. Each question says its default and takes it on an empty answer. The App's key is NOT asked here:
 * it is a secret, asked for when the host file is written. The App is asked for only when a slug is given: the verdict posts through it, and an empty slug leaves that to a later profile.
 * @param answers the questions' asker
 * @param answers.ask asks one question, with its default in brackets, and returns the answer
 * @param repos the repositories the profile lists
 * @param catalog the plugins the registry holds
 */
export async function askProfile({ ask }: ProfileAnswers, repos: readonly ProfileRepo[], catalog: Catalog = defaultCatalog()): Promise<Profile> {
  const answer = answerer(ask);
  const team = await answer("Team key whose tickets the Pick view lists, such as A11 (or \"assigned\" for only the ones assigned to you)", "assigned");
  const plugin = await answer("Conventions plugin as name@marketplace (or \"none\")", "none");
  const reviewer = await answer(`Reviewer: ${choicesOf("reviewer", catalog)}`, "atomic");
  const publisher = await askPublisher(answer);
  const exposure = await answer(`Exposure: ${choicesOf("exposure", catalog)}`, "local");
  const reviewerApp = reviewer === "atomic" ? await askReviewerApp(answer) : undefined;
  const conventions = plugin === "none" ? undefined : await askConventions(answer, plugin);
  return profileOfAnswers({ team, publisher, reviewer, exposure, reviewerApp, conventions, repos }, catalog);
}

type Answer = (question: string, fallback: string) => Promise<string>;

function answerer(ask: ProfileAnswers["ask"]): Answer {
  return async (question, fallback) => {
    const text = (await ask(`${question} [${fallback}]: `)).trim();
    return text === "" ? fallback : text;
  };
}

async function askPublisher(answer: Answer): Promise<string> {
  const publisher = await answer("Publisher: none", "none");
  if (publisher !== "none") throw new ProfileRefusal("publish: onboard asks only for none; a Slack publisher is written into the profile file by hand, with its run");
  return publisher;
}

async function askReviewerApp(answer: Answer): Promise<ReviewerApp | undefined> {
  const slug = await answer("The reviewer's GitHub App slug, as its page on GitHub names it (or an empty line to set it later)", "");
  if (slug === "") return undefined;
  return {
    slug,
    appId: Number(await answer("The reviewer's GitHub App id", "0")),
    installationId: Number(await answer("The reviewer's App installation id", "0")),
  };
}

async function askConventions(answer: Answer, plugin: string): Promise<Readonly<{ plugin: string; marketplace: string }>> {
  return {
    plugin,
    marketplace: await answer(`The GitHub repository of the marketplace ${plugin.split("@")[1] ?? ""}, as owner/repo`, ""),
  };
}

type Answered = Readonly<{
  team: string;
  publisher: string;
  reviewer: string;
  exposure: string;
  reviewerApp: ReviewerApp | undefined;
  conventions: Profile["conventions"];
  repos: readonly ProfileRepo[];
}>;

function profileOfAnswers({ team, publisher, reviewer, exposure, reviewerApp, conventions, repos }: Answered, catalog: Catalog): Profile {
  return parseProfile(JSON.stringify({
    schema: PROFILE_SCHEMA,
    tracker: { provider: "linear", ...(team === "assigned" ? {} : { pick: { team } }) },
    codeHost: { provider: "github", ...(reviewerApp === undefined ? {} : { reviewerApp }) },
    publish: { provider: publisher },
    reviewer: { provider: reviewer },
    exposure: { provider: exposure },
    ...(conventions === undefined ? {} : { conventions }),
    repos,
  }), catalog);
}

/**
 * The profile, from its text. Refused by the field it names: an unknown key, a provider that is not one of its concern's, and a repository with no
 * name or path. PURE: the caller reads the file, and names it in the refusal it prints.
 * @param text the profile's JSON text
 * @param catalog the plugins the registry holds, by concern
 */
export function parseProfile(text: string, catalog: Catalog = defaultCatalog()): Profile {
  const parsed = topLevelOf(text);
  return {
    schema: PROFILE_SCHEMA,
    ...providerBlocksIn(parsed, catalog),
    ...(parsed.conventions === undefined ? {} : { conventions: conventionsOf(parsed.conventions) }),
    repos: parsed.repos.map(repoOf),
    ...cloneAnswerOf(parsed.cloneOrganisation),
    ...(parsed.notes === undefined ? {} : { notes: notesOf(parsed.notes) }),
  };
}

function topLevelOf(text: string): Record<string, unknown> & { repos: unknown[] } {
  const parsed = parsedJson(text);
  if (!isObject(parsed)) throw new ProfileRefusal("must be a JSON object");
  refuseUnknownKeys(parsed);
  if (parsed.schema !== PROFILE_SCHEMA) throw new ProfileRefusal(`schema must be ${PROFILE_SCHEMA}, the one this release reads`);
  const { repos } = parsed;
  if (!Array.isArray(repos) || repos.length === 0) throw new ProfileRefusal("repos must list at least one repository, as { \"name\", \"remote\", \"path\" }");
  return { ...parsed, repos };
}

function refuseUnknownKeys(parsed: Record<string, unknown>): void {
  for (const key of Object.keys(parsed)) {
    if (!(TOP_KEYS as readonly string[]).includes(key)) throw new ProfileRefusal(`${key} is not a profile key: the keys are ${TOP_KEYS.join(", ")}`);
  }
}

function providerBlocksIn(parsed: Record<string, unknown>, catalog: Catalog): Pick<Profile, "tracker" | "codeHost" | "publish" | "reviewer" | "exposure"> {
  return {
    tracker: block(parsed.tracker, "tracker", providersOf("tracker", catalog)),
    codeHost: codeHostOf(parsed.codeHost, catalog),
    publish: block(parsed.publish, "publish", providersOf("publish", catalog)),
    reviewer: block(parsed.reviewer, "reviewer", providersOf("reviewer", catalog)),
    exposure: block(parsed.exposure, "exposure", providersOf("exposure", catalog)),
  };
}

function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new ProfileRefusal(`is not valid JSON: ${(err as Error).message}`);
  }
}

function repoOf(value: unknown, index: number): ProfileRepo {
  const field = `repos[${index}]`;
  if (!isObject(value) || typeof value.name !== "string" || !REPO_NAME.test(value.name)) {
    throw new ProfileRefusal(`${field}.name is a clone's name: letters, digits, \`.\`, \`_\` and \`-\``);
  }
  if (typeof value.path !== "string" || value.path === "") throw new ProfileRefusal(`${field}.path is the checkout's path, such as "~/repos/<dir>"`);
  const remoteRefused = value.remote !== undefined && (typeof value.remote !== "string" || !REPOSITORY.test(value.remote));
  if (remoteRefused) {
    throw new ProfileRefusal(`${field}.remote is the repository as owner/repo, such as "<owner>/<repo>"`);
  }
  return { name: value.name, path: value.path, ...(typeof value.remote === "string" ? { remote: value.remote } : {}) };
}

function block(value: unknown, field: string, providers: readonly string[]): ProfileBlock {
  if (!isObject(value)) throw new ProfileRefusal(`${field} must be an object with a provider, such as { "provider": "${providers[0]}" }`);
  if (typeof value.provider !== "string" || !providers.includes(value.provider)) {
    throw new ProfileRefusal(`${field}.provider must be one of ${providers.map((name) => `"${name}"`).join(", ")}, not ${JSON.stringify(value.provider)}`);
  }
  return value as ProfileBlock;
}

/**
 * The code host's block, with its reviewer App checked when it names one.
 * @param value the code host's block as the profile file holds it
 * @param catalog the plugins the registry holds
 */
function codeHostOf(value: unknown, catalog: Catalog): ProfileBlock {
  const checked = block(value, "codeHost", providersOf("codeHost", catalog));
  reviewerAppOf(checked.reviewerApp);
  return checked;
}

function reviewerAppOf(value: unknown): ReviewerApp | undefined {
  if (value === undefined) return undefined;
  const at = "codeHost.reviewerApp";
  if (!isObject(value) || typeof value.slug !== "string" || value.slug === "") throw new ProfileRefusal(`${at}.slug is the App's slug, as its page on GitHub names it`);
  for (const key of ["appId", "installationId"] as const) {
    if (!Number.isInteger(value[key]) || (value[key] as number) <= 0) throw new ProfileRefusal(`${at}.${key} is the id GitHub issued: a positive whole number`);
  }
  return { slug: value.slug, appId: value.appId as number, installationId: value.installationId as number };
}

function conventionsOf(value: unknown): Profile["conventions"] {
  if (value === undefined) return undefined;
  if (!isObject(value) || typeof value.plugin !== "string" || !PLUGIN.test(value.plugin)) {
    throw new ProfileRefusal("conventions.plugin is the plugin as name@marketplace, such as \"<name>@<marketplace>\"");
  }
  if (typeof value.marketplace !== "string" || !REPOSITORY.test(value.marketplace)) {
    throw new ProfileRefusal("conventions.marketplace is the GitHub repository the plugin's marketplace is in, as owner/repo");
  }
  if (value.prReview !== undefined && typeof value.prReview !== "boolean") throw new ProfileRefusal("conventions.prReview must be true or false");
  return { plugin: value.plugin, marketplace: value.marketplace, ...(value.prReview === undefined ? {} : { prReview: value.prReview }) };
}

function cloneAnswerOf(value: unknown): Pick<Profile, "cloneOrganisation"> {
  if (value === undefined) return {};
  if (typeof value !== "boolean") throw new ProfileRefusal("cloneOrganisation must be true or false");
  return { cloneOrganisation: value };
}

function notesOf(value: unknown): Profile["notes"] {
  if (value === undefined) return undefined;
  if (!isObject(value)) throw new ProfileRefusal("notes must be an object of the markdown files it copies, such as { \"worker\": \"<path>\" }");
  for (const [key, path] of Object.entries(value)) {
    if (key !== "worker" && key !== "review") throw new ProfileRefusal(`notes.${key} is not a note: the notes are worker and review`);
    if (typeof path !== "string" || !isAbsolute(path)) throw new ProfileRefusal(`notes.${key} must be an absolute path`);
  }
  return value as Profile["notes"];
}

/**
 * The provider blocks a profile names, as the host file holds them, and the two keys that sit beside them: `pick` (under `tickets`) and the reviewer App's
 * identity. A profile's block is copied as it is, so the host reader checks each setting under the name the profile wrote; a plugin's own defaults (a tailscale
 * exposure's ports) are written by that plugin's onboard step. What onboard adds is what the profile cannot hold: the key's place and the App's key file. PURE.
 * @param profile the profile whose blocks are read
 */
export function providerBlocksOf(profile: Profile): Readonly<{
  tracker: Record<string, unknown>; codeHost: Record<string, unknown>; publish: Record<string, unknown>; reviewer: Record<string, unknown>; exposure: Record<string, unknown>;
  pick: unknown; reviewerApp: ReviewerApp | undefined;
}> {
  const { pick, ...tracker } = profile.tracker;
  const { reviewerApp, ...codeHost } = profile.codeHost;
  return { tracker, codeHost, publish: profile.publish, reviewer: profile.reviewer, exposure: profile.exposure, pick, reviewerApp: reviewerApp as ReviewerApp | undefined };
}
