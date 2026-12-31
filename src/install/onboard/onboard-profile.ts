import { isAbsolute, join } from "node:path";

import type { ProviderBlock } from "../../plugins/concerns.ts";
import type { Catalog } from "../../plugins/manifest.types.ts";
import { defaultCatalog } from "../../plugins/registry.ts";
import { choosable } from "../../ticket-mode/providers/providers.ts";
import { agentOrgHome } from "../paths.ts";
import type { Environment } from "../paths.types.ts";
import type { Answer, Answered, ConventionsAnswer, ParsedProfileText, Profile, ProfileAnswers, ProfileBlock, ProfileProviderBlocks, ProfileRepository, ReviewerApp } from "./onboard-profile.types.ts";

/** A profile keeps schema 1 and its block shape, so one saved before still reads. */
export const PROFILE_SCHEMA = 1;

/** A profile that is not one onboard can use, refused by the field it names. */
export class ProfileRefusalError extends Error {
  override name = "ProfileRefusalError";
}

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
 * @param environment the environment the agent-org home is read from
 * @param home the user's home folder
 */
export function profilePathOf(profile: string, environment: Environment, home: string): string {
  if (!profile.includes("/")) {
    if (!PROFILE_NAME.test(profile)) throw new ProfileRefusalError(`--profile ${profile}: a profile's name is letters, digits, \`.\`, \`_\` and \`-\`, or a path with a \`/\` in it`);
    return join(agentOrgHome(environment, home), "profiles", `${profile}.json`);
  }
  const path = profile === "~" || profile.startsWith("~/") ? join(home, profile.slice(1)) : profile;
  if (!isAbsolute(path)) throw new ProfileRefusalError(`--profile ${profile}: a profile given as a path must be an absolute path`);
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

/**
 * The profile a person answers at a terminal: the team whose tickets the Pick view lists, the conventions plugin and its marketplace, the publisher, the
 * reviewer and its GitHub App's identity, the exposure. Each question says its default and takes it on an empty answer. The App's key is NOT asked here:
 * it is a secret, asked for when the host file is written. The App is asked for only when a slug is given: the verdict posts through it, and an empty slug leaves that to a later profile.
 * @param answers the questions' asker
 * @param answers.ask asks one question, with its default in brackets, and returns the answer
 * @param repos the repositories the profile lists
 * @param catalog the plugins the registry holds
 */
export async function askProfile({ ask }: ProfileAnswers, repos: readonly ProfileRepository[], catalog: Catalog = defaultCatalog()): Promise<Profile> {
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

function answerer(ask: ProfileAnswers["ask"]): Answer {
  return async (question, fallback) => {
    const reply = await ask(`${question} [${fallback}]: `);
    const text = reply.trim();
    return text === "" ? fallback : text;
  };
}

async function askPublisher(answer: Answer): Promise<string> {
  const publisher = await answer("Publisher: none", "none");
  if (publisher !== "none") throw new ProfileRefusalError("publish: onboard asks only for none; a Slack publisher is written into the profile file by hand, with its run");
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

async function askConventions(answer: Answer, plugin: string): Promise<ConventionsAnswer> {
  return {
    plugin,
    marketplace: await answer(`The GitHub repository of the marketplace ${plugin.split("@", 2)[1] ?? ""}, as owner/repo`, ""),
  };
}

function profileOfAnswers({ team, publisher, reviewer, exposure, reviewerApp, conventions, repos }: Answered, catalog: Catalog): Profile {
  return parseProfile(JSON.stringify({
    schema: PROFILE_SCHEMA,
    tracker: { provider: "linear", ...(team !== "assigned" && { pick: { team } }) },
    codeHost: { provider: "github", ...(reviewerApp !== undefined && { reviewerApp }) },
    publish: { provider: publisher },
    reviewer: { provider: reviewer },
    exposure: { provider: exposure },
    ...(conventions !== undefined && { conventions }),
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
    ...(parsed.conventions !== undefined && { conventions: conventionsOf(parsed.conventions) }),
    repos: parsed.repos.map(repositoryOf),
    ...cloneAnswerOf(parsed.cloneOrganisation),
    ...(parsed.notes !== undefined && { notes: notesOf(parsed.notes) }),
  };
}

function topLevelOf(text: string): ParsedProfileText {
  const parsed = parsedJson(text);
  if (!isObject(parsed)) throw new ProfileRefusalError("must be a JSON object");
  refuseUnknownKeys(parsed);
  if (parsed.schema !== PROFILE_SCHEMA) throw new ProfileRefusalError(`schema must be ${PROFILE_SCHEMA}, the one this release reads`);
  const { repos } = parsed;
  if (!Array.isArray(repos) || repos.length === 0) throw new ProfileRefusalError("repos must list at least one repository, as { \"name\", \"remote\", \"path\" }");
  return { ...parsed, repos };
}

function refuseUnknownKeys(parsed: Record<string, unknown>): void {
  for (const key of Object.keys(parsed)) {
    if (!(TOP_KEYS as readonly string[]).includes(key)) throw new ProfileRefusalError(`${key} is not a profile key: the keys are ${TOP_KEYS.join(", ")}`);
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
  } catch (error) {
    throw new ProfileRefusalError(`is not valid JSON: ${(error as Error).message}`);
  }
}

function repositoryOf(value: unknown, index: number): ProfileRepository {
  const field = `repos[${index}]`;
  if (!isObject(value) || typeof value.name !== "string" || !REPO_NAME.test(value.name)) {
    throw new ProfileRefusalError(`${field}.name is a clone's name: letters, digits, \`.\`, \`_\` and \`-\``);
  }
  if (typeof value.path !== "string" || value.path === "") throw new ProfileRefusalError(`${field}.path is the checkout's path, such as "~/repos/<dir>"`);
  const isRemoteRefused = value.remote !== undefined && (typeof value.remote !== "string" || !REPOSITORY.test(value.remote));
  if (isRemoteRefused) {
    throw new ProfileRefusalError(`${field}.remote is the repository as owner/repo, such as "<owner>/<repo>"`);
  }
  return { name: value.name, path: value.path, ...(typeof value.remote === "string" && { remote: value.remote }) };
}

function block(value: unknown, field: string, providers: readonly string[]): ProfileBlock {
  if (!isObject(value)) throw new ProfileRefusalError(`${field} must be an object with a provider, such as { "provider": "${providers[0]}" }`);
  if (typeof value.provider !== "string" || !providers.includes(value.provider)) {
    throw new ProfileRefusalError(`${field}.provider must be one of ${providers.map((name) => `"${name}"`).join(", ")}, not ${JSON.stringify(value.provider)}`);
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
  if (!isObject(value) || typeof value.slug !== "string" || value.slug === "") throw new ProfileRefusalError(`${at}.slug is the App's slug, as its page on GitHub names it`);
  for (const key of ["appId", "installationId"] as const) {
    if (!Number.isSafeInteger(value[key]) || (value[key] as number) <= 0) throw new ProfileRefusalError(`${at}.${key} is the id GitHub issued: a positive whole number`);
  }
  return { slug: value.slug, appId: value.appId as number, installationId: value.installationId as number };
}

function conventionsOf(value: unknown): Profile["conventions"] {
  if (value === undefined) return undefined;
  if (!isObject(value) || typeof value.plugin !== "string" || !PLUGIN.test(value.plugin)) {
    throw new ProfileRefusalError("conventions.plugin is the plugin as name@marketplace, such as \"<name>@<marketplace>\"");
  }
  if (typeof value.marketplace !== "string" || !REPOSITORY.test(value.marketplace)) {
    throw new ProfileRefusalError("conventions.marketplace is the GitHub repository the plugin's marketplace is in, as owner/repo");
  }
  if (value.prReview !== undefined && typeof value.prReview !== "boolean") throw new ProfileRefusalError("conventions.prReview must be true or false");
  return { plugin: value.plugin, marketplace: value.marketplace, ...(value.prReview !== undefined && { prReview: value.prReview }) };
}

function cloneAnswerOf(value: unknown): Pick<Profile, "cloneOrganisation"> {
  if (value === undefined) return {};
  if (typeof value !== "boolean") throw new ProfileRefusalError("cloneOrganisation must be true or false");
  return { cloneOrganisation: value };
}

function notesOf(value: unknown): Profile["notes"] {
  if (value === undefined) return undefined;
  if (!isObject(value)) throw new ProfileRefusalError("notes must be an object of the markdown files it copies, such as { \"worker\": \"<path>\" }");
  for (const [key, path] of Object.entries(value)) {
    if (key !== "worker" && key !== "review") throw new ProfileRefusalError(`notes.${key} is not a note: the notes are worker and review`);
    if (typeof path !== "string" || !isAbsolute(path)) throw new ProfileRefusalError(`notes.${key} must be an absolute path`);
  }
  return value as Profile["notes"];
}

/**
 * The provider blocks a profile names, as the host file holds them, and the two keys that sit beside them: `pick` (under `tickets`) and the reviewer App's
 * identity. A profile's block is copied as it is, so the host reader checks each setting under the name the profile wrote; a plugin's own defaults (a tailscale
 * exposure's ports) are written by that plugin's onboard step. What onboard adds is what the profile cannot hold: the key's place and the App's key file. PURE.
 * @param profile the profile whose blocks are read
 */
export function providerBlocksOf(profile: Profile): ProfileProviderBlocks {
  const { pick, ...tracker } = profile.tracker;
  const { reviewerApp, ...codeHost } = profile.codeHost;
  return { tracker, codeHost, publish: profile.publish, reviewer: profile.reviewer, exposure: profile.exposure, pick, reviewerApp: reviewerApp as ReviewerApp | undefined };
}
