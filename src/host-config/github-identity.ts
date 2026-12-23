/**
 * How each role of a host authenticates (#4900): as the user account `gh` routes to today, or as its own GitHub App, minted from the app's key. A role left out, or a host with no `github` block, is `user-accounts`.
 * A leaf: it imports the field readers of `declaration-fields.ts` and the code host's setting reader of `code-host-reading.ts`.
 */
import { codeHostSetting } from "./code-host-reading.ts";
import { HostConfigRefusal, requiredObject, requiredPath, requiredString } from "./declaration-fields.ts";

export const GITHUB_ROLES = Object.freeze(["scheduler", "workers", "managers", "reviewer"] as const);
export type GithubRole = typeof GITHUB_ROLES[number];
/** What mints a token: the app, the file its private key is in (a path, never the key) and, when it has several, the installation to use. `slug` is the app's URL name: the login its writes carry is `<slug>[bot]`. */
export type AppIdentity = { appId: string, keyPath: string, installationId?: string, slug?: string };

/** How a role authenticates (#4900). `user-accounts` is today's behaviour and the default; `github-apps` names the app (`AppIdentity`). */
export type RoleIdentity = { mode: "user-accounts" } | ({ mode: "github-apps" } & AppIdentity);
export type GithubDeclaration = { identity: Readonly<Record<GithubRole, Readonly<RoleIdentity>>> };

export const USER_ACCOUNTS: Readonly<RoleIdentity> = Object.freeze({ mode: "user-accounts" });
/** An app id or installation id as GitHub writes it: digits (an App ID, an installation ID) or the `Iv1.…` client id. */
const GITHUB_ID = /^[A-Za-z0-9._-]+$/;

/**
 * An app's slug: what `https://github.com/apps/<slug>` carries, and the login its writes are authored as is `<slug>[bot]`, which `plugins/github/wrapper/gh` answers
 * `gh api user` with. REFUSED when written WITH the `[bot]` suffix (it would be appended twice, and the wrapper would then name a login nobody has).
 */
const APP_SLUG = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/;

/**
 * HOW EACH ROLE AUTHENTICATES (#4900, the chairman's direction on the row): `github.identity` names, per role, `user-accounts` (the personal
 * account directories `gh` routes to today) or `github-apps` (an installation token minted from the app's key, one hour, its own rate-limit
 * pool). ABSENT is `user-accounts` for every role, and so is a role left out, so a host that says nothing behaves as it always has. Refused by
 * field name: a role that is not one of the four (a typo would leave a role on the shared account while looking migrated), a `github-apps`
 * role without `appId` and `keyPath`, and a `user-accounts` role that names an app (a half-flipped declaration, which would be ignored).
 * @param host the declaration's parsed object
 * @param source the file the value came from
 * @returns the identity of each role
 */
export function readGithub(host: Record<string, unknown>, source: string): Readonly<GithubDeclaration> {
  const roles: Record<GithubRole, Readonly<RoleIdentity>> = { scheduler: USER_ACCOUNTS, workers: USER_ACCOUNTS, managers: USER_ACCOUNTS, reviewer: USER_ACCOUNTS };
  if (Object.hasOwn(host, "github")) requiredObject(host.github, "github", source);
  const { value, at } = codeHostSetting(host, "identity", source);
  if (value !== undefined) {
    const identity = requiredObject(value, at, source);
    for (const key of Object.keys(identity)) roles[key as GithubRole] = readGithubRoleKey({ key, identity, at, source });
  }
  return Object.freeze({ identity: Object.freeze(roles) });
}

function readGithubRoleKey({ key, identity, at, source }: { key: string; identity: Record<string, unknown>; at: string; source: string; }): Readonly<RoleIdentity> {
  if (!(GITHUB_ROLES as readonly string[]).includes(key)) {
    throw new HostConfigRefusal(`${at}.${key}`, `it is not a role; the roles are ${GITHUB_ROLES.join(", ")}`, { source });
  }
  return readRoleIdentity(requiredObject(identity[key], `${at}.${key}`, source), `${at}.${key}.`, source);
}

/**
 * @param role the role's declaration
 * @param at the path to the role, for refusals
 * @param source the file the value came from
 * @returns the identity the role authenticates as
 */
function readRoleIdentity(role: Record<string, unknown>, at: string, source: string): Readonly<RoleIdentity> {
  const mode = requiredString({ from: role, name: "mode", at, source });
  if (mode === "user-accounts") {
    for (const name of ["appId", "keyPath", "installationId", "slug"]) noteIgnoredAppField({ name, role, at, source });
    return USER_ACCOUNTS;
  }
  if (mode !== "github-apps") {
    throw new HostConfigRefusal(`${at}mode`, `it must be "user-accounts" or "github-apps", not ${JSON.stringify(mode)}`, { source });
  }
  return readAppRole({ role, mode, at, source });
}

/**
 * The identity of a role that authenticates as an app: its key, its id, and the installation and slug when it names them.
 * @param field the role's declaration, the mode it names, the path to the role and the file the value came from
 * @param field.role the role's declaration
 * @param field.mode the mode the role names, `github-apps`
 * @param field.at the path to the role, for refusals
 * @param field.source the file the value came from
 * @returns the app identity of the role
 */
function readAppRole({ role, mode, at, source }: { role: Record<string, unknown>; mode: "github-apps"; at: string; source: string; }): Readonly<RoleIdentity> {
  const keyPath = requiredPath({ from: role, name: "keyPath", at, source });
  const installationId = Object.hasOwn(role, "installationId") ? githubId({ from: role, name: "installationId", at, source }) : undefined;
  const slug = Object.hasOwn(role, "slug") ? appSlug(role, at, source) : undefined;
  return Object.freeze({ mode, appId: githubId({ from: role, name: "appId", at, source }), keyPath, ...(installationId === undefined ? {} : { installationId }),
    ...(slug === undefined ? {} : { slug }) });
}

function noteIgnoredAppField({ name, role, at, source }: { name: string; role: Record<string, unknown>; at: string; source: string; }): void {
  if (Object.hasOwn(role, name)) throw new HostConfigRefusal(`${at}${name}`, "it names an app, and `mode` is `user-accounts`, so it would be ignored", { source });
}

function appSlug(from: Record<string, unknown>, at: string, source: string): string {
  const value = from.slug;
  if (typeof value !== "string" || !APP_SLUG.test(value)) {
    throw new HostConfigRefusal(`${at}slug`, `it must be the app's slug as it appears in https://github.com/apps/<slug>, without \`[bot]\`, not ${JSON.stringify(value)}`, { source });
  }
  return value;
}

/**
 * An id GitHub issued, written as a string or as the integer a hand-written file naturally holds; refused when it is neither.
 * @param field the object that holds the id, and the field's name, the path to the object and the file the value came from
 * @param field.from the object that holds the id
 * @param field.name the field that holds it
 * @param field.at the path to the object, for refusals
 * @param field.source the file the value came from
 */
function githubId({ from, name, at, source }: { from: Record<string, unknown>; name: string; at: string; source: string; }): string {
  const value = from[name];
  const text = typeof value === "number" && Number.isInteger(value) && value > 0 ? String(value) : value;
  if (typeof text !== "string" || !GITHUB_ID.test(text)) {
    const why = Object.hasOwn(from, name) ? `it must be the id GitHub issued (digits, or an \`Iv1.\` client id), not ${JSON.stringify(value)}` : "it is missing";
    throw new HostConfigRefusal(`${at}${name}`, why, { source });
  }
  return text;
}
