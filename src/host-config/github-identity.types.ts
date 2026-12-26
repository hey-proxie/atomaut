import type { GithubRole } from "./github-identity.ts";

/** What mints a token: the app, the file its private key is in (a path, never the key) and, when it has several, the installation to use. `slug` is the app's URL name: the login its writes carry is `<slug>[bot]`. */
export type AppIdentity = { appId: string, keyPath: string, installationId?: string, slug?: string };

/** How a role authenticates (#4900). `user-accounts` is today's behaviour and the default; `github-apps` names the app (`AppIdentity`). */
export type RoleIdentity = { mode: "user-accounts" } | ({ mode: "github-apps" } & AppIdentity);

/** The `github` block as read: the identity each role authenticates as. */
export type GithubDeclaration = { identity: Readonly<Record<GithubRole, Readonly<RoleIdentity>>> };

/** One role key of the `identity` block, with the whole block it sits in, the path to it and the file it came from. */
export type RoleKeyLookup = { key: string; identity: Record<string, unknown>; at: string; source: string; };

/** The role's declaration, the mode it names (`github-apps`), the path to the role and the file the value came from. */
export type AppRoleLookup = { role: Record<string, unknown>; mode: "github-apps"; at: string; source: string; };

/** A field that names an app, read from a role that authenticates as a user account, so that it would be ignored. */
export type IgnoredAppFieldLookup = { name: string; role: Record<string, unknown>; at: string; source: string; };
